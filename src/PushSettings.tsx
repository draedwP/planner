import { useState, type RefObject } from "react";
import { pushError } from "./push-error.ts";
import { timeoutSignal } from "./timeout.ts";

export function PushSettings({access}: {access:RefObject<HTMLInputElement | null>}) {
  const [checkIns, include] = useState(false);
  const [times, schedule] = useState("");
  const [key, prepare] = useState("");
  const [status, report] = useState("");
  const [busy, setBusy] = useState(false);
  async function request(method:string, sub?:PushSubscription) {
    const token = access.current?.value;
    if (!token) throw Error("Enter your private sync key first.");
    const result = await fetch("/api/push", {
      method, body:sub ? JSON.stringify({endpoint:sub.endpoint,keys:sub.toJSON().keys,checkIns}) : undefined,
      headers:{ Authorization:"Bearer " + token, "Content-Type":"application/json" },
      redirect:"error", cache:"no-store", signal:timeoutSignal(8000)
    });
    if (!result.ok) throw Error(pushError(result.status));
    return result;
  }
  async function action(mode:"check"|"enable"|"disable") {
    setBusy(true);
    try {
      if (mode==="check") {
        const {publicKey,times} = await (await request("GET")).json();
        schedule(times ? times.morning+" and "+times.evening : "");
        prepare(publicKey);
        report("Server ready. Choose whether to receive deadline alerts.");
        return;
      }
      if (mode==="enable" && await Notification.requestPermission()!=="granted")
        throw Error("Notification permission is required.");
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg?.active) throw Error("Reload after installation and try again.");
      const sub = await reg.pushManager.getSubscription();
      if (mode==="disable") {
        if (sub) {
          await request("DELETE",sub);
          const removed = await sub.unsubscribe().catch(() => false);
          if (!removed && await reg.pushManager.getSubscription()) {
            report("Server alerts stopped. Retry to remove the browser subscription.");
            return;
          }
        }
        prepare(""); include(false);
        report("Server deadline alerts disabled here.");
      } else {
        if (sub) {
          const bytes = sub.options.applicationServerKey;
          const current = bytes && btoa(String.fromCharCode(...new Uint8Array(bytes)))
            .replaceAll("+","-").replaceAll("/","_").replace(/=+$/, "");
          if (current !== key) {
            prepare(""); include(false);
            throw Error("Server key changed. Disable deadline push, then set it up again.");
          }
        }
        const subscription = sub ?? await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
        await request("PUT",subscription);
        report(checkIns ? "Registered for deadlines and daily check-ins." :
          "Registered for synced deadline alerts on this device.");
      }
    } catch (e) { report(e instanceof Error ? e.message : "Could not change notifications."); }
    finally { setBusy(false); }
  }
  return <details>
    <summary>Deadline alerts while closed</summary>
    <p>For synced tasks. Enabling replaces the previous selection on this device. Alerts can arrive even after auto-sync stops.
      Local snoozes don’t change server alerts. Task titles are omitted from server alerts.</p>
    {"PushManager" in window && "Notification" in window && "serviceWorker" in navigator ?
      <div className="actions">
        {key && times && <label className="export-titles"><input type="checkbox" checked={checkIns} disabled={busy}
          onChange={e=>include(e.target.checked)}/> Include daily check-ins at {times} Tallinn time</label>}
        {key ? <button disabled={busy} onClick={()=>action("enable")}>Enable deadline push</button> :
          <button disabled={busy} onClick={()=>action("check")}>Check push setup</button>}
        <button disabled={busy} onClick={()=>action("disable")}>Disable deadline push</button>
      </div> : <p>Push unavailable here. On iPhone, try opening from the Home Screen.</p>}
    <p role="status">{status}</p>
  </details>;
}
