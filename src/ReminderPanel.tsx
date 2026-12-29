import { useEffect, useState } from "react";
import { describe } from "./reminders/channel.ts";
import { snoozeMinutes } from "./reminders/state.ts";
import { useReminders } from "./reminders/useReminders.ts";
import type { Entry } from "./plan.ts";

type Props = {
  readAnswered: () => string | undefined;
  readRows: () => readonly Entry[];
  data: { answered?: string; morning?: string; evening?: string };
  slot: string | null;
  now: number;
  visible: boolean;
};

export function ReminderPanel({ readRows, readAnswered, data, slot, now, visible }: Props) {
  const agent = useReminders(readRows, data, readAnswered);
  const [error, warn] = useState(false);
  function run(action: Promise<unknown>) {
    warn(false);
    action.catch(() => warn(true));
  }
  const morning = data.morning ?? "08:30";
  const evening = data.evening ?? "20:30";
  useEffect(() => {
    if (agent.settings.morning !== morning || agent.settings.evening !== evening)
      run(agent.configure({ ...agent.settings, morning, evening }));
  }, [morning, evening]);
  if (!visible) return null;
  const active = agent.active.filter(a =>
    a.taskId !== null || (slot !== data.answered && slot?.toLowerCase().endsWith(a.kind))
  );
  const deadlineTasks = readRows().filter(t => !t.event && !t.done && t.dueAt);
  function deadlineSetting(id: string) {
    const leads = agent.settings.tasks[id]?.deadlineLeads;
    if (leads === undefined) return "default";
    if (leads.length === 0) return "none";
    return leads.length === 1 ? String(leads[0]) : "custom";
  }
  function setDeadlineSetting(id: string, value: string) {
    const tasks = { ...agent.settings.tasks };
    const current = { ...tasks[id] };
    if (value === "default") delete current.deadlineLeads;
    else current.deadlineLeads = value === "none" ? [] : [Number(value)];
    if (!current.muted && current.plannedLeads === undefined && current.deadlineLeads === undefined)
      delete tasks[id];
    else tasks[id] = current;
    run(agent.configure({ ...agent.settings, tasks }));
  }
  return <div id="reminder-center" tabIndex={-1} aria-label="Reminder center" role="region">
    {active.map(a => <section key={a.key} style={{marginBottom:12, overflowWrap:"anywhere"}}>
      <strong>{a.title}</strong>
      <p role="status">{describe(a, now)}</p>
      <div className="actions">
        {snoozeMinutes.map(m => <button key={m} onClick={() => run(agent.snooze(a.key, m))}>
          Snooze {m} min
        </button>)}
        <button onClick={() => run(agent.dismiss(a.key))}>Dismiss</button>
      </div>
    </section>)}
    {!agent.saved && <p role="alert">Reminder changes may be lost when you close this tab.</p>}
    {error && <p role="alert">Could not update reminders. Try again.</p>}
    <details style={{marginBottom:16}}>
      <summary>Reminders · {agent.snoozed.length} snoozed</summary>
      <p>Alerts run while Daymark is open. Missed reminders appear when you return.</p>
      <p>Daily check-ins · {morning} and {evening} Tallinn time. Changing the time won’t repeat a delivered check-in.</p>
      <h3>Task deadline reminders</h3>
      {deadlineTasks.length === 0 && <p>No open tasks with deadlines.</p>}
      {deadlineTasks.map(task => <label key={task.id}>
        {task.title}
        <select
          aria-label={`Deadline reminder for ${task.title}`}
          value={deadlineSetting(task.id)}
          onChange={event => setDeadlineSetting(task.id, event.target.value)}
        >
          <option value="default">Default · 24h, 1h, 15m before</option>
          <option value="1440">24 hours before</option>
          <option value="60">1 hour before</option>
          <option value="15">15 minutes before</option>
          <option value="0">At the deadline</option>
          <option value="none">Off</option>
        </select>
      </label>)}
      {agent.permission === "default" && <>
        <p>System notifications can show task names on the lock screen.</p>
        <button onClick={() => run(agent.enableNotifications())}>Turn on notifications</button>
      </>}
      {agent.permission === "granted" && <p>Browser notifications allowed.</p>}
      {agent.permission === "needs-install" && <p>Add Daymark to your Home Screen for system notifications.</p>}
      {["unsupported","denied"].includes(agent.permission) && <p>Only in-app alerts are available.</p>}
      {agent.snoozed.map(a => <p key={a.key}>{a.title} · Snoozed</p>)}
    </details>
  </div>;
}
