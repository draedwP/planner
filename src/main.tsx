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
import { captureTaskNote } from "./capture.ts";
import { applyAssistantAction, parseAssistantCommand, type AssistantPreview } from "./assistant.ts";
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
  const [devices, setDevices] = useState<readonly {id:string; label:string; created_at:number; revoked_at:number|null}[]>([]);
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
      if (!await change(d => ({...d,deviceToken:result.token}))) throw Error("Could not save this device token locally.");
      if (access.current) access.current.value = result.token;
      setPairingNote("This device is paired. Sync to load your private planner.");
    } catch (error) { setPairingNote(error instanceof Error ? error.message : "Could not pair this device."); }
  }
  async function loadDevices() {
    const token = access.current?.value;
    if (!token) return setPairingNote("Enter the owner key on the trusted device first.");
    try {
      const response = await fetch("/api/device/list", {headers:{Authorization:"Bearer "+token},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(6000)});
      if (!response.ok) throw Error("Only the owner device can manage paired devices.");
      const result = await response.json();
      if (!Array.isArray(result.devices)) throw Error("The server returned an invalid device list.");
      setDevices(result.devices);
      setPairingNote("Paired devices refreshed.");
    } catch (error) { setPairingNote(error instanceof Error ? error.message : "Could not load paired devices."); }
  }
  async function revokeDevice(id:string) {
    const token = access.current?.value;
    if (!token) return setPairingNote("Enter the owner key on the trusted device first.");
    try {
      const response = await fetch("/api/device/revoke", {method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({id}),redirect:"error",cache:"no-store",signal:AbortSignal.timeout(6000)});
      if (!response.ok) throw Error("Could not revoke this device.");
      setDevices(current=>current.map(device=>device.id===id ? {...device,revoked_at:Date.now()} : device));
      setPairingNote("Device access revoked.");
    } catch (error) { setPairingNote(error instanceof Error ? error.message : "Could not revoke this device."); }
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
  const [capture, setCapture] = useState("");
  const [captureError, setCaptureError] = useState("");
  const [assistantInput, setAssistantInput] = useState("");
  const [assistantPreview, setAssistantPreview] = useState<AssistantPreview | null>(null);
  const [assistantError, setAssistantError] = useState("");
  function captureNote(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const draft = captureTaskNote(capture);
      open({ ...blank(), title: draft.title, nextStep: draft.nextStep, estimateMinutes: draft.estimateMinutes });
      setCapture("");
      setCaptureError("");
    } catch (error) {
      setCaptureError(error instanceof Error ? error.message : "Could not understand that note.");
    }
  }
  function previewAssistant(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      setAssistantPreview(parseAssistantCommand(assistantInput, rows));
      setAssistantError("");
    } catch (error) {
      setAssistantPreview(null);
      setAssistantError(error instanceof Error ? error.message : "Could not understand that action.");
    }
  }
  async function confirmAssistant() {
    if (!assistantPreview?.requiresConfirmation) return;
    if (await change(current => ({ ...current, rows: [...applyAssistantAction(current.rows, assistantPreview, true)] }))) {
      setAssistantPreview(null);
      setAssistantInput("");
      setAssistantError("");
    }
  }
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
        onClick={(event) => {
          // A different task can slide under the pointer after completion.
          const time = performance.now();
          const prev = lastCheck.current;
          const { clientX: x, clientY: y } = event;
          if (
            event.detail > 0 &&
            prev.id !== t.id &&
            time - prev.time < 450 &&
            Math.hypot(x - prev.x, y - prev.y) < 22
          )
            return;
          lastCheck.current = { time, x, y, id: t.id };
          update({ ...t, done: !t.done });
        }}
      >
        {t.done && <Check size={17} />}
      </button>
    );
  }
  function row(t: Entry) {
    return (
      <article key={t.id} className={t.done ? "done" : ""}>
        {check(t)}
        <button className="entry" onClick={() => open(t)}>
          {t.title}
          {taskDetails(t) && <small>{taskDetails(t)}</small>}
          {t.nextStep && <small>{t.nextStep}</small>}
          {t.plannedAt && <small>Planned {stamp(t.plannedAt)}</small>}
          {t.dueAt && <small className="due">Due {stamp(t.dueAt)}</small>}
        </button>
      </article>
    );
  }
  const tabs = [
    ["Today", Sun],
    ["Tasks", ListChecks],
    ["Calendar", CalendarDays],
  ] as const;
  return (
    <>
      <header>
        <strong>
          <img src="/mark.svg" width="32" alt="" />
          Daymark
        </strong>
        <nav>
          {tabs.map(([name, Icon]) => (
            <button
              key={name}
              aria-current={page === name ? "page" : undefined}
              onClick={() => go(name)}
            >
              <Icon size={18} />
              {name}
            </button>
          ))}
        </nav>
        <button
          className="primary"
          onClick={() =>
            open(blank(false, page === "Calendar" ? toUtc(day, "09:00") : null))
          }
        >
          <Plus size={19} />
          Add task
        </button>
      </header>
      <main>
        <div className="bar">
          <div>
            <small>
              {display(today, {
                weekday: "long",
                day: "numeric",
                month: "long",
              })}{" "}
              · Tallinn
            </small>
            <h1 id="today-title" tabIndex={-1}>{page}</h1>
          </div>
          {timer && page !== "Today" && (
            <button onClick={() => go("Today")}>
              {left ? countdown : "Time up"}
            </button>
          )}
        </div>
        <form className="capture" onSubmit={captureNote}>
          <label htmlFor="quick-capture">Describe a task</label>
          <div>
            <input id="quick-capture" value={capture} onChange={event => setCapture(event.target.value)}
              placeholder="e.g. prepare thesis outline — next step: open notes" autoComplete="off" />
            <button className="primary">Make task</button>
          </div>
          <small>Write naturally. Daymark prepares a clean draft; review it before saving.</small>
          {captureError && <small role="alert">{captureError}</small>}
        </form>
        <form className="capture assistant-capture" onSubmit={previewAssistant}>
          <label htmlFor="assistant-action">Ask Daymark to act</label>
          <div>
            <input id="assistant-action" value={assistantInput} onChange={event => setAssistantInput(event.target.value)}
              placeholder="e.g. finish the thesis outline, or delete the dentist task" autoComplete="off" />
            <button className="primary">Preview action</button>
          </div>
          <small>Daymark shows the exact change first. Nothing is saved until you confirm it.</small>
          {assistantError && <small role="alert">{assistantError}</small>}
          {assistantPreview && <div className="assistant-preview" role="status">
            <strong>{assistantPreview.summary}</strong>
            {assistantPreview.action.kind === "clarify" && <p>{assistantPreview.action.question}</p>}
            {assistantPreview.candidates && assistantPreview.candidates.length > 0 &&
              <p>Matches: {assistantPreview.candidates.map(candidate => candidate.title).join(" · ")}</p>}
            {assistantPreview.requiresConfirmation && <button type="button" onClick={confirmAssistant}>
              Confirm {assistantPreview.destructive ? "deletion" : "change"}
            </button>}
            <button type="button" onClick={() => setAssistantPreview(null)}>Cancel</button>
          </div>}
        </form>
        {!edit && error && <p role="alert">{error}</p>}
        {!edit && deleted.length > 0 && <div className="undo" role="status">
          <span>{deleted.length > 1 ? "Deleted " + deleted.length + " items" : "Deleted “" + deleted[0].title + "”"}</span>
          <button onClick={undo}>Undo</button>
          <button aria-label="Dismiss undo" onClick={() => offerUndo([])}><X size={17} /></button>
        </div>}
        <ReminderPanel data={data} slot={slot} now={now} visible={page === "Today"} readRows={reminderRows} readAnswered={()=>answeredSlot(read())}/>
        {page === "Today" && (
          <div className="grid">
            <div>
              <section className="hero">
                <b>{timer ? "Focus session" : "Main task"}</b>
                {main ? (
                  <>
                    <div className="title">
                      {check(main)}
                      <button className="entry" onClick={() => open(main)}>
                        {main.title}
                      </button>
                    </div>
                    <p>
                      {suggestions.main?.task.id === main.id
                        ? suggestions.main.step || suggestions.main.why
                        : main.nextStep}
                    </p>
                    {taskDetails(main) && <small className="task-details">{taskDetails(main)}</small>}
                    {main.plannedAt && (
                      <small>Planned {stamp(main.plannedAt)}</small>
                    )}
                    <div className="actions">
                      {timer ? (
                        <>
                          <strong role="timer">
                            {left ? countdown : "Time up"}
                          </strong>
                          <button onClick={() => focus(0)}>
                            {left ? "Stop" : "Dismiss"}
                          </button>
                        </>
                      ) : (
                        <>
                          <button className="primary" onClick={() => focus(5)}>
                            <Play size={16} />
                            Start 5 min
                          </button>
                          <button onClick={() => focus(25)}>
                            Focus 25 min
                          </button>
                        </>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <h2>What’s worth starting today?</h2>
                    <button className="primary" onClick={() => open(blank())}>
                      <Plus size={18} />
                      Add a task
                    </button>
                  </>
                )}
              </section>
              <div className="bar">
                <h3>Up next</h3>
                <button onClick={() => go("Tasks")}>
                  All tasks <ChevronRight size={16} />
                </button>
              </div>
              {picks
                .filter((t) => t !== main)
                .slice(0, 2)
                .map(row)}
              {picks.length < 2 && <small>Room for another task</small>}
            </div>
            <aside>
              {outdated && <section id="old-check-in" tabIndex={-1}>
                <p role="status">That check-in is no longer active. Review Today for your current plan.</p>
                <button onClick={()=>setQuestionTag("")}>Close check-in reminder</button>
              </section>}
              {main && slot && answeredSlot(data,slot) !== slot && (
                <DailyCard key={slot + main.id + ":" + main.revision} task={main} slot={slot}
                  openServer={data.synced ? ()=>{
                    const panel = replyPanel.current;
                    const parent = panel?.parentElement?.closest("details");
                    if (!panel || !parent) return;
                    parent.open = panel.open = true;
                    const target = access.current?.value ? panel.querySelector("summary") : access.current;
                    target?.focus();
                    target?.scrollIntoView({block:"center"});
                  } : undefined}
                  submit={changeRequest => change(d => {
                    if (answeredSlot(d,slot) === slot || period(new Date().toISOString(), d.morning, d.evening) !== slot)
                      throw Error("This check-in has closed.");
                    const current = d.rows.find(t=>t.id===d.timer?.id && !t.done) ?? coach(d.rows,Date.now()).main?.task;
                    if (!current || current.id !== changeRequest.id || JSON.stringify(current) !== JSON.stringify(main))
                      throw Error("Your main task changed. Refresh and review it again.");
                    return {
                      ...d, answered: slot, rows: answer(d.rows, changeRequest),
                      timer: changeRequest.kind === "complete" && d.timer?.id === changeRequest.id ? null : d.timer,
                    };
                  })}/>
              )}
              {slot && answeredSlot(data,slot) === slot && <p role="status">{data.confirmed?.includes(slot)
                ? "Check-in confirmed on the server" : "Check-in saved on this device"}</p>}
              <section id="deadline-card" tabIndex={-1}>
                {alertTag && <div id="alerted-deadline">
                  <b>Deadline reminder</b>
                  {alerted ? <button className="entry" onClick={()=>open(alerted)}>
                    <span>{alerted.title}</span>
                    <small className="due">{stamp(alerted.dueAt!)}</small>
                  </button> : <p role="status">This deadline changed or is no longer open.</p>}
                  {data.synced && <>
                    <p role="status">{!online ? "Offline. Showing the saved copy." :
                      busy ? "Checking deadlines…" :
                      failure ? "Sync failed. Check your connection and private sync key, then retry." :
                      "Showing this device’s copy. Sync to check other devices and upload local edits."}</p>
                    <button disabled={busy || !online} onClick={()=>{
                      const input = access.current;
                      if (!input) return;
                      if (input.value && input.checkValidity()) {
                        void sync(input.value);
                        return;
                      }
                      const panel = input.closest("details");
                      if (panel) panel.open = true;
                      input.focus();
                      input.reportValidity();
                    }}>Sync this reminder</button>
                  </>}
                  <button onClick={()=>rememberAlert("")}>Close reminder</button>
                </div>}
                {(!alerted || alerted.id !== deadline?.id) && <>
                <b className="due">
                  <Flag size={16} />
                  Next deadline
                </b>
                {deadline ? (
                  <button className="entry" onClick={() => open(deadline)}>
                    {deadline.title}
                    <small className="due">
                      {Date.parse(deadline.dueAt!) < now ? "Overdue · " : ""}
                      {stamp(deadline.dueAt!)}
                    </small>
                  </button>
                ) : (
                  <p>No upcoming deadlines</p>
                )}
                </>}
                {overdue.length > 0 && (
                  <details>
                    <summary className="due">
                      Overdue ({overdue.length})
                    </summary>
                    {overdue.map(row)}
                  </details>
                )}
              </section>
              <section>
                <b>Today’s events</b>
                {calendar
                  .filter(
                    (t) =>
                      t.event && occursOn(t, today),
                  )
                  .sort(order)
                  .map(block)}
                <button
                  onClick={() => open(blank(true, toUtc(today, "12:00")))}
                >
                  <Plus size={16} />
                  Add event
                </button>
              </section>
            </aside>
          </div>
        )}
        {page === "Tasks" && (
          <>
            <h3>Open</h3>
            {rows.filter((t) => !t.event && !t.done).map(row)}
            {!rows.some((t) => !t.event && !t.done) && <p>No open tasks</p>}
            <h3>Completed</h3>
            {rows.filter((t) => t.done).map(row)}
          </>
        )}
        {page === "Calendar" && (
          <>
            <div className="bar">
              <button
                aria-label="Previous day"
                onClick={() => select(addDays(day, -1))}
              >
                <ChevronLeft />
              </button>
              <button onClick={() => select("")}>
                {display(day, { month: "long", year: "numeric" })} · Today
              </button>
              <button
                aria-label="Next day"
                onClick={() => select(addDays(day, 1))}
              >
                <ChevronRight />
              </button>
            </div>
            <div className="week">
              {weekDays(day).map((d) => (
                <div key={d} className={day === d ? "selected" : ""}>
                  <button aria-current={day === d ? "date" : undefined} onClick={() => select(d)}>
                    {display(d, { weekday: "short", day: "numeric" })}
                  </button>
                  {rows.filter(t => !t.event && !t.done && t.dueAt && dayKey(t.dueAt) === d)
                    .sort((a,b) => a.dueAt!.localeCompare(b.dueAt!))
                    .map(t => <button key={"due:" + t.id} className="block deadline" onClick={() => open(t)}>
                      <small>Due {timeKey(t.dueAt!)}</small>{t.title}
                    </button>)}
                  {calendar
                    .filter((t) => occursOn(t, d))
                    .sort(order)
                    .map(block)}
                </div>
              ))}
            </div>
            <button onClick={() => open(blank(true, toUtc(day, "12:00")))}>
              <Plus size={16} />
              Fixed event · {display(day)}
            </button>
            <DeadlineExport rows={rows} now={now}/>
            <details>
              <summary>Import calendar (.ics) · {snapshot?.events.length ?? 0} events</summary>
              <p>Local snapshot of all-day events and timed starts. Import again to refresh.
                Daily and weekly repeats without a fixed count show up to six months ahead.
                Monthly and yearly repeats and unclear times are skipped. Up to 2,000 repeat dates per file.</p>
              {snapshot?.importedAt && <p>Imported {stamp(snapshot.importedAt)}. Later changes in your calendar are not included.</p>}
              <input aria-label="Calendar file" type="file" accept=".ics,text/calendar"
                onChange={async e => {
                  const input = e.currentTarget;
                  const file = input.files?.[0];
                  if (!file) return;
                  input.value = "";
                  input.disabled = true;
                  stage(null);
                  warn("");
                  try {
                    if (file.size > 2000000) throw Error("Choose a file under 2 MB.");
                    stage({ ...parseCalendar(await file.text()), version: crypto.randomUUID(), importedAt: new Date().toISOString() });
                  } catch (error) {
                    warn(error instanceof Error ? error.message : "Cannot read calendar.");
                  } finally {
                    input.disabled = false;
                  }
                }} />
              {preview && <>
                <p role="status">{preview.events.length} events · {preview.skipped} skipped.
                  This replaces only imported events.{preview.skipped > 0 &&
                    " Skipped entries will disappear from your previous snapshot. Cancel to keep it."}</p>
                <button onClick={() => replaceSnapshot(preview)}>Use snapshot</button>
                <button onClick={() => stage(null)}>Cancel</button>
              </>}
              {snapshot && !preview &&
                <button onClick={() => replaceSnapshot()}>Clear imported events</button>}
            </details>
          </>
        )}
        <footer>
          <details>
            <summary>Check-in times · Tallinn</summary>
            <p>{data.follow && data.shared ? "Following the private server. Saving a local time stops following." :
              "Save times on this device first. Sharing is optional."}</p>
            <form key={[data.morning,data.evening].join("/")} onSubmit={e=>{
              e.preventDefault();
              const fields = new FormData(e.currentTarget);
              const morning = String(fields.get("morning"));
              const evening = String(fields.get("evening"));
              notifyTimes("");
              change(d=>{
                if (morning >= evening) throw Error("Morning must come before evening.");
                return {...d,morning,evening,follow:false};
              });
            }}>
              <label>Morning<input type="time" required name="morning" defaultValue={data.morning ?? "08:30"}/></label>
              <label>Evening<input type="time" required name="evening" defaultValue={data.evening ?? "20:30"}/></label>
              <button disabled={sharing}>Save times</button>
            </form>
            {data.shared && <>
              <p>Server · {data.shared.morning} and {data.shared.evening}. Shared times control server questions and enabled check-in alerts.</p>
              {!data.follow && <button disabled={sharing || busy} onClick={()=>{
                notifyTimes("");
                void change(d=>{
                  if (!d.shared || d.shared.revision!==data.shared?.revision)
                    throw Error("Shared times changed. Sync and compare again.");
                  return {...d,follow:true,morning:d.shared.morning,evening:d.shared.evening};
                });
              }}>Follow server times</button>}
              {!data.follow && <button disabled={sharing || busy || !online} onClick={shareTimes}>
                Share saved times · {data.morning ?? "08:30"} and {data.evening ?? "20:30"}
              </button>}
            </>}
            <p role="status">{timeNote}</p>
          </details>
          {receipt && <small role="status">Check-in awaiting verification</small>}
          <details>
            <summary>Private sync · Europe/Tallinn</summary>
            <p>Sync tasks and manual events with your private Daymark server.
              Imported calendars and timers stay on this device. Conflicting edits appear as separate tasks.</p>
            <form onSubmit={e => {
              e.preventDefault();
              const input = e.currentTarget.elements.namedItem("access") as HTMLInputElement;
              const submitter = (e.nativeEvent as SubmitEvent).submitter;
              void sync(input.value, submitter?.id === "start-sync");
            }}>
              <label>Server access key
                <input ref={access} defaultValue={data.deviceToken ?? ""} readOnly={automatic || busy} type="password" autoComplete="off" name="access" required pattern="[0-9a-f]{64}" />
              </label>
              <button disabled={busy}>{busy ? "Syncing…" : "Sync now"}</button>
              {!automatic && <button id="start-sync" disabled={busy}>Auto-sync this session</button>}
            </form>
            <div className="device-pairing">
              <h3>One-time sign-in for a new device</h3>
              <p>Pair a new Mac, Mac mini or phone without sharing the master key. The code works once and expires after 10 minutes.</p>
              <label>New device name
                <input value={deviceLabel} onChange={event=>setDeviceLabel(event.target.value)} maxLength={80} placeholder="iPhone, Mac mini…" />
              </label>
              <label>One-time sign-in code
                <input value={pairingCode} onChange={event=>setPairingCode(event.target.value.toUpperCase())} inputMode="text" maxLength={8} pattern="[A-Z2-9]{8}" placeholder="ABCDEFGH" />
              </label>
              <div className="actions">
                <button type="button" onClick={pairDevice}>Pair this device</button>
                <button type="button" onClick={createPairingCode}>Create code on this device</button>
                <button type="button" onClick={loadDevices}>Manage paired devices</button>
              </div>
              {devices.length > 0 && <ul aria-label="Paired devices">
                {devices.map(device=><li key={device.id}>
                  {device.label} · {device.revoked_at ? "Revoked" : "Active"}
                  {!device.revoked_at && <button type="button" onClick={()=>revokeDevice(device.id)}>Revoke</button>}
                </li>)}
              </ul>}
              <p role="status">{pairingNote}</p>
            </div>
            {automatic && <button disabled={busy} onClick={()=>{
              enable(false);
              if (access.current) access.current.value = "";
              setFailure(null);
              report("Auto-sync stopped. Access key cleared.");
            }}>Stop auto-sync</button>}
            <p>Auto-sync runs after edits and every 30 seconds while visible. Reloading ends the session.</p>
            <ServerReply online={online} syncing={busy} sync={async token=>{
              if (await sync(token)) navigate("check-in");
            }} panel={replyPanel} slot={slot && answeredSlot(data,slot)!==slot ? slot : null}
              main={main} uncertain={receipt} remember={setReceipt} access={access} current={expectedSlot=>{
              const d = read();
              const live = period(new Date().toISOString(),d.morning,d.evening);
              if (!live || live!==expectedSlot || answeredSlot(d,live)===live) return;
              if (JSON.stringify(d.rows)!==JSON.stringify(d.synced)) return;
              return d.rows.find(t=>t.id===d.timer?.id && !t.done) ?? coach(d.rows,Date.now()).main?.task;
            }} refresh={async (token,answered,saved)=>{
              // Record the slot only after the local task has caught up.
              await sync(token);
              await change(d=>d.rows.some(row=>JSON.stringify(row)===JSON.stringify(saved)) ? {...d,answered} : d);
            }}/>
            <p role="status">{syncStatus}</p>
            {failure === "history" && <div>
              <p>This happens after the server database is replaced or restored. Merging adds this device’s
                tasks and keeps the latest version of each. Where versions differ, the other one becomes a Conflict task to review.</p>
              <button disabled={busy || !online} onClick={()=>{
                if (access.current?.reportValidity()) void sync(access.current.value,false,true);
              }}>Merge this device with the server</button>
            </div>}
            <PushSettings key={data.shared?.revision} access={access}/>
          </details>
          {automatic && <small>Auto-sync on · {busy ? "Checking…" : dirty ? "Local changes pending" : "No pending edits"}</small>}
          {!automatic && <small>{!data.synced ? "Saved locally" : !dirty ? "Local copy · manual sync" : "Local changes pending"}</small>}
          {data.verifiedAt && <small>Last verified sync · {local(data.verifiedAt)} Tallinn</small>}
          {!online && <small role="status">Offline · {automatic ? "Sync resumes on reconnect" : "Edits stay on this device"}</small>}
          {failure && <div role="status">
            {failure !== "retry" ? "Sync paused. Open Private sync for details." :
              automatic ? "Sync interrupted. Will retry while open." : "Sync interrupted. Retry in Private sync."}
            {failure === "retry" && automatic && <button disabled={busy || !online}
              onClick={()=>{ if (access.current?.value) void sync(access.current.value); }}>Retry now</button>}
          </div>}
          <BackupPanel rows={data.rows} apply={backup =>
            change(d => ({ ...d, rows: mergeBackup(d.rows, backup).rows }))}/>
          <OfflineAccess/>
        </footer>
      </main>
      <dialog ref={dialog} onCancel={() => open(null)} aria-label="Editor">
        {edit && (
          <form
            key={edit.id}
            onChange={event=>{
              if (edit.revision || edit.event || !["plan","due","count","repeat"].includes(event.target.getAttribute("name") ?? "")) return;
              warn("");
              const fields = new FormData(event.currentTarget);
              const interval = Number(fields.get("repeat"));
              if (!interval) return describeSeries("");
              function instant(name:string, label:string) {
                const value = String(fields.get(name) ?? "");
                if (!value) return null;
                try { return toUtc(value.slice(0,10),value.slice(11,16)); }
                catch { throw Error(label+" needs a unique Tallinn time. Choose another hour."); }
              }
              try {
                const items = repeat([], {...edit,title:"Preview",plannedAt:instant("plan","Planned start"),
                  dueAt:instant("due","Deadline")},interval,Number(fields.get("count")));
                const last = items[items.length-1];
                describeSeries(items.length+" occurrences · Last start "+local(last.plannedAt).replace("T"," ")+
                  (last.dueAt ? " · Last deadline "+local(last.dueAt).replace("T"," ") : "")+" Tallinn");
              } catch (e) {
                describeSeries(e instanceof Error ? e.message : "Check the schedule.");
              }
            }}
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              const field = (k: string) => String(form.get(k) ?? "").trim();
              const instant = (k: string) =>
                field(k)
                  ? toUtc(field(k).slice(0, 10), field(k).slice(11, 16))
                  : null;
              try {
                update({
                  ...edit,
                  title: field("title"),
                  nextStep: field("step") || null,
                  area: field("area") || undefined,
                  estimateMinutes: field("estimate") ? Number(field("estimate")) : undefined,
                  plannedAt: instant("plan"),
                  dueAt: instant("due"),
                }, Number(field("repeat")), Number(field("count")));
              } catch {
                warn(
                  "Choose a valid Tallinn time outside the skipped or repeated hour.",
                );
              }
            }}
          >
            <div className="bar">
              <h2>
                {edit.revision ? "Edit" : "New"} {edit.event ? "event" : "task"}
              </h2>
              <button
                type="button"
                aria-label="Close"
                onClick={() => open(null)}
              >
                <X />
              </button>
            </div>
            <label>
              Title
              <input
                name="title"
                autoFocus
                defaultValue={edit.title}
                required
                maxLength={180}
              />
            </label>
            {!edit.event && (
              <label>
                {edit.moves >= 2 ? "Try a smaller step" : "Next step"}
                <input name="step" defaultValue={edit.nextStep ?? ""} />
              </label>
            )}
            <label>
              {edit.event ? "Fixed time" : "Planned start"} · Tallinn
              <input
                type="datetime-local"
                required={edit.event}
                name="plan"
                defaultValue={local(edit.plannedAt)}
              />
            </label>
            {!edit.event && (
              <label>
                Deadline · Tallinn
                <input
                  type="datetime-local"
                  name="due"
                  defaultValue={local(edit.dueAt)}
                />
              </label>
            )}
            {!edit.event && (
              <details className="task-fields" open={!!(edit.area || edit.estimateMinutes)}>
                <summary>Area and estimate</summary>
                <label>Area
                  <input name="area" maxLength={60} defaultValue={edit.area ?? ""} placeholder="Study, home, work…" />
                </label>
                <label>Estimate in minutes
                  <input name="estimate" type="number" inputMode="numeric" min="1" step="1"
                    defaultValue={edit.estimateMinutes ?? ""} />
                </label>
              </details>
            )}
            {!edit.event && !edit.revision && (
              <div className="repeat">
                <label>Repeat
                  <select name="repeat" defaultValue="0">
                    <option value="0">Once</option>
                    <option value="1">Daily</option>
                    <option value="7">Weekly</option>
                  </select>
                </label>
                <label>Total occurrences (2–52)
                  <input name="count" type="number" step="any" defaultValue="4"/>
                </label>
                {seriesPreview && <small role="status">{seriesPreview}</small>}
                <small>Each occurrence can be edited and completed separately.</small>
              </div>
            )}
            {error && <p role="alert">{error}</p>}
            <button className="primary">Save</button>
            {edit.revision > 0 && <div className="actions delete">
              <button type="button" onClick={() => discard(edit)}>
                <Trash2 size={16} />
                Delete {edit.event ? "event" : "task"}
              </button>
              {!edit.done && seriesFrom(rows, edit).length > 1 && <button type="button" onClick={() => discard(edit, true)}>
                Delete this and {seriesFrom(rows, edit).length - 1} later
              </button>}
            </div>}
          </form>
        )}
      </dialog>
    </>
  );
  function order(a: CalendarEntry, b: CalendarEntry) {
    if (!a.plannedAt || !b.plannedAt) return Number(!!a.plannedAt) - Number(!!b.plannedAt);
    return a.plannedAt!.localeCompare(b.plannedAt!);
  }
  function block(t: CalendarEntry) {
    if (t.id.startsWith("import:")) return (
      <div className="block fixed" key={t.id}>
        <small>{t.allDay ? "All day" : timeKey(t.plannedAt!)} · Read only</small>{t.title}
      </div>
    );
    return (
      <button
        key={t.id}
        className={
          "block " + (t.event ? "fixed " : "") + (t.done ? "done" : "")
        }
        onClick={() => open(t)}
      >
        <small>
          {t.event ? <LockKeyhole size={13} /> : null} {timeKey(t.plannedAt!)}
        </small>
        {t.title}
      </button>
    );
  }
}
// Read once before starting, so damaged or blocked storage never leaves an empty page.
function damaged() {
  try {
    const raw = localStorage.getItem(key);
    try { if (raw) readable(raw); }
    catch { return { raw }; }
  } catch { return { raw: null }; }
}
const problem = damaged();
createRoot(document.getElementById("root")!).render(
  problem ? <Recovery storageKey={key} raw={problem.raw}/> : <App />);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {
    console.warn("Daymark could not enable offline startup.");
  });
}
