type LockManagerLike = {
  request<T>(name: string, callback: () => T | PromiseLike<T>): Promise<T>;
};

const fallbackQueues = new Map<string, Promise<void>>();

// Web Locks coordinates tabs when available. Older Safari/webviews do not expose
// it, so keep a small per-tab queue as a compatibility fallback rather than
// crashing on every save. The normal API remains authoritative when present.
export function withLock<T>(name: string, callback: () => T | PromiseLike<T>): Promise<T> {
  const locks = typeof navigator !== "undefined"
    ? (navigator as Navigator & { locks?: LockManagerLike }).locks
    : undefined;
  if (locks?.request) return locks.request(name, callback);

  const previous = fallbackQueues.get(name) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>(resolve => { release = resolve; });
  fallbackQueues.set(name, next);
  return previous.then(callback).finally(() => {
    release();
    if (fallbackQueues.get(name) === next) fallbackQueues.delete(name);
  });
}
