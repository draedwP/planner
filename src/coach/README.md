# Focus coach

`coach.ts` suggests what to start today. It is pure: it reads rows, returns suggestions and
never saves, completes, moves or changes anything. Today uses the ranked suggestions and first step.

```ts
import { acknowledge, coach } from "./coach/coach.ts";

const plan = coach(rows, now); // or coach(rows, now, "low")
plan.main;   // one suggestion, or null
plan.extras; // up to two more
```

Each suggestion has the original `task`, a `reason` code, a `why` sentence, a first `step`
(or null), `minutes` (5 or 25) and a `start` sentence.

## How it chooses

The first matching rule decides the reason, and reasons are ranked in this order:

| Reason | Applies when |
|---|---|
| `due-soon` | Due within 24 hours |
| `planned-now` | Planned for today, up to an hour from now |
| `overdue` | The deadline has passed. The most recent comes first |
| `approaching` | Due within three days |
| `carried-over` | Planned for an earlier day. The most recent comes first |
| `planned-later` | Planned for later today |
| `open` | Anything else. Dated tasks come first, then tasks with a next step |

- Work planned for another day is left alone, unless it would start after its deadline and that
  is within 24 hours.
- Only one overdue or carried-over task is suggested at a time. Others only fill empty places.
- For a repeating task, only the latest missed occurrence is suggested.
- Remaining ties are settled by task ID, so row order never matters.

## Making it easier to start

- After two postponements (`moves >= 2`), `step` becomes a smaller action, `smaller` is true and
  the start is five minutes. The number of postponements is never shown.
- With `"low"` motivation every start is five minutes. The chosen tasks stay the same. Only the
  user can set this. The coach does not guess it.

## Connect to Today

In `src/main.tsx`, in place of `picks` from `todayPlan`. Keep `deadline` and `overdue` from there.

```tsx
const [motivation, feel] = useState<Motivation>("normal"); // Not saved.
const { main: first, extras } = coach(rows, now, motivation);
const picks = [first, ...extras].flatMap((s) => s?.task ?? []);
const main = active || picks[0];
```

`now` updates every 15 seconds, so a task can change place as time passes. In the hero:

```tsx
{first && main === first.task && !timer && <>
  <small>{first.why}</small>
  {first.step && <p>{first.step}</p>}
  <p>{first.start}</p>
  <button onClick={() => focus(first.minutes)}>Start {first.minutes} min</button>
  <button aria-pressed={motivation === "low"}
    onClick={() => feel(motivation === "low" ? "normal" : "low")}>Hard to start</button>
</>}
```

This replaces the existing `main.nextStep` paragraph and the two start buttons in that state.

After a check-in is saved, compare the row before and after:

```ts
const message = acknowledge(before, after); // "Progress saved. Next: … The task stays open."
```

It returns null when there is nothing to say. Show the text as plain text, because it contains
task titles.
