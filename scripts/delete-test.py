"""Run after npm run build with Python Playwright and Chromium installed. Synthetic data only."""
import os
import secrets
import socket
import subprocess
import sys
import tempfile
import time
from playwright.sync_api import sync_playwright

port = "4200"
url = "http://127.0.0.1:" + port
key = secrets.token_hex(32)
shots = sys.argv[1] if len(sys.argv) > 1 else None

with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    env = dict(os.environ, DAYMARK_KEY=key, DAYMARK_DB=tmp + "/test.sqlite", PORT=port)
    server = subprocess.Popen(["node", "scripts/private.ts"], env=env)
    try:
        for _ in range(100):
            assert server.poll() is None
            try:
                with socket.create_connection(("127.0.0.1", int(port)), timeout=.2):
                    break
            except OSError:
                time.sleep(.1)
        else:
            raise TimeoutError("Private server did not start")
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"))

        def device(width):
            page = browser.new_context(viewport={"width": width, "height": 844}).new_page()
            page.set_default_timeout(4000)
            page.goto(url)
            page.locator("footer summary").filter(has_text="Private sync").click()
            page.locator("[name=access]").fill(key)
            return page

        def sync(page, count):
            page.get_by_text("Sync now", exact=True).click()
            page.get_by_text("Verified %d items" % count, exact=False).wait_for()

        def tab(page, name):
            page.locator("nav button").filter(has_text=name).click()

        def visible(page):
            return page.evaluate("""JSON.parse(localStorage.getItem('daymark.local.1')).rows
                .filter(t => !t.deleted).map(t => t.title)""")

        phone, mac = device(390), device(1280)
        expected = 0
        for page, other in ((phone, mac), (mac, phone)):
            width = page.viewport_size["width"]
            # A mistaken fixed event could not be removed or completed before.
            tab(page, "Calendar")
            page.get_by_text("Fixed event", exact=False).click()
            page.locator("[name=title]").fill("Wrong meeting")
            page.get_by_text("Save", exact=True).click()
            page.locator(".block").filter(has_text="Wrong meeting").first.click()
            if shots:
                page.wait_for_timeout(200)
                page.screenshot(path="%s/editor-%d.png" % (shots, width))
            page.get_by_text("Delete event", exact=True).click()
            page.locator(".block").filter(has_text="Wrong meeting").wait_for(state="hidden")
            page.get_by_text("Undo", exact=True).click()
            page.locator(".block").filter(has_text="Wrong meeting").first.wait_for()
            sync(page, expected + 1)
            sync(other, expected + 1)
            page.locator(".block").filter(has_text="Wrong meeting").first.click()
            page.get_by_text("Delete event", exact=True).click()
            if shots:
                page.wait_for_timeout(200)
                page.screenshot(path="%s/undo-%d.png" % (shots, width))
            page.reload()
            tab(page, "Calendar")
            assert page.locator(".block").filter(has_text="Wrong meeting").count() == 0
            page.locator("footer summary").filter(has_text="Private sync").click()
            page.locator("[name=access]").fill(key)
            sync(page, expected)
            sync(other, expected)
            assert "Wrong meeting" not in visible(other)

            # Keep the first two occurrences of a series created with too many repeats.
            tab(page, "Tasks")
            page.get_by_text("Add task", exact=True).click()
            page.locator("[name=title]").fill("Stretch")
            page.locator("[name=plan]").fill("2027-03-01T09:00")
            page.locator("[name=repeat]").select_option("1")
            page.locator("[name=count]").fill("52")
            page.get_by_text("Save", exact=True).click()
            entries = page.locator("article .entry").filter(has_text="Stretch")
            entries.nth(51).wait_for()
            entries.nth(2).click()
            if shots:
                page.wait_for_timeout(200)
                page.screenshot(path="%s/series-%d.png" % (shots, width))
            page.get_by_text("Delete this and 49 later", exact=True).click()
            page.get_by_text("Deleted 50 items", exact=True).wait_for()
            assert entries.count() == 2
            sync(page, expected + 2)
            tab(other, "Tasks")
            sync(other, expected + 2)
            assert other.locator("article .entry").filter(has_text="Stretch").count() == 2

            # An edit on another device after this one opened the editor must survive.
            entries.first.click()
            page.evaluate("""() => {
                const key = 'daymark.local.1', data = JSON.parse(localStorage.getItem(key));
                const row = data.rows.find(t => t.title === 'Stretch' && !t.deleted);
                row.revision++; row.title = 'Stretch longer';
                localStorage.setItem(key, JSON.stringify(data));
            }""")
            page.get_by_text("Delete task", exact=True).click()
            page.locator("dialog [role=alert]").filter(has_text="changed since you opened it").wait_for()
            page.get_by_label("Close", exact=True).click()
            assert sorted(visible(page))[-2:] == ["Stretch", "Stretch longer"]
            page.reload()
            tab(page, "Tasks")
            for title in ("Stretch longer", "Stretch"):
                page.locator("article .entry").filter(has_text=title).first.click()
                page.get_by_text("Delete task", exact=True).click()
                page.locator("dialog").wait_for(state="hidden")
            page.get_by_text("No open tasks", exact=True).wait_for()
            assert page.locator("article").count() == 0
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            page.locator("footer summary").filter(has_text="Private sync").click()
            page.locator("[name=access]").fill(key)
            sync(page, expected)
            sync(other, expected)
            stored = page.request.get(url + "/api/tasks", headers={"Authorization": "Bearer " + key}).json()
            assert {row["title"] for row in stored["rows"]} == {"Deleted"}
            print(width, "event, task and series deletion, undo, stale edit protection and sync passed")
        browser.close()
    finally:
        server.terminate()
        server.wait(timeout=5)
