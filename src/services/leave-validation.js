import { isValidISODate } from './holidays.js';

export function validateLeaveForm(input) {
  if (!input || typeof input !== 'object') return { valid: false, error: 'Leave details are required.' };
  const { leave_type, start_date, end_date, reason } = input;
  if (typeof leave_type !== 'string' || !leave_type.trim()) return { valid: false, error: 'Choose a leave type.' };
  if (!isValidISODate(start_date) || !isValidISODate(end_date)) return { valid: false, error: 'Enter valid leave dates.' };
  if (end_date < start_date) return { valid: false, error: 'The end date cannot be before the start date.' };
  if (typeof reason !== 'string' || reason.trim().length < 5) return { valid: false, error: 'Enter a reason with at least five characters.' };
  return { valid: true, error: null };
}
