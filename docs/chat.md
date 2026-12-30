# Use Daymark from a chat

Write an ordinary thought in Claude and let it become a tidy task. The chat understands the
sentence. Daymark gives it four tools and checks everything itself:

| Tool | Effect |
|---|---|
| `list_tasks` | Reads today, overdue, upcoming, all open or completed tasks |
| `preview_change` | Works out one change and describes it. Saves nothing |
| `confirm_change` | Saves exactly the change that was previewed, then verifies it |
| `undo_change` | Restores the previous version, including after a deletion |

Examples: “Call the dentist tomorrow morning”, “I finished the first section, the tables are left”,
“Move the report to Monday”, “Which tasks are overdue?”. Any language works.

Previewed changes are add (also daily or weekly), edit, complete, progress, reschedule,
set deadline, set reminder, break down, delete and delete series. A change stops if the task was
edited after the preview. Fixed calendar events stay read-only here. Imported calendars and
focus timers are never shared, because they stay on their device.

## Privacy

Anything the chat lists, including titles and next steps, is sent to that chat provider and may
stay in the conversation. Connect it only if you accept that. Without this process
running, nothing changes and no task leaves your server.

Keep **confirm_change** and **undo_change** on “ask every time” in the chat app. The app’s approval
window shows the exact summary. Daymark cannot tell whether you or the model pressed on.

Tasks come from the private server. Sync each device to upload its edits and to see changes made in
the chat. An open app with auto-sync picks them up within 30 seconds. Undo works for 24 hours.
On your own computer it also ends when the connector restarts.

## Claude Desktop on a Mac

Free, and nothing is exposed to the internet. Use Node 24 and a running private server.
In Claude Desktop open Settings → Developer → Edit Config and add:

```json
{
  "mcpServers": {
    "daymark": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/planner/scripts/mcp.ts"],
      "env": { "DAYMARK_URL": "http://127.0.0.1:4188", "DAYMARK_KEY": "YOUR_KEY" }
    }
  }
}
```

Restart Claude Desktop. The file holds the key as plain text, so keep it on trusted Macs only.
Where device pairing is available, use a paired device token so you can revoke it separately.

## Claude on the web and on a phone

Claude connects from its own servers, so this needs a public HTTPS address. The simplest way is the
[free cloud setup](cloud.md), which needs no computer of yours. To use your own server instead, run
`node scripts/mcp.ts --http` with DAYMARK_URL, DAYMARK_KEY and a separate DAYMARK_CHAT_KEY
(`openssl rand -hex 32`). It listens on 127.0.0.1:4189 and answers only `/mcp`. Point an HTTPS
proxy or tunnel at that port only. Never expose the planner server on 4188.

In Claude add a custom connector with the address ending in `/mcp`, and under Request headers set
`Authorization` to `Bearer` followed by the chat key. To disconnect, stop the process or change the key.

## ChatGPT

Not supported yet. ChatGPT accepts a private server only with OAuth sign-in, which this connector does not
provide. Never remove the key check to make it connect. The copy and paste check-in still works.

After building, `node scripts/mcp-test.mjs` tests the connector with synthetic tasks.
