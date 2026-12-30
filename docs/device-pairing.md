# One-time device sign-in

Daymark keeps planner rows local by default. When the private sync server is
configured, a trusted device can create an eight-character pairing code from
**Private sync → One-time sign-in for a new device**. The code expires after ten
minutes and can be used once. The new device exchanges it for a random device
token and stores only that token in its own browser profile.

The server stores a SHA-256 hash of each device token, not the token itself.
Tokens can be revoked at the server. The master `DAYMARK_KEY` remains the
owner bootstrap credential and should stay in a password manager; do not paste
it into ChatGPT, source code or a URL.

Only the owner bootstrap credential can list or revoke paired devices. Revoking one also
stops the closed-app alerts it turned on. Other devices keep theirs. Creating a
code needs it too. A paired device can only sync planner data.

This feature requires the private Node server (or an owner-only HTTPS reverse
proxy in front of it) or the [free cloud version](cloud.md). GitHub Pages by itself is static and cannot issue or
validate pairing codes. Use HTTPS, keep the SQLite file outside `dist`, and
keep the server bound to a trusted private origin.

This protects access in transit and at the server boundary. The current server
still has to decrypt rows to perform conflict checks, so it is not end-to-end
zero-knowledge encryption. Add disk encryption and private backups on the host.

For protection against a copied SQLite file, set `DAYMARK_DATA_KEY` to a separate
random 32-byte lowercase hex value. Planner rows are then stored as authenticated
AES-256-GCM ciphertext and are decrypted only in the server process after a
successful request. Tasks saved before the key was set are encrypted at the next
start, but older copies and backups of the file stay readable. The key must remain stable and backed up privately; changing
or losing it makes existing encrypted rows unreadable. This is at-rest
encryption, not zero-knowledge sync encryption.
