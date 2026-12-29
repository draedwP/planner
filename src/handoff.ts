import { toUtc } from "./calendar.ts";
import type { Change, Task } from "./check-in.ts";

// Keep only the current binding on this device. Never persist reply text or approval.
export function handoffToken(slot: string, task: Task,
  storage: () => Pick<Storage,"getItem"|"setItem"> = () => localStorage) {
  const key = "daymark.handoff";
  const target = JSON.stringify([slot,task.id,task.revision]);
  try {
    const previous = JSON.parse(storage().getItem(key) || "null");
    if (previous?.target === target && typeof previous.token === "string" &&
        /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(previous.token))
      return previous.token as string;
  } catch { /* Missing or damaged local state can be replaced. */ }
  const token = crypto.randomUUID();
  try { storage().setItem(key,JSON.stringify({target,token})); }
  catch { /* Keep this card usable even when persistence is blocked. */ }
  return token;
}

export function question(slot: string, token: string) {
  return [
    "Daymark " + slot + " in Europe/Tallinn. Ask me in my language: " +
      (slot.endsWith("Morning") ? "What is the smallest next step for my main task?" :
        "Did I finish my main task, make progress or want to reschedule?"),
    "Wait for my answer. If unclear, ask one clarifying question. Never assume completion.",
    "For an explicit answer return just one plain line using the matching format below.",
    "Replace placeholders. Use Tallinn local time. If I decline, give no command.",
    token + " DONE",
    token + " NEXT <remaining step>",
    token + " MOVE YYYY-MM-DD HH:mm",
    "This is a proposal only. Do not claim anything has been saved."
  ].join("\n");
}

export function proposal(text: string, token: string, task: Task): Change {
  const line = text.trim();
  if (!token || !line.startsWith(token + " ") || /[\r\n]/.test(line))
    throw Error("Paste one reply for this check-in.");
  const action = line.slice(token.length + 1);
  const target = {id: task.id, expectedRevision: task.revision};
  if (action === "DONE") return {...target, kind:"complete"};
  const step = action.slice(5).trim();
  if (action.startsWith("NEXT ") && step && step.length <= 300 && step !== "<remaining step>")
    return {...target, kind:"progress", nextStep:step};
  const move = /^MOVE (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/.exec(action);
  if (move) return {...target, kind:"reschedule", plannedAt:toUtc(move[1], move[2])};
  throw Error("Expected DONE, NEXT with a step, or MOVE with a date and time.");
}
