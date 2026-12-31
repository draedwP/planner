"""Run after npm run build. Sets a synthetic task's own reminders in the editor. An argument saves screenshots."""
import os
import socket
import subprocess
import sys
import tempfile
import time
from playwright.sync_api import sync_playwright

PORT, KEY = 4215, "a" * 64
URL = "http://127.0.0.1:%d" % PORT
shots = sys.argv[1] if len(sys.argv) > 1 else None
CUSTOM = {"id": "chat", "title": "Set in a chat", "nextStep": None, "revision": 1, "plannedAt": None,
          "dueAt": "2040-01-02T10:00:00.000Z", "done": False, "moves": 0, "event": False, "remindBefore": [2880, 90]}

with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    server = subprocess.Popen(["node", "scripts/private.ts"],
                              env={**os.environ, "PORT": str(PORT), "DAYMARK_DB": tmp + "/test.sqlite", "DAYMARK_KEY": KEY})
    try:
        for _ in range(100):
            try:
                socket.create_connection(("127.0.0.1", PORT), 1).close()
                break
            except OSError:
                time.sleep(.1)
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"))
        for width in (390, 1280):
            page = browser.new_context(viewport={"width": width, "height": 844}).new_page()
            page.set_default_timeout(5000)
            page.goto(URL)
            page.evaluate("row => localStorage.setItem('daymark.local.1', JSON.stringify({rows: [row], timer: null}))", CUSTOM)
            page.reload()

            def rows():
                return page.evaluate("JSON.parse(localStorage.getItem('daymark.local.1')).rows")

            def saved(title):
                return next(row for row in rows() if row["title"] == title)

            def press(name):
                page.get_by_role("button", name=name, exact=True).click()

            def save():
                press("Save")
                page.locator("dialog[open]").wait_for(state="hidden")

            def edit(title):
                page.locator("nav button").filter(has_text="Tasks").click()
                page.locator("article .entry").filter(has_text=title).first.click()

            reminders = page.get_by_label("Reminders", exact=False).locator("visible=true")

            # A choice made in a chat is shown, and editing something else keeps it.
            edit("Set in a chat")
            assert reminders.locator("option:checked").inner_text() == "Reminds 2 d before, 90 min before"
            page.locator("[name=step]").fill("Synthetic step")
            save()
            assert saved("Set in a chat")["remindBefore"] == [2880, 90]
            assert saved("Set in a chat")["revision"] == 2

            # A new task keeps the usual reminders unless the user picks others.
            press("Add task")
            page.locator("[name=title]").fill("Report")
            page.locator("[name=due]").fill("2040-01-03T12:00")
            save()
            assert "remindBefore" not in saved("Report")
            edit("Report")
            page.get_by_text("Area, estimate and reminders", exact=True).click()
            assert reminders.bounding_box()["height"] >= 40 # Easy to tap.
            for label, value in (("Reminds 1 h before", [60]), ("Reminds on time", [0]), ("No advance reminders", [])):
                reminders.select_option(label=label)
                if shots and value == [60]:
                    page.screenshot(path="%s/reminders-%d.png" % (shots, width))
                save()
                assert saved("Report")["remindBefore"] == value
                page.locator("article").filter(has_text="Report").get_by_text(label).wait_for()
                edit("Report")
                assert reminders.locator("option:checked").inner_text() == label
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            reminders.select_option(label="Usual reminders")
            save()
            assert "remindBefore" not in saved("Report")

            # Every occurrence of a new repeating task gets the choice.
            press("Add task")
            page.locator("[name=title]").fill("Water")
            page.locator("[name=plan]").fill("2040-01-04T09:00")
            page.get_by_text("Area, estimate and reminders", exact=True).click()
            reminders.select_option(label="Reminds 15 min before")
            page.locator("[name=repeat]").select_option("1")
            page.locator("[name=count]").fill("3")
            save()
            assert [row["remindBefore"] for row in rows() if row["title"] == "Water"] == [[15]] * 3

            # Fixed events have no reminder choice.
            page.locator("nav button").filter(has_text="Today").click()
            press("Add event")
            assert page.locator("[name=remind]").count() == 0
            press("Close")
            page.context.close()
            print("Task reminders passed at", width, "px")
        browser.close()
    finally:
        server.kill()
