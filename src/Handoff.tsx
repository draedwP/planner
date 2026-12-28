import { useState } from "react";
import { dayKey, timeKey } from "./calendar.ts";
import type { Change, Task } from "./check-in.ts";
import { proposal, question } from "./handoff.ts";

export function Handoff({task, slot, submit}: {
  task: Task; slot: string; submit: (change: Change) => void;
}) {
  const [token] = useState(() => {
    const key = "daymark.handoff";
    const target = JSON.stringify([slot,task.id,task.revision]);
    const fresh = crypto.randomUUID();
    try {
      const previous = JSON.parse(sessionStorage.getItem(key) || "null");
      if (previous?.target === target) return String(previous.token);
      sessionStorage.setItem(key,JSON.stringify({target,token:fresh}));
    } catch { /* The current card still works without session storage. */ }
    return fresh;
  });
  const [note, setNote] = useState("");
  const [preview, show] = useState<Change | null>(null);
  const [reply, setReply] = useState("");
  const prompt = question(slot, token);
  return <details className="handoff">
    <summary>Check in with ChatGPT</summary>
    <p>Copy this question into ChatGPT. It omits your task details. Keep this tab open and paste the reply below.</p>
    <textarea aria-label="Question for ChatGPT" readOnly value={prompt} rows={4}/>
    <button type="button" onClick={async () => {
      try { await navigator.clipboard.writeText(prompt); setNote("Question copied."); }
      catch { setNote("Select the question and copy it manually."); }
    }}>Copy question</button>
    <textarea aria-label="ChatGPT reply" placeholder="Paste reply" maxLength={512}
      value={reply} onChange={e => {setReply(e.target.value);show(null);setNote("");}}/>
    <button type="button" disabled={!reply.trim()} onClick={()=>{
      try { show(proposal(reply,token,task)); setNote(""); }
      catch (err) { setNote(err instanceof Error ? err.message : "Check the reply."); }
    }}>Review reply</button>
    <p role="status">{note}</p>
    {preview && <div>
      <p>{task.title} · {preview.kind === "complete" ? "Mark complete" :
        preview.kind === "progress" ? "Keep open · " + preview.nextStep :
        "Move to " + dayKey(preview.plannedAt) + " " + timeKey(preview.plannedAt) + " Tallinn"}</p>
      <button className="primary" onClick={()=>submit(preview)}>Confirm change</button>
    </div>}
  </details>;
}
