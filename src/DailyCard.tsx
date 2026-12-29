import { Handoff } from "./Handoff.tsx";
import { useState } from "react";
import type { Change } from "./check-in.ts";
import { toUtc } from "./calendar.ts";
import type { Entry } from "./plan.ts";

export function DailyCard({ task, slot, openServer, submit }: {
  openServer?: () => void; task: Entry; slot: string; submit: (change: Change) => void;
}) {
  const [action, choose] = useState("");
  const [invalid, warn] = useState(false);
  const morning = slot.endsWith("Morning");
  return <section id="daily-card" tabIndex={-1}>
    <b>{morning ? "Morning" : "Evening"} check-in</b>
    <h3>{morning ? "What’s the smallest first step?" : "How far did you get?"}</h3>
    <p style={{overflowWrap:"anywhere"}}>{task.title}</p>
    <form onSubmit={e => {
      e.preventDefault();
      const base = {id: task.id, expectedRevision: task.revision};
      const value = String(new FormData(e.currentTarget).get("value") ?? "");
      if (action === "complete") submit({...base, kind:"complete"});
      if (action === "progress") submit({...base, kind:"progress", nextStep:value});
      if (action === "move") {
        try {
          submit({...base, kind:"reschedule", plannedAt:toUtc(value.slice(0,10), value.slice(11))});
        } catch { warn(true); }
      }
    }}>
      <label>Update
        <select required value={action} onChange={e => {choose(e.target.value); warn(false);}}
          style={{display:"block",width:"100%",fontSize:16,minHeight:44}}>
          <option value="">Choose an action</option>
          <option value="progress">Keep open · next step</option>
          <option value="move">Move planned start</option>
          <option value="complete">Mark complete</option>
        </select>
      </label>
      {action === "progress" && <label>Next step<input name="value" required maxLength={300}/></label>}
      {action === "move" && <label>New start · Tallinn<input name="value" type="datetime-local" required/></label>}
      {invalid && <p role="alert">Choose a valid, unambiguous Tallinn time.</p>}
      {action && <button className="primary">Save check-in</button>}
    </form>
    {openServer && <button onClick={openServer}>Use ChatGPT across devices</button>}
    <Handoff task={task} slot={slot} submit={submit}/>
  </section>;
}
