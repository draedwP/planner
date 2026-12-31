import type { Entry } from "./plan.ts";
import { defaults } from "./reminders/schedule.ts";
import { checked } from "./sync.ts";

// An iCalendar file whose alarms the calendar app shows even when Daymark is closed or offline.
// Hours, not days, so a clock change cannot shift them.
const trigger = (minutes: number) => !minutes ? "PT0M" : minutes % 60 ? "-PT" + minutes + "M" : "-PT" + minutes / 60 + "H";

const wellFormed = (text: string) => text.replace(/\p{Surrogate}/gu, "\uFFFD"); // Unpaired halves only.

function escape(text: string) {
  return wellFormed(text)
    .replace(/[\\;,]/g, "\\$&")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/[\p{Cc}\u2028\u2029]/gu, " ");
}

function utc(ms: number) {
  return new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, "");
}

// A line may hold 75 bytes, including the space that starts a continuation.
function fold(line: string) {
  const encoder = new TextEncoder();
  let result = "";
  let size = 0;
  for (const char of line) { // Whole code points, so a character is never split.
    const bytes = encoder.encode(char).length;
    if (size + bytes > 75) {
      result += "\r\n ";
      size = 1;
    }
    result += char;
    size += bytes;
  }
  return result + "\r\n";
}

// Returns "" when there is nothing to export, because a calendar without events is invalid.
// Throws if an exported task has a duplicate ID or an unclear deadline.
export function deadlineCalendar(rows: readonly Entry[], now: number): string {
  const stamp = utc(now);
  const tasks = checked(rows.filter((t) => !t.done && !t.event && t.dueAt))
    .filter((t) => Date.parse(t.dueAt!) > now);
  if (!tasks.length) return "";
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Daymark//Deadline alarms//EN"];
  for (const task of tasks) {
    const text = escape("Due: " + task.title);
    lines.push(
      "BEGIN:VEVENT",
      // The UID follows the task, so importing a newer file updates a moved or renamed deadline.
      "UID:" + encodeURIComponent(wellFormed(task.id)) + "@deadline.daymark",
      "SEQUENCE:" + Math.min(task.revision, 2147483647),
      "DTSTAMP:" + stamp,
      "DTSTART:" + utc(Date.parse(task.dueAt!)),
      "SUMMARY:" + text,
      "CLASS:PRIVATE",
      "TRANSP:TRANSPARENT",
      ...(task.remindBefore ?? defaults.deadlineLeads).flatMap((minutes) => [
        "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:" + trigger(minutes), "DESCRIPTION:" + text, "END:VALARM",
      ]),
      "END:VEVENT",
    );
  }
  return [...lines, "END:VCALENDAR"].map(fold).join("");
}
