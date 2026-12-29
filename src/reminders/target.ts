import type { Entry } from "../plan.ts";

// Resolve only a unique, still-open occurrence at the original deadline.
export function deadlineTarget(rows: readonly Entry[], tag: string) {
  try {
    const parts = JSON.parse(tag.replace(/#\d+$/, ""));
    if (!Array.isArray(parts) || parts.length !== 4) return;
    const [kind,id,instant,lead] = parts;
    if ((kind !== "deadline" && kind !== "overdue") || typeof id !== "string" ||
        typeof instant !== "string" || !Number.isSafeInteger(lead)) return;
    const matches = rows.filter(t => t.id === id);
    const task = matches[0];
    if (matches.length === 1 && !task.done && !task.event && task.dueAt &&
        new Date(task.dueAt).toISOString() === instant) return task;
  } catch { /* Invalid and obsolete reminders cannot select a task. */ }
}
