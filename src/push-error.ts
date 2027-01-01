export function pushError(status: number): string {
  if (status === 401) return "This private sync key is not valid.";
  if (status === 403) return "This device is not allowed to change push settings.";
  if (status === 404) return "Push setup is unavailable on this server.";
  if (status === 503) return "Push is not configured on this server.";
  if (status === 408 || status === 429) return "Push setup is busy. Wait a moment and try again.";
  if (status >= 500) return "The push server is temporarily unavailable. Try again.";
  return "Could not change push settings.";
}

export function pushException(error: unknown): string {
  if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError"))
    return "Push setup timed out. Check the connection and try again.";
  if (error instanceof TypeError && /fetch|network|connection/i.test(error.message))
    return "Could not reach push setup. Check the connection and try again.";
  return error instanceof Error ? error.message : "Could not change push settings.";
}
