export type CapturedTask = Readonly<{
  title: string;
  nextStep: string | null;
  estimateMinutes?: number;
}>;

// Local deterministic capture: task text never leaves the browser and the user
// still reviews the resulting draft in the normal editor before saving it.
export function captureTaskNote(input: string): CapturedTask {
  const text = input.split(/\r?\n/).map(line => line.trim()).filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  if (!text) throw Error("Write a short note first.");
  const withoutPrefix = text.replace(/^(?:please\s+|todo\s*[:\-]?\s+|task\s*[:\-]?\s+|remind me to\s+|i need to\s+|need to\s+)/i, "");
  const parts = withoutPrefix.split(/\s+[—–]\s+|\s+next step\s*:\s*/i).map(part => part.trim()).filter(Boolean);
  const title = (parts[0] ?? withoutPrefix).replace(/[.!?]+$/, "").trim();
  if (!title) throw Error("Write a short note first.");
  const next = parts[1]?.replace(/^next step\s*:\s*/i, "").replace(/[.!?]+$/, "").trim() || null;
  const match = withoutPrefix.match(/\b(?:about|for|takes?)\s+(\d{1,3})\s*(?:minutes?|mins?)\b/i);
  const estimateMinutes = match ? Number(match[1]) : undefined;
  return {
    title: title[0].toLocaleUpperCase() + title.slice(1),
    nextStep: next ? next[0].toLocaleUpperCase() + next.slice(1) : null,
    ...(estimateMinutes ? { estimateMinutes } : {}),
  };
}
