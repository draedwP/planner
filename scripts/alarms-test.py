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
        page.locator("[name=title]").fill("Example private title")
        page.locator("[name=step]").fill("Never export this step")
        page.locator("[name=due]").fill("2027-01-01T22:30")
        click("Save")
        page.locator("dialog").wait_for(state="hidden")
        click("Calendar")
        page.locator(".deadline").get_by_text("Due 22:30").wait_for()
        page.get_by_text("Back up deadline alerts · 1").click()
        def export():
            with page.expect_download() as downloaded:
                click("Download deadlines (.ics)")
            file = downloaded.value
            assert file.suggested_filename == "Daymark-deadlines.ics"
            content = file.path().read_bytes().decode().replace("\r\n ", "")
            assert "Never export this step" not in content
            assert content.count("BEGIN:VALARM") == 3
            assert "20270101T203000Z" in content
            return content
        assert "Example private title" not in export()
        page.get_by_label("Include task titles").check()
        assert "Example private title" in export()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        click("Tasks")
        click("Complete Example private title")
        page.get_by_role("button", name="Reopen Example private title").wait_for()
        click("Calendar")
        page.get_by_text("Back up deadline alerts · 0").wait_for()
        assert page.locator(".deadline").count() == 0
        print(width, "deadline-only task, private export, titled export and completion passed")
        page.close()
    browser.close()
    server.shutdown()
