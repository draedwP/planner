const prefix = "daymark-shell-";
const name = prefix + version;
async function matchesBuild(path, response) {
  if (!response || response.status !== 200 || response.redirected) return false;
  const digest = await crypto.subtle.digest("SHA-256", await response.arrayBuffer());
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,"0")).join("") === digests[path];
}

// Use only the active build's fixed list. Never cache an API response or a different release.
async function offlineFiles(repair) {
  const cache = await caches.open(name);
  const missing = [];
  for (const path of paths) {
    if (!await matchesBuild(path, await cache.match(path))) missing.push(path);
  }
  if (!missing.length) return true;
  if (!repair) return false;
  const replacements = await Promise.all(missing.map(async path => {
    const response = await fetch(path, {cache:"no-store",redirect:"error"});
    if (!await matchesBuild(path,response.clone())) throw Error("Build changed");
    return [path,response];
  }));
  for (const [path,response] of replacements) await cache.put(path,response);
  return offlineFiles(false);
}

self.addEventListener("install", event => {
  event.waitUntil(offlineFiles(true).then(ok => {
    if (!ok) throw Error("Could not verify offline files");
  }));
});
self.addEventListener("message", event => {
  const port = event.ports[0];
  if (!port || event.data?.type !== "daymark-offline") return;
  event.waitUntil(offlineFiles(event.data.repair === true)
    .then(ok => port.postMessage(ok), () => port.postMessage(false)));
});
// Let old tabs finish before retiring their assets.
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== name) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin || url.search) return;
  const path = url.pathname === "/" ? "/index.html" : url.pathname;
  if (!paths.includes(path)) return;
  event.respondWith(caches.open(name).then(async cache =>
    (await cache.match(path)) || fetch(req)
  ));
});

// A newly opened page can exist before its message listener is mounted.
// Keep the tag only in memory and stop as soon as the page accepts it.
let latestClick;
async function handoff(client, message) {
  for (const delay of [150,300,600,1200,2400]) {
    if (message.clickId !== latestClick) return;
    const channel = new MessageChannel();
    const accepted = await new Promise(resolve => {
      const finish = ok => {
        clearTimeout(timer);
        channel.port1.close();
        resolve(ok);
      };
      const timer = setTimeout(()=>finish(false),delay);
      channel.port1.onmessage = event => finish(event.data === message.clickId);
      try { client.postMessage(message,[channel.port2]); }
      catch { finish(false); }
    });
    if (accepted) return;
  }
}

self.addEventListener("notificationclick", event => {
  const clickId = latestClick = crypto.randomUUID();
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window" });
    const planner = windows.find(client => new URL(client.url).pathname === "/");
    const tag = event.notification.tag || "";
    const target = tag.startsWith("check-in:") ? "check-in" :
      tag.startsWith('["deadline",') || tag.startsWith('["overdue",') || tag === "daymark-deadline" ? "deadline" : "reminders";
    if (latestClick !== clickId) return;
    const client = planner || await self.clients.openWindow("/#" + target);
    if (!client) return;
    const delivery = handoff(client,{type:"daymark-reminder", target, tag, clickId});
    if (planner) await planner.focus().catch(()=>{});
    await delivery;
  })());
});

self.addEventListener("push", event => {
  let tag = "daymark-deadline";
  try {
    const data = event.data?.json();
    if (typeof data?.tag === "string") tag = data.tag;
  } catch { /* Use generic copy even if a payload is missing. */ }
  event.waitUntil(self.registration.showNotification("Daymark", {
    tag, body: tag.startsWith("check-in:") ?
      "Time for your daily check-in. Open Daymark to review your main task." :
      tag.endsWith(",0]") ? "A deadline is now. Open Daymark to review it." :
      "A deadline is approaching. Open Daymark to review it.",
    icon: "/icon-192.png",
  }));
});
