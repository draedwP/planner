// Days are Europe/Tallinn calendar dates (YYYY-MM-DD) and instants are UTC ISO strings.
// The machine's own timezone is never used.
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

// Every UTC offset Tallinn has used, in minutes. Today it is 120 in winter and 180 in summer.
const OFFSETS = [60, 99, 120, 180];

const tallinn = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Tallinn', calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});

function parseInstant(iso: string): number {
  const ms = /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(iso) ? Date.parse(iso) : NaN;
  // Comparing the round trip rejects dates that would roll over, such as 29 February 2027.
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 19) !== iso.slice(0, 19)) {
    throw new RangeError('Expected a UTC ISO instant');
  }
  return ms;
}

// A calendar day is represented as its UTC midnight, so day arithmetic never meets a clock change.
function parseDay(day: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new RangeError('Expected a YYYY-MM-DD date');
  return parseInstant(`${day}T00:00:00Z`);
}

// Calendar asks for the same instants on every redraw, and formatting them is slow.
const known = new Map<number, Readonly<{ day: string; time: string }>>();

function localParts(ms: number): Readonly<{ day: string; time: string }> {
  const cached = known.get(ms);
  if (cached) return cached;
  const parts = tallinn.formatToParts(ms);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value ?? '';
  const result = {
    day: `${get('year').padStart(4, '0')}-${get('month')}-${get('day')}`,
    time: `${get('hour')}:${get('minute')}`,
  };
  if (known.size >= 10_000) known.clear();
  known.set(ms, result);
  return result;
}

export function dayKey(iso: string): string {
  return localParts(parseInstant(iso)).day;
}

export function timeKey(iso: string): string {
  return localParts(parseInstant(iso)).time;
}

export function addDays(day: string, delta: number): string {
  if (!Number.isSafeInteger(delta)) throw new RangeError('Expected a whole number of days');
  const result = new Date(parseDay(day) + delta * DAY_MS).toISOString().slice(0, 10);
  parseDay(result); // Reject results outside years 0001 to 9999.
  return result;
}

export function weekDays(day: string): string[] {
  const daysSinceMonday = (new Date(parseDay(day)).getUTCDay() + 6) % 7;
  return Array.from({ length: 7 }, (_, index) => addDays(day, index - daysSinceMonday));
}

export function toUtc(day: string, time: string): string {
  parseDay(day);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new RangeError('Expected an HH:mm time');
  const wallClock = parseInstant(`${day}T${time}:00Z`);
  const matches = OFFSETS.map(offset => wallClock - offset * MINUTE_MS).filter(ms => {
    const local = localParts(ms);
    return local.day === day && local.time === time;
  });
  const [match] = matches;
  if (match === undefined) throw new RangeError('Local time is skipped by a clock change');
  if (matches.length > 1) throw new RangeError('Local time occurs twice because of a clock change');
  if (new Date(match).getUTCFullYear() < 1) throw new RangeError("UTC year outside supported range");
  return new Date(match).toISOString();
}
