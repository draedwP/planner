import { createHmac } from "node:crypto";
import { period } from "../src/daily.ts";
import { coach } from "../src/coach/coach.ts";
import { type Entry } from "../src/plan.ts";
import { question, proposal } from "../src/handoff.ts";

export function schedule(morning = "08:30", evening = "20:30") {
  const valid = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (!valid.test(morning) || !valid.test(evening) || morning >= evening)
    throw Error("Set morning and evening to ordered Tallinn HH:mm times.");
  return {morning, evening};
}

export function currentQuestion(rows: Entry[], now: Date, secret: string, times: ReturnType<typeof schedule>) {
  const slot = period(now.toISOString(), times.morning, times.evening);
  if (!slot) return null;
  const task = coach(rows, now.getTime()).main?.task;
  if (!task) return null;
  const token = createHmac("sha256", secret)
    .update(JSON.stringify(["daymark-question-v1",slot,task.id,task.revision]))
    .digest("hex").slice(0,32);
  return {
    slot, token,
    task,
    receipt: (change: unknown) => createHmac("sha256",secret)
      .update(JSON.stringify(["daymark-confirm-v1",token,change]))
      .digest("hex"),
    prompt: question(slot, token),
    preview: (reply: string) => proposal(reply, token, task),
  };
}
