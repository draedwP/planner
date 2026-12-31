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

## Reminders for one task

In the task editor open **Area, estimate and reminders** and choose when to be reminded, or no advance
reminders. Claude can also set other times, which the editor keeps. The choice syncs to all devices.
It counts from the deadline, or from the planned start if there is no deadline. Start reminders appear
only while Daymark is open. An overdue notice still appears after a missed deadline.

## Delivery model

Without Web Push nothing is delivered while Daymark is closed or suspended. Missed
reminders appear on return. Server push and calendar backup are optional.

## Calendar backup

On Calendar, expand **Back up deadline alerts** and download the .ics file.
The export includes future deadlines on open tasks, even without a planned start.
Alarms follow a task's own reminder times. Other tasks get 24 hours, one hour and 15 minutes.
Titles are hidden unless you choose to include them. Dates and times remain visible.
Treat the file as private.

Import it into a separate calendar and check its alert permissions. Delivery while
Daymark is closed depends on the calendar app. An exported file is a snapshot.
Replace the previous import after editing deadlines or completing tasks to avoid stale alerts.

## Optional private deadline push

The private Node server checks synced, unfinished task deadlines every 30 seconds.
It targets 24 hours, one hour and 15 minutes before each deadline, or the task's own
reminder times. It retries
transient failures for up to five minutes. It must remain running with network
access. Delivery is best effort. Local snoozes, unsynced changes and local
check-in times are independent of this schedule.

Push is off by default. For private HTTPS hosting, generate a VAPID key pair once
using the installed web-push CLI. Store the key pair outside the repository and
supply DAYMARK_PUSH_PUBLIC, DAYMARK_PUSH_PRIVATE and DAYMARK_PUSH_CONTACT
(a mailto URI) in the server environment. Protect the SQLite file and backups,
which include device subscription information. Keep the same keys across restarts.

On a trusted device open Private sync, enter the sync key and expand Deadline
alerts while closed. Check the setup and enable alerts on that device. The
server sends a generic message tag without the task title. Local browser
notifications can still show titles. Disable push separately on each device
before retiring it. Stopping automatic sync does not unregister push.

The [free cloud version](cloud.md) uses the same rules, checks once a minute and creates its own
push keys, so the DAYMARK_PUSH settings are not needed there.

### Morning and evening push

After checking push setup, select **Include daily check-ins** before enabling
deadline push. To keep only deadlines, clear the checkbox and enable again.
Existing subscriptions remain deadline-only until you opt in.

The displayed times follow the shared schedule in the private database. The
initial defaults are 08:30 and 20:30 Tallinn time. A generic reminder can be
sent during the next five minutes if a synced task is eligible and the server
has no confirmed answer for that period. Open tabs skip locally answered check-ins
and periods without a main task. Local and push notifications share a tag
for each Tallinn date and period so supporting browsers can replace a
visible duplicate. A dismissed notification may still reappear if the
other channel arrives later. Snoozes use separate tags. This opens Daymark
and does not automatically start a ChatGPT conversation.

Changing a time after a check-in has fired does not schedule another automatic
alert for that same Tallinn morning or evening. Local tabs share delivery history
within one browser profile. The server tracks each push subscription separately
and checks for schedule changes between sends. This cannot recall a message
already sent to a push service. A transient failure remains retryable within
the current five-minute window. An explicit snooze can still alert again.

### Opening a reminder

The server rechecks synced tasks after each network send. Completing a task
or changing its deadline stops further sends for the old deadline. Moving only
the work block keeps the original deadline alert. Queued pushes expire within
the remaining five-minute delivery window. Changes still offline on another
device cannot affect the server yet.

Tapping a notification brings Today into view. A tagged daily alert focuses
its matching check-in. If the period has passed or the check-in has closed,
Daymark shows a notice instead of focusing a different question. Deadline and overdue alerts show the matching
open occurrence when the app receives its tag and the deadline still matches.
A stale tag shows a notice. When the app is closed, the worker opens Today
and retries the handoff for up to five seconds while the page starts. The
page acknowledges a tap once and ignores repeat deliveries of the same tap.
A newer tap supersedes outstanding retries. If no tag arrives, Today keeps the
general destination from the launch link. No task details are saved for retry.
Other alerts open the reminder center. An open task editor stays intact until saved or closed. A new window
uses a fixed destination fragment with no task identifiers or titles.

Run scripts/notification-click-test.py after building to exercise simulated
service worker clicks and offline launches at phone and desktop widths.
