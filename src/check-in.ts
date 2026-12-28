export type Task = Readonly<{
  id: string;
  revision: number;
  title: string;
  done: boolean;
  nextStep: string | null;
  plannedAt: string | null;
  dueAt: string | null;
}>;

export type Change = Readonly<{ id: string; expectedRevision: number }> & (
  | { kind: 'complete' }
  | { kind: 'progress'; nextStep: string }
  | { kind: 'reschedule'; plannedAt: string }
);

function isUtcInstant(value: string): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(value)) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value.replace(/(\d\d:\d\d:\d\d)Z$/, '$1.000Z');
}

// Return one changed row. The persistence layer must also check the revision at write time.
export function applyCheckIn(tasks: readonly Task[], change: Change): Task {
  const matches = tasks.filter(task => task.id === change.id);
  if (typeof change.id !== 'string' || !change.id.trim() || matches.length !== 1) {
    throw new Error('Expected exactly one task');
  }
  const task = matches[0]!;
  if (task.revision !== change.expectedRevision || !Number.isSafeInteger(task.revision)
      || task.revision < 0 || !Number.isSafeInteger(task.revision + 1)) {
    throw new Error('Refresh the task before applying this change');
  }
  if (task.done) throw new Error('Task is already complete');
  const next = { ...task, revision: task.revision + 1 };
  switch (change.kind) {
    case 'complete':
      return { ...next, done: true, nextStep: null };
    case 'progress':
      if (typeof change.nextStep !== 'string' || !change.nextStep.trim()) {
        throw new Error('Specify the remaining step');
      }
      return { ...next, nextStep: change.nextStep.trim() };
    case 'reschedule':
      if (!isUtcInstant(change.plannedAt)) throw new Error('Use an explicit UTC instant');
      return { ...next, plannedAt: change.plannedAt };
    default:
      throw new Error('Unknown change');
  }
}
