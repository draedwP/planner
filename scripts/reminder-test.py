"""Synthetic reminder smoke test. Never grant notification permission."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from threading import Thread
from playwright.sync_api import sync_playwright

with ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory="dist")) as server, sync_playwright() as pw:
    Thread(target=server.serve_forever, daemon=True).start()
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"))
    for width in (390, 1280):
        page = browser.new_page(viewport={"width":width,"height":844})
        page.set_default_timeout(3000)
        page.clock.install(time="2027-01-01T10:00:00Z")
        page.goto(f"http://127.0.0.1:{server.server_port}/")
        def click(label):
            page.get_by_role("button", name=label, exact=True).click()
        click("Add task")
        page.locator("[name=title]").fill("Practice")
        page.locator("[name=due]").fill("2027-01-01T12:30")
        click("Save")
        page.locator("dialog").wait_for(state="hidden")
        page.clock.fast_forward(901000)
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        click("Snooze 10 min")
        page.get_by_text("Reminders · 1 snoozed").wait_for()
        page.reload()
        page.get_by_text("Reminders · 1 snoozed").wait_for()
        page.clock.fast_forward(601000)
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        click("Dismiss")
        page.get_by_role("button",name="Dismiss").wait_for(state="hidden")
        assert page.get_by_role("button",name="Complete Practice").count()==1
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        print(width,"snooze, reload, wake, dismiss passed")
        page.close()
        page = browser.new_page(viewport={"width":width,"height":844})
        page.set_default_timeout(4000)
        page.clock.install(time="2027-01-02T06:29:00Z")
        page.add_init_script("""
          window.tags = [];
          window.Notification = class {
            static permission = 'granted';
            constructor(title, options) { window.tags.push(options.tag); }
          };
          ServiceWorkerRegistration.prototype.showNotification = async (_, options) => {
            window.tags.push(options.tag);
          };
        """)
        page.goto(f"http://127.0.0.1:{server.server_port}/")
        page.wait_for_function("localStorage.getItem('daymark.reminders.1') !== null")
        page.clock.fast_forward(61000)
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        click("Add task")
        page.locator("[name=title]").fill("Review fixture")
        click("Save")
        page.locator("dialog").wait_for(state="hidden")
        assert page.evaluate("window.tags") == []
        page.clock.fast_forward(12*60*60*1000)
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        page.wait_for_function("window.tags.length > 0")
        assert page.evaluate("window.tags") == ["check-in:2027-01-02 Evening"]
        click("Dismiss")
        page.get_by_text("Check-in times · Tallinn",exact=True).click()
        page.locator("[name=evening]").fill("21:00")
        click("Save times")
        page.wait_for_function("JSON.parse(localStorage['daymark.reminders.1']).settings.evening==='21:00'")
        page.context.set_offline(True)
        page.clock.fast_forward(31*60*1000)
        page.context.set_offline(False)
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        page.wait_for_function("Object.keys(JSON.parse(localStorage['daymark.reminders.1']).seen).some(k=>k.includes('19:00:00.000Z'))")
        assert page.evaluate("window.tags")==["check-in:2027-01-02 Evening"]
        assert not page.get_by_role("button", name="Dismiss").count()
        page.get_by_text("Reminders · 0 snoozed").click()
        page.get_by_text("Daily check-ins · 08:30 and 21:00",exact=False).wait_for()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        print(width,"rescheduled evening stayed dismissed after reconnect")
        print(width, "empty morning silent, eligible evening sent once with shared tag")
        page.close()
    browser.close()
    server.shutdown()
