import { test } from "node:test";
import assert from "node:assert/strict";
import { occursOn, parseCalendar } from "../src/import.ts";
const event = (content: string) => "BEGIN:VEVENT\n" + content + "\nEND:VEVENT";
const parse = (...parts: string[]) =>
  parseCalendar(["BEGIN:VCALENDAR", ...parts.map(event), "END:VCALENDAR"].join("\n"));
const utc = "DTSTART:20270101T220000Z";

test("unfold titles, ignore alarms and discard private metadata", () => {
  const result = parse(utc + "\nSUMMARY:A\\, B\r\n C\nDESCRIPTION:private\nBEGIN:VALARM\nSUMMARY:alarm\nEND:VALARM");
  assert.equal(result.events[0].title, "A, BC");
  assert.equal(result.events[0].plannedAt, "2027-01-01T22:00:00.000Z");
  assert.ok(!JSON.stringify(result).includes("private"));
});
test("convert Tallinn summer times and count unsupported events", () => {
  const local = "DTSTART;TZID=Europe/Tallinn:";
  const result = parse(local+"20270601T120015", local+"20270328T033000",
    utc+"\nRRULE:FREQ=DAILY", utc+"\nSTATUS:CANCELLED",
    "DTSTART;VALUE=DATE:20270101", "DTSTART:20270229T120000Z");
  assert.equal(result.events[0].plannedAt, "2027-06-01T09:00:15.000Z");
  assert.equal(result.skipped, 4);
  assert.equal(result.events[1].allDay?.first,"2027-01-01");
});
test("empty, unsupported or truncated imports cannot replace a snapshot", () => {
  assert.throws(() => parse());
  assert.throws(() => parse("DTSTART:20270101T120000"));
  assert.throws(() => parseCalendar("BEGIN:VCALENDAR\n"+event(utc)));
});
test("quoted parameters never leak into titles or hide a Tallinn time", () => {
  const result = parse(utc + '\nSUMMARY;ALTREP="https://example.test/private":Meeting: part 2',
    'DTSTART;TZID="Europe/Tallinn":20270601T120000\nSUMMARY:Quoted');
  assert.deepEqual(result.events.map(e => [e.title, e.plannedAt]), [
    ["Meeting: part 2", "2027-01-01T22:00:00.000Z"], ["Quoted", "2027-06-01T09:00:00.000Z"],
  ]);
});

test("all-day spans keep calendar dates through a clock change and end exclusively",()=>{
  const [span,single,week] = parse(
    "DTSTART;VALUE=DATE:20270327\nDTEND;VALUE=DATE:20270330",
    "DTSTART;VALUE=DATE:20270328",
    "DTSTART;VALUE=DATE:20271030\nDURATION:P1W").events;
  assert.equal(span.plannedAt,null);
  assert.equal(occursOn(span,"2027-03-26"),false);
  for (const day of ["2027-03-27","2027-03-28","2027-03-29"]) assert.ok(occursOn(span,day));
  assert.equal(occursOn(span,"2027-03-30"),false);
  assert.equal(single.allDay?.until,"2027-03-29");
  assert.equal(week.allDay?.until,"2027-11-06");
  assert.equal(week.dueAt,null);
});

test("reject invalid, recurring and ambiguous all-day events without expanding ranges",()=>{
  const first = "DTSTART;VALUE=DATE:20270101\n";
  for (const line of ["DTEND;VALUE=DATE:20270101","DTEND;VALUE=DATE:20270229",
    "DTEND:20270102T120000Z","DURATION:PT24H","DURATION:P0D","DURATION:P999999999D",
    "DURATION:P1D\nDTEND;VALUE=DATE:20270102","RRULE:FREQ=YEARLY","STATUS:CANCELLED"]) {
    assert.equal(parse(utc,first+line).skipped,1);
  }
  assert.throws(()=>parse("DTSTART;VALUE=DATE:20270229"));
});

test("weekly snapshots preserve Tallinn time through DST and honor exclusions",()=>{
  const result = parse("DTSTART;TZID=Europe/Tallinn:20270321T120000\nRRULE:FREQ=WEEKLY;COUNT=4;BYDAY=SU\nEXDATE;TZID=Europe/Tallinn:20270404T120000,20270411T120000");
  assert.deepEqual(result.events.map(e=>e.plannedAt),["2027-03-21T10:00:00.000Z","2027-03-28T09:00:00.000Z"]);
  assert.equal(new Set(result.events.map(e=>e.id)).size,2);
});
test("daily snapshots shift whole spans and preserve UTC starts",()=>{
  const result = parse("DTSTART;VALUE=DATE:20271231\nDURATION:P2D\nRRULE:FREQ=DAILY;INTERVAL=3;COUNT=3\nEXDATE;VALUE=DATE:20280103",
    utc+"\nRRULE:COUNT=2;FREQ=DAILY");
  assert.deepEqual(result.events[1].allDay,{first:"2028-01-06",until:"2028-01-08"});
  assert.equal(result.events[3].plannedAt,"2027-01-02T22:00:00.000Z");
});
test("skip whole series on ambiguous rules, overrides and unsafe expansion",()=>{
  const series = utc+"\nRRULE:FREQ=WEEKLY;COUNT=3";
  for (const suffix of [";INTERVAL=0",";BYDAY=MO",";COUNT=2",";BYDAY=FR,SA",";UNTIL=20270102","\nEXDATE:bad","\nRRULE:FREQ=DAILY;COUNT=2"]) {
    assert.equal(parse(utc,series+suffix).events.length,1);
  }
  assert.equal(parse(utc,series+"\nUID:abc",utc+"\nUID:abc\nRECURRENCE-ID:20270101T220000Z").skipped,2);
  assert.equal(parse(utc,utc+"\nRRULE:FREQ=DAILY;COUNT=99999999").events.length,1);
  assert.equal(parse(utc,"DTSTART;TZID=Europe/Tallinn:20270327T033000\nRRULE:FREQ=DAILY;COUNT=2").events.length,1);
});
