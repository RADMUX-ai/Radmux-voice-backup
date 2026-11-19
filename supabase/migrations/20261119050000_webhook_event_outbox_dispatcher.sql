-- ============================================================================
-- RADMUX AI Phase 2.3 + 2.5 — Transactional Webhook Event Outbox & Dispatcher
--
-- Additive only. Keeps delivery queue in private schema (preserving 41 public
-- tables). Persists webhook outbox rows TRANSACTIONALLY inside the same
-- PostgreSQL transaction as business writes via AFTER INSERT/UPDATE triggers on
-- customers, conversations, messages, tickets, and data_privacy_requests.
--
-- Supported canonical webhook event catalog:
--   - customer.created, customer.updated
--   - conversation.created, conversation.updated, conversation.handoff, handoff.requested
--   - message.created, operator.reply (never emitted for internal notes)
--   - ticket.created, ticket.updated, ticket.assigned, ticket.resolved
--   - privacy.deletion_requested
-- ============================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS private.webhook_outbox_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  webhook_endpoint_id UUID NOT NULL REFERENCES public.webhook_endpoints(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL CHECK (btrim(event_id) <> ''),
  event_type TEXT NOT NULL CHECK (btrim(event_type) <> ''),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(payload_json) = 'object' AND NOT public.jsonb_contains_sensitive_keys(payload_json)),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'processing', 'delivered', 'dead_letter')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 10),
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  lease_token TEXT,
  lease_expires_at TIMESTAMPTZ,
  last_http_status INTEGER,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivered_at TIMESTAMPTZ,
  UNIQUE (webhook_endpoint_id, event_id)
);

ALTER TABLE private.webhook_outbox_deliveries OWNER TO postgres;
REVOKE ALL ON TABLE private.webhook_outbox_deliveries FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS webhook_outbox_claimable_idx
  ON private.webhook_outbox_deliveries (status, next_retry_at, created_at)
  WHERE status IN ('queued', 'processing');

