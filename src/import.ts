import { dayKey, toUtc } from "./calendar.ts";
import type { Entry } from "./plan.ts";

export type Snapshot = { events: Entry[]; skipped: number; version: string };

function start(header: string, value: string) {
  const match = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(Z?)$/.exec(value);
  if (!match) throw Error();
  const [, y, m, d, h, min, s, utc] = match;
  const day = [y, m, d].join("-");
  const time = h + ":" + min;
  const params = header.replace(";VALUE=DATE-TIME", "");
  if (utc && params === "DTSTART") {
    const instant = day + "T" + time + ":" + s + ".000Z";
    dayKey(instant);
    return instant;
  }
  if (utc || params !== "DTSTART;TZID=EUROPE/TALLINN" || Number(s) > 59)
    throw Error();
  return toUtc(day, time).replace(/:00\.000Z$/, ":" + s + ".000Z");
}

// Local, single-instance timed events only. Never dereference links or alarms.
export function parseCalendar(text: string): Omit<Snapshot, "version"> {
  const lines = text.trim().replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  const invalid = () => Error("Choose a complete iCalendar file.");
  if (lines.shift()?.toUpperCase() !== "BEGIN:VCALENDAR" ||
      lines.pop()?.toUpperCase() !== "END:VCALENDAR") throw invalid();
  const events: Entry[] = [];
  const stack: string[] = [];
  const fields = new Map<string, string>();
  let skipped = 0;
  let unsupported = false;
  let header = "";
  for (const line of lines) {
    // Quoted parameters, such as an ALTREP link, can contain colons.
    const match = /^((?:"[^"]*"|[^":])+):(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1].replaceAll('"', "").toUpperCase();
    const name = key.split(";")[0];
    const value = match[2];
    if (key === "BEGIN") {
      stack.push(value.toUpperCase());
      if (stack.length === 1) {
        fields.clear();
        unsupported = false;
        header = "";
      }
    } else if (key === "END") {
      if (stack.pop() !== value.toUpperCase()) throw invalid();
      if (stack.length || value.toUpperCase() !== "VEVENT") continue;
      try {
        if (unsupported || fields.get("STATUS")?.toUpperCase() === "CANCELLED")
          throw Error();
        const plannedAt = start(header, fields.get("DTSTART") ?? "");
        const title = fields.get("SUMMARY")?.replace(/\\([nN,;\\])/g,
          (_, c) => /[nN]/.test(c) ? " " : c).trim().slice(0, 180) || "Busy";
        events.push({
          id: "import:" + events.length, plannedAt, title, event: true,
          dueAt: null, nextStep: null, moves: 0, revision: 1, done: false,
        });
      } catch {
        skipped++;
      }
    } else if (stack.length === 1 && stack[0] === "VEVENT") {
      if (["RRULE","EXRULE","RDATE","RECURRENCE-ID","EXDATE"].includes(name))
        unsupported = true;
      if (name === "DTSTART") {
        if (header) unsupported = true;
        header = key;
      }
      if (["DTSTART","SUMMARY","STATUS"].includes(name)) fields.set(name, value);
    }
  }
  if (stack.length) throw invalid();
  if (!events.length) throw Error("No supported events. Use one-time UTC or Europe/Tallinn timed events.");
  return { events, skipped };
}
