import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countTicketsByStatus,
  filterConversations,
  filterCustomers,
  filterKnowledgeDocuments,
  filterTickets,
  hasVerifiedActiveTenantMembership,
  resolveEffectiveDemoFixturesEnabled,
} from './workspace-domain.ts';
import {
  SAMPLE_CONVERSATIONS,
  SAMPLE_CUSTOMERS,
  SAMPLE_KNOWLEDGE_DOCUMENTS,
  SAMPLE_TICKETS,
} from '../features/fixtures/arasb-sample-data.ts';

test('resolveEffectiveDemoFixturesEnabled strictly blocks demo mode in production runtime', () => {
  assert.equal(resolveEffectiveDemoFixturesEnabled(false, true), false);
  assert.equal(resolveEffectiveDemoFixturesEnabled(false, false), false);
  assert.equal(resolveEffectiveDemoFixturesEnabled(true, false), false);
  assert.equal(resolveEffectiveDemoFixturesEnabled(true, true), true);
});

test('hasVerifiedActiveTenantMembership requires both active membership and active tenant', () => {
  assert.equal(hasVerifiedActiveTenantMembership(null), false);
  assert.equal(hasVerifiedActiveTenantMembership([]), false);
  assert.equal(
    hasVerifiedActiveTenantMembership([
      { membership_status: 'invited', tenant_status: 'active' },
    ]),
    false,
  );
  assert.equal(
    hasVerifiedActiveTenantMembership([
      { membership_status: 'active', tenant_status: 'suspended' },
    ]),
    false,
  );
  assert.equal(
    hasVerifiedActiveTenantMembership([
      { membership_status: 'active', tenant_status: 'active' },
    ]),
    true,
  );
});

test('filterConversations filters by folder, priority, channel, and Persian query', () => {
  const unreadOnly = filterConversations(SAMPLE_CONVERSATIONS, {
    folder: 'unread',
    priority: 'all',
    channel: 'all',
    searchQuery: '',
  });
  assert.equal(unreadOnly.length, 2);
  assert.ok(unreadOnly.every((c) => c.unreadCount > 0));

  const voiceOnly = filterConversations(SAMPLE_CONVERSATIONS, {
    folder: 'all',
    priority: 'all',
    channel: 'voice_call',
    searchQuery: '',
  });
  assert.equal(voiceOnly.length, 1);
  assert.equal(voiceOnly[0]?.code, 'CONV-1405-103');

  const searchKama = filterConversations(SAMPLE_CONVERSATIONS, {
    folder: 'all',
    priority: 'all',
    channel: 'all',
    searchQuery: 'کاما ۶ تن',
  });
  assert.equal(searchKama.length, 1);
  assert.equal(searchKama[0]?.code, 'CONV-1405-104');
});

test('filterCustomers filters by lifecycle status, tag, and query', () => {
  const fleetOnly = filterCustomers(SAMPLE_CUSTOMERS, {
    searchQuery: '',
    lifecycle: 'fleet_account',
    tag: 'all',
  });
  assert.equal(fleetOnly.length, 1);
  assert.equal(fleetOnly[0]?.code, 'CRM-ARASB-201');

  const mashhadQuery = filterCustomers(SAMPLE_CUSTOMERS, {
    searchQuery: 'مشهد',
    lifecycle: 'all',
    tag: 'all',
  });
  assert.equal(mashhadQuery.length, 1);
  assert.equal(mashhadQuery[0]?.fullNameFa, 'مهدی شریفی');
});

test('filterTickets and countTicketsByStatus cover all 7 ticket states accurately', () => {
  const counts = countTicketsByStatus(SAMPLE_TICKETS);
  assert.equal(counts.all, SAMPLE_TICKETS.length);
  assert.equal(counts.new, 1);
  assert.equal(counts.open, 1);
  assert.equal(counts.in_progress, 1);
  assert.equal(counts.waiting_customer, 1);
  assert.equal(counts.escalated, 1);
  assert.equal(counts.resolved, 1);
  assert.equal(counts.closed, 1);

  const escalatedOnly = filterTickets(SAMPLE_TICKETS, {
    status: 'escalated',
    priority: 'urgent',
    searchQuery: 'KAM-064',
  });
  assert.equal(escalatedOnly.length, 1);
  assert.equal(escalatedOnly[0]?.code, 'TCK-1405-882');
});

test('filterKnowledgeDocuments filters by category, lifecycle status, and source ID', () => {
  const indexedDocs = filterKnowledgeDocuments(SAMPLE_KNOWLEDGE_DOCUMENTS, {
    category: 'all',
    status: 'indexed',
    searchQuery: '',
  });
  assert.equal(indexedDocs.length, 2);

  const shaDoc = filterKnowledgeDocuments(SAMPLE_KNOWLEDGE_DOCUMENTS, {
    category: 'sales_circular',
    status: 'needs_review',
    searchQuery: 'SRC-SHA-061',
  });
  assert.equal(shaDoc.length, 1);
  assert.equal(shaDoc[0]?.sourceId, 'SRC-SHA-061');
});
