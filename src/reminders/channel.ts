import { localTime, MINUTE, tallinnDay } from "./schedule.ts";
import type { Alert } from "./state.ts";

// The seam for Web Push. A message is plain JSON, so a server can send it as a push payload.
export type Message = Readonly<{ tag: string; title: string; body: string; url: string }>;
export interface Channel {
  // Resolve true only if the message was handed over. Never prompt for permission here.
  deliver(message: Message): Promise<boolean>;
}

function duration(ms: number) {
  const minutes = Math.max(1, Math.round(ms / MINUTE));
  if (minutes < 60) return minutes + " min";
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return hours + " h" + (rest ? " " + rest + " min" : "");
}

// Describe the situation now, so a late or snoozed reminder never claims stale timing.
export function describe(alert: Alert, now: number): string {
  const left = alert.target - now;
  const when = localTime(alert.target, now);
  switch (alert.kind) {
    case "morning": return "What’s the smallest first step?";
    case "evening": return "How far did you get?";
    case "planned":
      if (left >= MINUTE) return "Starts in " + duration(left);
      return left > -5 * MINUTE ? "Time to start" : "Planned for " + when;
    default:
      return left > 0 ? "Due in " + duration(left) + " · " + when : "Overdue since " + when;
  }
}

export function checkInSlot(alert: Alert) {
  if (alert.kind !== "morning" && alert.kind !== "evening") return null;
  return tallinnDay(alert.target) + (alert.kind === "morning" ? " Morning" : " Evening");
}

export function toMessages(fired: readonly Alert[], now: number): Message[] {
  if (fired.length > 3) {
    return [{
      tag: "summary:" + now, title: fired.length + " reminders", url: "/",
      body: fired.slice(0, 3).map((a) => a.title).join(", ") + " and more",
    }];
  }
  return fired.map((alert) => ({
    // The same tag replaces a duplicate. A snoozed reminder needs a new one to alert again.
    tag: (alert.taskId === null ? "check-in:" + checkInSlot(alert) : alert.key) + (alert.snoozes ? "#" + alert.snoozes : ""),
    title: alert.title, body: describe(alert, now), url: "/",
  }));
}
