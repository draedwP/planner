import { addDays, dayKey, toUtc } from "./calendar.ts";
import type { Entry } from "./plan.ts";

export type CalendarEntry = Entry & { allDay?: { first: string; until: string } };
export type Snapshot = { events: CalendarEntry[]; skipped: number; version: string; importedAt?: string };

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

// Outlook names zones its own way. Only zones with one clear equivalent are listed.
const zones: Record<string,string> = {
  "FLE STANDARD TIME":"Europe/Kyiv", "GMT STANDARD TIME":"Europe/London",
  "W. EUROPE STANDARD TIME":"Europe/Berlin", "ROMANCE STANDARD TIME":"Europe/Paris",
  "CENTRAL EUROPE STANDARD TIME":"Europe/Budapest", "CENTRAL EUROPEAN STANDARD TIME":"Europe/Warsaw",
  "GTB STANDARD TIME":"Europe/Bucharest", "EASTERN STANDARD TIME":"America/New_York",
  "PACIFIC STANDARD TIME":"America/Los_Angeles",
};
const formats = new Map<string,Intl.DateTimeFormat>();

// The instant for a wall time in another zone. Skipped and repeated times throw, as in toUtc.
function zoned(day: string, time: string, zone: string) {
  if (zone === "EUROPE/TALLINN") return toUtc(day,time);
  let format = formats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("sv-SE", {timeZone:zones[zone] ?? zone, dateStyle:"short", timeStyle:"short"});
    formats.set(zone,format);
  }
  const wall = Date.parse(day + "T" + time + "Z");
  const local = (ms: number) => Date.parse(format.format(ms).replace(" ","T") + "Z");
  const matches = new Set([-1,0,1].map(shift => {
    const near = wall + shift * 86400000;
    return wall - (local(near) - near);
  }).filter(ms => local(ms) === wall));
  if (matches.size !== 1) throw Error();
  return new Date([...matches][0]).toISOString();
}

function start(header: string, value: string) {
  const match = /^(\d{4})(\d\d)(\d\d)T([01]\d|2[0-3])([0-5]\d)([0-5]\d)(Z?)$/.exec(value);
  if (!match) throw Error();
  const [, y, m, d, h, min, s, utc] = match;
  const day = calendarDate(y + m + d);
  const time = h + ":" + min;
  const params = header.replace(";VALUE=DATE-TIME", "");
  if (utc && params === "DTSTART") {
    const instant = day + "T" + time + ":" + s + ".000Z";
    dayKey(instant);
    return instant;
  }
  const zone = /^DTSTART;TZID=([^;]+)$/.exec(params)?.[1];
  if (utc || !zone) throw Error();
  return zoned(day, time, zone).replace(/:00\.000Z$/, ":" + s + ".000Z");
}

type Rule = { step: number; days: number[]; lead: number; count: number | null; until?: string };
const weekdays = ["SU","MO","TU","WE","TH","FR","SA"];

function parseRule(text: string, first: string): Rule {
  const parts = new Map<string,string>();
  for (const part of text.toUpperCase().split(";")) {
    const pair = /^(FREQ|INTERVAL|COUNT|UNTIL|BYDAY|WKST)=([A-Z0-9,]+)$/.exec(part);
    if (!pair || parts.has(pair[1])) throw Error();
    parts.set(pair[1], pair[2]);
  }
  const weekly = parts.get("FREQ") === "WEEKLY";
  if (!weekly && (parts.get("FREQ") !== "DAILY" || parts.has("BYDAY"))) throw Error();
  const count = parts.get("COUNT");
  const interval = parts.get("INTERVAL") ?? "1";
  if (![count ?? "1",interval].every(v => /^[1-9]\d{0,3}$/.test(v)) || Number(count ?? 1) > 366 ||
      (count && parts.has("UNTIL"))) throw Error();
  const rule = { count: count ? Number(count) : null, until: parts.get("UNTIL") };
  if (!weekly) return { ...rule, step: Number(interval), days: [0], lead: 0 };
  // Weeks begin on WKST, which matters when a rule skips weeks and names several days.
  const begin = weekdays.indexOf(parts.get("WKST") ?? "MO");
  const place = (day: string) => {
    if (!weekdays.includes(day)) throw Error();
    return (weekdays.indexOf(day) - begin + 7) % 7;
  };
  if (begin < 0) throw Error();
  const own = weekdays[new Date(first).getUTCDay()];
  const names = parts.get("BYDAY")?.split(",") ?? [own];
  if (!names.includes(own) || new Set(names).size !== names.length) throw Error();
  return { ...rule, step: Number(interval) * 7, lead: place(own), days: names.map(place).sort((a,b) => a - b) };
}

