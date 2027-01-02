# Daymark

A private, single-user planner for two Macs and a phone. Help the user pick one action, start it and finish the day without losing deadlines.

## Run locally

Use Node.js 24. Run `npm ci`, `npm test`, then `npm run build`.
For local development run `npm run dev` and open the localhost URL printed by Vite.
For offline startup and optional private sync follow [the server guide](docs/private-sync.md).

A title is enough to create a task. Choose a calendar category (**Work**, **University** or **Personal**) and expand **Area and estimate** to add a short label and an estimated number of minutes. Calendar can show all categories together or filter one category; old entries without a category remain Personal. Each recurring occurrence can be edited separately. Estimates leave focus timers and deadlines unchanged.

Open a task or event and choose **Delete** to remove it. For a repeating task you can also delete all later open occurrences. **Undo** stays available until you dismiss it, delete something else or close the page. A deletion syncs as an empty row without the title. If another device edited the item in the meantime, the edited version stays.

Today recommends up to three tasks. Calendar accepts read-only snapshots of timed starts and all-day events. Multi-day events appear on each covered date, excluding the iCalendar end date. Imported events stay on the device. Refresh by importing a new file. Daily and weekly series support INTERVAL, COUNT (1–366), UNTIL, WKST, EXDATE and several weekdays, as exported by Google, Apple and Outlook calendars. Series without a COUNT cover the last month and the next six months, so import a new file now and then. Moved or cancelled occurrences replace only their own slot. Times may use UTC, any IANA time zone or a common Outlook zone name. The importer allows 2,000 repeat dates per file before exclusions. Monthly and yearly rules, extra dates (RDATE) and series with an ambiguous or skipped time are not supported and are counted as skipped. Check the preview before replacing the local snapshot.
Reminders run while the app is open. Check-ins use a manual ChatGPT copy and paste step.

For a new Mac, Mac mini or phone, use the one-time pairing flow in Private sync
instead of sharing the master key. See [device pairing and privacy](docs/device-pairing.md).
Choose **Check in with ChatGPT**, copy the question and open ChatGPT. The link sends no task or reply content. Return to the same Daymark browser profile or installed app to review and confirm the reply. The current question token survives closing the tab when local storage is available. The reply and preview are not retained. If the task or check-in period changes, start again.

ChatGPT scheduling is separate. See [optional deadline push](docs/reminders.md) for closed-app alerts.

To add and change tasks from a Claude conversation, follow [the chat guide](docs/chat.md). It is off unless you start it.

To use Daymark without keeping a computer on, follow [the free cloud setup](docs/cloud.md).

## How to collaborate

One developer makes a small pull request. The other reviews it against [the product brief](docs/brief.md), adds a regression test for any confirmed defect and proposes a fix. Swap roles for the next change. See [the working agreement](AGENTS.md). Use fictitious data in the repository and keep the live planner private.

- **Claude reviewing Codex:** open the PR in Claude Code on the web. Ask it to read the diff against main and run the tests. If it finds a reproducible bug, ask for a fix on a new branch based on that PR. Target the original branch with the fix PR.
- **Codex reviewing Claude:** link the PR in a Codex session and request the same review. Where GitHub code review is enabled, a PR comment with `@codex review` requests a review. A review alone does not apply changes.
- **Owner:** inspect the findings and test results. Merge the reviewed fixes, then the feature when ready. Live access and automated reviews are configured separately.

No AI API keys, auto-merge, deployment jobs or scheduled agent calls are used by this starter. The pull request test uses a standard GitHub Actions runner and counts toward the account's Actions allowance.

### Optional private question bridge

Set DAYMARK_QUESTION_KEY on the private server to an independent random 32-byte lowercase hex secret. Leave it unset to disable the route. DAYMARK_MORNING and DAYMARK_EVENING initialize the private database schedule (08:30 and 20:30 Tallinn time by default). After syncing, use Check-in times to share a schedule or follow the server on another device.

For a cross-device check-in, sync both devices and use the same check-in times. On Today, choose **Use ChatGPT across devices**, enter the private sync key if needed, then **Load server question**. Copy only the displayed question into ChatGPT. On either synced device, paste the reply into **Reply to a server check-in**. If the task or time differs, sync and check Today before requesting another question. The owner-only GET /api/question/current returns the current task for local comparison and a slot and token for constructing the generic question. Never share that API response.

If a device goes offline during review, the server preview closes. An unsent reply stays in memory only while the page is open. Reconnect and review again. If another device has already answered, choose **Sync and review Today** or allow session auto-sync to update the task. A changed task or period clears the stale draft. If a confirmation was interrupted, use **Check saved result** after reconnecting to verify the receipt without sending a second write.

A trusted local scheduler can GET /api/question with the question bearer key. It receives 204 before morning or without an eligible task, otherwise JSON containing only a generic prompt and opaque reply token. Polling reveals task availability. Deduplicate deliveries by Tallinn date and period. Only the prompt is intended for ChatGPT. Keep both keys out of chat.

In Private sync, sync your latest edits, open Reply to a server check-in and paste the reply. Review the task and action before confirming. An owner client can POST the plain reply to /api/question with the owner bearer key for a read-only change preview. Show the matching task and proposed change locally. Only after explicit confirmation PUT just the unchanged change and receipt fields from the preview to /api/question with the owner key and verify the returned task. Preserve JSON field order. Discard stale previews. The server checks the current slot, main task, revision and exact action, then records the slot and task update together. Further reads for that slot return 204. Private sync shares today’s confirmed morning and evening periods with your other devices so they can hide an answered question. Local-only answers stay on that device. The bridge does not schedule messages or connect ChatGPT. Test with node scripts/question-test.mjs after building.
