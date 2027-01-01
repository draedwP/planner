import { question } from "./handoff.ts";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { Change } from "./check-in.ts";
import type { Entry } from "./plan.ts";
import { reserve, release, resultDigest, readPending, type Pending } from "./pending.ts";
import { answer } from "./daily.ts";
import { dayKey, timeKey } from "./calendar.ts";
import { timeoutSignal } from "./timeout.ts";
import { questionException } from "./question-error.ts";

type Preview = {change:Change; receipt:string; task:Entry; slot:string};
export function ServerReply({online,syncing,sync,panel,slot,main,access, current, refresh, uncertain, remember}:{
  online:boolean;
  syncing:boolean;
  sync:(token:string)=>Promise<void>;
  panel:RefObject<HTMLDetailsElement|null>;
  slot:string|null;
  main?:Entry;
  uncertain:Pending|null;
  remember:(value:Pending|null)=>void;
  access:RefObject<HTMLInputElement|null>;
  current:(expectedSlot:string)=>Entry|undefined;
  refresh:(token:string,slot:string,saved:Entry)=>Promise<void>;
}) {
  const [reply, edit] = useState("");
  const [preview, show] = useState<Preview|null>(null);
  const [note, report] = useState("");
  const [busy, pending] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [stale, setStale] = useState(false);
  // A read started before disconnection must never restore an old preview.
  // Keep writes and their recovery receipts independent of this generation.
  const generation = useRef(0);
  useEffect(()=>{
    if (online) return;
    generation.current++;
    setPrompt("");
    show(null);
  },[online]);
  useEffect(()=>{
    generation.current++;
    setStale(false);
    if (reply && !uncertain) {
      edit("");
      report("The task or check-in period changed. The previous reply was cleared.");
    }
    setPrompt("");
    show(null);
  },[slot,main?.id,main?.revision]);
  function changed() {
    setPrompt("");
    show(null);
    setStale(true);
    report("");
  }
  async function loadQuestion() {
    const started = generation.current;
    const key = access.current?.value;
    if (!key) return report("Enter your private sync key first.");
    pending(true);
    setPrompt("");
    report("");
    try {
      const response = await fetch("/api/question/current",{
        redirect:"error", cache:"no-store", signal:timeoutSignal(8000),
        headers:{Authorization:"Bearer "+key},
      });
      if (started!==generation.current) return;
      if (response.status===204) return changed();
      if (response.status===404) return report("Question bridge unavailable. Use the local check-in on Today.");
      if (!response.ok) return report("Check your private sync key and try again.");
      const card = await response.json();
      if (started!==generation.current) return;
      if (access.current?.value!==key || !slot || card.slot!==slot ||
          !card.task || JSON.stringify(current(slot))!==JSON.stringify(card.task) ||
          typeof card.token!=="string" || !/^[a-f0-9]{32}$/.test(card.token))
        return report("Sync first and check the main task and check-in times on Today.");
      setStale(false);
      setPrompt(question(slot,card.token));
    } catch (error) {
      report(questionException(error, "Could not load the question. Reconnect and try again."));
    } finally { pending(false); }
  }
  function check(task:Entry, expectedSlot:string) {
    if (!task || JSON.stringify(current(expectedSlot)) !== JSON.stringify(task))
      throw Error("Sync first and check that Today shows the same task and check-in period.");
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
        signal:timeoutSignal(8000), headers:{Authorization:"Bearer "+token},
      });
      if (response.status===409)
        return report("The task changed after confirmation. Sync to review its latest state.");
      if (response.status===404)
        return report("No matching receipt found. Sync and review the task before trying again.");
      if (!response.ok) return report("Unable to check. Verify the connection and private sync key.");
      const result = await response.json();
      await verified(token,card,result.slot,result.task);
    } catch (error) {
      report(questionException(error, "Could not verify the result. Reconnect and check again."));
    } finally { pending(false); }
  }
  async function send(confirm:Preview|null) {
    const started = generation.current;
    pending(true);
    report("");
    show(null);
    try {
      const token = access.current?.value;
      if (!token) throw Error("Enter your private sync key first.");
      let record:Pending|undefined;
      if (confirm) {
        const [expected] = answer([confirm.task],confirm.change);
        record = await reserve(confirm.receipt,confirm.slot,expected,()=>check(confirm.task,confirm.slot));
        setPrompt("");
        remember(record);
      }
      const response = await fetch("/api/question",{
        method:confirm ? "PUT" : "POST", redirect:"error", cache:"no-store",
        signal:timeoutSignal(8000), headers:{Authorization:"Bearer "+token},
        body:confirm ? JSON.stringify({change:confirm.change,receipt:confirm.receipt}) : reply,
      });
      if (confirm && !response.ok && response.status>=500)
        return report("The server did not confirm the change. Check the saved result.");
      if (!response.ok && record) remember(await release(record));
      if (!confirm && started!==generation.current) return;
      if (response.status===409) return changed();
      if (!response.ok) throw Error(response.status===404 ? "Question bridge unavailable." :
        "Check the reply, sync key and current check-in time. Sync before retrying.");
      const result = await response.json();
      if (!confirm) {
        if (started!==generation.current) return;
        check(result.task,result.slot);
        answer([result.task],result.change);
        setStale(false);
        show(result);
        return;
      }
      await verified(token,record!,confirm.slot,result.task);
    } catch (e) {
      report(questionException(e, "Could not verify. Sync before retrying."));
    } finally { pending(false); }
  }
  const action = preview?.change;
  return <details ref={panel} className="handoff">
    <summary>Reply to a server check-in</summary>
    {!online && <p role="status">Offline. Reconnect to review your reply or check a saved result. Your reply will not be sent automatically.</p>}
    {stale && !uncertain && <div>
      <p role="status">This server check-in has changed or closed. Sync tasks and review the current plan before trying again.</p>
      <button disabled={busy || syncing || !online} onClick={async ()=>{
        const token = access.current?.value;
        if (!token) return report("Enter your private sync key first.");
        await sync(token);
      }}>Sync and review Today</button>
    </div>}
    {uncertain && <p>Enter your private sync key to check the previous confirmation.</p>}
    {!uncertain && <>
      <p>Sync first. Load a question or paste a server reply from another device.</p>
      <button disabled={busy || !online || !!reply.trim()} onClick={loadQuestion}>Load server question</button>
      {prompt && <>
        <p>Copy only this question into ChatGPT. It omits task details. Paste the single reply line on either synced device.</p>
        <textarea readOnly aria-label="Server question for ChatGPT" value={prompt} rows={4}/>
        <button onClick={async ()=>{
          try { await navigator.clipboard.writeText(prompt); report("Question copied."); }
          catch { report("Select the question and copy it manually."); }
        }}>Copy server question</button>
        <a className="chat-link" href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">Open ChatGPT</a>
      </>}
    </>}
    <textarea aria-label="Server check-in reply" disabled={busy || !!uncertain} maxLength={512} value={reply}
      onChange={e=>{edit(e.target.value);setStale(false);show(null);report("");}}/>
    {uncertain ? <div>
      <p>Confirmation uncertain. Checking reads the saved result without sending the change again.</p>
      <button disabled={busy || !online} onClick={()=>recover(uncertain)}>Check saved result</button>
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
    </div> : <button disabled={busy || !online || !reply.trim()} onClick={()=>send(null)}>Review server reply</button>}
    {online && !uncertain && preview && action && <div>
      <p>{preview.slot} · {preview.task.title} · {action.kind==="complete" ? "Mark complete" :
        action.kind==="progress" ? "Keep open · "+action.nextStep :
        "Move to "+dayKey(action.plannedAt)+" "+timeKey(action.plannedAt)+" Tallinn"}</p>
      <button disabled={busy} onClick={()=>send(preview)}>Confirm server change</button>
    </div>}
    <p role="status">{note}</p>
  </details>;
}
