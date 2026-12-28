const prefix = "daymark-shell-";
const name = prefix + version;
self.addEventListener("install", event => {
  event.waitUntil(caches.open(name).then(cache =>
    cache.addAll(paths.map(path => new Request(path, { cache: "reload", redirect: "error" })))
  ));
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

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window" });
    const planner = windows.find(client => new URL(client.url).pathname === "/");
    const tag = event.notification.tag || "";
    const target = tag.startsWith("check-in:") ? "check-in" :
      tag.startsWith('["deadline",') || tag.startsWith('["overdue",') || tag === "daymark-deadline" ? "deadline" : "reminders";
    const client = planner || await self.clients.openWindow("/#" + target);
    if (!client) return;
    client.postMessage({type:"daymark-reminder", target, tag});
    if (planner) return planner.focus();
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
      "A deadline is approaching. Open Daymark to review it.",
    icon: "/icon-192.png",
  }));
});
