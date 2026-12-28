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
every 30 seconds, on focus and when connectivity returns. A failed authorization
or missing server history stops automatic checks. Stop auto-sync clears the key.
Reloading or closing the page also ends the session. Imported snapshots and timers stay local.
A concurrent edit becomes a separate Conflict item for manual review.
If the server database is replaced, clients with missing history stop syncing.
Local browser data remains on the device even if the server key is rotated.
Only use trusted devices. No hosting or access policy is configured by this code.

For a synthetic test install Python Playwright with Chromium and run
`python scripts/sync-test.py` after building. The test creates a disposable
database and key. Set CHROMIUM to override the browser executable.
