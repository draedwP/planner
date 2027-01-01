/** User-facing recovery text for the daily-question bridge. */
export function questionException(error: unknown, fallback: string): string {
  if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError"))
    return "The question service timed out. Check the connection and try again.";
  if (error instanceof Error && (error.name === "NetworkError" ||
      error instanceof TypeError && /fetch|network|connection/i.test(error.message)))
    return "Could not reach the question service. Check the connection and try again.";
  return error instanceof Error && error.message ? error.message : fallback;
}
