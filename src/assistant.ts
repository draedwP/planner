import { captureTaskNote } from "./capture.ts";
import { remove } from "./plan.ts";
import type { Entry } from "./plan.ts";

export type AssistantAction =
  | { kind: "add"; task: ReturnType<typeof captureTaskNote> }
  | { kind: "complete" | "delete"; id: string; expectedRevision: number }
  | { kind: "progress"; id: string; expectedRevision: number; nextStep: string }
  | { kind: "list"; filter: "today" | "overdue" | "all" }
  | { kind: "clarify"; question: string };

export type AssistantPreview = Readonly<{
  action: AssistantAction;
  summary: string;
  requiresConfirmation: boolean;
  candidates?: readonly Entry[];
  destructive: boolean;
}>;

const clean = (value: string) => value.trim().replace(/[.!?]+$/, "").replace(/\s+/g, " ");
const visible = (rows: readonly Entry[]) => rows.filter(row => !row.deleted && !row.event);

function findTask(rows: readonly Entry[], query: string): AssistantPreview | Entry {
  const needle = clean(query).toLocaleLowerCase();
  const candidates = visible(rows).filter(row => row.title.toLocaleLowerCase().includes(needle));
  if (candidates.length === 1) return candidates[0]!;
  if (!candidates.length) return {
    action: { kind: "clarify", question: "I could not find a task matching " + clean(query) + "." },
    summary: "No matching task found.", requiresConfirmation: false, destructive: false, candidates: [],
  };
  return {
    action: { kind: "clarify", question: "Which task should I use?" },
    summary: "I found " + candidates.length + " matching tasks.", requiresConfirmation: false, destructive: false, candidates,
  };
}

export function parseAssistantCommand(input: string, rows: readonly Entry[]): AssistantPreview {
  const text = clean(input);
  if (!text) return { action: { kind: "clarify", question: "Describe a task or action first." }, summary: "No command entered.", requiresConfirmation: false, destructive: false };
  const lower = text.toLocaleLowerCase();
  if (/^(show|list|what are|which).*(today|overdue)/i.test(text)) {
    const filter = lower.includes("overdue") ? "overdue" : "today";
    return { action: { kind: "list", filter }, summary: filter === "today" ? "Show open tasks for today." : "Show overdue tasks.", requiresConfirmation: false, destructive: false };
  }
  const destructive = /^(delete|remove|erase|удали|удалить)\b/i.test(text);
  const complete = /^(complete|finish|mark .*done|done|отметь.*(готов|выполн)|заверш)/i.test(text);
  const progress = /^(progress|partial|i did|я сделал|прогресс|оставь открытой)/i.test(text);
  const verb = /^(?:delete|remove|erase|complete|finish|done|mark .*done|progress|partial|i did|я сделал|отметь|заверш|удали|удалить)\b/i;
  const query = clean(text.replace(verb, "").replace(/^(?:task|the|this)\s+/i, "").replace(/\s+(?:as done|as complete|completed|выполненной|готовой)$/i, ""));
  if (destructive || complete || progress) {
    let found = findTask(rows, query);
    // A one-task inbox can infer the target from a progress note; multiple tasks require clarification.
    if (progress && !("id" in found) && visible(rows).length === 1) found = visible(rows)[0]!;
    if (!("id" in found)) return found;
    if (progress) {
      const match = text.match(/(?:next step|следующий шаг)\s*:\s*(.+)$/i);
      const rawNext = clean(match?.[1] || "Write the next small step");
      const next = rawNext[0].toLocaleUpperCase() + rawNext.slice(1);
      return { action: { kind: "progress", id: found.id, expectedRevision: found.revision, nextStep: next }, summary: "Keep " + found.title + " open and save next step " + next + ".", requiresConfirmation: true, destructive: false, candidates: [found] };
    }
    const kind = destructive ? "delete" : "complete";
    return { action: { kind, id: found.id, expectedRevision: found.revision }, summary: (destructive ? "Delete " : "Complete ") + found.title + ".", requiresConfirmation: true, destructive, candidates: [found] };
  }
  if (/^(add|create|new|todo|task|remind me to|i need to|need to|добавь|создай|нужно)\b/i.test(text) || !rows.length) {
    const task = captureTaskNote(text);
    return { action: { kind: "add", task }, summary: "Create task " + task.title + ".", requiresConfirmation: true, destructive: false };
  }
  return { action: { kind: "clarify", question: "Should I create this as a new task, or change an existing task?" }, summary: "The requested action is ambiguous.", requiresConfirmation: false, destructive: false };
}

export function applyAssistantAction(rows: readonly Entry[], preview: AssistantPreview, confirmed: boolean): readonly Entry[] {
  if (!confirmed || !preview.requiresConfirmation) throw Error("Confirm the preview before changing tasks.");
  if (preview.action.kind === "add") {
    const task: Entry = { id: crypto.randomUUID(), title: preview.action.task.title, nextStep: preview.action.task.nextStep, revision: 0, plannedAt: null, dueAt: null, done: false, moves: 0, event: false, ...(preview.action.task.estimateMinutes === undefined ? {} : { estimateMinutes: preview.action.task.estimateMinutes }) };
    return [...rows, task];
  }
  const target = rows.find(row => row.id === ("id" in preview.action ? preview.action.id : ""));
  if (!target || target.revision !== ("expectedRevision" in preview.action ? preview.action.expectedRevision : -1)) throw Error("Refresh tasks and review the command again.");
  if (preview.action.kind === "complete") return rows.map(row => row.id === target.id ? { ...row, done: true, nextStep: null, revision: row.revision + 1 } : row);
  if (preview.action.kind === "progress") {
    const nextStep = (preview.action as Extract<AssistantAction, { kind: "progress" }>).nextStep;
    return rows.map(row => row.id === target.id ? { ...row, nextStep, revision: row.revision + 1 } : row);
  }
  if (preview.action.kind === "delete") return remove([...rows], [target]);
  throw Error("This assistant action is read-only.");
}
