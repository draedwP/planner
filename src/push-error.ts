export function pushError(status: number): string {
  if (status === 401) return "This private sync key is not valid.";
  if (status === 403) return "This device is not allowed to change push settings.";
  if (status === 404) return "Push setup is unavailable on this server.";
  if (status === 503) return "Push is not configured on this server.";
  if (status === 408 || status === 429) return "Push setup is busy. Wait a moment and try again.";
  if (status >= 500) return "The push server is temporarily unavailable. Try again.";
  return "Could not change push settings.";
}
