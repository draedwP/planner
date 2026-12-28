# Reminders

Independent modules in `src/reminders/`. The Today panel uses these modules.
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
- A passed reminder is eligible for recovery only if it falls within the tracked window.
  A task added just after first launch with 30 minutes left may first alert at 15 minutes.
- A new deadline reminder replaces an older one for that task, even if that was snoozed.
- Finishing, moving or muting a task cancels its alerts and snoozes.
- The in-app alert is always kept. A system notification is an extra.

## Integration

The panel in src/ReminderPanel.tsx reads tasks and manual events. It excludes imported
snapshots, follows local check-in times and hides already answered check-ins.
The service worker handles notification clicks. Permission is requested only on a user tap.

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

## Calendar backup

On Calendar, expand **Back up deadline alerts** and download the .ics file.
The export includes future deadlines on open tasks, even without a planned start.
Titles are hidden unless you choose to include them. Dates and times remain visible.
Treat the file as private.

Import it into a separate calendar and check its alert permissions. Delivery while
Daymark is closed depends on the calendar app. An exported file is a snapshot.
Replace the previous import after editing deadlines or completing tasks to avoid stale alerts.
