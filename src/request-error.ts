/** Keep low-level fetch failures out of pairing and device-management UI. */
export function requestException(error: unknown, fallback: string): string {
  if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError"))
    return "The request timed out. Check the connection and try again.";
  if (error instanceof Error && (error.name === "NetworkError" ||
      error instanceof TypeError && /fetch|network|connection/i.test(error.message)))
    return "Could not reach the private planner. Check the connection and try again.";
  return error instanceof Error && error.message ? error.message : fallback;
}
