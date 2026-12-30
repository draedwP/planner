# Private sync server deployment

The GitHub Pages site is only the static client. One-time device sign-in,
revocation and cross-device sync require the private Node server.

## Build and run

The repository includes a production Docker image using Node 24 (required for
the built-in `node:sqlite` API):

~~~sh
docker build -t daymark-private .
docker run -d --name daymark-private \
  --restart unless-stopped \
  --env-file ./daymark.private.env \
  -p 127.0.0.1:4188:4188 \
  -v daymark-data:/data \
  daymark-private
~~~

Create `daymark.private.env` outside the repository. Start from
[private-server.env.example](private-server.env.example) and set fresh random
values for `DAYMARK_KEY`, `DAYMARK_QUESTION_KEY` and `DAYMARK_DATA_KEY`.
Keep the file readable only by the service owner:

~~~sh
chmod 600 daymark.private.env
~~~

`DAYMARK_DATA_KEY` is optional for backward compatibility, but required when
the SQLite file should not contain readable planner text. Keep it stable and
back it up separately. Losing or changing it makes encrypted rows unreadable.

## HTTPS and exposure

The container listens on all of its own interfaces, and the example publishes it
on this computer’s localhost only. Put an owner-controlled HTTPS
reverse proxy in front of it (for example Caddy or nginx), and proxy only
`https://planner.example/` to `127.0.0.1:4188`. Do not expose port 4188
directly to the public internet and do not put any secret in GitHub Pages,
the repository, a URL, or ChatGPT.

The static client must be served from the same private origin for `/api/*`
requests, or the client needs an explicit private sync origin configured by
the deployment. GitHub Pages cannot issue pairing codes.

## Backups and recovery

Back up `/data/daymark.sqlite` and the private env file independently. Test a
restore with a copy of the database before replacing the live volume. A backup
without the matching `DAYMARK_DATA_KEY` cannot recover encrypted planner rows.

The container runs as an unprivileged `daymark` user and stores the database
under `/data`; the image contains no database or credentials.