// List the source calendar days, so a local weekly meeting keeps its wall time.
// Rules without a COUNT cover only the given window of days.
function occurrences(rule: Rule, first: string, window: { from: string; to: string }) {
  const found: string[] = [];
  const origin = addDays(first, -rule.lead);
  const gap = (Date.parse(window.from) - Date.parse(origin)) / 86400000;
  const skip = rule.count ? 0 : Math.max(0, Math.floor(gap / rule.step));
  for (let round = skip; ; round++) {
    for (const offset of rule.days) {
      const day = addDays(origin, round * rule.step + offset);
      if (day < first) continue;
      if (rule.count ? found.length === rule.count : day > window.to) return found;
      if (rule.count || day >= window.from) found.push(day);
    }
  }
}

function beforeEnd(until: string | undefined, header: string, day: string, value: string, instant: string | null) {
  if (until === undefined) return true;
  if (/^\d{8}$/.test(until)) return day <= calendarDate(until);
  if (instant === null) throw Error();
  if (until.endsWith("Z")) return Date.parse(instant) <= Date.parse(start("DTSTART", until));
  start(header, until);
  return day.replaceAll("-","") + value.slice(8) <= until;
}

// Local snapshots only. Never dereference links or alarms.
export function parseCalendar(text: string, now = Date.now()): Pick<Snapshot, "events" | "skipped"> {
  const lines = text.trim().replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  const invalid = () => Error("Choose a complete iCalendar file.");
  if (lines.shift()?.toUpperCase() !== "BEGIN:VCALENDAR" ||
      lines.pop()?.toUpperCase() !== "END:VCALENDAR") throw invalid();
  const events: CalendarEntry[] = [];
  const stack: string[] = [];
  const fields = new Map<string, string>();
  const today = dayKey(new Date(now).toISOString());
  const window = { from: addDays(today,-31), to: addDays(today,184) };
  const slot = (item: CalendarEntry) => item.plannedAt ?? item.allDay!.first;
  const replaced = new Set<string>(); // UID and original slot of every edited or cancelled occurrence.
  const unclear = new Set<string>();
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
      const edited = fields.get("RECURRENCE-ID");
      if (uid && edited !== undefined) {
        const key = fields.get("RECURRENCE-ID-header")!.replace("RECURRENCE-ID","DTSTART");
        try {
          replaced.add(uid + "\n" + (key === "DTSTART;VALUE=DATE" ? calendarDate(edited) : start(key,edited)));
          if (fields.get("STATUS")?.toUpperCase() === "CANCELLED") continue;
        } catch { unclear.add(uid); }
      }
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
        if (rule && edited !== undefined) throw Error();
        const parsed = rule ? parseRule(rule,first) : undefined;
        const days = parsed ? occurrences(parsed,first,window) : [first];
        if (rule && days.length > budget) throw Error();
        if (rule) budget -= days.length;
        const excluded = new Set(exclusions.map(value => allDay ? calendarDate(value) : start(header,value)));
        const length = allDay ? (Date.parse(allDay.until) - Date.parse(allDay.first)) / 86400000 : 0;
        // Commit only after validating every occurrence, even across a DST gap.
        const group: CalendarEntry[] = [];
        for (const day of days) {
          const instant = day === first || allDay ? plannedAt :
            start(header,day.replaceAll("-","")+raw.slice(8));
          if (!beforeEnd(parsed?.until,header,day,raw,instant)) break;
          if (excluded.has(instant ?? day)) continue;
          group.push({
            ...(allDay ? { allDay: {first:day,until:addDays(day,length)} } : {}),
            id: "import:" + (events.length + group.length), plannedAt:instant, title, event:true,
            dueAt:null, nextStep:null, moves:0, revision:1, done:false, category:"personal",
          });
        }
        if (rule && uid) for (const item of group) series.set(item,uid);
        events.push(...group);
      } catch {
        skipped++;
      }
    } else if (stack.length === 1 && stack[0] === "VEVENT") {
      if (["EXRULE","RDATE"].includes(name)) unsupported = true;
      if (["UID","RRULE","RECURRENCE-ID"].includes(name)) {
        if (fields.has(name) || (name === "RRULE" && key !== name)) unsupported = true;
        fields.set(name,value);
        fields.set(name+"-header",key);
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
  // An edited occurrence may follow its series. Never show the original slot as fixed.
  const ignored = new Set<string>();
  const supported = events.filter(item => {
    const uid = series.get(item);
    if (!uid) return true;
    if (unclear.has(uid)) ignored.add(uid);
    return !unclear.has(uid) && !replaced.has(uid + "\n" + slot(item));
  });
  if (!supported.length) throw Error("No supported events. Use all-day dates or times with a time zone.");
  return { events:supported, skipped:skipped + ignored.size };
}
