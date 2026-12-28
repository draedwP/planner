# Reminders

Independent modules in `src/reminders/`. Nothing here is connected to the app yet.
They only read planner rows. Their own state is in localStorage under `daymark.reminders.1`.

| File | Purpose |
|---|---|
| `schedule.ts` | Pure rules: settings, reminder times, overdue tasks, Tallinn check-in times |
| `state.ts` | Pure transitions: deliver once, recover, snooze, dismiss, change settings |
| `channel.ts` | Message text and the `Channel` interface for Web Push |
| `browser.ts` | Notification permission and the browser channel |
| `runner.ts` | Storage, cross-tab lock, timers and wake-ups |
| `useReminders.ts` | React hook |

## Behavior

- Planned tasks and events: at the start. Deadlines: 24 hours, 1 hour and 15 minutes before,
  then once when overdue. Check-ins: 08:30 and 20:30 Tallinn time. All are configurable.
- 24 hours is elapsed time, so on a clock change weekend the local time differs by an hour.
- A check-in set inside the changed hour happens once: 03:30 becomes 04:30 in spring, and
  the first 03:30 is used in autumn.
- After an absence, each task delivers its newest missed planned reminder and its newest
  missed deadline reminder, going back 7 days. Check-ins are recovered until the next
  check-in or midnight. More than three at once become one system notification.
- Reminders that passed before first use, or before a settings change, are not delivered.
- A task saved with a deadline 30 minutes away reminds at once, because the 1 hour mark has
  passed. The same happens for tasks that arrive late through sync.
- A new deadline reminder replaces an older one for that task, even if that was snoozed.
- Finishing, moving or muting a task cancels its alerts and snoozes.
- The in-app alert is always kept. A system notification is an extra.

## Connect to the app

In `src/main.tsx`, outside `App`. Leave out the snapshot events to skip imported calendars.

```tsx
import { useReminders } from "./reminders/useReminders.ts";
import { ReminderPanel } from "./ReminderPanel.tsx";

function reminderRows() {
  const { rows, snapshot } = read();
  return snapshot ? rows.concat(snapshot.events) : rows;
}
```

Inside `App`, after `data` is declared:

```tsx
const reminders = useReminders(reminderRows, data);
```

On the Today page, above the grid: `<ReminderPanel reminders={reminders} />`. A minimal panel:

```tsx
import { describe } from "./reminders/channel.ts";
import { snoozeMinutes } from "./reminders/state.ts";
import type { useReminders } from "./reminders/useReminders.ts";

export function ReminderPanel({ reminders }: { reminders: ReturnType<typeof useReminders> }) {
  const { active, permission, enableNotifications, snooze, dismiss } = reminders;
  return <section aria-label="Reminders">
    {active.map(alert => <div key={alert.key} role="status">
      <strong>{alert.title}</strong>
      <p>{describe(alert, Date.now())}</p>
      <div className="actions">
        {snoozeMinutes.map(minutes =>
          <button key={minutes} onClick={() => snooze(alert.key, minutes)}>{minutes} min</button>)}
        <button onClick={() => dismiss(alert.key)}>Dismiss</button>
      </div>
    </div>)}
    {permission === "default" && <button onClick={enableNotifications}>Turn on notifications</button>}
    {permission === "needs-install" && <p>Add Daymark to the Home Screen to get notifications.</p>}
    {permission === "denied" && <p>Notifications are blocked in the browser settings.</p>}
  </section>;
}
```

- Call `enableNotifications` directly from the tap. Safari rejects it after another `await`.
- For settings, call `configure({ ...settings, morning: "07:45" })`. Per task, use
  `tasks: { ...settings.tasks, [id]: { muted: true } }` or `plannedLeads` / `deadlineLeads`
  in minutes. It rejects with a `RangeError` if a value is invalid, so show that message.
- `overdue`, `snoozed` and `saved` are also available. Warn when `saved` is false.
- After a check-in is saved, dismiss active alerts whose `kind` is `morning` or `evening`.
- Check-in times live here. If they become adjustable, pass the same ones to `period()`.

In `scripts/worker.js`, so tapping a notification opens Daymark:

```js
self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const [tab] = await self.clients.matchAll({ type: "window" });
    return tab ? tab.focus() : self.clients.openWindow("/");
  })());
});
```

## Web Push later

Without Web Push nothing is delivered while Daymark is closed or suspended. Missed
reminders appear at the next opening. To add it:

1. On the server, call `collect(rows, state, Date.now())` on a schedule and save the returned
   state before sending. `upcoming()` gives the next times.
2. Send each `toMessages(fired, now)` result through a `Channel` whose `deliver` calls the push
   service. Payloads contain task titles, so use the standard encrypted payload.
3. In the worker's `push` event, call
   `self.registration.showNotification(message.title, { body: message.body, tag: message.tag })`.

A single reminder has the same tag in the browser and on the server, so on one device the
later copy replaces the first. Snoozes and dismissals stay in one browser until that state is
synced. Decide whether the server or the browser sends system notifications: pass
`channels: []` to `createReminders` to leave only in-app alerts in the browser.
