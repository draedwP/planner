import { useState } from "react";
import { BackupFile } from "./BackupFile.tsx";
import { encodeBackup } from "./backup.ts";
import { dayKey } from "./calendar.ts";
import { download } from "./download.ts";
import type { Entry } from "./plan.ts";

export function BackupPanel({ rows, apply }: {
  rows: Entry[]; apply: (backup: Entry[]) => Promise<boolean>;
}) {
  const [note, report] = useState("");
  const [includeEvents, setIncludeEvents] = useState(false);
  async function save() {
    try {
      const now = new Date().toISOString();
      const selected = includeEvents ? rows : rows.filter(row => !row.event);
      download("Daymark-backup-" + dayKey(now) + ".json", encodeBackup(selected, now), "application/json");
    } catch {
      return report("Could not prepare the backup. Your tasks are unchanged.");
    }
    // Browsers may otherwise clear a site's data when space runs low.
    const kept = await navigator.storage?.persist?.().catch(() => false);
    report("Check that the file was saved. " + (kept ? "This browser also agreed to keep Daymark’s data." :
      "This browser may still clear Daymark’s data if space runs low, so repeat this regularly."));
  }
  return <details>
    <summary>Back up and restore</summary>
    <p>A backup holds selected local records as readable text. Store the file somewhere private.
      Imported calendars, reminders and check-in times are not included.</p>
    <label className="export-titles">
      <input type="checkbox" checked={includeEvents} onChange={event => setIncludeEvents(event.target.checked)} />
      Include manual calendar events ({rows.filter(row => row.event).length})
    </label>
    <p><small>{includeEvents ? "Tasks and manual events will be included." : "Only tasks will be included; manual events stay out of this backup."}</small></p>
    <button onClick={save}>Download backup (.json)</button>
    <p role="status">{note}</p>
    <p>If you use private sync, sync before restoring. Restoring only adds what is missing.</p>
    <BackupFile rows={rows} apply={apply}/>
  </details>;
}
