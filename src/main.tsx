/// <reference types="vite/client" />
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  CalendarDays,
  Sun,
  ListChecks,
  Plus,
  ChevronLeft,
  ChevronRight,
  Check,
  Play,
  Trash2,
  X,
  Flag,
  LockKeyhole,
} from "lucide-react";
import { dayKey, timeKey, toUtc, weekDays, addDays } from "./calendar.ts";
import { repeat } from "./repeat.ts";
import { deadlineTarget } from "./reminders/target.ts";
import { remove, restore, seriesFrom, taskDetails, todayPlan, type Entry } from "./plan.ts";
import "./style.css";

import { occursOn, parseCalendar, type CalendarEntry, type Snapshot } from "./import.ts";
import { exchange, reconcile, publishTimes, type SharedTimes } from "./sync.ts";
import { answer, period } from "./daily.ts";
import { readPending, pendingKey } from "./pending.ts";
import { ServerReply } from "./ServerReply.tsx";
import { BackupPanel } from "./BackupPanel.tsx";
import { Recovery } from "./Recovery.tsx";
import { mergeBackup, readable } from "./backup.ts";
import { OfflineAccess } from "./OfflineAccess.tsx";
import { DailyCard } from "./DailyCard.tsx";
type Data = { shared?:SharedTimes; follow?:boolean; verifiedAt?: string; confirmed?: string[]; morning?: string; evening?: string; answered?: string; synced?: Entry[]; sent?: Entry[]; snapshot?: Snapshot; rows: Entry[]; timer: null | { id: string; end: number }; deviceToken?: string };
const key = "daymark.local.1";
function read(): Data {
  const raw = localStorage.getItem(key);
  if (!raw) return { rows: [], timer: null };
  try { return readable(raw); }
  catch { throw Error("The saved tasks on this device can’t be read. Reload Daymark to recover them."); }
}
function answeredSlot(data: Data, current = period(new Date().toISOString(),data.morning,data.evening)) {
  return current && data.confirmed?.includes(current) ? current : data.answered;
}
function display(
  day: string,
  options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" },
) {
  return new Date(day + "T12:00Z").toLocaleDateString("en-GB", {
    ...options,
    timeZone: "UTC",
  });
}
function local(value: string | null) {
  return value ? dayKey(value) + "T" + timeKey(value) : "";
}
function stamp(value: string) {
  return display(dayKey(value)) + " · " + timeKey(value);
}
function blank(event = false, plannedAt: string | null = null): Entry {
  return {
    id: crypto.randomUUID(),
    title: "",
    nextStep: null,
    revision: 0,
    plannedAt,
    dueAt: null,
    done: false,
    moves: 0,
    event,
  };
}
import { coach } from "./coach/coach.ts";
import { PushSettings } from "./PushSettings.tsx";
import { DeadlineExport } from "./DeadlineExport.tsx";
import { ReminderPanel } from "./ReminderPanel.tsx";
function reminderRows() { return read().rows; }
function App() {
  const [data, set] = useState(read),
    [now, tick] = useState(Date.now);
  const [page, go] = useState("Today"),
    [selected, select] = useState("");
  const [edit, open] = useState<Entry | null>(null),
    [error, warn] = useState("");
  const [receipt, setReceipt] = useState(readPending);
  useEffect(()=>{
    function updated(event:StorageEvent) {
      if (event.key===pendingKey || event.key===null) setReceipt(readPending());
    }
    window.addEventListener("storage",updated);
    return ()=>window.removeEventListener("storage",updated);
  },[]);
  const [seriesPreview, describeSeries] = useState("");
  const [syncStatus, report] = useState("");
  const [failure, setFailure] = useState<"paused" | "retry" | "history" | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online",update);
    window.addEventListener("offline",update);
    return () => {
      window.removeEventListener("online",update);
      window.removeEventListener("offline",update);
    };
  }, []);
  const [busy, pending] = useState(false);
  const [automatic, enable] = useState(false);
  const access = useRef<HTMLInputElement>(null);
  const running = useRef(false);
  const [sharing, setSharing] = useState(false);
  const [timeNote, notifyTimes] = useState("");
  const [pairingNote, setPairingNote] = useState("");
  const [pairingCode, setPairingCode] = useState("");
  const [deviceLabel, setDeviceLabel] = useState("");
  useEffect(() => {
    if (data.deviceToken && access.current && !access.current.value) access.current.value = data.deviceToken;
  }, [data.deviceToken]);
  async function createPairingCode() {
    const token = access.current?.value;
    if (!token) return setPairingNote("Sync once on this device before creating a sign-in code.");
    try {
      const response = await fetch("/api/device/invite", {
        method:"POST", headers:{Authorization:"Bearer "+token}, redirect:"error", cache:"no-store",
        signal:AbortSignal.timeout(6000),
      });
      if (!response.ok) throw Error("Could not create a sign-in code.");
      const result = await response.json();
      if (typeof result.code !== "string") throw Error("The server returned an invalid sign-in code.");
      setPairingCode(result.code);
      setPairingNote("Use this code once on the new device. It expires in 10 minutes.");
    } catch (error) { setPairingNote(error instanceof Error ? error.message : "Could not create a sign-in code."); }
  }
  async function pairDevice() {
    const code = pairingCode.trim().toUpperCase();
    if (!/^[A-Z2-9]{8}$/.test(code)) return setPairingNote("Enter the 8-character sign-in code.");
    try {
      const response = await fetch("/api/device/pair", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({code,label:deviceLabel.trim() || "New device"}),
        redirect:"error", cache:"no-store", signal:AbortSignal.timeout(6000),
      });
      if (!response.ok) throw Error(response.status===401 ? "This code is invalid, expired or already used." : "Could not pair this device.");
      const result = await response.json();
      if (typeof result.token !== "string" || !/^[0-9a-f]{64}$/.test(result.token)) throw Error("The server returned an invalid device token.");
      await change(d => ({...d,deviceToken:result.token}));
      if (access.current) access.current.value = result.token;
      setPairingNote("This device is paired. Sync to load your private planner.");
    } catch (error) { setPairingNote(error instanceof Error ? error.message : "Could not pair this device."); }
  }
  async function shareTimes() {
    const token = access.current?.value;
    if (!token || !data.shared) return notifyTimes("Enter your private sync key and sync first.");
    const morning = data.morning ?? "08:30";
    const evening = data.evening ?? "20:30";
    setSharing(true);
    notifyTimes("");
    try {
      const shared = await publishTimes(token,{morning,evening,revision:data.shared.revision});
      await navigator.locks.request(key,()=>{
        const d = read();
        if ((d.shared?.revision ?? -1)>shared.revision)
          throw Error("Another device changed the times. Sync to review.");
        const follow = (d.morning ?? "08:30")===morning && (d.evening ?? "20:30")===evening;
        const next = {...d,shared,follow};
        localStorage.setItem(key,JSON.stringify(next));
        set(next);
        notifyTimes("Verified shared times · "+morning+" and "+evening+".");
      });
    } catch (error) {
      notifyTimes(error instanceof Error && error.name==="Error" ? error.message :
        "Sharing interrupted. Local times kept. Sync before retrying.");
    } finally { setSharing(false); }
  }
  const dirty = JSON.stringify(data.rows) !== JSON.stringify(data.synced);
  async function sync(token: string, activate = false, merge = false) {
    if (running.current) return false;
    running.current = true;
    pending(true);
    try {
      // The planner lock is held only while saving, so tasks stay editable during a slow sync.
      await navigator.locks.request(key + ".sync", async () => {
        const start = read();
        let confirmed: string[] = [];
        let incoming:SharedTimes|undefined;
        const synced = await exchange(token, start.synced ?? [], start.rows, start.sent, (sent) =>
          navigator.locks.request(key, () => {
            localStorage.setItem(key, JSON.stringify({ ...read(), sent }));
          }), (slots,times) => { confirmed = slots; incoming = times; }, merge);
        await navigator.locks.request(key, () => {
          const d = read();
          const rows = reconcile(start.rows, d.rows, synced); // Keep edits made meanwhile.
          const timer = rows.some(t => t.id === d.timer?.id && !t.done) ? d.timer : null;
          const shared = incoming && d.shared && incoming.revision<d.shared.revision ? d.shared : incoming;
          const schedule = d.follow && shared ? {morning:shared.morning,evening:shared.evening} : {};
          const next = { ...d, ...schedule, shared, rows, timer, synced, confirmed, sent: undefined, verifiedAt:new Date().toISOString() };
          localStorage.setItem(key, JSON.stringify(next));
          set(next);
        });
        setFailure(null);
        if (activate) enable(true);
        report("Verified " + synced.filter(t => !t.deleted).length + " items at " + timeKey(new Date().toISOString()));
      });
      return true;
    } catch (e) {
      const retryable = e instanceof Error && e.name === "SyncRetry";
      if (!retryable) enable(false);
      const history = e instanceof Error && e.name === "SyncHistory";
      setFailure(retryable ? "retry" : history ? "history" : "paused");
      report(e instanceof Error && (retryable || history || e.name === "SyncPaused") ?
        e.message : "Sync paused. Check local storage. Local edits kept.");
      return false;
    } finally { running.current = false; pending(false); }
  }
  useEffect(() => {
    if (!automatic) return;
    function refresh() {
      if (document.hidden || !navigator.onLine || !access.current?.value) return;
      void sync(access.current.value);
    }
    const interval = window.setInterval(refresh, 30000);
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(interval);
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [automatic]);
  useEffect(() => {
    if (!automatic || !dirty || !navigator.onLine) return;
    const timeout = window.setTimeout(() => {
      if (access.current?.value && navigator.onLine) void sync(access.current.value);
    }, 750);
    return () => clearTimeout(timeout);
  }, [automatic, dirty, data.rows]);
  const dialog = useRef<HTMLDialogElement>(null);
  const { timer, snapshot } = data;
  const rows = data.rows.filter(t => !t.deleted);
  const [deleted, offerUndo] = useState<Entry[]>([]);
  const calendar = snapshot ? rows.concat(snapshot.events) : rows;
  const [preview, stage] = useState<Snapshot | null>(null);
  function replaceSnapshot(next?: Snapshot) {
    change((current) => {
      if (current.snapshot?.version !== snapshot?.version)
        throw Error("The calendar changed. Check the latest snapshot first.");
      return { ...current, snapshot: next };
    });
    stage(null);
  }
  const today = dayKey(new Date(now).toISOString()),
    day = selected || today;
  const lastCheck = useRef({ time: -Infinity, x: 0, y: 0, id: "" });
  const suggestions = coach(rows, now);
  const picks = suggestions.main ? [suggestions.main.task, ...suggestions.extras.map(item => item.task)] : [];
  const { deadline, overdue } = todayPlan(rows, today, now);
  const slot = period(new Date(now).toISOString(), data.morning, data.evening);
  const active = rows.find((t) => t.id === timer?.id);
  const main = active || picks[0];
  const replyPanel = useRef<HTMLDetailsElement>(null);
  const [questionTag, setQuestionTag] = useState("");
  const outdated = questionTag && (!main || !slot || answeredSlot(data,slot)===slot ||
    questionTag.replace(/#\d+$/, "")!=="check-in:"+slot);
  const [alertTag, rememberAlert] = useState("");
  const alerted = alertTag ? deadlineTarget(rows, alertTag) : undefined;
  const [destination, navigate] = useState("");
  useEffect(() => {
    function route(target: unknown, tag?: unknown) {
      if (target !== "check-in" && target !== "deadline" && target !== "reminders") return;
      tick(Date.now());
      setQuestionTag(target==="check-in" && typeof tag==="string" ? tag : "");
      rememberAlert(target === "deadline" && typeof tag === "string" && tag !== "daymark-deadline" ? tag : "");
      navigate(target);
    }
    let accepted = "";
    function worker(event: MessageEvent) {
      if (event.data?.type !== "daymark-reminder") return;
      const {clickId,target,tag} = event.data;
      if (typeof clickId==="string" && clickId) {
        event.ports[0]?.postMessage(clickId);
        if (accepted===clickId) return;
        accepted = clickId;
      }
      route(target,tag);
    }
    function local(event: Event) {
      const detail = (event as CustomEvent).detail;
      route(detail?.target,detail?.tag);
    }
    navigator.serviceWorker?.addEventListener("message", worker);
    window.addEventListener("daymark-reminder", local);
    if (["#check-in","#deadline","#reminders"].includes(location.hash)) {
      route(location.hash.slice(1));
      history.replaceState(history.state, "", location.pathname + location.search);
    }
    return () => {
      navigator.serviceWorker?.removeEventListener("message", worker);
      window.removeEventListener("daymark-reminder", local);
    };
  }, []);
  useEffect(() => {
    // Defer navigation until the user finishes editing.
    if (!destination || edit) return;
    if (page !== "Today") { go("Today"); return; }
    const card = destination === "check-in" ? (outdated ? "old-check-in" : "daily-card") :
      destination === "deadline" ? "deadline-card" : "reminder-center";
    const target = document.getElementById(card) ?? document.getElementById("today-title");
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:"center"});
    if (!outdated) setQuestionTag("");
    navigate("");
  }, [destination, page, edit, outdated]);
  const left = Math.max(0, Math.ceil(((timer?.end ?? now) - now) / 1000));
  const countdown =
    String(Math.floor(left / 60)).padStart(2, "0") +
    ":" +
    String(left % 60).padStart(2, "0");
  useEffect(() => {
    const refresh = () => {
      try { set(read()); } catch (e) { warn(e instanceof Error ? e.message : "Could not read saved tasks."); }
      tick(Date.now());
    };
    const i = setInterval(() => tick(Date.now()), timer ? 1000 : 15000);
    window.addEventListener("storage", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(i);
      window.removeEventListener("storage", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [timer]);
  useEffect(() => {
    describeSeries("");
    warn("");
    if (edit) dialog.current?.showModal();
    else dialog.current?.close();
  }, [edit]);
  useEffect(() => {
    document.title = timer
      ? (left ? countdown : "Time up") + " · Daymark"
      : "Daymark";
  }, [timer, left]);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      const typing = e.target instanceof Element && e.target.closest("input, select, textarea");
      if (!edit && !typing && !e.metaKey && !e.ctrlKey && !e.altKey && e.key === "n") {
        e.preventDefault();
        open(blank());
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [edit]);
  async function change(fn: (d: Data) => Data) {
    try {
      await navigator.locks.request(key, () => {
        const current = read();
        const result = fn(current);
        const encoded = JSON.stringify(result);
        localStorage.setItem(key, encoded);
        if (localStorage.getItem(key) !== encoded) throw Error("Could not verify the saved change.");
        set(result);
        report("");
        warn("");
        // Close only the editor this change came from, not one opened while it was saving.
        open((current) => (current === edit ? null : current));
        tick(Date.now());
      });
      return true;
    } catch (e) {
      warn(e instanceof Error ? e.message : "Could not save on this device.");
      return false;
    }
  }
  function update(item: Entry, interval = 0, count = 1) {
    change((d) => ({
      ...d,
      rows: repeat(d.rows, item, interval, count),
      timer: item.done && d.timer?.id === item.id ? null : d.timer,
    }));
  }
  // Match the item as shown in the editor, so a newer version is never deleted unseen.
  async function discard(item: Entry, later = false) {
    const items = (later ? seriesFrom(rows, item) : [item]).map(t => t.id === item.id ? item : t);
    if (!await change((d) => ({
      ...d,
      rows: remove(d.rows, items),
      timer: items.some(t => t.id === d.timer?.id) ? null : d.timer,
    }))) return;
    offerUndo(items);
  }
  async function undo() {
    if (await change((d) => ({ ...d, rows: restore(d.rows, deleted) }))) offerUndo([]);
  }
  function focus(minutes: number) {
    change((d) => {
      if (
        JSON.stringify(timer) !== JSON.stringify(d.timer) ||
        !d.rows.some((t) => t.id === main?.id && !t.done)
      )
        throw Error("Refresh to see the current session.");
      return {
        ...d,
        timer: minutes
          ? { id: main!.id, end: Date.now() + minutes * 60000 }
          : null,
      };
    });
  }
  function check(t: Entry) {
    return (
      <button
        className="check"
        aria-label={(t.done ? "Reopen " : "Complete ") + t.title}
        key={t.id}
        onKeyDown={(e) => {
          if (e.repeat && (e.key === "Enter" || e.key === " "))
            e.preventDefault();
        }}
