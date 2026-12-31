"""Exercise the production UI and SQLite server with a simulated browser push service."""
import json
import os
import secrets
import socket
import sqlite3
import subprocess
import tempfile
import time
from playwright.sync_api import sync_playwright

url = "http://127.0.0.1:4195"
keys = json.loads(subprocess.check_output([
    "node", "-e", "import('web-push').then(m=>console.log(JSON.stringify(m.generateVAPIDKeys())))"
]))
secret = secrets.token_hex(32)
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    path = tmp + "/test.sqlite"
    env = dict(os.environ, DAYMARK_DB=path, DAYMARK_KEY=secret, PORT="4195",
               DAYMARK_PUSH_PUBLIC=keys["publicKey"], DAYMARK_PUSH_PRIVATE=keys["privateKey"],
               DAYMARK_PUSH_CONTACT="mailto:test@example.invalid")
    server = subprocess.Popen(["node", "scripts/private.ts"], env=env)
    try:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"))
        for _ in range(50):
            assert server.poll() is None
            try: # The database file exists before the server accepts connections.
                socket.create_connection(("127.0.0.1", 4195), 1).close()
                break
            except OSError:
                time.sleep(.1)
        db = sqlite3.connect(path)
        def devices():
            return db.execute("SELECT COUNT(*) FROM devices").fetchone()[0]
        for width in (390, 1280):
            page = browser.new_page(viewport={"width":width,"height":844})
            page.set_default_timeout(3000)
            page.add_init_script("""
              window.allow = false;

              window.canRemove = false;
              Notification.requestPermission = async () => window.allow ? "granted" : "denied";
              let current = null;
              const manager = {
                getSubscription: async () => current,
                subscribe: async ({applicationServerKey}) => {
                  const raw = atob(applicationServerKey.replace(/-/g,"+").replace(/_/g,"/"));
                  const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
                  current = {
                    endpoint:"https://web.push.apple.com/synthetic",
                    keys:{auth:"x".repeat(22),p256dh:"y".repeat(87)},
                    toJSON(){return {endpoint:this.endpoint,keys:this.keys}},
                    options:{applicationServerKey:bytes.buffer},
                    unsubscribe:async () => {
                      if(!window.canRemove) return false;
                      current = null;
                      return true;
                    }
                  };
                  return current;
                }
              };
              Object.defineProperty(ServiceWorkerRegistration.prototype,"pushManager",{get:()=>manager});
            """)
            page.goto(url)
            page.wait_for_function("() => navigator.serviceWorker.controller !== null")
            page.locator("footer summary").filter(has_text="Private sync").click()
            page.locator("[name=access]").fill(secret)
            page.get_by_text("Deadline alerts while closed").click()
            def click(label):
                page.get_by_role("button", name=label, exact=True).click()
            click("Check push setup")
            click("Enable deadline push")
            page.get_by_text("Notification permission is required.").wait_for()
            assert devices()==0
            page.evaluate("window.allow=true")
            click("Enable deadline push")
            page.get_by_text("Registered for synced deadline alerts on this device.").wait_for()
            assert devices()==1
            def daily():
                return json.loads(db.execute("SELECT subscription FROM devices").fetchone()[0])["checkIns"]
            assert not daily()
            page.get_by_role("checkbox", name="Include daily check-ins").check()
            click("Enable deadline push")
            page.get_by_text("Registered for deadlines and daily check-ins.").wait_for()
            assert daily()
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            page.get_by_role("checkbox", name="Include daily check-ins").uncheck()
            click("Enable deadline push")
            page.get_by_text("Registered for synced deadline alerts on this device.").wait_for()
            assert not daily() and devices()==1
            page.evaluate("""async () => {
                const reg = await navigator.serviceWorker.getRegistration();
                const sub = await reg.pushManager.getSubscription();
                new Uint8Array(sub.options.applicationServerKey)[1] ^= 1;
            }""")
            click("Enable deadline push")
            page.get_by_text("Server key changed. Disable deadline push, then set it up again.").wait_for()
            click("Disable deadline push")
            page.get_by_text("Server alerts stopped. Retry to remove the browser subscription.").wait_for()
            assert devices()==0
            page.evaluate("window.canRemove=true")
            click("Disable deadline push")
            page.get_by_text("Server deadline alerts disabled here.").wait_for()
            assert devices()==0
            print(width, "permission, enrollment, partial removal and retry passed")
            page.close()
        db.close()
        browser.close()
    finally:
        server.terminate()
        server.wait()
