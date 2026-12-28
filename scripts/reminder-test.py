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
    browser.close()
    server.shutdown()
