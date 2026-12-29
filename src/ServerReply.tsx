import { useState, type RefObject } from "react";
import type { Change } from "./check-in.ts";
import type { Entry } from "./plan.ts";
import { reserve, release, resultDigest, readPending, type Pending } from "./pending.ts";
import { answer } from "./daily.ts";
import { dayKey, timeKey } from "./calendar.ts";

type Preview = {change:Change; receipt:string; task:Entry; slot:string};
export function ServerReply({access, current, refresh, uncertain, remember}:{
  uncertain:Pending|null;
  remember:(value:Pending|null)=>void;
  access:RefObject<HTMLInputElement|null>;
  current:()=>Entry|undefined;
  refresh:(token:string,slot:string,saved:Entry)=>Promise<void>;
}) {
  const [reply, edit] = useState("");
  const [preview, show] = useState<Preview|null>(null);
  const [note, report] = useState("");
  const [busy, pending] = useState(false);
  function check(task:Entry) {
    if (JSON.stringify(current()) !== JSON.stringify(task))
      throw Error("Sync first and check that Today shows the same main task.");
  }
  async function verified(token:string, record:Pending, slot:string, task:Entry) {
    if (await resultDigest(record.receipt,slot,task)!==record.digest)
      return report("The saved result does not match. Sync to review the task.");
    remember(await release(record));
    edit("");
    report("Verified on the server. Check sync status below.");
    await refresh(token,slot,task);
  }
  async function recover(card:Pending) {
    const token = access.current?.value;
    if (!token) return report("Enter your private sync key first.");
    pending(true);
    try {
      if (readPending()?.created!==card.created) {
        remember(readPending());
        return report("The receipt expired or changed. Sync to review the task.");
      }
      // Never replay a mutation when only its response was lost.
      const response = await fetch("/api/question/status",{
        method:"POST", body:card.receipt, redirect:"error", cache:"no-store",
        signal:AbortSignal.timeout(8000), headers:{Authorization:"Bearer "+token},
      });
      if (response.status===409)
        return report("The task changed after confirmation. Sync to review its latest state.");
      if (response.status===404)
        return report("No matching receipt found. Sync and review the task before trying again.");
      if (!response.ok) return report("Unable to check. Verify the connection and private sync key.");
      const result = await response.json();
      await verified(token,card,result.slot,result.task);
    } catch {
      report("Could not verify the result. Reconnect and check again.");
    } finally { pending(false); }
  }
  async function send(confirm:Preview|null) {
    pending(true);
    report("");
    show(null);
    try {
      const token = access.current?.value;
      if (!token) throw Error("Enter your private sync key first.");
      let record:Pending|undefined;
      if (confirm) {
        const [expected] = answer([confirm.task],confirm.change);
        record = await reserve(confirm.receipt,confirm.slot,expected,()=>check(confirm.task));
        remember(record);
      }
      const response = await fetch("/api/question",{
        method:confirm ? "PUT" : "POST", redirect:"error", cache:"no-store",
        signal:AbortSignal.timeout(8000), headers:{Authorization:"Bearer "+token},
        body:confirm ? JSON.stringify({change:confirm.change,receipt:confirm.receipt}) : reply,
      });
      if (confirm && !response.ok && response.status>=500)
        return report("The server did not confirm the change. Check the saved result.");
      if (!response.ok && record) remember(await release(record));
      if (!response.ok) throw Error(response.status===404 ? "Question bridge unavailable." :
        "Check the reply, sync key and current check-in time. Sync before retrying.");
      const result = await response.json();
      if (!confirm) {
        check(result.task);
        answer([result.task],result.change);
        show(result);
        return;
      }
      await verified(token,record!,confirm.slot,result.task);
    } catch (e) {
      report(e instanceof Error && e.name==="Error" ? e.message : "Could not verify. Sync before retrying.");
    } finally { pending(false); }
  }
  const action = preview?.change;
  return <details className="handoff">
    <summary>Reply to a server check-in</summary>
    {uncertain && <p>Enter your private sync key to check the previous confirmation.</p>}
    {!uncertain && <p>For a question from your private server. Sync first, then paste the single reply line.</p>}
    <textarea aria-label="Server check-in reply" disabled={busy || !!uncertain} maxLength={512} value={reply}
      onChange={e=>{edit(e.target.value);show(null);report("");}}/>
    {uncertain ? <div>
      <p>Confirmation uncertain. Checking reads the saved result without sending the change again.</p>
      <button disabled={busy} onClick={()=>recover(uncertain)}>Check saved result</button>
      <button disabled={busy} onClick={async ()=>{
        pending(true);
        try {
          remember(await release(uncertain));
          edit("");
          report("Reply discarded locally. Sync to see any saved change.");
        } catch {
          report("Unable to clear the receipt. Check device storage and try again.");
        } finally { pending(false); }
      }}>Discard local reply</button>
    </div> : <button disabled={busy || !reply.trim()} onClick={()=>send(null)}>Review server reply</button>}
    {!uncertain && preview && action && <div>
      <p>{preview.slot} · {preview.task.title} · {action.kind==="complete" ? "Mark complete" :
        action.kind==="progress" ? "Keep open · "+action.nextStep :
        "Move to "+dayKey(action.plannedAt)+" "+timeKey(action.plannedAt)+" Tallinn"}</p>
      <button disabled={busy} onClick={()=>send(preview)}>Confirm server change</button>
    </div>}
    <p role="status">{note}</p>
  </details>;
}
