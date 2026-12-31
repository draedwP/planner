import { useState } from "react";
import { download } from "./download.ts";
import { deadlineCalendar } from "./alarms.ts";
import type { Entry } from "./plan.ts";

function upcoming(rows: Entry[], now: number) {
  return rows.filter(t => !t.event && !t.done && t.dueAt && Date.parse(t.dueAt) > now);
}

export function DeadlineExport({rows, now}: {rows: Entry[]; now: number}) {
  const [includeTitles, setTitles] = useState(false);
  const [message, report] = useState("");
  const count = upcoming(rows, now).length;

  function save() {
    const instant = Date.now();
    const tasks = upcoming(rows, instant);
    if (!tasks.length) return report("No future deadlines remain.");
    try {
      const text = deadlineCalendar(tasks.map(t => ({
        ...t, title: includeTitles ? t.title : "Daymark deadline", nextStep: null,
      })), instant);
      download("Daymark-deadlines.ics", text, "text/calendar;charset=utf-8");
      report("Open the file in your calendar and check its alert settings.");
    } catch {
      report("Could not prepare the calendar file. Check the task dates.");
    }
  }

  return <details>
    <summary>Back up deadline alerts · {count}</summary>
    {count === 0 ? <p>Add a future task deadline to export alerts.</p> : <>
      <p>Import this file into a separate calendar for reminders 24 hours, 1 hour
        and 15 minutes before deadlines, or at the times set for a task. Your calendar controls delivery.</p>
      <p>This snapshot won’t update when tasks change. Replace the old copy before importing again.</p>
      <label className="export-titles">
        <input type="checkbox" checked={includeTitles}
          onChange={e => setTitles(e.target.checked)}/>
        Include task titles in calendar alerts
      </label>
      <button onClick={save}>Download deadlines (.ics)</button>
      {message && <p role="status">{message}</p>}
    </>}
  </details>;
}
