"""Run after npm run build with Python Playwright and Chromium installed. Synthetic data only."""
import os
import secrets
import shutil
import socket
import subprocess
import tempfile
import time
from playwright.sync_api import sync_playwright

port = "4199"
url = "http://127.0.0.1:" + port
key = secrets.token_hex(32)
headers = {"Authorization": "Bearer " + key}

with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    database = tmp + "/test.sqlite"

    def start():
        env = dict(os.environ, DAYMARK_KEY=key, DAYMARK_DB=database, PORT=port)
        server = subprocess.Popen(["node", "scripts/private.ts"], env=env)
        for _ in range(100):
            assert server.poll() is None
            try:
                with socket.create_connection(("127.0.0.1", int(port)), timeout=.2):
                    return server
            except OSError:
                time.sleep(.1)
        raise TimeoutError("Private server did not start")

    def stop(server):
        server.terminate()
        server.wait(timeout=5)

    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"))
    for width in (390, 1280):
        for name in os.listdir(tmp):
            os.remove(tmp + "/" + name)
        server = start()
        try:
            page = browser.new_page(viewport={"width": width, "height": 844})
            page.set_default_timeout(4000)
            page.goto(url)
            page.locator("footer summary").filter(has_text="Private sync").click()
            page.locator("[name=access]").fill(key)
            sync = page.get_by_text("Sync now", exact=True)

            def add(title):
                page.get_by_text("Add task", exact=True).click()
                page.locator("[name=title]").fill(title)
                page.get_by_text("Save", exact=True).click()
                page.locator("dialog").wait_for(state="hidden")

            def stored():
                return page.request.get(url + "/api/tasks", headers=headers).json()["rows"]

            def local():
                return page.evaluate("JSON.parse(localStorage.getItem('daymark.local.1')).rows")

            add("Send report")
            sync.click()
            page.get_by_text("Verified 1 items", exact=False).wait_for()
            stop(server)
            shutil.copy(database, tmp + "/backup")
            server = start()

            page.get_by_label("Complete Send report", exact=True).first.click()
            add("Plan week")
            sync.click()
            page.get_by_text("Verified 2 items", exact=False).wait_for()
            before = local()

            # Restore yesterday's database. A plain sync must not reopen the finished task.
            stop(server)
            shutil.copy(tmp + "/backup", database)
            server = start()
            sync.click()
            merge = page.get_by_text("Merge this device with the server", exact=True)
            merge.wait_for()
            assert local() == before
            assert [row["done"] for row in stored()] == [False]
            page.reload()
            assert local() == before

            page.locator("footer summary").filter(has_text="Private sync").click()
            page.locator("[name=access]").fill(key)
            sync.click()
            merge.click()
            page.get_by_text("Verified 3 items", exact=False).wait_for()
            merge.wait_for(state="hidden")
            rows = {row["title"]: row["done"] for row in stored()}
            assert rows == {"Send report": True, "Plan week": False, "Conflict · Send report": False}, rows
            assert local() == stored()
            sync.click()
            page.get_by_text("Verified 3 items", exact=False).wait_for()
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            page.context.close()
            print(width, "restored server detected, local work kept and merged on request")
        finally:
            stop(server)
    browser.close()
