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
  catch { throw Error("The saved tasks on this device canâ€™t be read. Reload Daymark to recover them."); }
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
  return display(dayKey(value)) + " Â· " + timeKey(value);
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
import { timeoutSignal } from "./timeout.ts";
import { requestException } from "./request-error.ts";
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
  const [createdCode, showCode] = useState("");
  const [deviceLabel, setDeviceLabel] = useState("");
  const [devices, setDevices] = useState<readonly {id:string; label:string; created_at:number; revoked_at:number|null}[]>([]);
  useEffect(() => {
    if (data.deviceToken && access.current && !access.current.value) access.current.value = data.deviceToken;
  }, [data.deviceToken]);
  async function createPairingCode() {
    const token = access.current?.value;
    if (!token) return setPairingNote("Enter the owner key above before creating a sign-in code.");
    try {
      const response = await fetch("/api/device/invite", {
        method:"POST", headers:{Authorization:"Bearer "+token}, redirect:"error", cache:"no-store",
        signal:timeoutSignal(6000),
      });
      if (!response.ok) throw Error(response.status===401 ? "Only the owner key can create sign-in codes." : "Could not create a sign-in code.");
      const result = await response.json();
      if (typeof result.code !== "string") throw Error("The server returned an invalid sign-in code.");
      showCode(result.code);
      setPairingNote("Use this code once on the new device. It expires in 10 minutes.");
    } catch (error) { setPairingNote(requestException(error, "Could not create a sign-in code.")); }
  }
  async function pairDevice() {
    const code = pairingCode.trim().toUpperCase();
    if (!/^[A-Z2-9]{8}$/.test(code)) return setPairingNote("Enter the 8-character sign-in code.");
    try {
      const response = await fetch("/api/device/pair", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({code,label:deviceLabel.trim() || "New device"}),
        redirect:"error", cache:"no-store", signal:timeoutSignal(6000),
      });
      if (!response.ok) throw Error(response.status===401 ? "This code is invalid, expired or already used." : "Could not pair this device.");
      const result = await response.json();
      if (typeof result.token !== "string" || !/^[0-9a-f]{64}$/.test(result.token)) throw Error("The server returned an invalid device token.");
      if (!await change(d => ({...d,deviceToken:result.token}))) throw Error("Could not save this device token locally.");
      if (access.current) access.current.value = result.token;
      setPairingNote("This device is paired. Sync to load your private planner.");
    } catch (error) { setPairingNote(requestException(error, "Could not pair this device.")); }
  }
  async function loadDevices() {
    const token = access.current?.value;
    if (!token) return setPairingNote("Enter the owner key on the trusted device first.");
    try {
      const response = await fetch("/api/device/list", {headers:{Authorization:"Bearer "+token},redirect:"error",cache:"no-store",signal:timeoutSignal(6000)});
      if (!response.ok) throw Error("Only the owner device can manage paired devices.");
      const result = await response.json();
      if (!Array.isArray(result.devices)) throw Error("The server returned an invalid device list.");
      setDevices(result.devices);
      setPairingNote("Paired devices refreshed.");
    } catch (error) { setPairingNote(requestException(error, "Could not load paired devices.")); }
  }
  async function revokeDevice(id:string) {
    const token = access.current?.value;
    if (!token) return setPairingNote("Enter the owner key on the trusted device first.");
    try {
      const response = await fetch("/api/device/revoke", {method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({id}),redirect:"error",cache:"no-store",signal:timeoutSignal(6000)});
      if (!response.ok) throw Error("Could not revoke this device.");
      setDevices(current=>current.map(device=>device.id===id ? {...device,revoked_at:Date.now()} : device));
      setPairingNote("Device access revoked.");
    } catch (error) { setPairingNote(requestException(error, "Could not revoke this device.")); }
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
        notifyTimes("Verified shared times Â· "+morning+" and "+evening+".");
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
      ? (left ? countdown : "Time up") + " Â· Daymark"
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
#~<öÚ$z{-®éÜj×¡‘…ä°€´Ä¤¥ô(€€€€€€€€€€€€€€ø(€€€€€€€€€€€€€€€€ñ¡•ÙÉ½¹1•™Ð€¼ø(€€€€€€€€€€€€€€ð½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸½¹±¥¬õì ¤€ôøÍ•±•Ð ˆˆ¥ôø(€€€€€€€€€€€€€€€í‘¥ÍÁ±…ä¡‘…ä°ìµ½¹Ñ è€‰±½¹œˆ°å•…Èè€‰¹Õµ•É¥Œˆô¥ôƒ
ÜQ½‘…ä(€€€€€€€€€€€€€€ð½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸(€€€€€€€€€€€€€€€…É¥„µ±…‰•°ô‰9•áÐ‘…äˆ(€€€€€€€€€€€€€€€½¹±¥¬õì ¤€ôøÍ•±•Ð¡…‘‘…åÌ¡‘…ä°€Ä¤¥ô(€€€€€€€€€€€€€€ø(€€€€€€€€€€€€€€€€ñ¡•ÙÉ½¹I¥¡Ð€¼ø(€€€€€€€€€€€€€€ð½‰ÕÑÑ½¸ø(€€€€€€€€€€€€ð½‘¥Øø(€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰Ý••¬ˆø(€€€€€€€€€€€€€íÝ••­…åÌ¡‘…ä¤¹µ…À ¡¤€ôø€ (€€€€€€€€€€€€€€€€ñ‘¥Ø­•äõí‘ô±…ÍÍ9…µ”õí‘…ä€ôôô€ü€‰Í•±•Ñ•ˆ€è€ˆ‰ôø(€€€€€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸…É¥„µÕÉÉ•¹Ðõí‘…ä€ôôô€ü€‰‘…Ñ”ˆ€èÕ¹‘•™¥¹•‘ô½¹±¥¬õì ¤€ôøÍ•±•Ð¡¥ôø(€€€€€€€€€€€€€€€€€€€í‘¥ÍÁ±…ä¡°ìÝ••­‘…äè€‰Í¡½ÉÐˆ°‘…äè€‰¹Õµ•É¥Œˆô¥ô(€€€€€€€€€€€€€€€€€€ð½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€€€€íÉ½ÝÌ¹™¥±Ñ•È¡Ð€ôø€…Ð¹•Ù•¹Ð€˜˜€…Ð¹‘½¹”€˜˜Ð¹‘Õ•Ð€˜˜‘…å-•ä¡Ð¹‘Õ•Ð¤€ôôô¤(€€€€€€€€€€€€€€€€€€€€¹Í½ÉÐ ¡„±ˆ¤€ôø„¹‘Õ•Ð„¹±½…±•½µÁ…É”¡ˆ¹‘Õ•Ð„¤¤(€€€€€€€€€€€€€€€€€€€€¹µ…À¡Ð€ôø€ñ‰ÕÑÑ½¸­•äõì‰‘Õ”èˆ€¬Ð¹¥‘ô±…ÍÍ9…µ”ô‰‰±½¬‘•…‘±¥¹”ˆ½¹±¥¬õì ¤€ôø½Á•¸¡Ð¥ôø(€€€€€€€€€€€€€€€€€€€€€€ñÍµ…±°ùÕ”íÑ¥µ•-•ä¡Ð¹‘Õ•Ð„¥ôð½Íµ…±°ùíÐ¹Ñ¥Ñ±•ô(€€€€€€€€€€€€€€€€€€€€ð½‰ÕÑÑ½¸ø¥ô(€€€€€€€€€€€€€€€€€í…±•¹‘…È(€€€€€€€€€€€€€€€€€€€€¹™¥±Ñ•È ¡Ð¤€ôø½ÕÉÍ=¸¡Ð°¤¤(€€€€€€€€€€€€€€€€€€€€¹Í½ÉÐ¡½É‘•È¤(€€€€€€€€€€€€€€€€€€€€¹µ…À¡‰±½¬¥ô(€€€€€€€€€€€€€€€€ð½‘¥Øø(€€€€€€€€€€€€€€¤¥ô(€€€€€€€€€€€€ð½‘¥Øø(€€€€€€€€€€€€ñ‰ÕÑÑ½¸½¹±¥¬õì ¤€ôø½Á•¸¡‰±…¹¬¡ÑÉÕ”°Ñ½UÑŒ¡‘…ä°€ˆÄÈèÀÀˆ¤¤¥ôø(€€€€€€€€€€€€€€ñA±ÕÌÍ¥é”õìÄÙô€¼ø(€€€€€€€€€€€€€¥á••Ù•¹Ðƒ
Üí‘¥ÍÁ±…ä¡‘…ä¥ô(€€€€€€€€€€€€ð½‰ÕÑÑ½¸ø(€€€€€€€€€€€€ñ•…‘±¥¹•áÁ½ÉÐÉ½ÝÌõíÉ½ÝÍô¹½Üõí¹½Ýô¼ø(€€€€€€€€€€€€ñ‘•Ñ…¥±Ìø(€€€€€€€€€€€€€€ñÍÕµµ…Éäù%µÁ½ÉÐ…±•¹‘…È€ ¹¥Ì¤ƒ
ÜíÍ¹…ÁÍ¡½Ðü¹•Ù•¹ÑÌ¹±•¹Ñ €üü€Áô•Ù•¹ÑÌð½ÍÕµµ…Éäø(€€€€€€€€€€€€€€ñÀù1½…°Í¹…ÁÍ¡½Ð½˜…±°µ‘…ä•Ù•¹ÑÌ…¹Ñ¥µ•ÍÑ…ÉÑÌ¸%µÁ½ÉÐ……¥¸Ñ¼É•™É•Í ¸(€€€€€€€€€€€€€€€…¥±ä…¹Ý••­±äÉ•Á•…ÑÌÝ¥Ñ¡½ÕÐ„™¥á•½Õ¹ÐÍ¡½ÜÕÀÑ¼Í¥àµ½¹Ñ¡Ì…¡•…¸(€€€€€€€€€€€€€€€5½¹Ñ¡±ä…¹å•…É±äÉ•Á•…ÑÌ…¹Õ¹±•…ÈÑ¥µ•Ì…É”Í­¥ÁÁ•¸UÀÑ¼€È°ÀÀÀÉ•Á•…Ð‘…Ñ•ÌÁ•È™¥±”¸ð½Àø(€€€€€€€€€€€€€íÍ¹…ÁÍ¡½Ðü¹¥µÁ½ÉÑ•‘Ð€˜˜€ñÀù%µÁ½ÉÑ•íÍÑ…µÀ¡Í¹…ÁÍ¡½Ð¹¥µÁ½ÉÑ•‘Ð¥ô¸1…Ñ•È¡…¹•Ì¥¸å½ÕÈ…±•¹‘…È…É”¹½Ð¥¹±Õ‘•¸ð½Àùô(€€€€€€€€€€€€€€ñ¥¹ÁÕÐ…É¥„µ±…‰•°ô‰…±•¹‘…È™¥±”ˆÑåÁ”ô‰™¥±”ˆ…•ÁÐôˆ¹¥Ì±Ñ•áÐ½…±•¹‘…Èˆ(€€€€€€€€€€€€€€€½¹¡…¹”õí…Íå¹Œ”€ôøì(€€€€€€€€€€€€€€€€€½¹ÍÐ¥¹ÁÕÐ€ô”¹ÕÉÉ•¹ÑQ…É•Ðì(€€€€€€€€€€€€€€€€€½¹ÍÐ™¥±”€ô¥¹ÁÕÐ¹™¥±•Ìü¹lÁtì(€€€€€€€€€€€€€€€€€¥˜€ …™¥±”¤É•ÑÕÉ¸ì(€€€€€€€€€€€€€€€€€¥¹ÁÕÐ¹Ù…±Õ”€ô€ˆˆì(€€€€€€€€€€€€€€€€€¥¹ÁÕÐ¹‘¥Í…‰±•€ôÑÉÕ”ì(€€€€€€€€€€€€€€€€€ÍÑ…”¡¹Õ±°¤ì(€€€€€€€€€€€€€€€€€Ý…É¸ ˆˆ¤ì(€€€€€€€€€€€€€€€€€ÑÉäì(€€€€€€€€€€€€€€€€€€€¥˜€¡™¥±”¹Í¥é”€ø€ÈÀÀÀÀÀÀ¤Ñ¡É½ÜÉÉ½È ‰¡½½Í”„™¥±”Õ¹‘•È€È5¸ˆ¤ì(€€€€€€€€€€€€€€€€€€€ÍÑ…”¡ì€¸¸¹Á…ÉÍ•…±•¹‘…È¡…Ý…¥Ð™¥±”¹Ñ•áÐ ¤¤°Ù•ÉÍ¥½¸èÉåÁÑ¼¹É…¹‘½µUU% ¤°¥µÁ½ÉÑ•‘Ðè¹•Ü…Ñ” ¤¹Ñ½%M=MÑÉ¥¹œ ¤ô¤ì(€€€€€€€€€€€€€€€€€ô…Ñ €¡•ÉÉ½È¤ì(€€€€€€€€€€€€€€€€€€€Ý…É¸¡•ÉÉ½È¥¹ÍÑ…¹•½˜ÉÉ½È€ü•ÉÉ½È¹µ•ÍÍ…”€è€‰…¹¹½ÐÉ•……±•¹‘…È¸ˆ¤ì(€€€€€€€€€€€€€€€€€ô™¥¹…±±äì(€€€€€€€€€€€€€€€€€€€¥¹ÁÕÐ¹‘¥Í…‰±•€ô™…±Í”ì(€€€€€€€€€€€€€€€€€ô(€€€€€€€€€€€€€€€õô€¼ø(€€€€€€€€€€€€€íÁÉ•Ù¥•Ü€˜˜€ðø(€€€€€€€€€€€€€€€€ñÀÉ½±”ô‰ÍÑ…ÑÕÌˆùíÁÉ•Ù¥•Ü¹•Ù•¹ÑÌ¹±•¹Ñ¡ô•Ù•¹ÑÌƒ
ÜíÁÉ•Ù¥•Ü¹Í­¥ÁÁ•‘ôÍ­¥ÁÁ•¸(€€€€€€€€€€€€€€€€€Q¡¥ÌÉ•Á±…•Ì½¹±ä¥µÁ½ÉÑ••Ù•¹ÑÌ¹íÁÉ•Ù¥•Ü¹Í­¥ÁÁ•€ø€À€˜˜(€€€€€€€€€€€€€€€€€€€€ˆM­¥ÁÁ••¹ÑÉ¥•ÌÝ¥±°‘¥Í…ÁÁ•…È™É½´å½ÕÈÁÉ•Ù¥½ÕÌÍ¹…ÁÍ¡½Ð¸…¹•°Ñ¼­••À¥Ð¸‰ôð½Àø(€€€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸½¹±¥¬õì ¤€ôøÉ•Á±…•M¹…ÁÍ¡½Ð¡ÁÉ•Ù¥•Ü¥ôùUÍ”Í¹…ÁÍ¡½Ðð½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸½¹±¥¬õì ¤€ôøÍÑ…”¡¹Õ±°¥ôù…¹•°ð½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€ð¼ùô(€€€€€€€€€€€€€íÍ¹…ÁÍ¡½Ð€˜˜€…ÁÉ•Ù¥•Ü€˜˜(€€€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸½¹±¥¬õì ¤€ôøÉ•Á±…•M¹…ÁÍ¡½Ð ¥ôù±•…È¥µÁ½ÉÑ••Ù•¹ÑÌð½‰ÕÑÑ½¸ùô(€€€€€€€€€€€€ð½‘•Ñ…¥±Ìø(€€€€€€€€€€ð¼ø(€€€€€€€€¥ô(€€€€€€€€ñ™½½Ñ•Èø(€€€€€€€€€€ñ‘•Ñ…¥±Ìø(€€€€€€€€€€€€ñÍÕµµ…Éäù¡•¬µ¥¸Ñ¥µ•Ìƒ
ÜQ…±±¥¹¸ð½ÍÕµµ…Éäø(€€€€€€€€€€€€ñÀùí‘…Ñ„¹™½±±½Ü€˜˜‘…Ñ„¹Í¡…É•€ü€‰½±±½Ý¥¹œÑ¡”ÁÉ¥Ù…Ñ”Í•ÉÙ•È¸M…Ù¥¹œ„±½…°Ñ¥µ”ÍÑ½ÁÌ™½±±½Ý¥¹œ¸ˆ€è(€€€€€€€€€€€€€€‰M…Ù”Ñ¥µ•Ì½¸Ñ¡¥Ì‘•Ù¥”™¥ÉÍÐ¸M¡…É¥¹œ¥Ì½ÁÑ¥½¹…°¸‰ôð½Àø(€€€€€€€€€€€€ñ™½É´­•äõím‘…Ñ„¹µ½É¹¥¹œ±‘…Ñ„¹•Ù•¹¥¹t¹©½¥¸ ˆ¼ˆ¥ô½¹MÕ‰µ¥Ðõí”ôùì(€€€€€€€€€€€€€”¹ÁÉ•Ù•¹Ñ•™…Õ±Ð ¤ì(€€€€€€€€€€€€€½¹ÍÐ™¥•±‘Ì€ô¹•Ü½Éµ…Ñ„¡”¹ÕÉÉ•¹ÑQ…É•Ð¤ì(€€€€€€€€€€€€€½¹ÍÐµ½É¹¥¹œ€ôMÑÉ¥¹œ¡™¥•±‘Ì¹•Ð ‰µ½É¹¥¹œˆ¤¤ì(€€€€€€€€€€€€€½¹ÍÐ•Ù•¹¥¹œ€ôMÑÉ¥¹œ¡™¥•±‘Ì¹•Ð ‰•Ù•¹¥¹œˆ¤¤ì(€€€€€€€€€€€€€¹½Ñ¥™åQ¥µ•Ì ˆˆ¤ì(€€€€€€€€€€€€€¡…¹”¡ôùì(€€€€€€€€€€€€€€€¥˜€¡µ½É¹¥¹œ€øô•Ù•¹¥¹œ¤Ñ¡É½ÜÉÉ½È ‰5½É¹¥¹œµÕÍÐ½µ”‰•™½É”•Ù•¹¥¹œ¸ˆ¤ì(€€€€€€€€€€€€€€€É•ÑÕÉ¸ì¸¸¹±µ½É¹¥¹œ±•Ù•¹¥¹œ±™½±±½Üé™…±Í•ôì(€€€€€€€€€€€€€ô¤ì(€€€€€€€€€€€õôø(€€€€€€€€€€€€€€ñ±…‰•°ù5½É¹¥¹œñ¥¹ÁÕÐÑåÁ”ô‰Ñ¥µ”ˆÉ•ÅÕ¥É•¹…µ”ô‰µ½É¹¥¹œˆ‘•™…Õ±ÑY…±Õ”õí‘…Ñ„¹µ½É¹¥¹œ€üü€ˆÀàèÌÀ‰ô¼øð½±…‰•°ø(€€€€€€€€€€€€€€ñ±…‰•°ùÙ•¹¥¹œñ¥¹ÁÕÐÑåÁ”ô‰Ñ¥µ”ˆÉ•ÅÕ¥É•¹…µ”ô‰•Ù•¹¥¹œˆ‘•™…Õ±ÑY…±Õ”õí‘…Ñ„¹•Ù•¹¥¹œ€üü€ˆÈÀèÌÀ‰ô¼øð½±…‰•°ø(€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸‘¥Í…‰±•õíÍ¡…É¥¹ôùM…Ù”Ñ¥µ•Ìð½‰ÕÑÑ½¸ø(€€€€€€€€€€€€ð½™½É´ø(€€€€€€€€€€€í‘…Ñ„¹Í¡…É•€˜˜€ðø(€€€€€€€€€€€€€€ñÀùM•ÉÙ•Èƒ
Üí‘…Ñ„¹Í¡…É•¹µ½É¹¥¹ô…¹í‘…Ñ„¹Í¡…É•¹•Ù•¹¥¹ô¸M¡…É•Ñ¥µ•Ì½¹ÑÉ½°Í•ÉÙ•ÈÅÕ•ÍÑ¥½¹Ì…¹•¹…‰±•¡•¬µ¥¸…±•ÉÑÌ¸ð½Àø(€€€€€€€€€€€€€ì…‘…Ñ„¹™½±±½Ü€˜˜€ñ‰ÕÑÑ½¸‘¥Í…‰±•õíÍ¡…É¥¹œñð‰ÕÍåô½¹±¥¬õì ¤ôùì(€€€€€€€€€€€€€€€¹½Ñ¥™åQ¥µ•Ì ˆˆ¤ì(€€€€€€€€€€€€€€€Ù½¥¡…¹”¡ôùì(€€€€€€€€€€€€€€€€€¥˜€ …¹Í¡…É•ñð¹Í¡…É•¹É•Ù¥Í¥½¸„ôõ‘…Ñ„¹Í¡…É•ü¹É•Ù¥Í¥½¸¤(€€€€€€€€€€€€€€€€€€€Ñ¡É½ÜÉÉ½È ‰M¡…É•Ñ¥µ•Ì¡…¹•¸Må¹Œ…¹½µÁ…É”……¥¸¸ˆ¤ì(€€€€€€€€€€€€€€€€€É•ÑÕÉ¸ì¸¸¹±™½±±½ÜéÑÉÕ”±µ½É¹¥¹œé¹Í¡…É•¹µ½É¹¥¹œ±•Ù•¹¥¹œé¹Í¡…É•¹•Ù•¹¥¹ôì(€€€€€€€€€€€€€€€ô¤ì(€€€€€€€€€€€€€õôù½±±½ÜÍ•ÉÙ•ÈÑ¥µ•Ìð½‰ÕÑÑ½¸ùô(€€€€€€€€€€€€€ì…‘…Ñ„¹™½±±½Ü€˜˜€ñ‰ÕÑÑ½¸‘¥Í…‰±•õíÍ¡…É¥¹œñð‰ÕÍäñð€…½¹±¥¹•ô½¹±¥¬õíÍ¡…É•Q¥µ•Íôø(€€€€€€€€€€€€€€€M¡…É”Í…Ù•Ñ¥µ•Ìƒ
Üí‘…Ñ„¹µ½É¹¥¹œ€üü€ˆÀàèÌÀ‰ô…¹í‘…Ñ„¹•Ù•¹¥¹œ€üü€ˆÈÀèÌÀ‰ô(€€€€€€€€€€€€€€ð½‰ÕÑÑ½¸ùô(€€€€€€€€€€€€ð¼ùô(€€€€€€€€€€€€ñÀÉ½±”ô‰ÍÑ…ÑÕÌˆùíÑ¥µ•9½Ñ•ôð½Àø(€€€€€€€€€€ð½‘•Ñ…¥±Ìø(€€€€€€€€€íÉ••¥ÁÐ€˜˜€ñÍµ…±°É½±”ô‰ÍÑ…ÑÕÌˆù¡•¬µ¥¸…Ý…¥Ñ¥¹œÙ•É¥™¥…Ñ¥½¸ð½Íµ…±°ùô(€€€€€€€€€€ñ‘•Ñ…¥±Ìø(€€€€€€€€€€€€ñÍÕµµ…ÉäùAÉ¥Ù…Ñ”Íå¹Œƒ
ÜÕÉ½Á”½Q…±±¥¹¸ð½ÍÕµµ…Éäø(€€€€€€€€€€€€ñÀùMå¹ŒÑ…Í­Ì…¹µ…¹Õ…°•Ù•¹ÑÌÝ¥Ñ å½ÕÈÁÉ¥Ù…Ñ”…åµ…É¬Í•ÉÙ•È¸(€€€€€€€€€€€€€%µÁ½ÉÑ•…±•¹‘…ÉÌ…¹Ñ¥µ•ÉÌÍÑ…ä½¸Ñ¡¥Ì‘•Ù¥”¸½¹™±¥Ñ¥¹œ•‘¥ÑÌ…ÁÁ•…È…ÌÍ•Á…É…Ñ”Ñ…Í­Ì¸ð½Àø(€€€€€€€€€€€€ñ™½É´½¹MÕ‰µ¥Ðõí”€ôøì(€€€€€€€€€€€€€”¹ÁÉ•Ù•¹Ñ•™…Õ±Ð ¤ì(€€€€€€€€€€€€€½¹ÍÐ¥¹ÁÕÐ€ô”¹ÕÉÉ•¹ÑQ…É•Ð¹•±•µ•¹ÑÌ¹¹…µ•‘%Ñ•´ ‰…•ÍÌˆ¤…Ì!Q51%¹ÁÕÑ±•µ•¹Ðì(€€€€€€€€€€€€€½¹ÍÐÍÕ‰µ¥ÑÑ•È€ô€¡”¹¹…Ñ¥Ù•Ù•¹Ð…ÌMÕ‰µ¥ÑÙ•¹Ð¤¹ÍÕ‰µ¥ÑÑ•Èì(€€€€€€€€€€€€€Ù½¥Íå¹Œ¡¥¹ÁÕÐ¹Ù…±Õ”°ÍÕ‰µ¥ÑÑ•Èü¹¥€ôôô€‰ÍÑ…ÉÐµÍå¹Œˆ¤ì(€€€€€€€€€€€õôø(€€€€€€€€€€€€€€ñ±…‰•°ùM•ÉÙ•È…•ÍÌ­•ä(€€€€€€€€€€€€€€€€ñ¥¹ÁÕÐÉ•˜õí…•ÍÍô‘•™…Õ±ÑY…±Õ”õí‘…Ñ„¹‘•Ù¥•Q½­•¸€üü€ˆ‰ôÉ•…‘=¹±äõí…ÕÑ½µ…Ñ¥Œñð‰ÕÍåôÑåÁ”ô‰Á…ÍÍÝ½Éˆ…ÕÑ½½µÁ±•Ñ”ô‰½™˜ˆ¹…µ”ô‰…•ÍÌˆÉ•ÅÕ¥É•Á…ÑÑ•É¸ô‰lÀ´å„µ™uìØÑôˆ€¼ø(€€€€€€€€€€€€€€ð½±…‰•°ø(€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸‘¥Í…‰±•õí‰ÕÍåôùí‰ÕÍä€ü€‰Må¹¥¹ŸŠ˜ˆ€è€‰Må¹Œ¹½Ü‰ôð½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€ì……ÕÑ½µ…Ñ¥Œ€˜˜€ñ‰ÕÑÑ½¸¥ô‰ÍÑ…ÉÐµÍå¹Œˆ‘¥Í…‰±•õí‰ÕÍåôùÕÑ¼µÍå¹ŒÑ¡¥ÌÍ•ÍÍ¥½¸ð½‰ÕÑÑ½¸ùô(€€€€€€€€€€€€ð½™½É´ø(€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰‘•Ù¥”µÁ…¥É¥¹œˆø(€€€€€€€€€€€€€€ñ Ìù=¹”µÑ¥µ”Í¥¸µ¥¸™½È„¹•Ü‘•Ù¥”ð½ Ìø(€€€€€€€€€€€€€€ñÀùA…¥È„¹•Ü5…Œ°5…Œµ¥¹¤½ÈÁ¡½¹”Ý¥Ñ¡½ÕÐÍ¡…É¥¹œÑ¡”µ…ÍÑ•È­•ä¸Q¡”½‘”Ý½É­Ì½¹”…¹•áÁ¥É•Ì…™Ñ•È€ÄÀµ¥¹ÕÑ•Ì¸ð½Àø(€€€€€€€€€€€€€€ñ±…‰•°ù9•Ü‘•Ù¥”¹…µ”(€€€€€€€€€€€€€€€€ñ¥¹ÁÕÐÙ…±Õ”õí‘•Ù¥•1…‰•±ô½¹¡…¹”õí•Ù•¹ÐôùÍ•Ñ•Ù¥•1…‰•°¡•Ù•¹Ð¹Ñ…É•Ð¹Ù…±Õ”¥ôµ…á1•¹Ñ õìàÁôÁ±…•¡½±‘•Èô‰¥A¡½¹”°5…Œµ¥¹§Š˜ˆ€¼ø(€€€€€€€€€€€€€€ð½±…‰•°ø(€€€€€€€€€€€€€€ñ±…‰•°ù=¹”µÑ¥µ”Í¥¸µ¥¸½‘”(€€€€€€€€€€€€€€€€ñ¥¹ÁÕÐÙ…±Õ”õíÁ…¥É¥¹½‘•ô½¹¡…¹”õí•Ù•¹ÐôùÍ•ÑA…¥É¥¹½‘”¡•Ù•¹Ð¹Ñ…É•Ð¹Ù…±Õ”¹Ñ½UÁÁ•É…Í” ¤¥ô¥¹ÁÕÑ5½‘”ô‰Ñ•áÐˆµ…á1•¹Ñ õìáôÁ…ÑÑ•É¸ô‰mµhÈ´åuìáôˆÁ±…•¡½±‘•Èô‰	 ˆ€¼ø(€€€€€€€€€€€€€€ð½±…‰•°ø(€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰…Ñ¥½¹Ìˆø(€€€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸ÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õíÁ…¥É•Ù¥•ôùA…¥ÈÑ¡¥Ì‘•Ù¥”ð½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸ÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õíÉ•…Ñ•A…¥É¥¹½‘•ôùÉ•…Ñ”½‘”½¸Ñ¡¥Ì‘•Ù¥”ð½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸ÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õí±½…‘•Ù¥•Íôù5…¹…”Á…¥É•‘•Ù¥•Ìð½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€ð½‘¥Øø(€€€€€€€€€€€€€í‘•Ù¥•Ì¹±•¹Ñ €ø€À€˜˜€ñÕ°…É¥„µ±…‰•°ô‰A…¥É•‘•Ù¥•Ìˆø(€€€€€€€€€€€€€€€í‘•Ù¥•Ì¹µ…À¡‘•Ù¥”ôøñ±¤­•äõí‘•Ù¥”¹¥‘ôø(€€€€€€€€€€€€€€€€€í‘•Ù¥”¹±…‰•±ôƒ
Üí‘•Ù¥”¹É•Ù½­•‘}…Ð€ü€‰I•Ù½­•ˆ€è€‰Ñ¥Ù”‰ô(€€€€€€€€€€€€€€€€€ì…‘•Ù¥”¹É•Ù½­•‘}…Ð€˜˜€ñ‰ÕÑÑ½¸ÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õì ¤ôùÉ•Ù½­••Ù¥”¡‘•Ù¥”¹¥¥ôùI•Ù½­”ð½‰ÕÑÑ½¸ùô(€€€€€€€€€€€€€€€€ð½±¤ø¥ô(€€€€€€€€€€€€€€ð½Õ°ùô(€€€€€€€€€€€€€í‘…Ñ„¹‘•Ù¥•Q½­•¸€˜˜€ñ‰ÕÑÑ½¸ÑåÁ”ô‰‰ÕÑÑ½¸ˆ‘¥Í…‰±•õí…ÕÑ½µ…Ñ¥Œñð‰ÕÍåô½¹±¥¬õí…Íå¹Œ€ ¤€ôøì(€€€€€€€€€€€€€€€¥˜€ ……Ý…¥Ð¡…¹”¡€ôø€¡ì¸¸¹±‘•Ù¥•Q½­•¸éÕ¹‘•™¥¹•‘ô¤¤¤É•ÑÕÉ¸ì(€€€€€€€€€€€€€€€¥˜€¡…•ÍÌ¹ÕÉÉ•¹Ð¤…•ÍÌ¹ÕÉÉ•¹Ð¹Ù…±Õ”€ô€ˆˆì(€€€€€€€€€€€€€€€Í•ÑA…¥É¥¹9½Ñ” ‰M¥¸µ¥¸É•µ½Ù•™É½´Ñ¡¥Ì‘•Ù¥”¸Q…Í­ÌÍÑ…ä¡•É”¸±Í¼É•Ù½­”¥ÐÝ¥Ñ Ñ¡”½Ý¹•È­•ä¸ˆ¤ì(€€€€€€€€€€€€€õôù½É•ÐÑ¡¥Ì‘•Ù¥—ŠeÌÍ¥¸µ¥¸ð½‰ÕÑÑ½¸ùô(€€€€€€€€€€€€€íÉ•…Ñ•‘½‘”€˜˜€ñÀù½‘”™½ÈÑ¡”¹•Ü‘•Ù¥”è€ñÍÑÉ½¹œùíÉ•…Ñ•‘½‘•ôð½ÍÑÉ½¹œøð½Àùô(€€€€€€€€€€€€€€ñÀÉ½±”ô‰ÍÑ…ÑÕÌˆùíÁ…¥É¥¹9½Ñ•ôð½Àø(€€€€€€€€€€€€ð½‘¥Øø(€€€€€€€€€€€í…ÕÑ½µ…Ñ¥Œ€˜˜€ñ‰ÕÑÑ½¸‘¥Í…‰±•õí‰ÕÍåô½¹±¥¬õì ¤ôùì(€€€€€€€€€€€€€•¹…‰±”¡™…±Í”¤ì(€€€€€€€€€€€€€¥˜€¡…•ÍÌ¹ÕÉÉ•¹Ð¤…•ÍÌ¹ÕÉÉ•¹Ð¹Ù…±Õ”€ô‘…Ñ„¹‘•Ù¥•Q½­•¸€üü€ˆˆì(€€€€€€€€€€€€€Í•Ñ…¥±ÕÉ”¡¹Õ±°¤ì(€€€€€€€€€€€€€É•Á½ÉÐ¡‘…Ñ„¹‘•Ù¥•Q½­•¸€ü€‰ÕÑ¼µÍå¹ŒÍÑ½ÁÁ•¸Q¡¥Ì‘•Ù¥”ÍÑ…åÌÁ…¥É•¸ˆ€è€‰ÕÑ¼µÍå¹ŒÍÑ½ÁÁ•¸•ÍÌ­•ä±•…É•¸ˆ¤ì(€€€€€€€€€€€õôùMÑ½À…ÕÑ¼µÍå¹Œð½‰ÕÑÑ½¸ùô(€€€€€€€€€€€€ñÀùÕÑ¼µÍå¹ŒÉÕ¹Ì…™Ñ•È•‘¥ÑÌ…¹•Ù•Éä€ÌÀÍ•½¹‘ÌÝ¡¥±”Ù¥Í¥‰±”¸I•±½…‘¥¹œ•¹‘ÌÑ¡”Í•ÍÍ¥½¸¸ð½Àø(€€€€€€€€€€€€ñM•ÉÙ•ÉI•Á±ä½¹±¥¹”õí½¹±¥¹•ôÍå¹¥¹œõí‰ÕÍåôÍå¹Œõí…Íå¹ŒÑ½­•¸ôùì(€€€€€€€€€€€€€¥˜€¡…Ý…¥ÐÍå¹Œ¡Ñ½­•¸¤¤¹…Ù¥…Ñ” ‰¡•¬µ¥¸ˆ¤ì(€€€€€€€€€€€õôÁ…¹•°õíÉ•Á±åA…¹•±ôÍ±½ÐõíÍ±½Ð€˜˜…¹ÍÝ•É•‘M±½Ð¡‘…Ñ„±Í±½Ð¤„ôõÍ±½Ð€üÍ±½Ð€è¹Õ±±ô(€€€€€€€€€€€€€µ…¥¸õíµ…¥¹ôÕ¹•ÉÑ…¥¸õíÉ••¥ÁÑôÉ•µ•µ‰•ÈõíÍ•ÑI••¥ÁÑô…•ÍÌõí…•ÍÍôÕÉÉ•¹Ðõí•áÁ•Ñ•‘M±½Ðôùì(€€€€€€€€€€€€€½¹ÍÐ€ôÉ•… ¤ì(€€€€€€€€€€€€€½¹ÍÐ±¥Ù”€ôÁ•É¥½¡¹•Ü…Ñ” ¤¹Ñ½%M=MÑÉ¥¹œ ¤±¹µ½É¹¥¹œ±¹•Ù•¹¥¹œ¤ì(€€€€€€€€€€€€€¥˜€ …±¥Ù”ñð±¥Ù”„ôõ•áÁ•Ñ•‘M±½Ðñð…¹ÍÝ•É•‘M±½Ð¡±±¥Ù”¤ôôõ±¥Ù”¤É•ÑÕÉ¸ì(€€€€€€€€€€€€€¥˜€¡)M=8¹ÍÑÉ¥¹¥™ä¡¹É½ÝÌ¤„ôõ)M=8¹ÍÑÉ¥¹¥™ä¡¹Íå¹•¤¤É•ÑÕÉ¸ì(€€€€€€€€€€€€€É•ÑÕÉ¸¹É½ÝÌ¹™¥¹¡ÐôùÐ¹¥ôôõ¹Ñ¥µ•Èü¹¥€˜˜€…Ð¹‘½¹”¤€üü½… ¡¹É½ÝÌ±…Ñ”¹¹½Ü ¤¤¹µ…¥¸ü¹Ñ…Í¬ì(€€€€€€€€€€€õôÉ•™É•Í õí…Íå¹Œ€¡Ñ½­•¸±…¹ÍÝ•É•±Í…Ù•¤ôùì(€€€€€€€€€€€€€€¼¼I•½ÉÑ¡”Í±½Ð½¹±ä…™Ñ•ÈÑ¡”±½…°Ñ…Í¬¡…Ì…Õ¡ÐÕÀ¸(€€€€€€€€€€€€€…Ý…¥ÐÍå¹Œ¡Ñ½­•¸¤ì(€€€€€€€€€€€€€…Ý…¥Ð¡…¹”¡ôù¹É½ÝÌ¹Í½µ”¡É½Üôù)M=8¹ÍÑÉ¥¹¥™ä¡É½Ü¤ôôõ)M=8¹ÍÑÉ¥¹¥™ä¡Í…Ù•¤¤€üì¸¸¹±…¹ÍÝ•É•‘ô€è¤ì(€€€€€€€€€€€õô¼ø(€€€€€€€€€€€€ñÀÉ½±”ô‰ÍÑ…ÑÕÌˆùíÍå¹MÑ…ÑÕÍôð½Àø(€€€€€€€€€€€í™…¥±ÕÉ”€ôôô€‰¡¥ÍÑ½Éäˆ€˜˜€ñ‘¥Øø(€€€€€€€€€€€€€€ñÀùQ¡¥Ì¡…ÁÁ•¹Ì…™Ñ•ÈÑ¡”Í•ÉÙ•È‘…Ñ…‰…Í”¥ÌÉ•Á±…•½ÈÉ•ÍÑ½É•¸5•É¥¹œ…‘‘ÌÑ¡¥Ì‘•Ù¥—ŠeÌ(€€€€€€€€€€€€€€€Ñ…Í­Ì…¹­••ÁÌÑ¡”±…Ñ•ÍÐÙ•ÉÍ¥½¸½˜•… ¸]¡•É”Ù•ÉÍ¥½¹Ì‘¥™™•È°Ñ¡”½Ñ¡•È½¹”‰•½µ•Ì„½¹™±¥ÐÑ…Í¬Ñ¼É•Ù¥•Ü¸ð½Àø(€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸‘¥Í…‰±•õí‰ÕÍäñð€…½¹±¥¹•ô½¹±¥¬õì ¤ôùì(€€€€€€€€€€€€€€€¥˜€¡…•ÍÌ¹ÕÉÉ•¹Ðü¹É•Á½ÉÑY…±¥‘¥Ñä ¤¤Ù½¥Íå¹Œ¡…•ÍÌ¹ÕÉÉ•¹Ð¹Ù…±Õ”±™…±Í”±ÑÉÕ”¤ì(€€€€€€€€€€€€€õôù5•É”Ñ¡¥Ì‘•Ù¥”Ý¥Ñ Ñ¡”Í•ÉÙ•Èð½‰ÕÑÑ½¸ø(€€€€€€€€€€€€ð½‘¥Øùô(€€€€€€€€€€€€ñAÕÍ¡M•ÑÑ¥¹Ì­•äõí‘…Ñ„¹Í¡…É•ü¹É•Ù¥Í¥½¹ô…•ÍÌõí…•ÍÍô¼ø(€€€€€€€€€€ð½‘•Ñ…¥±Ìø(€€€€€€€€€í…ÕÑ½µ…Ñ¥Œ€˜˜€ñÍµ…±°ùÕÑ¼µÍå¹Œ½¸ƒ
Üí‰ÕÍä€ü€‰¡•­¥¹ŸŠ˜ˆ€è‘¥ÉÑä€ü€‰1½…°¡…¹•ÌÁ•¹‘¥¹œˆ€è€‰9¼Á•¹‘¥¹œ•‘¥ÑÌ‰ôð½Íµ…±°ùô(€€€€€€€€€ì……ÕÑ½µ…Ñ¥Œ€˜˜€ñÍµ…±°ùì…‘…Ñ„¹Íå¹•€ü€‰M…Ù•±½…±±äˆ€è€…‘¥ÉÑä€ü€‰1½…°½Áäƒ
Üµ…¹Õ…°Íå¹Œˆ€è€‰1½…°¡…¹•ÌÁ•¹‘¥¹œ‰ôð½Íµ…±°ùô(€€€€€€€€€í‘…Ñ„¹Ù•É¥™¥•‘Ð€˜˜€ñÍµ…±°ù1…ÍÐÙ•É¥™¥•Íå¹Œƒ
Üí±½…°¡‘…Ñ„¹Ù•É¥™¥•‘Ð¥ôQ…±±¥¹¸ð½Íµ…±°ùô(€€€€€€€€€ì…½¹±¥¹”€˜˜€ñÍµ…±°É½±”ô‰ÍÑ…ÑÕÌˆù=™™±¥¹”ƒ
Üí…ÕÑ½µ…Ñ¥Œ€ü€‰Må¹ŒÉ•ÍÕµ•Ì½¸É•½¹¹•Ðˆ€è€‰‘¥ÑÌÍÑ…ä½¸Ñ¡¥Ì‘•Ù¥”‰ôð½Íµ…±°ùô(€€€€€€€€€í™…¥±ÕÉ”€˜˜€ñ‘¥ØÉ½±”ô‰ÍÑ…ÑÕÌˆø(€€€€€€€€€€€í™…¥±ÕÉ”€„ôô€‰É•ÑÉäˆ€ü€‰Må¹ŒÁ…ÕÍ•¸=Á•¸AÉ¥Ù…Ñ”Íå¹Œ™½È‘•Ñ…¥±Ì¸ˆ€è(€€€€€€€€€€€€€…ÕÑ½µ…Ñ¥Œ€ü€‰Må¹Œ¥¹Ñ•ÉÉÕÁÑ•¸]¥±°É•ÑÉäÝ¡¥±”½Á•¸¸ˆ€è€‰Må¹Œ¥¹Ñ•ÉÉÕÁÑ•¸I•ÑÉä¥¸AÉ¥Ù…Ñ”Íå¹Œ¸‰ô(€€€€€€€€€€€í™…¥±ÕÉ”€ôôô€‰É•ÑÉäˆ€˜˜…ÕÑ½µ…Ñ¥Œ€˜˜€ñ‰ÕÑÑ½¸‘¥Í…‰±•õí‰ÕÍäñð€…½¹±¥¹•ô(€€€€€€€€€€€€€½¹±¥¬õì ¤ôùì¥˜€¡…•ÍÌ¹ÕÉÉ•¹Ðü¹Ù…±Õ”¤Ù½¥Íå¹Œ¡…•ÍÌ¹ÕÉÉ•¹Ð¹Ù…±Õ”¤ìõôùI•ÑÉä¹½Üð½‰ÕÑÑ½¸ùô(€€€€€€€€€€ð½‘¥Øùô(€€€€€€€€€€ñ	…­ÕÁA…¹•°É½ÝÌõí‘…Ñ„¹É½ÝÍô…ÁÁ±äõí‰…­ÕÀ€ôø(€€€€€€€€€€€¡…¹”¡€ôø€¡ì€¸¸¹°É½ÝÌèµ•É•	…­ÕÀ¡¹É½ÝÌ°‰…­ÕÀ¤¹É½ÝÌô¤¥ô¼ø(€€€€€€€€€€ñ=™™±¥¹••ÍÌ¼ø(€€€€€€€€ð½™½½Ñ•Èø(€€€€€€ð½µ…¥¸ø(€€€€€€ñ‘¥…±½œÉ•˜õí‘¥…±½ô½¹…¹•°õì ¤€ôø½Á•¸¡¹Õ±°¥ô…É¥„µ±…‰•°ô‰‘¥Ñ½Èˆø(€€€€€€€í•‘¥Ð€˜˜€ (€€€€€€€€€€ñ™½É´(€€€€€€€€€€€­•äõí•‘¥Ð¹¥‘ô(€€€€€€€€€€€½¹¡…¹”õí•Ù•¹Ðôùì(€€€€€€€€€€€€€¥˜€¡•‘¥Ð¹É•Ù¥Í¥½¸ñð•‘¥Ð¹•Ù•¹Ðñð€…l‰Á±…¸ˆ°‰‘Õ”ˆ°‰½Õ¹Ðˆ°‰É•Á•…Ð‰t¹¥¹±Õ‘•Ì¡•Ù•¹Ð¹Ñ…É•Ð¹•ÑÑÑÉ¥‰ÕÑ” ‰¹…µ”ˆ¤€üü€ˆˆ¤¤É•ÑÕÉ¸ì(€€€€€€€€€€€€€Ý…É¸ ˆˆ¤ì(€€€€€€€€€€€€€½¹ÍÐ™¥•±‘Ì€ô¹•Ü½Éµ…Ñ„¡•Ù•¹Ð¹ÕÉÉ•¹ÑQ…É•Ð¤ì(€€€€€€€€€€€€€½¹ÍÐ¥¹Ñ•ÉÙ…°€ô9Õµ‰•È¡™¥•±‘Ì¹•Ð ‰É•Á•…Ðˆ¤¤ì(€€€€€€€€€€€€€¥˜€ …¥¹Ñ•ÉÙ…°¤É•ÑÕÉ¸‘•ÍÉ¥‰•M•É¥•Ì ˆˆ¤ì(€€€€€€€€€€€€€™Õ¹Ñ¥½¸¥¹ÍÑ…¹Ð¡¹…µ”éÍÑÉ¥¹œ°±…‰•°éÍÑÉ¥¹œ¤ì(€€€€€€€€€€€€€€€½¹ÍÐÙ…±Õ”€ôMÑÉ¥¹œ¡™¥•±‘Ì¹•Ð¡¹…µ”¤€üü€ˆˆ¤ì(€€€€€€€€€€€€€€€¥˜€ …Ù…±Õ”¤É•ÑÕÉ¸¹Õ±°ì(€€€€€€€€€€€€€€€ÑÉäìÉ•ÑÕÉ¸Ñ½UÑŒ¡Ù…±Õ”¹Í±¥” À°ÄÀ¤±Ù…±Õ”¹Í±¥” ÄÄ°ÄØ¤¤ìô(€€€€€€€€€€€€€€€…Ñ ìÑ¡É½ÜÉÉ½È¡±…‰•°¬ˆ¹••‘Ì„Õ¹¥ÅÕ”Q…±±¥¹¸Ñ¥µ”¸¡½½Í”…¹½Ñ¡•È¡½ÕÈ¸ˆ¤ìô(€€€€€€€€€€€€€ô(€€€€€€€€€€€€€ÑÉäì(€€€€€€€€€€€€€€€½¹ÍÐ¥Ñ•µÌ€ôÉ•Á•…Ð¡mt°ì¸¸¹•‘¥Ð±Ñ¥Ñ±”è‰AÉ•Ù¥•Üˆ±Á±…¹¹•‘Ðé¥¹ÍÑ…¹Ð ‰Á±…¸ˆ°‰A±…¹¹•ÍÑ…ÉÐˆ¤°(€€€€€€€€€€€€€€€€€‘Õ•Ðé¥¹ÍÑ…¹Ð ‰‘Õ”ˆ°‰•…‘±¥¹”ˆ¥ô±¥¹Ñ•ÉÙ…°±9Õµ‰•È¡™¥•±‘Ì¹•Ð ‰½Õ¹Ðˆ¤¤¤ì(€€€€€€€€€€€€€€€½¹ÍÐ±…ÍÐ€ô¥Ñ•µÍm¥Ñ•µÌ¹±•¹Ñ ´Åtì(€€€€€€€€€€€€€€€‘•ÍÉ¥‰•M•É¥•Ì¡¥Ñ•µÌ¹±•¹Ñ ¬ˆ½ÕÉÉ•¹•Ìƒ
Ü1…ÍÐÍÑ…ÉÐ€ˆ­±½…°¡±…ÍÐ¹Á±…¹¹•‘Ð¤¹É•Á±…” ‰Pˆ°ˆ€ˆ¤¬(€€€€€€€€€€€€€€€€€€¡±…ÍÐ¹‘Õ•Ð€ü€ˆƒ
Ü1…ÍÐ‘•…‘±¥¹”€ˆ­±½…°¡±…ÍÐ¹‘Õ•Ð¤¹É•Á±…” ‰Pˆ°ˆ€ˆ¤€è€ˆˆ¤¬ˆQ…±±¥¹¸ˆ¤ì(€€€€€€€€€€€€€ô…Ñ €¡”¤ì(€€€€€€€€€€€€€€€‘•ÍÉ¥‰•M•É¥•Ì¡”¥¹ÍÑ…¹•½˜ÉÉ½È€ü”¹µ•ÍÍ…”€è€‰¡•¬Ñ¡”Í¡•‘Õ±”¸ˆ¤ì(€€€€€€€€€€€€€ô(€€€€€€€€€€€õô(€€€€€€€€€€€½¹MÕ‰µ¥Ðõì¡”¤€ôøì(€€€€€€€€€€€€€”¹ÁÉ•Ù•¹Ñ•™…Õ±Ð ¤ì(€€€€€€€€€€€€€½¹ÍÐ™½É´€ô¹•Ü½Éµ…Ñ„¡”¹ÕÉÉ•¹ÑQ…É•Ð¤ì(€€€€€€€€€€€€€½¹ÍÐ™¥•±€ô€¡¬èÍÑÉ¥¹œ¤€ôøMÑÉ¥¹œ¡™½É´¹•Ð¡¬¤€üü€ˆˆ¤¹ÑÉ¥´ ¤ì(€€€€€€€€€€€€€½¹ÍÐ¥¹ÍÑ…¹Ð€ô€¡¬èÍÑÉ¥¹œ¤€ôø(€€€€€€€€€€€€€€€™¥•±¡¬¤(€€€€€€€€€€€€€€€€€€üÑ½UÑŒ¡™¥•±¡¬¤¹Í±¥” À°€ÄÀ¤°™¥•±¡¬¤¹Í±¥” ÄÄ°€ÄØ¤¤(€€€€€€€€€€€€€€€€€€è¹Õ±°ì(€€€€€€€€€€€€€ÑÉäì(€€€€€€€€€€€€€€€ÕÁ‘…Ñ”¡ì(€€€€€€€€€€€€€€€€€€¸¸¹•‘¥Ð°(€€€€€€€€€€€€€€€€€Ñ¥Ñ±”è™¥•± ‰Ñ¥Ñ±”ˆ¤°(€€€€€€€€€€€€€€€€€¹•áÑMÑ•Àè™¥•± ‰ÍÑ•Àˆ¤ñð¹Õ±°°(€€€€€€€€€€€€€€€€€…É•„è™¥•± ‰…É•„ˆ¤ñðÕ¹‘•™¥¹•°(€€€€€€€€€€€€€€€€€•ÍÑ¥µ…Ñ•5¥¹ÕÑ•Ìè™¥•± ‰•ÍÑ¥µ…Ñ”ˆ¤€ü9Õµ‰•È¡™¥•± ‰•ÍÑ¥µ…Ñ”ˆ¤¤€èÕ¹‘•™¥¹•°(€€€€€€€€€€€€€€€€€Á±…¹¹•‘Ðè¥¹ÍÑ…¹Ð ‰Á±…¸ˆ¤°(€€€€€€€€€€€€€€€€€‘Õ•Ðè¥¹ÍÑ…¹Ð ‰‘Õ”ˆ¤°(€€€€€€€€€€€€€€€ô°9Õµ‰•È¡™¥•± ‰É•Á•…Ðˆ¤¤°9Õµ‰•È¡™¥•± ‰½Õ¹Ðˆ¤¤¤ì(€€€€€€€€€€€€€ô…Ñ ì(€€€€€€€€€€€€€€€Ý…É¸ (€€€€€€€€€€€€€€€€€€‰¡½½Í”„Ù…±¥Q…±±¥¹¸Ñ¥µ”½ÕÑÍ¥‘”Ñ¡”Í­¥ÁÁ•½ÈÉ•Á•…Ñ•¡½ÕÈ¸ˆ°(€€€€€€€€€€€€€€€€¤ì(€€€€€€€€€€€€€ô(€€€€€€€€€€€õô(€€€€€€€€€€ø(€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰‰…Èˆø(€€€€€€€€€€€€€€ñ Èø(€€€€€€€€€€€€€€€í•‘¥Ð¹É•Ù¥Í¥½¸€ü€‰‘¥Ðˆ€è€‰9•Ü‰ôí•‘¥Ð¹•Ù•¹Ð€ü€‰•Ù•¹Ðˆ€è€‰Ñ…Í¬‰ô(€€€€€€€€€€€€€€ð½ Èø(€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸(€€€€€€€€€€€€€€€ÑåÁ”ô‰‰ÕÑÑ½¸ˆ(€€€€€€€€€€€€€€€…É¥„µ±…‰•°ô‰±½Í”ˆ(€€€€€€€€€€€€€€€½¹±¥¬õì ¤€ôø½Á•¸¡¹Õ±°¥ô(€€€€€€€€€€€€€€ø(€€€€€€€€€€€€€€€€ñ`€¼ø(€€€€€€€€€€€€€€ð½‰ÕÑÑ½¸ø(€€€€€€€€€€€€ð½‘¥Øø(€€€€€€€€€€€€ñ±…‰•°ø(€€€€€€€€€€€€€Q¥Ñ±”(€€€€€€€€€€€€€€ñ¥¹ÁÕÐ(€€€€€€€€€€€€€€€¹…µ”ô‰Ñ¥Ñ±”ˆ(€€€€€€€€€€€€€€€…ÕÑ½½ÕÌ(€€€€€€€€€€€€€€€‘•™…Õ±ÑY…±Õ”õí•‘¥Ð¹Ñ¥Ñ±•ô(€€€€€€€€€€€€€€€É•ÅÕ¥É•(€€€€€€€€€€€€€€€µ…á1•¹Ñ õìÄàÁô(€€€€€€€€€€€€€€¼ø(€€€€€€€€€€€€ð½±…‰•°ø(€€€€€€€€€€€ì…•‘¥Ð¹•Ù•¹Ð€˜˜€ (€€€€€€€€€€€€€€ñ±…‰•°ø(€€€€€€€€€€€€€€€í•‘¥Ð¹µ½Ù•Ì€øô€È€ü€‰QÉä„Íµ…±±•ÈÍÑ•Àˆ€è€‰9•áÐÍÑ•À‰ô(€€€€€€€€€€€€€€€€ñ¥¹ÁÕÐ¹…µ”ô‰ÍÑ•Àˆ‘•™…Õ±ÑY…±Õ”õí•‘¥Ð¹¹•áÑMÑ•À€üü€ˆ‰ô€¼ø(€€€€€€€€€€€€€€ð½±…‰•°ø(€€€€€€€€€€€€¥ô(€€€€€€€€€€€€ñ±…‰•°ø(€€€€€€€€€€€€€í•‘¥Ð¹•Ù•¹Ð€ü€‰¥á•Ñ¥µ”ˆ€è€‰A±…¹¹•ÍÑ…ÉÐ‰ôƒ
ÜQ…±±¥¹¸(€€€€€€€€€€€€€€ñ¥¹ÁÕÐ(€€€€€€€€€€€€€€€ÑåÁ”ô‰‘…Ñ•Ñ¥µ”µ±½…°ˆ(€€€€€€€€€€€€€€€É•ÅÕ¥É•õí•‘¥Ð¹•Ù•¹Ñô(€€€€€€€€€€€€€€€¹…µ”ô‰Á±…¸ˆ(€€€€€€€€€€€€€€€‘•™…Õ±ÑY…±Õ”õí±½…°¡•‘¥Ð¹Á±…¹¹•‘Ð¥ô(€€€€€€€€€€€€€€¼ø(€€€€€€€€€€€€ð½±…‰•°ø(€€€€€€€€€€€ì…•‘¥Ð¹•Ù•¹Ð€˜˜€ (€€€€€€€€€€€€€€ñ±…‰•°ø(€€€€€€€€€€€€€€€•…‘±¥¹”ƒ
ÜQ…±±¥¹¸(€€€€€€€€€€€€€€€€ñ¥¹ÁÕÐ(€€€€€€€€€€€€€€€€€ÑåÁ”ô‰‘…Ñ•Ñ¥µ”µ±½…°ˆ(€€€€€€€€€€€€€€€€€¹…µ”ô‰‘Õ”ˆ(€€€€€€€€€€€€€€€€€‘•™…Õ±ÑY…±Õ”õí±½…°¡•‘¥Ð¹‘Õ•Ð¥ô(€€€€€€€€€€€€€€€€¼ø(€€€€€€€€€€€€€€ð½±…‰•°ø(€€€€€€€€€€€€¥ô(€€€€€€€€€€€ì…•‘¥Ð¹•Ù•¹Ð€˜˜€ (€€€€€€€€€€€€€€ñ‘•Ñ…¥±Ì±…ÍÍ9…µ”ô‰Ñ…Í¬µ™¥•±‘Ìˆ½Á•¸õì„„¡•‘¥Ð¹…É•„ñð•‘¥Ð¹•ÍÑ¥µ…Ñ•5¥¹ÕÑ•Ì¥ôø(€€€€€€€€€€€€€€€€ñÍÕµµ…ÉäùÉ•„…¹•ÍÑ¥µ…Ñ”ð½ÍÕµµ…Éäø(€€€€€€€€€€€€€€€€ñ±…‰•°ùÉ•„(€€€€€€€€€€€€€€€€€€ñ¥¹ÁÕÐ¹…µ”ô‰…É•„ˆµ…á1•¹Ñ õìØÁô‘•™…Õ±ÑY…±Õ”õí•‘¥Ð¹…É•„€üü€ˆ‰ôÁ±…•¡½±‘•Èô‰MÑÕ‘ä°¡½µ”°Ý½É¯Š˜ˆ€¼ø(€€€€€€€€€€€€€€€€ð½±…‰•°ø(€€€€€€€€€€€€€€€€ñ±…‰•°ùÍÑ¥µ…Ñ”¥¸µ¥¹ÕÑ•Ì(€€€€€€€€€€€€€€€€€€ñ¥¹ÁÕÐ¹…µ”ô‰•ÍÑ¥µ…Ñ”ˆÑåÁ”ô‰¹Õµ‰•Èˆ¥¹ÁÕÑ5½‘”ô‰¹Õµ•É¥Œˆµ¥¸ôˆÄˆÍÑ•ÀôˆÄˆ(€€€€€€€€€€€€€€€€€€€‘•™…Õ±ÑY…±Õ”õí•‘¥Ð¹•ÍÑ¥µ…Ñ•5¥¹ÕÑ•Ì€üü€ˆ‰ô€¼ø(€€€€€€€€€€€€€€€€ð½±…‰•°ø(€€€€€€€€€€€€€€ð½‘•Ñ…¥±Ìø(€€€€€€€€€€€€¥ô(€€€€€€€€€€€ì…•‘¥Ð¹•Ù•¹Ð€˜˜€…•‘¥Ð¹É•Ù¥Í¥½¸€˜˜€ (€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰É•Á•…Ðˆø(€€€€€€€€€€€€€€€€ñ±…‰•°ùI•Á•…Ð(€€€€€€€€€€€€€€€€€€ñÍ•±•Ð¹…µ”ô‰É•Á•…Ðˆ‘•™…Õ±ÑY…±Õ”ôˆÀˆø(€€€€€€€€€€€€€€€€€€€€ñ½ÁÑ¥½¸Ù…±Õ”ôˆÀˆù=¹”ð½½ÁÑ¥½¸ø(€€€€€€€€€€€€€€€€€€€€ñ½ÁÑ¥½¸Ù…±Õ”ôˆÄˆù…¥±äð½½ÁÑ¥½¸ø(€€€€€€€€€€€€€€€€€€€€ñ½ÁÑ¥½¸Ù…±Õ”ôˆÜˆù]••­±äð½½ÁÑ¥½¸ø(€€€€€€€€€€€€€€€€€€ð½Í•±•Ðø(€€€€€€€€€€€€€€€€ð½±…‰•°ø(€€€€€€€€€€€€€€€€ñ±…‰•°ùQ½Ñ…°½ÕÉÉ•¹•Ì€ ËŠLÔÈ¤(€€€€€€€€€€€€€€€€€€ñ¥¹ÁÕÐ¹…µ”ô‰½Õ¹ÐˆÑåÁ”ô‰¹Õµ‰•ÈˆÍÑ•Àô‰…¹äˆ‘•™…Õ±ÑY…±Õ”ôˆÐˆ¼ø(€€€€€€€€€€€€€€€€ð½±…‰•°ø(€€€€€€€€€€€€€€€íÍ•É¥•ÍAÉ•Ù¥•Ü€˜˜€ñÍµ…±°É½±”ô‰ÍÑ…ÑÕÌˆùíÍ•É¥•ÍAÉ•Ù¥•Ýôð½Íµ…±°ùô(€€€€€€€€€€€€€€€€ñÍµ…±°ù… ½ÕÉÉ•¹”…¸‰”•‘¥Ñ•…¹½µÁ±•Ñ•Í•Á…É…Ñ•±ä¸ð½Íµ…±°ø(€€€€€€€€€€€€€€ð½‘¥Øø(€€€€€€€€€€€€¥ô(€€€€€€€€€€€í•ÉÉ½È€˜˜€ñÀÉ½±”ô‰…±•ÉÐˆùí•ÉÉ½Éôð½Àùô(€€€€€€€€€€€€ñ‰ÕÑÑ½¸±…ÍÍ9…µ”ô‰ÁÉ¥µ…ÉäˆùM…Ù”ð½‰ÕÑÑ½¸ø(€€€€€€€€€€€í•‘¥Ð¹É•Ù¥Í¥½¸€ø€À€˜˜€ñ‘¥Ø±…ÍÍ9…µ”ô‰…Ñ¥½¹Ì‘•±•Ñ”ˆø(€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸ÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õì ¤€ôø‘¥Í…É¡•‘¥Ð¥ôø(€€€€€€€€€€€€€€€€ñQÉ…Í ÈÍ¥é”õìÄÙô€¼ø(€€€€€€€€€€€€€€€•±•Ñ”í•‘¥Ð¹•Ù•¹Ð€ü€‰•Ù•¹Ðˆ€è€‰Ñ…Í¬‰ô(€€€€€€€€€€€€€€ð½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€ì…•‘¥Ð¹‘½¹”€˜˜Í•É¥•ÍÉ½´¡É½ÝÌ°•‘¥Ð¤¹±•¹Ñ €ø€Ä€˜˜€ñ‰ÕÑÑ½¸ÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õì ¤€ôø‘¥Í…É¡•‘¥Ð°ÑÉÕ”¥ôø(€€€€€€€€€€€€€€€•±•Ñ”Ñ¡¥Ì…¹íÍ•É¥•ÍÉ½´¡É½ÝÌ°•‘¥Ð¤¹±•¹Ñ €´€Åô±…Ñ•È(€€€€€€€€€€€€€€ð½‰ÕÑÑ½¸ùô(€€€€€€€€€€€€ð½‘¥Øùô(€€€€€€€€€€ð½™½É´ø(€€€€€€€€¥ô(€€€€€€ð½‘¥…±½œø(€€€€ð¼ø(€€¤ì(€™Õ¹Ñ¥½¸½É‘•È¡„è…±•¹‘…É¹ÑÉä°ˆè…±•¹‘…É¹ÑÉä¤ì(€€€¥˜€ …„¹Á±…¹¹•‘Ðñð€…ˆ¹Á±…¹¹•‘Ð¤É•ÑÕÉ¸9Õµ‰•È „…„¹Á±…¹¹•‘Ð¤€´9Õµ‰•È „…ˆ¹Á±…¹¹•‘Ð¤ì(€€€É•ÑÕÉ¸„¹Á±…¹¹•‘Ð„¹±½…±•½µÁ…É”¡ˆ¹Á±…¹¹•‘Ð„¤ì(€ô(€™Õ¹Ñ¥½¸‰±½¬¡Ðè…±•¹‘…É¹ÑÉä¤ì(€€€¥˜€¡Ð¹¥¹ÍÑ…ÉÑÍ]¥Ñ  ‰¥µÁ½ÉÐèˆ¤¤É•ÑÕÉ¸€ (€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰‰±½¬™¥á•ˆ­•äõíÐ¹¥‘ôø(€€€€€€€€ñÍµ…±°ùíÐ¹…±±…ä€ü€‰±°‘…äˆ€èÑ¥µ•-•ä¡Ð¹Á±…¹¹•‘Ð„¥ôƒ
ÜI•…½¹±äð½Íµ…±°ùíÐ¹Ñ¥Ñ±•ô(€€€€€€ð½‘¥Øø(€€€€¤ì(€€€É•ÑÕÉ¸€ (€€€€€€ñ‰ÕÑÑ½¸(€€€€€€€­•äõíÐ¹¥‘ô(€€€€€€€±…ÍÍ9…µ”õì(€€€€€€€€€€‰‰±½¬€ˆ€¬€¡Ð¹•Ù•¹Ð€ü€‰™¥á•€ˆ€è€ˆˆ¤€¬€¡Ð¹‘½¹”€ü€‰‘½¹”ˆ€è€ˆˆ¤(€€€€€€€ô(€€€€€€€½¹±¥¬õì ¤€ôø½Á•¸¡Ð¥ô(€€€€€€ø(€€€€€€€€ñÍµ…±°ø(€€€€€€€€€íÐ¹•Ù•¹Ð€ü€ñ1½­-•å¡½±”Í¥é”õìÄÍô€¼ø€è¹Õ±±ôíÑ¥µ•-•ä¡Ð¹Á±…¹¹•‘Ð„¥ô(€€€€€€€€ð½Íµ…±°ø(€€€€€€€íÐ¹Ñ¥Ñ±•ô(€€€€€€ð½‰ÕÑÑ½¸ø(€€€€¤ì(€ô)ô(¼¼I•…½¹”‰•™½É”ÍÑ…ÉÑ¥¹œ°Í¼‘…µ…•½È‰±½­•ÍÑ½É…”¹•Ù•È±•…Ù•Ì…¸•µÁÑäÁ…”¸)™Õ¹Ñ¥½¸‘…µ…• ¤ì(€ÑÉäì(€€€½¹ÍÐÉ…Ü€ô±½…±MÑ½É…”¹•Ñ%Ñ•´¡­•ä¤ì(€€€ÑÉäì¥˜€¡É…Ü¤É•…‘…‰±”¡É…Ü¤ìô(€€€…Ñ ìÉ•ÑÕÉ¸ìÉ…Üôìô(€ô…Ñ ìÉ•ÑÕÉ¸ìÉ…Üè¹Õ±°ôìô)ô)½¹ÍÐÁÉ½‰±•´€ô‘…µ…• ¤ì)É•…Ñ•I½½Ð¡‘½Õµ•¹Ð¹•Ñ±•µ•¹Ñ	å% ‰É½½Ðˆ¤„¤¹É•¹‘•È (€ÁÉ½‰±•´€ü€ñI•½Ù•ÉäÍÑ½É…•-•äõí­•åôÉ…ÜõíÁÉ½‰±•´¹É…Ýô¼ø€è€ñÁÀ€¼ø¤ì()¥˜€¡¥µÁ½ÉÐ¹µ•Ñ„¹•¹Ø¹AI=€˜˜€‰Í•ÉÙ¥•]½É­•Èˆ¥¸¹…Ù¥…Ñ½È¤ì(€¹…Ù¥…Ñ½È¹Í•ÉÙ¥•]½É­•È¹É•¥ÍÑ•È ˆ½ÍÜ¹©Ìˆ¤¹…Ñ   ¤€ôøì(€€€½¹Í½±”¹Ý…É¸ ‰…åµ…É¬½Õ±¹½Ð•¹…‰±”½™™±¥¹”ÍÑ…ÉÑÕÀ¸ˆ¤ì(€ô¤ì)ô(