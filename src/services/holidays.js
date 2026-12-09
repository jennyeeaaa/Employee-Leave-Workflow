
const holidayCache = new Map();
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export function isValidISODate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

export async function getPhHolidays(year) {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    const error = new Error('Please provide a valid holiday year.');
    error.status = 400;
    throw error;
  }

  const cached = holidayCache.get(year);

  if (cached && Date.now() - cached.savedAt < CACHE_TTL_MS) {
    return cached.data;
  }

  const url = `https://date.nager.at/api/v3/PublicHolidays/${year}/PH`;

  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(15000),
      headers: {
        accept: 'application/json'
      }
    });

    if (!response.ok) {
      throw new Error(`Nager.Date returned HTTP ${response.status}`);
    }

    const raw = await response.json();

    if (!Array.isArray(raw)) {
      throw new Error('Nager.Date returned an unexpected response.');
    }

    const data = raw.map((holiday) => ({
      date: holiday.date,
      name: holiday.localName || holiday.name
    }));

    holidayCache.set(year, {
      savedAt: Date.now(),
      data
    });

    console.log(`Successfully loaded Philippine holidays for ${year}.`);

    return data;

  } catch (cause) {
    console.error('Nager.Date API Error:', cause);

    if (cached) {
      console.warn(`Using cached Philippine holidays for ${year}.`);
      return cached.data;
    }

    const error = new Error(
      'The Philippine holiday service is temporarily unavailable. Please try again shortly.'
    );

    error.status = 503;
    error.cause = cause;

    throw error;
  }
}

export async function calculateLeaveDays(startDate, endDate) {
  if (
    !isValidISODate(startDate) ||
    !isValidISODate(endDate) ||
    endDate < startDate
  ) {
    const error = new Error(
      'Enter valid dates and ensure the end date is not before the start date.'
    );

    error.status = 400;
    throw error;
  }

  const start = new Date(`${startDate}T00:00:00.000Z`);
  const end = new Date(`${endDate}T00:00:00.000Z`);

  const span = Math.floor((end - start) / 86400000) + 1;

  if (span > 366) {
    const error = new Error(
      'A leave request cannot exceed 366 calendar days.'
    );

    error.status = 400;
    throw error;
  }

  const years = [
    ...new Set([
      start.getUTCFullYear(),
      end.getUTCFullYear()
    ])
  ];

  const holidays = new Set();

  const holidayLists = await Promise.all(
    years.map((year) => getPhHolidays(year))
  );

  for (const list of holidayLists) {
    for (const item of list) {
      holidays.add(item.date);
    }
  }

  let workingDays = 0;

  for (
    let date = new Date(start);
    date <= end;
    date.setUTCDate(date.getUTCDate() + 1)
  ) {
    const weekday = date.getUTCDay();
    const iso = date.toISOString().slice(0, 10);

    if (
      weekday !== 0 &&
      weekday !== 6 &&
      !holidays.has(iso)
    ) {
      workingDays += 1;
    }
  }

  return workingDays;
}

export function clearHolidayCache() {
  holidayCache.clear();
}

export function getHolidayNames(year) {
  return getPhHolidays(year)
    .then((items) => items.map((item) => item.name))
    .catch((error) => {
      throw error;
    })
    .finally(() => {
      // Request lifecycle hook for the Promise-chain example.
    });
}
