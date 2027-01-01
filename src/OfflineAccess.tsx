import { useState } from "react";
import { verifyOffline } from "./offline.ts";

export function OfflineAccess() {
  const [busy, checking] = useState(false);
  const [status, report] = useState("");
  const [incomplete, offerRepair] = useState(false);
  async function check(repair = false) {
    if (busy) return;
    checking(true);
    report(repair ? "Repairing offline files…" : "Checking offline files…");
    try {
      const ready = await verifyOffline(repair);
      offerRepair(!ready);
      report(ready ? "Ready for offline startup." : repair ?
        "Repair failed. Reconnect and reopen Daymark to check for updates." :
        "Offline files incomplete. Connect to your private server to repair them.");
    } catch (error) {
      report(error instanceof Error && error.message === "Offline access is not supported in this browser" ?
        error.message + ". Local task storage still works while this tab is open." :
        "Offline startup unverified. Open the installed build online and check again.");
    } finally { checking(false); }
  }
  return <details onToggle={event=>{if (event.currentTarget.open) void check();}}>
    <summary>Install and offline access</summary>
    <p>On iPhone, open Daymark in Safari and use Share → Add to Home Screen.
      On Mac, use Safari’s File → Add to Dock if available.</p>
    <p>Open the app once online on each device. Offline edits stay on this device until you sync.</p>
    <p role="status">{status}</p>
    <div className="actions">
      <button disabled={busy} onClick={()=>check()}>Check offline files</button>
      {incomplete && <button disabled={busy} onClick={()=>check(true)}>Repair offline files</button>}
    </div>
  </details>;
}
