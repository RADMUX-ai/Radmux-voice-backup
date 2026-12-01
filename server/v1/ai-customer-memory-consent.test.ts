import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveCustomerOperationalEvidence } from './ai-orchestrator';

const memory = (
  sourceType: string,
  verificationStatus: 'customer_confirmed' | 'staff_verified',
  overrides: Record<string, unknown> = {},
) => ({
  memoryType: 'preference' as const,
  content: 'مشتری ترجیح تماس تلفنی برای پیگیری سفارش را اعلام کرده است.',
  sourceType,
  sourceConversationId: '00000000-0000-4000-8000-000000000801',
  sourceMessageId: '00000000-0000-4000-8000-000000000802',
  verificationStatus,
  approvalState: 'approved' as const,
  sensitivity: 'normal' as const,
  isActive: true as const,
  confidence: 0.95,
  approvedAt: '2026-12-01T12:00:00.000Z',
  ...overrides,
});

test('AI context requires customer consent for staff-entered memories', () => {
  const evidence = resolveCustomerOperationalEvidence(
    'قبلاً ترجیح تماس تلفنی را ثبت کرده بودم',
    {
      name: 'مشتری آزمون',
      memories: [
        memory('staff_entered', 'staff_verified'),
        memory('customer_stated', 'staff_verified'),
        memory('staff_entered', 'customer_confirmed'),
        memory('customer_stated', 'customer_confirmed'),
        memory('staff_entered', 'customer_confirmed', { sensitivity: 'sensitive' }),
        memory('staff_entered', 'customer_confirmed', { expiresAt: '2020-01-01T00:00:00.000Z' }),
        memory('staff_entered', 'customer_confirmed', { isActive: false }),
        memory('staff_entered', 'customer_confirmed', { sourceConversationId: null }),
        memory('staff_entered', 'customer_confirmed', { sourceMessageId: '' }),
      ] as any,
    },
  );

  assert.equal(evidence.length, 3);
  assert.equal(evidence.every((item) => item.citation.sourceCode === 'CRM-CUSTOMER-MEMORY'), true);
  assert.equal(
    evidence.some((item) => item.value === 'مشتری ترجیح تماس تلفنی برای پیگیری سفارش را اعلام کرده است.'),
    true,
  );
});

test('AI context never uses pending or unverified customer memory', () => {
  const evidence = resolveCustomerOperationalEvidence(
    'قبلاً ترجیح تماس تلفنی را ثبت کرده بودم',
    {
      name: 'مشتری آزمون',
      memories: [
        memory('customer_stated', 'staff_verified', { approvalState: 'pending_review' }),
        memory('customer_stated', 'staff_verified', { approvedAt: '' }),
      ] as any,
    },
  );
  assert.equal(evidence.length, 0);
});
