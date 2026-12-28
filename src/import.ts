import { addDays, dayKey, toUtc } from "./calendar.ts";
import type { Entry } from "./plan.ts";

export type CalendarEntry = Entry & { allDay?: { first: string; until: string } };
export type Snapshot = { events: CalendarEntry[]; skipped: number; version: string };

export function occursOn(item: CalendarEntry, day: string) {
  if (item.id.startsWith("import:") && item.allDay)
    return item.allDay.first <= day && day < item.allDay.until;
  return !!item.plannedAt && dayKey(item.plannedAt) === day;
}

function calendarDate(value: string) {
  if (!/^\d{8}$/.test(value)) throw Error();
  return addDays(value.slice(0,4)+"-"+value.slice(4,6)+"-"+value.slice(6),0);
}

// DATE end values are exclusive. Keep dates as dates, including over DST changes.
function dateSpan(fields: Map<string,string>) {
  const first = calendarDate(fields.get("DTSTART")!);
  const end = fields.get("DTEND");
  const duration = fields.get("DURATION");
  if (end !== undefined && duration !== undefined) throw Error();
  let until: string;
  if (end !== undefined) {
    if (fields.get("DTEND-header") !== "DTEND;VALUE=DATE") throw Error();
    until = calendarDate(end);
  } else {
    const match = /^P(\d+)(D|W)$/.exec(duration ?? "P1D");
    if (!match) throw Error();
    until = addDays(first,Number(match[1]) * (match[2] === "W" ? 7 : 1));
  }
  if (until <= first) throw Error();
  return {first,until};
}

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

// Expand in source calendar days so a local weekly meeting keeps its wall time.
function offsets(rule: string | undefined, first: string, remaining: number) {
  if (rule === undefined) return [0];
  const parts = new Map<string,string>();
  for (const part of rule.toUpperCase().split(";")) {
    const pair = /^(FREQ|INTERVAL|COUNT|BYDAY)=([A-Z0-9]+)$/.exec(part);
    if (!pair || parts.has(pair[1])) throw Error();
    parts.set(pair[1], pair[2]);
  }
  const freq = parts.get("FREQ");
  if (freq !== "DAILY" && freq !== "WEEKLY") throw Error();
  if (parts.has("BYDAY")) {
    const weekday = ["SU","MO","TU","WE","TH","FR","SA"][new Date(first).getUTCDay()];
    if (freq !== "WEEKLY" || parts.get("BYDAY") !== weekday) throw Error();
  }
  const count = parts.get("COUNT") ?? "";
  const interval = parts.get("INTERVAL") ?? "1";
  if (![count,interval].every(v => /^[1-9][0-9]*$/.test(v)) ||
      Number(count) > Math.min(366,remaining)) throw Error();
  const step = Number(interval) * (freq === "WEEKLY" ? 7 : 1);
  return Array.from({length:Number(count)}, (_,i)=>i*step);
}

// Local snapshots only. Never dereference links or alarms.
export function parseCalendar(text: string): Omit<Snapshot, "version"> {
  const lines = text.trim().replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  const invalid = () => Error("Choose a complete iCalendar file.");
  if (lines.shift()?.toUpperCase() !== "BEGIN:VCALENDAR" ||
      lines.pop()?.toUpperCase() !== "END:VCALENDAR") throw invalid();
  const events: CalendarEntry[] = [];
  const stack: string[] = [];
  const fields = new Map<string, string>();
  const overrides = new Set<string>();
  const series = new Map<CalendarEntry,string>();
  let exclusions: string[] = [];
  let budget = 2000;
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
        exclusions = [];
        unsupported = false;
        header = "";
      }
    } else if (key === "END") {
      if (stack.pop() !== value.toUpperCase()) throw invalid();
      if (stack.length || value.toUpperCase() !== "VEVENT") continue;
      const uid = fields.get("UID");
      if (uid && fields.has("RECURRENCE-ID")) overrides.add(uid);
      try {
        if (unsupported || fields.get("STATUS")?.toUpperCase() === "CANCELLED")
          throw Error();
        const allDay = header === "DTSTART;VALUE=DATE" ? dateSpan(fields) : undefined;
        const plannedAt = allDay ? null : start(header, fields.get("DTSTART") ?? "");
        const title = fields.get("SUMMARY")?.replace(/\\([nN,;\\])/g,
          (_, c) => /[nN]/.test(c) ? " " : c).trim().slice(0, 180) || "Busy";
        const raw = fields.get("DTSTART")!;
        const first = calendarDate(raw.slice(0,8));
        const rule = fields.get("RRULE");
        if (exclusions.length && !rule) throw Error();
        const days = offsets(rule, first, budget);
        if (rule) budget -= days.length;
        const excluded = new Set(exclusions.map(value => allDay ? calendarDate(value) : start(header,value)));
        // Commit only after validating every occurrence, even across a DST gap.
        const group: CalendarEntry[] = [];
        for (const delta of days) {
          const day = addDays(first,delta);
          const instant = !delta || allDay ? plannedAt :
            start(header,day.replaceAll("-","")+raw.slice(8));
          if (excluded.has(instant ?? day)) continue;
          group.push({
            ...(allDay ? { allDay: {first:day,until:addDays(allDay.until,delta)} } : {}),
            id: "import:" + (events.length + group.length), plannedAt:instant, title, event:true,
            dueAt:null, nextStep:null, moves:0, revision:1, done:false,
          });
        }
        if (rule && uid) for (const item of group) series.set(item,uid);
        events.push(...group);
      } catch {
        skipped++;
      }
    } else if (stack.length === 1 && stack[0] === "VEVENT") {
      if (["EXRULE","RDATE","RECURRENCE-ID"].includes(name)) unsupported = true;
      if (["UID","RRULE","RECURRENCE-ID"].includes(name)) {
        if (fields.has(name) || (name === "RRULE" && key !== name)) unsupported = true;
        fields.set(name,value);
      }
      if (name === "EXDATE") {
        if (key.replace(/^EXDATE/,"DTSTART") !== header) unsupported = true;
        exclusions.push(...value.split(","));
      }
      if (name === "DTSTART") {
        if (header) unsupported = true;
        header = key;
      }
      if (name === "DTEND" || name === "DURATION") {
        if (fields.has(name)) unsupported = true;
        fields.set(name,value);
        fields.set(name+"-header",key);
      }
      if (["DTSTART","SUMMARY","STATUS"].includes(name)) fields.set(name, value);
    }
  }
  if (stack.length) throw invalid();
  // A detached edit may follow its master. Never show the original slot as fixed.
  const ignored = new Set<string>();
  const supported = events.filter(item => {
    const uid = series.get(item);
    if (!uid || !overrides.has(uid)) return true;
    ignored.add(uid);
    return false;
  });
  if (!supported.length) throw Error("No supported events. Use all-day dates or times in UTC or Europe/Tallinn.");
  return { events:supported, skipped:skipped + ignored.size };
}
