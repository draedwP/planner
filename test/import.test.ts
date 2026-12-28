import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCalendar } from "../src/import.ts";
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
  assert.equal(result.skipped, 5);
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
