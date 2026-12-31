# Private sync prototype

Use Node 24 and a dedicated origin. Run `npm ci` and `npm run build`.
Generate a 32-byte random key once with `openssl rand -hex 32`. Keep it in a
password manager. Supply it as DAYMARK_KEY in the server process environment.
Never add the key to the repository, a URL or a Vite variable.

Run `node scripts/private.ts`. It listens on 127.0.0.1:4188 and stores one
owner's data in daymark.sqlite outside the served dist directory. Protect and
back up that file. Storage is plaintext. For other devices use an owner-only
private HTTPS reverse proxy to this loopback service. Keep it off the public
internet. Use a dedicated hostname with no other applications.

Open Private sync on each device, enter the same key and choose Sync now.
Alternatively choose Auto-sync this session on each device. After the first
successful exchange, edits queue a sync after 750 ms. A visible tab also checks
every 30 seconds, on focus and when connectivity returns. A temporary outage
keeps an active session open. Retry now checks the server before resending edits.
The last verified time records a successful exchange on this device. Later edits
can still be pending. Invalid responses, failed authorization, rate limits and
missing server history stop automatic checks. Open Private sync for details and
restart only after resolving the issue or waiting for the limit to reset. Stop auto-sync clears the key.
Reloading or closing the page also ends the session. A paired device is different: it keeps its
own sign-in, so after its first sync, auto-sync starts again whenever Daymark opens. Stop auto-sync
turns this off on that device until you start it again. Imported snapshots and timers stay local.
A concurrent edit becomes a separate Conflict item for manual review.
If the server database is replaced or restored from an older backup, devices that
hold newer tasks stop syncing and change nothing. To continue, open Private sync and
choose **Merge this device with the server**, first on the device with the latest tasks.
The latest version of each task wins and the other becomes a Conflict item to review.
Local browser data remains on the device even if the server key is rotated.
Only use trusted devices. No hosting or access policy is configured by this code.

For a synthetic test install Python Playwright with Chromium and run
`python scripts/sync-test.py` after building. The test creates a disposable
database and key. Set CHROMIUM to override the browser executable.

## Verify offline startup

After opening the production build on a trusted device, expand **Install and offline access**.
Daymark checks the active worker’s cached app files against the build manifest.
If files are missing or damaged, reconnect to your private server and select
**Repair offline files**. Repair only requests the app files from that build.
If a newer release is on the server, close all Daymark windows and reopen
online to let the new worker take over. Check again before going offline.

This check covers startup files only. It does not back up task data, verify
device notification delivery or guarantee that the browser will retain files
after storage cleanup. Run it in the installed app as well as the browser.

## Back up and restore tasks

Expand **Back up and restore** in the footer to download tasks and manual events as a
JSON file. The file is readable text, so store it privately. Restoring shows a preview
and only adds items that are missing. It never replaces, reopens or undeletes a current
item. With private sync, sync first and restore afterwards.

If the saved data on a device cannot be read, Daymark opens a recovery screen instead
of the planner. You can save a copy of the damaged data, restore a backup or start
empty and sync. The damaged data stays in browser storage under a separate name.

## Recover a check-in after a connection loss

If confirmation is uncertain, reconnect using the same browser profile or
installed app within 24 hours. Open **Private sync**, enter the owner key again
if needed and choose **Reply to a server check-in → Check saved result**.
Daymark checks the receipt, check-in period and exact updated task
before reporting success. This check never resubmits the reply. If there is no
match or the task changed, sync and inspect the task before deciding what to do.
**Discard local reply** clears the form and leaves server changes intact.

The private server keeps the last two successful receipt records in SQLite.
Each contains an opaque receipt, slot, task ID and revision. The owner-only
POST to `/api/question/status` accepts the receipt as plain text in the body.
The question reader key cannot use this endpoint. The browser keeps the pending
reply in memory only. Before submitting a confirmation it saves one opaque
receipt, a fingerprint of the expected result and the creation time locally.
Verification or discard removes the record. After 24 hours it is ignored.
If the receipt is unavailable, sync and inspect the task before retrying.

## Share morning and evening times

Sync once, then open **Check-in times · Tallinn**. Set morning and evening,
choose **Save times**, and review the times on **Share saved times** before
pressing it. This updates server questions and any enabled daily push reminders
and makes this device follow the shared schedule. Sharing never enables alerts.

On another device, sync and choose **Follow server times**. Subsequent syncs
apply changes to Today and local reminders. Saving local times stops following.
Devices keep their own times until you opt in. If two devices change the shared
times, the second save is refused. Sync again, compare both schedules and decide
which to use. After an interrupted save, sync to check what reached the server.

DAYMARK_MORNING and DAYMARK_EVENING set the initial database values only.
Restarting retains the saved times. The schedule revision is independent of task
versions. Changing the schedule does not send a ChatGPT message.

## Browser protections

The server tells browsers to load only Daymark's own files, contact only this server and
refuse to show Daymark inside another page. Keep these response headers when adding a
reverse proxy. `python scripts/headers-test.py` checks them after a build.
