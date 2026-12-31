type TimeoutSignal = typeof AbortSignal & { timeout?: (milliseconds: number) => AbortSignal };

// Safari versions without AbortSignal.timeout still get bounded network calls.
export function timeoutSignal(milliseconds: number): AbortSignal {
  const native = (AbortSignal as TimeoutSignal).timeout;
  if (typeof native === "function") return native(milliseconds);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), milliseconds);
  return controller.signal;
}
