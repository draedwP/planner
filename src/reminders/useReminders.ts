import { useEffect, useState, useSyncExternalStore } from "react";
import type { Entry } from "../plan.ts";
import { requestPermission } from "./browser.ts";
import { createReminders } from "./runner.ts";

// readRows returns the latest saved rows. Pass the app's state as data so edits are noticed.
export function useReminders(readRows: () => readonly Entry[], data: unknown, readAnswered: () => string | undefined) {
  const [reminders] = useState(() => createReminders({ readRows, readAnswered }));
  const snapshot = useSyncExternalStore(reminders.subscribe, reminders.getSnapshot);
  useEffect(() => reminders.start(), [reminders]);
  useEffect(() => { reminders.refresh().catch(() => {}); }, [reminders, data]);
  return {
    ...snapshot,
    enableNotifications: async () => {
      await requestPermission();
      await reminders.refresh();
    },
    snooze: reminders.snooze,
    dismiss: reminders.dismiss,
    configure: reminders.configure,
  };
}