-- Internal helper invoked by transactional DB triggers and service_role RPC.
-- Never directly executable by PUBLIC, anon, authenticated, or service_role.
CREATE OR REPLACE FUNCTION private.enqueue_webhook_outbox_internal(
  p_tenant_id UUID,
  p_event_id TEXT,
  p_event_type TEXT,
  p_payload_json JSONB DEFAULT '{}'::jsonb
)
RETURNS UUID[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_event_id TEXT := left(btrim(COALESCE(p_event_id, '')), 160);
  v_event_type TEXT := left(btrim(COALESCE(p_event_type, '')), 120);
  v_inserted_ids UUID[];
BEGIN
  IF p_tenant_id IS NULL OR v_event_id = '' OR v_event_type = ''
     OR jsonb_typeof(COALESCE(p_payload_json, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'invalid webhook outbox event input' USING ERRCODE = '22023';
  END IF;

  WITH inserted AS (
    INSERT INTO private.webhook_outbox_deliveries (
      tenant_id, webhook_endpoint_id, event_id, event_type, payload_json, status
    )
    SELECT
      e.tenant_id,
      e.id,
      v_event_id,
      v_event_type,
      COALESCE(p_payload_json, '{}'::jsonb),
      'queued'
    FROM public.webhook_endpoints e
    WHERE e.tenant_id = p_tenant_id
      AND e.is_active = true
      AND e.secret_rotation_required = false
      AND e.signing_secret_ciphertext IS NOT NULL
      AND (v_event_type = ANY(e.events) OR '*' = ANY(e.events))
    ON CONFLICT (webhook_endpoint_id, event_id) DO NOTHING
    RETURNING id
  )
  SELECT COALESCE(array_agg(id), ARRAY[]::UUID[]) INTO v_inserted_ids FROM inserted;

  RETURN v_inserted_ids;
END;
$$;

REVOKE ALL ON FUNCTION private.enqueue_webhook_outbox_internal(UUID, TEXT, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- Transactional Outbox Triggers (same-transaction durability for domain writes)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.trg_webhook_outbox_customers()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM private.enqueue_webhook_outbox_internal(
      NEW.tenant_id,
      'customer.created:' || NEW.id::text,
      'customer.created',
      jsonb_build_object(
        'customerId', NEW.id,
        'segment', NEW.segment,
        'leadStage', NEW.lead_stage
      )
    );
  ELSIF TG_OP = 'UPDATE' AND (
    NEW.segment IS DISTINCT FROM OLD.segment
    OR NEW.lead_stage IS DISTINCT FROM OLD.lead_stage
    OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
  ) THEN
    PERFORM private.enqueue_webhook_outbox_internal(
      NEW.tenant_id,
      'customer.updated:' || NEW.id::text || ':' || floor(extract(epoch from COALESCE(NEW.updated_at, now())) * 1000)::bigint::text,
      'customer.updated',
      jsonb_build_object(
        'customerId', NEW.id,
        'segment', NEW.segment,
        'leadStage', NEW.lead_stage
      )
    );
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.trg_webhook_outbox_customers()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS radmux_trg_webhook_outbox_customers ON public.customers;
CREATE TRIGGER radmux_trg_webhook_outbox_customers
  AFTER INSERT OR UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION private.trg_webhook_outbox_customers();

CREATE OR REPLACE FUNCTION private.trg_webhook_outbox_conversations()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_ts_ms TEXT := floor(extract(epoch from COALESCE(NEW.updated_at, now())) * 1000)::bigint::text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM private.enqueue_webhook_outbox_internal(
      NEW.tenant_id,
      'conversation.created:' || NEW.id::text,
      'conversation.created',
      jsonb_build_object(
        'conversationId', NEW.id,
        'channel', NEW.channel,
        'priority', NEW.priority,
        'status', NEW.status
      )
    );
  ELSIF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    PERFORM private.enqueue_webhook_outbox_internal(
      NEW.tenant_id,
      'conversation.updated:' || NEW.id::text || ':' || v_ts_ms,
      'conversation.updated',
      jsonb_build_object(
        'conversationId', NEW.id,
        'previousStatus', OLD.status,
        'status', NEW.status,
        'priority', NEW.priority
      )
    );
    IF NEW.status = 'handoff_pending' THEN
      PERFORM private.enqueue_webhook_outbox_internal(
        NEW.tenant_id,
        'conversation.handoff:' || NEW.id::text || ':' || v_ts_ms,
        'conversation.handoff',
        jsonb_build_object(
          'conversationId', NEW.id,
          'status', NEW.status,
          'priority', NEW.priority
        )
      );
      PERFORM private.enqueue_webhook_outbox_internal(
        NEW.tenant_id,
        'handoff.requested:' || NEW.id::text || ':' || v_ts_ms,
        'handoff.requested',
        jsonb_build_object(
          'conversationId', NEW.id,
          'status', NEW.status,
          'priority', NEW.priority
        )
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.trg_webhook_outbox_conversations()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS radmux_trg_webhook_outbox_conversations ON public.conversations;
CREATE TRIGGER radmux_trg_webhook_outbox_conversations
  AFTER INSERT OR UPDATE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION private.trg_webhook_outbox_conversations();

CREATE OR REPLACE FUNCTION private.trg_webhook_outbox_messages()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
BEGIN
  -- Internal notes must NEVER trigger external webhooks.
  IF NEW.is_internal_note = true OR NEW.sender_type = 'system_note' THEN
    RETURN NEW;
  END IF;

  PERFORM private.enqueue_webhook_outbox_internal(
    NEW.tenant_id,
    'message.created:' || NEW.id::text,
    'message.created',
    jsonb_build_object(
      'messageId', NEW.id,
      'conversationId', NEW.conversation_id,
      'senderType', NEW.sender_type
    )
  );

  IF NEW.sender_type = 'human_agent' THEN
    PERFORM private.enqueue_webhook_outbox_internal(
      NEW.tenant_id,
      'operator.reply:' || NEW.id::text,
      'operator.reply',
      jsonb_build_object(
        'messageId', NEW.id,
        'conversationId', NEW.conversation_id,
        'senderType', NEW.sender_type
      )
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.trg_webhook_outbox_messages()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS radmux_trg_webhook_outbox_messages ON public.messages;
CREATE TRIGGER radmux_trg_webhook_outbox_messages
  AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION private.trg_webhook_outbox_messages();

CREATE OR REPLACE FUNCTION private.trg_webhook_outbox_tickets()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_ts_ms TEXT := floor(extract(epoch from COALESCE(NEW.updated_at, now())) * 1000)::bigint::text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM private.enqueue_webhook_outbox_internal(
      NEW.tenant_id,
      'ticket.created:' || NEW.id::text,
      'ticket.created',
      jsonb_build_object(
        'ticketId', NEW.id,
        'ticketCode', NEW.ticket_code,
        'priority', NEW.priority,
        'status', NEW.status,
        'category', NEW.category
      )
    );
  ELSIF TG_OP = 'UPDATE' AND (
    NEW.status IS DISTINCT FROM OLD.status
    OR NEW.priority IS DISTINCT FROM OLD.priority
    OR NEW.assignee_user_id IS DISTINCT FROM OLD.assignee_user_id
  ) THEN
    PERFORM private.enqueue_webhook_outbox_internal(
      NEW.tenant_id,
      'ticket.updated:' || NEW.id::text || ':' || v_ts_ms,
      'ticket.updated',
      jsonb_build_object(
        'ticketId', NEW.id,
        'ticketCode', NEW.ticket_code,
        'status', NEW.status,
        'priority', NEW.priority
      )
    );

    IF NEW.assignee_user_id IS DISTINCT FROM OLD.assignee_user_id AND NEW.assignee_user_id IS NOT NULL THEN
      PERFORM private.enqueue_webhook_outbox_internal(
        NEW.tenant_id,
        'ticket.assigned:' || NEW.id::text || ':' || v_ts_ms,
        'ticket.assigned',
        jsonb_build_object(
          'ticketId', NEW.id,
          'ticketCode', NEW.ticket_code,
          'assigneeUserId', NEW.assignee_user_id
        )
      );
    END IF;

    IF NEW.status = 'resolved' AND OLD.status IS DISTINCT FROM 'resolved' THEN
      PERFORM private.enqueue_webhook_outbox_internal(
        NEW.tenant_id,
        'ticket.resolved:' || NEW.id::text || ':' || v_ts_ms,
        'ticket.resolved',
        jsonb_build_object(
          'ticketId', NEW.id,
          'ticketCode', NEW.ticket_code,
          'status', NEW.status
        )
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.trg_webhook_outbox_tickets()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS radmux_trg_webhook_outbox_tickets ON public.tickets;
CREATE TRIGGER radmux_trg_webhook_outbox_tickets
  AFTER INSERT OR UPDATE ON public.tickets
  FOR EACH ROW EXECUTE FUNCTION private.trg_webhook_outbox_tickets();

CREATE OR REPLACE FUNCTION private.trg_webhook_outbox_privacy_requests()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
BEGIN
  IF NEW.request_type = 'deletion' THEN
    PERFORM private.enqueue_webhook_outbox_internal(
      NEW.tenant_id,
      'privacy.deletion_requested:' || NEW.id::text,
      'privacy.deletion_requested',
      jsonb_build_object(
        'requestId', NEW.id,
        'requestType', NEW.request_type,
        'status', NEW.status,
        'requestedAt', NEW.requested_at
      )
    );
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.trg_webhook_outbox_privacy_requests()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS radmux_trg_webhook_outbox_privacy_requests ON public.data_privacy_requests;
CREATE TRIGGER radmux_trg_webhook_outbox_privacy_requests
  AFTER INSERT ON public.data_privacy_requests
  FOR EACH ROW EXECUTE FUNCTION private.trg_webhook_outbox_privacy_requests();

-- ----------------------------------------------------------------------------
-- Service-Role Outbox Enqueue / Claim / Complete RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.radmux_enqueue_webhook_event(
  p_tenant_id UUID,
  p_event_id TEXT,
  p_event_type TEXT,
  p_payload_json JSONB DEFAULT '{}'::jsonb
)
RETURNS TABLE (result_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_event_id TEXT := left(btrim(COALESCE(p_event_id, '')), 160);
  v_event_type TEXT := left(btrim(COALESCE(p_event_type, '')), 120);
  v_inserted_ids UUID[];
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required to enqueue webhook events' USING ERRCODE = '42501';
  END IF;

  v_inserted_ids := private.enqueue_webhook_outbox_internal(
    p_tenant_id,
    v_event_id,
    v_event_type,
    COALESCE(p_payload_json, '{}'::jsonb)
  );

  RETURN QUERY SELECT jsonb_build_object(
    'event_id', v_event_id,
    'event_type', v_event_type,
    'enqueued_count', COALESCE(array_length(v_inserted_ids, 1), 0),
    'delivery_ids', to_jsonb(v_inserted_ids)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_enqueue_webhook_event(UUID, TEXT, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_enqueue_webhook_event(UUID, TEXT, TEXT, JSONB)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_claim_webhook_delivery(
  p_worker_id TEXT,
  p_lease_seconds INTEGER DEFAULT 60
)
RETURNS TABLE (delivery_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_worker TEXT := left(btrim(COALESCE(p_worker_id, '')), 120);
  v_lease_sec INTEGER := GREATEST(15, LEAST(COALESCE(p_lease_seconds, 60), 600));
  v_lease_token TEXT := replace(gen_random_uuid()::text, '-', '');
  v_row private.webhook_outbox_deliveries%ROWTYPE;
  v_ep public.webhook_endpoints%ROWTYPE;
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required to claim webhook deliveries' USING ERRCODE = '42501';
  END IF;
  IF v_worker = '' THEN
    RAISE EXCEPTION 'worker_id is required' USING ERRCODE = '22023';
  END IF;

  SELECT d.* INTO v_row
    FROM private.webhook_outbox_deliveries d
   WHERE d.attempts < d.max_attempts
     AND (
       (d.status = 'queued' AND d.next_retry_at <= now())
       OR (d.status = 'processing' AND d.lease_expires_at IS NOT NULL AND d.lease_expires_at <= now())
     )
   ORDER BY d.next_retry_at ASC, d.created_at ASC
   FOR UPDATE SKIP LOCKED
   LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT * INTO v_ep
    FROM public.webhook_endpoints
   WHERE id = v_row.webhook_endpoint_id
     AND tenant_id = v_row.tenant_id;

  IF NOT FOUND OR NOT v_ep.is_active OR v_ep.secret_rotation_required OR v_ep.signing_secret_ciphertext IS NULL THEN
    UPDATE private.webhook_outbox_deliveries
       SET status = 'dead_letter',
           last_error = 'ENDPOINT_DISABLED_OR_ROTATION_REQUIRED',
           lease_token = NULL,
           lease_expires_at = NULL,
           updated_at = now()
     WHERE id = v_row.id;
    RETURN;
  END IF;

  UPDATE private.webhook_outbox_deliveries
     SET status = 'processing',
         attempts = attempts + 1,
         lease_token = v_lease_token,
         lease_expires_at = now() + make_interval(secs => v_lease_sec),
         updated_at = now()
   WHERE id = v_row.id
   RETURNING * INTO v_row;

  RETURN QUERY SELECT jsonb_build_object(
    'id', v_row.id,
    'tenant_id', v_row.tenant_id,
    'webhook_endpoint_id', v_row.webhook_endpoint_id,
    'endpoint_name', v_ep.name,
    'target_url', v_ep.target_url,
    'signing_secret_ciphertext', v_ep.signing_secret_ciphertext,
    'event_id', v_row.event_id,
    'event_type', v_row.event_type,
    'payload_json', v_row.payload_json,
    'attempts', v_row.attempts,
    'max_attempts', v_row.max_attempts,
    'lease_token', v_row.lease_token,
    'lease_expires_at', v_row.lease_expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_claim_webhook_delivery(TEXT, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_claim_webhook_delivery(TEXT, INTEGER)
  TO service_role;

CREATE OR REPLACE FUNCTION public.radmux_complete_webhook_delivery(
  p_delivery_id UUID,
  p_lease_token TEXT,
  p_success BOOLEAN,
  p_http_status INTEGER,
  p_latency_ms INTEGER,
  p_response_preview TEXT,
  p_retry_delay_seconds INTEGER DEFAULT 60
)
RETURNS TABLE (result_json JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_role TEXT;
  v_row private.webhook_outbox_deliveries%ROWTYPE;
  v_ep_name TEXT;
  v_next_status TEXT;
  v_preview TEXT := left(COALESCE(p_response_preview, ''), 200);
  v_delay INTEGER := GREATEST(15, LEAST(COALESCE(p_retry_delay_seconds, 60), 86400));
  v_now TIMESTAMPTZ := now();
BEGIN
  v_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
  IF v_role IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role is required to complete webhook deliveries' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_row
    FROM private.webhook_outbox_deliveries
   WHERE id = p_delivery_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'webhook outbox delivery not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_row.status <> 'processing' OR v_row.lease_token IS DISTINCT FROM p_lease_token THEN
    RAISE EXCEPTION 'webhook delivery lease is invalid' USING ERRCODE = '42501';
  END IF;

  SELECT name INTO v_ep_name
    FROM public.webhook_endpoints
   WHERE id = v_row.webhook_endpoint_id;

  IF p_success THEN
    v_next_status := 'delivered';
  ELSIF v_row.attempts >= v_row.max_attempts THEN
    v_next_status := 'dead_letter';
  ELSE
    v_next_status := 'queued';
  END IF;

  UPDATE private.webhook_outbox_deliveries
     SET status = v_next_status,
         last_http_status = p_http_status,
         last_error = CASE WHEN p_success THEN NULL ELSE v_preview END,
         lease_token = NULL,
         lease_expires_at = NULL,
         next_retry_at = CASE
           WHEN v_next_status = 'queued' THEN v_now + make_interval(secs => v_delay)
           ELSE next_retry_at
         END,
         delivered_at = CASE WHEN p_success THEN v_now ELSE delivered_at END,
         updated_at = v_now
   WHERE id = v_row.id
   RETURNING * INTO v_row;

  INSERT INTO public.webhook_delivery_logs (
    tenant_id, webhook_endpoint_id, event_type, payload_summary_json,
    http_status, success, latency_ms, error_message, delivered_at
  )
  VALUES (
    v_row.tenant_id,
    v_row.webhook_endpoint_id,
    v_row.event_type,
    jsonb_build_object(
      'deliveryId', v_row.id,
      'eventId', v_row.event_id,
      'endpointName', COALESCE(v_ep_name, v_row.webhook_endpoint_id::text),
      'attempt', v_row.attempts,
      'responsePreview', v_preview
    ),
    p_http_status,
    p_success,
    GREATEST(1, COALESCE(p_latency_ms, 1)),
    CASE WHEN p_success THEN NULL ELSE v_preview END,
    v_now
  );

  UPDATE public.webhook_endpoints
     SET last_delivery_status = COALESCE(p_http_status::text, 'error'),
         last_delivery_at = v_now,
         updated_at = v_now
   WHERE id = v_row.webhook_endpoint_id
     AND tenant_id = v_row.tenant_id;

  IF v_next_status = 'dead_letter' THEN
    INSERT INTO public.notifications (
      tenant_id, recipient_scope, category, severity, title, body, reference_type, reference_id
    )
    VALUES (
      v_row.tenant_id,
      'operator',
      'security',
      'warning',
      'خطای نهایی ارسال وب‌هوک',
      'ارسال رویداد ' || v_row.event_type || ' به ' || COALESCE(v_ep_name, 'Webhook') || ' پس از اتمام تلاش‌ها ناموفق ماند.',
      'webhook_endpoints',
      v_row.webhook_endpoint_id::text
    );
  END IF;

  RETURN QUERY SELECT jsonb_build_object(
    'delivery_id', v_row.id,
    'status', v_row.status,
    'attempts', v_row.attempts,
    'max_attempts', v_row.max_attempts,
    'http_status', p_http_status,
    'next_retry_at', v_row.next_retry_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.radmux_complete_webhook_delivery(UUID, TEXT, BOOLEAN, INTEGER, INTEGER, TEXT, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radmux_complete_webhook_delivery(UUID, TEXT, BOOLEAN, INTEGER, INTEGER, TEXT, INTEGER)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
