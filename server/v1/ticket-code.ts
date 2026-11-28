export interface CreateTicketCodeOptions {
  readonly date?: Date;
  readonly random?: number;
  readonly suffixMinimum: number;
  readonly suffixRange: number;
}

/**
 * Return the current Jalali calendar year using the platform's ICU Persian calendar.
 * Do not fall back to the Gregorian year: a ticket code must never silently carry
 * a different calendar year if the runtime lacks the required calendar support.
 */
export function getJalaliCalendarYear(date: Date = new Date()): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new TypeError('A valid date is required to generate a RADMUX ticket code.');
  }

  const year = new Intl.DateTimeFormat('en-US-u-ca-persian', {
    year: 'numeric',
  }).formatToParts(date).find((part) => part.type === 'year')?.value;

  if (!year || !/^\d{4}$/.test(year)) {
    throw new Error('The runtime could not resolve a four-digit Jalali calendar year.');
  }

  return year;
}

/** Generate the established TKT-<Jalali year>-<numeric suffix> format. */
export function createTicketCode(options: CreateTicketCodeOptions): string {
  const random = options.random ?? Math.random();
  if (!Number.isFinite(random) || random < 0 || random >= 1) {
    throw new RangeError('Ticket-code random input must be in the [0, 1) interval.');
  }
  if (!Number.isSafeInteger(options.suffixMinimum) || options.suffixMinimum < 0) {
    throw new RangeError('Ticket-code suffix minimum must be a non-negative safe integer.');
  }
  if (!Number.isSafeInteger(options.suffixRange) || options.suffixRange < 1) {
    throw new RangeError('Ticket-code suffix range must be a positive safe integer.');
  }

  const suffix = Math.floor(options.suffixMinimum + random * options.suffixRange);
  return `TKT-${getJalaliCalendarYear(options.date)}-${suffix}`;
}

/** Extract a canonical ticket code from Persian or Latin customer input. */
export function extractTicketCode(rawQuery: string): string | null {
  const normalizedDigits = rawQuery.replace(/[۰-۹٠-٩]/g, (digit) => {
    const persianOffset = digit.charCodeAt(0) - 0x06f0;
    const arabicOffset = digit.charCodeAt(0) - 0x0660;
    const value = persianOffset >= 0 && persianOffset <= 9 ? persianOffset : arabicOffset;
    return String(value);
  });
  const match = normalizedDigits.match(/\bTKT[-_ ]?(\d{4})[-_ ]?(\d{3,8})\b/i);
  if (!match) return null;
  return `TKT-${match[1]}-${match[2]}`.toUpperCase();
}
