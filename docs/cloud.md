# Run Daymark free in the cloud

This puts the app, private sync and the Claude connection in your own Cloudflare account, so no
computer of yours has to stay on. It is meant for Cloudflare’s free plan, without a payment card. If a daily free
limit is ever reached, requests fail until it resets. Nothing is billed on the free plan.

## Set up

Create a free account at cloudflare.com. Then, in the planner folder:

1. `npm ci && npm run build`
2. `npx wrangler@4.177.0 login` opens a browser. Approve access to your account.
3. `npx wrangler@4.177.0 deploy` prints your address, such as `https://daymark.NAME.workers.dev`.
   The first time, it may ask you to choose NAME.
4. Run `openssl rand -hex 32` twice, once per key. Keep both in a password manager.
5. `npx wrangler@4.177.0 secret put DAYMARK_KEY` and paste the first key.
6. `npx wrangler@4.177.0 secret put DAYMARK_CHAT_KEY` and paste the second key.

Until both keys are set, planner data and chat stay closed. Repeat steps 1 and 3 to update. Tasks are kept.

## Check the deployment

Do this once, before adding real tasks. It uses one synthetic task, removes it again and stops
without changing anything if the planner already has tasks.

1. Run `node scripts/cloud-check.mjs https://daymark.NAME.workers.dev` with your address and paste both keys
   when asked. They are not shown or stored. Every line should start with OK. A check-in is skipped before
   its morning time or if it was already answered.
2. On your phone, open the address, sync with DAYMARK_KEY and turn on **Deadline alerts while closed**.
   For a real delivery check, export that browser's `PushSubscription` JSON as
   `DAYMARK_PUSH_SUBSCRIPTION` and run the command with `--alert`; close Daymark and wait up to four minutes.
   Without that variable the command performs registration checks only and refuses to claim delivery was tested.
3. Connect Claude as described below and ask “Which tasks do I have today?”.

If a line says FAILED, copy that line. It contains no keys or task text.

## Use it

- **App:** open the address, add it to the Home Screen or Dock, and sync with DAYMARK_KEY.
  Tasks saved at another address, such as localhost, stay there. Move them with a backup file.
- **Other devices:** under Private sync choose **Create code on this device**, then enter the code on the new
  device. It stays signed in without the key. **Manage paired devices** cuts off a lost one.
- **Claude:** in Settings → Connectors add a custom connector with your address plus `/mcp`. Under Request
  headers set `Authorization` to `Bearer` followed by DAYMARK_CHAT_KEY. See [the chat guide](chat.md)
  for approval settings and privacy.

## What to know

- Anyone can open the empty app at this address, but tasks need a key. The two keys are not interchangeable.
- Your tasks are stored in your Cloudflare account. Cloudflare encrypts its disks but can technically read them.
- To cut Claude off, set a new DAYMARK_CHAT_KEY.
- Deleted or changed text can remain in the undo history for up to 24 hours, and is removed by the next chat change after that.
- Alerts while Daymark is closed need no extra keys. On each device open Private sync → **Deadline alerts while
  closed**, choose **Check push setup** and then enable them. On iPhone, add Daymark to the Home Screen first.
  They arrive within about a minute, contain no task text and cover synced deadlines. You can add daily check-ins.
- **Use ChatGPT across devices** works here: load the question on one device, paste the reply on any synced one,
  and confirm the shown change. Once confirmed, that check-in is closed on all devices and sends no alert.
  The separate question key for schedulers is only in the private Node server.
- Download a backup now and then. See “Back up and restore” in the app footer.

After building, `node scripts/cloud-test.mjs` tests this in Cloudflare’s local runtime without an account.
It does not prove a live deployment. That is what the deployment check above is for.
