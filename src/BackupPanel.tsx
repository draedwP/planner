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
  async function save() {
    try {
      const now = new Date().toISOString();
      download("Daymark-backup-" + dayKey(now) + ".json", encodeBackup(rows, now), "application/json");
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
    <p>A backup holds your tasks and manual events as readable text. Store the file somewhere private.
      Imported calendars, reminders and check-in times are not included.</p>
    <button onClick={save}>Download backup (.json)</button>
    <p role="status">{note}</p>
    <p>If you use private sync, sync before restoring. Restoring only adds what is missing.</p>
    <BackupFile rows={rows} apply={apply}/>
  </details>;
}
