import test from 'node:test';
import assert from 'node:assert/strict';
import { submitLeaveRequestSlop } from '../ai-slop/leave-request.js';
import { validateLeaveForm } from '../src/services/leave-validation.js';

const invalidCases = [
  {},
  { leave_type: 'Vacation Leave', start_date: '2026-12-15', end_date: '2026-12-10', reason: 'Family trip' },
  { leave_type: 'Vacation Leave', start_date: '2026-12-10', end_date: '2026-12-10', reason: 'x' }
];

test('AI-slop version fails validation scenarios that the engineered version rejects', () => {
  const slopFailures = invalidCases.filter((input) => submitLeaveRequestSlop(input).saved === true).length;
  const engineeredPasses = invalidCases.every((input) => validateLeaveForm(input).valid === false);
  assert.equal(slopFailures, 3, 'the unreviewed version should accept all three invalid cases');
  assert.equal(engineeredPasses, true, 'the engineered validation should reject all three invalid cases');
});

test('engineered validation accepts a complete valid leave form', () => {
  assert.equal(validateLeaveForm({ leave_type: 'Vacation Leave', start_date: '2026-12-10', end_date: '2026-12-11', reason: 'Family event' }).valid, true);
});
