import { useState } from "react";
import { decodeBackup, mergeBackup } from "./backup.ts";
import { dayKey, timeKey } from "./calendar.ts";
import type { Entry } from "./plan.ts";

const items = (count: number) => count + (count === 1 ? " item" : " items");

// Reads a backup, shows what it would change and applies it only after a second tap.
export function BackupFile({ rows, apply }: {
  rows: Entry[]; apply: (backup: Entry[]) => Promise<boolean>;
}) {
  const [backup, stage] = useState<ReturnType<typeof decodeBackup> | null>(null);
  const [note, report] = useState("");
  const [busy, pending] = useState(false);
  const result = backup && mergeBackup(rows, backup.rows);
  return <>
    <label>Restore from a backup file
      <input type="file" aria-label="Backup file" accept=".json,application/json" disabled={busy} onChange={async e => {
        const input = e.currentTarget;
        const file = input.files?.[0];
        if (!file) return;
        stage(null);
        report("");
        try { stage(decodeBackup(await file.text())); }
        catch (error) { report(error instanceof Error ? error.message : "Cannot read this file."); }
        finally { input.value = ""; }
      }}/>
    </label>
    {backup && result && <div>
      <p role="status">Backup from {dayKey(new Date(backup.savedAt).toISOString())} {timeKey(new Date(backup.savedAt).toISOString())} Tallinn.
        {result.added ? " Adds " + items(result.added) + "." : " Nothing is missing here."}
        {result.kept > 0 && " " + items(result.kept) + " changed since then and will stay as they are now."}</p>
      <div className="actions">
        {result.added > 0 && <button disabled={busy} onClick={async () => {
          pending(true);
          try {
            const saved = await apply(backup.rows);
            if (!saved) return;
            stage(null);
            report("Restored " + items(result.added) + ".");
          } catch (error) {
            report(error instanceof Error ? error.message : "Could not restore this backup. Nothing was changed.");
          } finally { pending(false); }
        }}>Restore {items(result.added)}</button>}
        <button disabled={busy} onClick={() => stage(null)}>Cancel</button>
      </div>
    </div>}
    <p role="status">{note}</p>
  </>;
}
