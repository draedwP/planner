# First release

Build one responsive, installable web app with React, TypeScript and Vite. Design for keyboard use on macOS and one-handed use on iPhone. A quiet dark theme and legible calendar take priority over lots of widgets. Use Europe/Tallinn for the user's local dates. Store instants in UTC.

1. Today shows a main task, up to two extras and the next hard deadline. Offer a five-minute start and a 25-minute focus session. Completing a timer alone cannot finish a task.
2. Calendar shows a week on desktop and a day on mobile. Show fixed commitments separately from movable work blocks. Start with manual events, then add read-only calendar input.
3. Tasks accept just a title. Optional next action, estimate, area, planned time, due time and recurring dates can follow. Suggest a smaller first step after a second postponement. Mark recurring tasks per occurrence.

## Check-in behavior

Morning and evening questions should happen in ChatGPT. The proposed times are 08:30 and 20:30, adjustable. A clear answer may mark a specific task done, record partial progress, or move a planned work block. For ambiguous replies ask for clarification. Silence changes nothing. Verify the saved result before reporting success.

The first PR takes a structured change for one task. Natural-language interpretation, persistence and delivery are separate features. Reject unknown or duplicate IDs and stale revisions. Moving a block must keep the original deadline. Do not complete a partially finished task.

## Next steps

- Test manual and scheduled read/write access with a private test spreadsheet containing two synthetic tasks. If a scheduled read is unavailable, ask the question and open the sheet on the user's reply. Verify writes by ID and handle stale updates before using real tasks.
- Build the Today screen and task editor against a local test fixture. Verify at phone and desktop widths before adding Calendar.
- Use a private Worker with an owner-only access policy for the Sheets API. Keep credentials server-side. Configure push and a backup calendar alert for important deadlines. Test with the phone locked and after an offline interval.
- Keep within free-tier usage. No production data or paid services are required to develop or review this repository.
