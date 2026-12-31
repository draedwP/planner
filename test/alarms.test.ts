import { test } from "node:test";
import assert from "node:assert/strict";
import { deadlineCalendar } from "../src/alarms.ts";
import { parseCalendar } from "../src/import.ts";
import { save, type Entry } from "../src/plan.ts";
import { repeat } from "../src/repeat.ts";

const now = Date.parse("2027-01-12T08:00:00.000Z");
const task = (change: Partial<Entry> = {}): Entry => ({
  id: "a", title: "Essay", nextStep: null, revision: 1, plannedAt: null,
  dueAt: "2027-01-14T15:00:00.000Z", done: false, moves: 0, event: false, ...change,
});
const unfold = (text: string) => text.replaceAll("\r\n ", "").split("\r\n");
const values = (text: string, name: string) =>
  unfold(text).filter((line) => line.startsWith(name + ":")).map((line) => line.slice(name.length + 1));

test("a deadline becomes one UTC event with alarms 24 hours, 1 hour and 15 minutes before", () => {
  const alarm = (trigger: string) =>
    ["BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:" + trigger, "DESCRIPTION:Due: Essay", "END:VALARM"];
  assert.equal(deadlineCalendar([task()], now), [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Daymark//Deadline alarms//EN",
    "BEGIN:VEVENT", "UID:a@deadline.daymark", "SEQUENCE:1", "DTSTAMP:20270112T080000Z",
    "DTSTART:20270114T150000Z", "SUMMARY:Due: Essay", "CLASS:PRIVATE", "TRANSP:TRANSPARENT",
    ...alarm("-PT24H"), ...alarm("-PT1H"), ...alarm("-PT15M"),
    "END:VEVENT", "END:VCALENDAR", "",
  ].join("\r\n"));
});
test("a task's own reminder choices replace the calendar defaults", () => {
  const entry = { ...task(), remindBefore: [0, 120] };
  const result = deadlineCalendar([entry], now);
  assert.match(result, /TRIGGER:PT0M/);
  assert.match(result, /TRIGGER:-PT2H/);
  assert.doesNotMatch(result, /TRIGGER:-PT24H/);
  assert.doesNotMatch(result, /TRIGGER:-PT1H/);
  assert.doesNotMatch(result, /TRIGGER:-PT15M/);
});
test("an empty reminder choice exports no calendar alarms", () => {
  const result = deadlineCalendar([{ ...task(), remindBefore: [] }], now);
  assert.doesNotMatch(result, /BEGIN:VALARM/);
});
test("only future deadlines of unfinished tasks are exported", () => {
  const rows = [
    task({ id: "done", done: true }), task({ id: "none", dueAt: null, plannedAt: "2027-01-13T08:00:00.000Z" }),
    task({ id: "past", dueAt: "2027-01-12T07:59:00.000Z" }), task({ id: "now", dueAt: "2027-01-12T08:00:00.000Z" }),
    task({ id: "event", event: true, plannedAt: "2027-01-13T08:00:00.000Z" }),
    task({ id: "import:0", event: true, dueAt: null, plannedAt: "2027-01-13T08:00:00.000Z" }),
  ];
  assert.equal(deadlineCalendar(rows, now), "");
  assert.equal(deadlineCalendar([], now), "");
  const next = task({ id: "next", dueAt: "2027-01-12T08:00:01.000Z" });
  assert.deepEqual(values(deadlineCalendar([...rows, next], now), "UID"), ["next@deadline.daymark"]);
});
test("editing keeps the UID and raises the sequence, and occurrences stay distinct", () => {
  const [moved] = save([task()], task({ title: "Final essay", dueAt: "2027-01-20T15:00:00.000Z" }));
  const text = deadlineCalendar([moved], now);
  assert.deepEqual([values(text, "UID"), values(text, "SEQUENCE"), values(text, "DTSTART")],
    [["a@deadline.daymark"], ["2"], ["20270120T150000Z"]]);
  const series = repeat([], task({ revision: 0, plannedAt: "2027-01-14T08:00:00.000Z" }), 1, 3);
  assert.deepEqual(values(deadlineCalendar(series, now), "UID"),
    ["a@deadline.daymark", "a%3A1@deadline.daymark", "a%3A2@deadline.daymark"]);
});
test("task text cannot add lines or properties to the file", () => {
  const evil = "A\\B; C, D\r\nEND:VEVENT\nBEGIN:VALARM\rX\u0085Y\u2028Z\u0000";
  const text = deadlineCalendar([task({ id: "a\r\nX:1", title: evil })], now);
  assert.deepEqual(values(text, "SUMMARY"), ["Due: A\\\\B\\; C\\, D\\nEND:VEVENT\\nBEGIN:VALARM\\nX Y Z "]);
  assert.deepEqual(values(text, "UID"), ["a%0D%0AX%3A1@deadline.daymark"]);
  assert.equal(values(text, "BEGIN").length, 5);
  assert.doesNotMatch(text.replaceAll("\r\n", ""), /[\p{Cc}\u2028\u2029]/u);
});
test("long lines fold at 75 bytes without splitting characters", () => {
  for (const title of ["x".repeat(180), "õ".repeat(180), "日本".repeat(90), "a" + "👩‍💻".repeat(36)]) {
    const text = deadlineCalendar([task({ title })], now);
    const lines = text.split("\r\n");
    assert.ok(lines.every((line) => Buffer.byteLength(line) <= 75));
    assert.ok(lines.some((line) => Buffer.byteLength(line) >= 72));
    assert.equal(Buffer.from(text).toString(), text);
    assert.deepEqual(values(text, "SUMMARY"), ["Due: " + title]);
  }
  const broken = deadlineCalendar([task({ id: "\ud83d", title: "Cut \ud83d" })], now);
  assert.deepEqual(values(broken, "SUMMARY"), ["Due: Cut \ufffd"]);
});
test("Daymark's own importer reads the exported deadline", () => {
  const { events, skipped } = parseCalendar(deadlineCalendar([task({ title: "Read; write, rest" })], now));
  assert.deepEqual([events[0].title, events[0].plannedAt, skipped],
    ["Due: Read; write, rest", "2027-01-14T15:00:00.000Z", 0]);
});
test("the export is repeatable and leaves rows untouched", () => {
  const rows = Object.freeze([Object.freeze(task())]);
  assert.equal(deadlineCalendar(rows, now), deadlineCalendar(rows, now));
});
test("unclear deadlines, duplicate IDs and an invalid time are refused", () => {
  assert.throws(() => deadlineCalendar([task({ dueAt: "2027-01-14T15:00:00" })], now), RangeError);
  assert.throws(() => deadlineCalendar([task(), task()], now));
  assert.throws(() => deadlineCalendar([task()], NaN), RangeError);
});
