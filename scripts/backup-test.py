"""Run after npm run build with Python Playwright and Chromium installed. Synthetic data only."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import sys
import tempfile
from threading import Thread
from playwright.sync_api import sync_playwright

store = "daymark.local.1"
shots = sys.argv[1] if len(sys.argv) > 1 else None

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory="dist"))
Thread(target=server.serve_forever, daemon=True).start()
url = "http://127.0.0.1:%d" % server.server_port

def add(page, title):
    page.get_by_text("Add task", exact=True).click()
    page.locator("[name=title]").fill(title)
    page.get_by_text("Save", exact=True).click()
    page.locator("dialog").wait_for(state="hidden")

def rows(page):
    return page.evaluate("k => JSON.parse(localStorage.getItem(k)).rows", store)

def fits(page):
    return page.evaluate("document.documentElement.scrollWidth <= innerWidth")

with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"))
    for width in (390, 1280):
        context = browser.new_context(viewport={"width": width, "height": 844}, service_workers="block")
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.set_default_timeout(4000)
        page.goto(url)
        add(page, "Alpha")
        add(page, "Beta")
        page.get_by_text("Back up and restore", exact=True).click()
        with page.expect_download() as download:
            page.get_by_text("Download backup (.json)", exact=True).click()
        backup = tmp + "/backup-%d.json" % width
        download.value.save_as(backup)
        page.get_by_text("Check that the file was saved", exact=False).wait_for()
        original = rows(page)
        assert json.load(open(backup))["rows"] == original

        # Restoring over newer work changes nothing.
        page.get_by_label("Complete Alpha", exact=True).first.click()
        page.get_by_label("Backup file").set_input_files(backup)
        page.get_by_text("Nothing is missing here. 1 item changed since then", exact=False).wait_for()
        page.get_by_text("Cancel", exact=True).click()
        page.get_by_label("Backup file").set_input_files(
            {"name": "x.json", "mimeType": "application/json", "buffer": open(backup, "rb").read()[:-20]})
        page.get_by_text("This file is damaged or is not a Daymark backup.", exact=True).wait_for()
        assert [row["done"] for row in rows(page)] == [True, False]

        # A cleared browser gets everything back once.
        page.evaluate("localStorage.clear()")
        page.reload()
        page.get_by_text("Back up and restore", exact=True).click()
        page.get_by_label("Backup file").set_input_files(backup)
        page.get_by_text("Restore 2 items", exact=True).click()
        page.get_by_text("Restored 2 items.", exact=True).wait_for()
        assert rows(page) == original
        assert fits(page)
        page.reload()
        page.locator("nav button").filter(has_text="Tasks").click()
        page.get_by_label("Complete Beta", exact=True).wait_for()

        # Damaged storage in an open app reports the problem and keeps the raw data.
        damaged = json.dumps({"rows": original})[:-30]
        page.evaluate("([k, v]) => localStorage.setItem(k, v)", [store, damaged])
        page.get_by_label("Complete Beta", exact=True).click()
        page.get_by_role("alert").filter(has_text="Reload Daymark to recover").wait_for()
        assert page.evaluate("k => localStorage.getItem(k)", store) == damaged

        page.reload()
        page.get_by_text("Your saved tasks can’t be read", exact=True).wait_for()
        assert page.evaluate("k => localStorage.getItem(k)", store) == damaged
        assert fits(page)
        if shots:
            page.screenshot(path="%s/recovery-%d.png" % (shots, width))
        with page.expect_download() as download:
            page.get_by_text("Save a copy of the damaged data", exact=True).click()
        download.value.save_as(tmp + "/damaged.txt")
        assert open(tmp + "/damaged.txt", encoding="utf-8").read() == damaged
        page.get_by_label("Backup file").set_input_files(backup)
        page.get_by_text("Restore 2 items", exact=True).click()
        page.locator("nav").wait_for()
        assert rows(page) == original
        kept = "k => Object.keys(localStorage).filter(n => n.startsWith(k + '.damaged.')).map(n => localStorage.getItem(n))"
        assert page.evaluate(kept, store) == [damaged]

        page.evaluate("([k, v]) => localStorage.setItem(k, v)", [store, "null"])
        page.reload()
        page.get_by_text("Start with an empty planner", exact=True).click()
        page.locator("nav").wait_for()
        assert rows(page) == []
        assert not errors, errors
        context.close()

        blocked = browser.new_context(viewport={"width": width, "height": 844}, service_workers="block")
        blocked.add_init_script(
            "Object.defineProperty(window, 'localStorage', {get() { throw new DOMException('Denied', 'SecurityError'); }})")
        page = blocked.new_page()
        page.goto(url)
        page.get_by_text("Daymark can’t save here", exact=True).wait_for(timeout=4000)
        blocked.close()
        print(width, "backup, safe restore, damaged storage recovery and blocked storage passed")
    browser.close()
server.shutdown()
