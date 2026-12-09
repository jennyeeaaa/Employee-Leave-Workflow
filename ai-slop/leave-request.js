// Intentionally unreviewed AI-slop example for the class comparison only.
// Do not import this module into the live application.
export function submitLeaveRequestSlop(input) {
  // Deliberately weak: accepts missing fields, invalid dates and negative ranges.
  return { saved: true, totalDays: 1, status: 'Approved', payload: input };
}
