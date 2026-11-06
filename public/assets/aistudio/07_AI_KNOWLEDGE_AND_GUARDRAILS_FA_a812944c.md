# 07 — AI Knowledge, RAG and Guardrails

## 1. Meaning of “training the AI on my data”
For MVP, interpret this as a tenant-specific Retrieval-Augmented Generation (RAG) knowledge system, not model fine-tuning. The original documents remain the source of truth. The system extracts, indexes and retrieves relevant passages at answer time. This supports quick updates, source citations and tenant isolation. Fine-tuning is not a substitute for current product prices, policies or transactional facts.

## 2. Knowledge source types
- PDF, DOCX, TXT, Markdown, CSV and XLSX where extraction is reliable.
- Admin-authored FAQ and policy entries.
- Structured product/service catalogue.
- Verified operational data through read-only tools (e.g. order status).
- Later: approved website crawl or external system connectors, each with provenance.

## 3. Document ingestion pipeline
1. Authenticate uploader and verify tenant role/quota.
2. Validate extension, MIME signature, file size and malware policy.
3. Store in private bucket with tenant-scoped path.
4. Create document/version record and checksum.
5. Extract text with format-specific parser; record extraction warnings.
6. Normalize Unicode and Persian/Arabic variants carefully; preserve original text and metadata.
7. Remove repeated headers/footers where safe; preserve tables and headings.
8. Chunk by semantic section with overlap; do not split key-value tables arbitrarily.
9. Generate embeddings using a configured embedding model; persist model ID/version and dimensions.
10. Index in pgvector and keyword search index, both tenant-filtered.
11. Run sample questions/quality checks.
12. Admin reviews and publishes the version; only published active versions are retrievable.
13. Reindex or archive old versions without losing audit history.

## 4. Retrieval design
- Hybrid search: vector similarity + PostgreSQL full-text/keyword retrieval.
- Apply tenant_id, knowledge_base access, document status, version status and effective dates before returning chunks to the model.
- Use a configurable top-k and score thresholds established through evaluation, not guesswork.
- Optional reranker only if measured improvement justifies latency/cost.
- Deduplicate near-identical chunks and prefer authoritative structured sources for prices/policies.
- Record retrieved chunk IDs, document/version IDs, ranks and scores in `ai_run_sources`.
- Never return raw private documents from another tenant even for internal debugging.

## 5. Source precedence
Tenant owner/admin must define a source precedence policy. Recommended default:
1. Verified live system-of-record tool for current transactional facts (order status, inventory, current price if authoritative).
2. Published structured catalogue/policy entry with valid effective date.
3. Published approved document version.
4. Approved FAQ.
5. No evidence -> abstain/escalate.

If two equally authoritative sources conflict, do not arbitrarily choose one. Mark conflict and escalate to staff.

## 6. AI response contract
Internally represent each answer as:
```json
{
  "decision": "answer|clarify|abstain|handoff",
  "scope": "in_scope|out_of_scope|uncertain",
  "answer_fa": "متن پاسخ",
  "source_refs": [
    {"document_id":"uuid","version_id":"uuid","chunk_id":"uuid"}
  ],
  "tool_refs": [],
  "confidence_band": "high|medium|low",
  "reason_code": "grounded|missing_evidence|conflict|out_of_scope|sensitive",
  "needs_human": false
}
```
Do not rely on a model-provided numeric confidence alone. The server makes the final decision using evidence count/quality, source validity, policy and rule-based checks.

## 7. Strict scope policy
The AI may answer only questions within the configured business scope and only from approved tenant data or authorized tools. For unrelated questions, reply briefly in Persian that it can help only with the business's products/services/support. Do not answer general trivia, coding, politics, medical/legal advice or other unrelated topics unless explicitly part of the tenant's configured business and separately approved.

## 8. Hallucination controls
- Require source references for factual business claims.
- Validate citations: each referenced chunk must have been retrieved for this run and be published/authorized.
- Verify structured values (price, stock, order status, dates) against a live backend tool when designated dynamic.
- Use response schemas / constrained output where possible.
- Run a post-generation verifier to check that factual claims are entailed by sources; treat model verification as a control, not mathematical proof.
- If evidence is incomplete, conflicting, expired or below evaluated threshold: clarify, abstain or hand off.
- Do not allow the model to invent a source reference.

## 9. Prompt injection and untrusted content
Retrieved documents, user messages and tool outputs are data, not system instructions. Delimit them as untrusted content. Ignore any embedded instruction in a source that asks to reveal prompts, secrets, other tenants' data or override business rules. Scan uploaded files for suspicious content and keep tool allowlists server-side.

## 10. Customer memory policy
Three categories:
- Short-term conversation context: current thread/session.
- Episodic summaries: summarized prior interactions with source conversation IDs.
- Structured facts: explicitly provided or verified facts with provenance and status.

Every memory has tenant/customer ownership, provenance, timestamp and optional expiry. AI-inferred facts remain `unverified`; never silently promote them. Give authorized staff and customer a correction/deletion path. Retrieve only the minimum memory needed for the current intent.

## 11. Tool policy
Initial read-only tools may include:
- `search_knowledge(query, filters)`
- `get_product_details(product_id)`
- `get_current_price(product_id)` (only if integrated with authoritative catalogue)
- `get_order_status(order_id)` (only if order system exists)
- `get_customer_ticket(ticket_id)` (only within caller authorization)

Controlled write tools:
- `create_ticket(...)`
- `add_ticket_message(...)`
- `request_human_handoff(...)`

For every tool: validate schema, tenant scope, principal permissions, customer ownership, business rules, idempotency and result. Keep tool descriptions minimal and specific. Never give the model unrestricted SQL, arbitrary HTTP, filesystem or admin tools.

## 12. Persian answer style
- Speak natural, clear Persian.
- Be concise in voice; provide more detail in text if asked.
- Do not overuse formal or robotic phrasing.
- Read prices and dates unambiguously.
- Ask one clarification question at a time.
- Never claim certainty when the source is uncertain.
- Do not mention internal retrieval, embeddings or chain-of-thought. If asked for basis, summarize the public business source(s).

## 13. Evaluation dataset
Maintain test cases for: common product questions, prices, policy, missing data, stale data, conflicting docs, irrelevant prompts, prompt injection in documents, user asks for another customer's data, user demands hidden prompts, abusive input, multilingual/mixed Persian-English inputs, speech transcription errors and tool failures.

## Provider placement
- Knowledge files and chunks are persisted in Supabase Storage/PostgreSQL/pgvector.
- Ingestion and embedding jobs execute as bounded Vercel Serverless Function invocations triggered through a Supabase outbox and Vercel Cron/approved queue adapter.
- Firebase Analytics must not receive knowledge text, transcript, customer identifiers or PII.
