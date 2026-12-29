"""Run after npm run build with Python Playwright and Chromium installed."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from threading import Thread, Event
from playwright.sync_api import sync_playwright

class Fixture(SimpleHTTPRequestHandler):
    unavailable = False
    changed = False
    requested = Event()
    def do_GET(self):
        # Some Chromium versions keep worker fetches online during page emulation.
        if self.unavailable:
            self.close_connection = True
            return
        if self.changed and self.path == "/index.html":
            self.requested.set()
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"different build")
            return
        super().do_GET()

with ThreadingHTTPServer(("127.0.0.1", 0), partial(Fixture, directory="dist")) as server, sync_playwright() as pw:
    Thread(target=server.serve_forever, daemon=True).start()
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"))
    for width in (390, 1280):
        context = browser.new_context(viewport={"width": width, "height": 844})
        page = context.new_page()
        page.set_default_timeout(5000)
        url = f"http://127.0.0.1:{server.server_port}/"
        page.clock.set_fixed_time("2027-01-01T07:00:00Z")
        page.goto(url)
        page.wait_for_function("navigator.serviceWorker.controller !== null")
        Fixture.unavailable = True
        context.set_offline(True)
        page.reload()
        page.get_by_role("button", name="Add task", exact=True).click()
        page.locator('[name=title]').fill("Offline example")
        page.get_by_role("button", name="Save").click()
        page.locator(".hero").get_by_text("Offline example", exact=True).wait_for()
        page.get_by_text("Check-in times · Tallinn").click()
        page.locator("[name=morning]").fill("10:00")
        page.get_by_role("button",name="Save times",exact=True).click()
        page.locator("aside select").wait_for(state="hidden")
        page.locator("[name=morning]").fill("08:30")
        page.get_by_role("button",name="Save times",exact=True).click()
        page.get_by_text("Check in with ChatGPT").click()
        prompt = page.get_by_label("Question for ChatGPT").input_value()
        assert "Offline example" not in prompt
        token = next(line.split()[0] for line in prompt.splitlines() if line.endswith(" DONE"))
        page.close()
        page = context.new_page()
        page.set_default_timeout(5000)
        page.clock.set_fixed_time("2027-01-01T07:15:00Z")
        page.goto(url)
        page.get_by_text("Check in with ChatGPT").click()
        assert page.get_by_label("Question for ChatGPT").input_value() == prompt
        link = page.get_by_role("link",name="Open ChatGPT")
        assert link.get_attribute("href") == "https://chatgpt.com/"
        assert "noreferrer" in link.get_attribute("rel")
        reply = page.get_by_label("ChatGPT reply")
        reply.fill(token+" DONE")
        page.get_by_text("Review reply").click()
        page.get_by_text("Confirm change").wait_for()
        assert page.get_by_role("button", name="Complete Offline example").count()==1
        assert not page.evaluate("JSON.stringify(localStorage).includes(' DONE')")
        page.reload()
        page.get_by_text("Check in with ChatGPT").click()
        assert reply.input_value()=="" and page.get_by_text("Confirm change").count()==0
        reply.fill(token+" NEXT Proofread")
        assert page.get_by_text("Confirm change").count()==0
        page.get_by_text("Review reply").click()
        page.get_by_text("Confirm change").click()

        page.get_by_text("Check-in saved on this device").wait_for()
        page.close()
        page = context.new_page()
        page.set_default_timeout(7000)
        page.goto(url)
        page.locator(".hero").get_by_text("Offline example", exact=True).wait_for()
        page.get_by_text("Proofread", exact=True).wait_for()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert not page.evaluate("async () => !!(await caches.match('/api/tasks'))")
        assert not page.evaluate("async () => (await Promise.all((await caches.keys()).map(async k => (await (await caches.open(k)).keys()).map(r=>r.url)))).flat().some(u=>u.includes('api/'))")
        page.get_by_text("Install and offline access").click()
        page.get_by_text("Ready for offline startup.",exact=True).wait_for()
        page.evaluate("""async () => {
          const key = (await caches.keys()).find(k=>k.startsWith('daymark-shell-'));
          const cache = await caches.open(key);
          await cache.delete('/index.html');
          await cache.put('/mark.svg',new Response('wrong icon'));
        }""")
        page.get_by_text("Check offline files",exact=True).click()
        page.get_by_text("Offline files incomplete.",exact=False).wait_for()
        page.get_by_text("Repair offline files",exact=True).click()
        page.get_by_text("Repair failed",exact=False).wait_for()
        Fixture.unavailable = False
        context.set_offline(False)
        Fixture.changed = True
        Fixture.requested.clear()
        page.get_by_text("Repair offline files",exact=True).click()
        assert Fixture.requested.wait(5)
        page.get_by_text("Repair failed",exact=False).wait_for()
        assert not page.evaluate("async () => !!(await caches.match('/index.html'))")
        Fixture.changed = False
        page.get_by_text("Repair offline files",exact=True).click()
        page.get_by_text("Ready for offline startup.",exact=True).wait_for()
        Fixture.unavailable = True
        context.set_offline(True)
        page.reload()
        page.get_by_text("Proofread",exact=True).wait_for()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        context.close()
        Fixture.unavailable = False
        print(width, "offline reload, edit, mismatched build rejection and repair passed")
    browser.close()
    server.shutdown()
