import test, { beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
process.env.NODE_ENV = 'test';
process.env.DB_PATH = ':memory:';
const holidays = await import('../src/services/holidays.js');

const sampleHolidays = [
  { date: '2026-01-01', localName: 'New Year’s Day', name: 'New Year’s Day' },
  { date: '2026-01-09', localName: 'Sample Holiday', name: 'Sample Holiday' }
];

beforeEach(() => holidays.clearHolidayCache());

test('isValidISODate accepts a real ISO date', () => {
  assert.equal(holidays.isValidISODate('2026-01-02'), true);
});

test('isValidISODate rejects malformed and impossible dates', () => {
  assert.equal(holidays.isValidISODate('2026-02-30'), false);
  assert.equal(holidays.isValidISODate('02/30/2026'), false);
});

test('getPhHolidays resolves from the external API and caches the response', async (t) => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(sampleHolidays), { status: 200 }));
  t.after(() => fetchMock.mock.restore());
  const first = await holidays.getPhHolidays(2026);
  const second = await holidays.getPhHolidays(2026);
  assert.equal(first.length, 2);
  assert.deepEqual(second, first);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('getPhHolidays rejects an invalid year', async () => {
  await assert.rejects(holidays.getPhHolidays(1800), { status: 400 });
});

test('calculateLeaveDays excludes weekends and Philippine public holidays', async (t) => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(sampleHolidays), { status: 200 }));
  t.after(() => fetchMock.mock.restore());
  // Jan 1 is a holiday; Jan 3-4 are weekend; Jan 2 and Jan 5 are working days.
  assert.equal(await holidays.calculateLeaveDays('2026-01-01', '2026-01-05'), 2);
});

test('calculateLeaveDays handles a one-day boundary request', async (t) => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify([]), { status: 200 }));
  t.after(() => fetchMock.mock.restore());
  assert.equal(await holidays.calculateLeaveDays('2026-01-02', '2026-01-02'), 1);
});

test('calculateLeaveDays rejects reversed or invalid date ranges', async () => {
  await assert.rejects(holidays.calculateLeaveDays('2026-01-05', '2026-01-01'), { status: 400 });
  await assert.rejects(holidays.calculateLeaveDays('not-a-date', '2026-01-01'), { status: 400 });
});

test('external API failure returns a friendly 503 error', async (t) => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => { throw new Error('network down'); });
  t.after(() => fetchMock.mock.restore());
  await assert.rejects(holidays.getPhHolidays(2027), { status: 503, message: /temporarily unavailable/ });
});
