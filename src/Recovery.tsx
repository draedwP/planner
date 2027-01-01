import { useState } from "react";
import { BackupFile } from "./BackupFile.tsx";
import { mergeBackup } from "./backup.ts";
import { download } from "./download.ts";
import type { Entry } from "./plan.ts";
import { withLock } from "./lock.ts";

// Shown instead of the planner when its saved data cannot be read. Never discards the original.
export function Recovery({ storageKey, raw }: { storageKey: string; raw: string | null }) {
  const [copied, copy] = useState(false);
  const [error, warn] = useState("");
  async function start(rows: Entry[]) {
    warn("");
    try {
      await withLock(storageKey, () => {
        const current = localStorage.getItem(storageKey);
        if (current === raw && raw !== null) {
          try { localStorage.setItem(storageKey + ".damaged." + Date.now(), raw); }
          catch { if (!copied) throw Error("Save a copy of the damaged data first. Storage is full."); }
          localStorage.setItem(storageKey, JSON.stringify({ rows, timer: null }));
        } // Otherwise another tab has already recovered it.
      });
      location.reload();
      return true;
    } catch (e) {
      warn(e instanceof Error && e.name === "Error" ? e.message : "Could not save on this device. Nothing was changed.");
      return false;
    }
  }
  if (raw === null) return <main>
    <h1>Daymark can’t save here</h1>
    <p>This browser is blocking storage for Daymark. Allow site data for this address, then reload.</p>
    <button className="primary" onClick={() => location.reload()}>Reload</button>
  </main>;
  return <main>
    <h1>Your saved tasks can’t be read</h1>
    <p>The data on this device is damaged. Nothing has been deleted, and Daymark keeps the damaged copy whatever you choose.</p>
    {error && <p role="alert">{error}</p>}
    <section>
      <button onClick={() => {
        download("Daymark-damaged.txt", raw, "text/plain;charset=utf-8");
        copy(true);
      }}>Save a copy of the damaged data</button>
      <BackupFile rows={[]} apply={rows => start(mergeBackup([], rows).rows)}/>
      <p>If you use private sync, start empty and then sync to get your tasks back.</p>
      <button onClick={() => start([])}>Start with an empty planner</button>
    </section>
  </main>;
}
