"""Run after npm run build with Python Playwright and Chromium installed."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from threading import Thread
from playwright.sync_api import sync_playwright

with ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory="dist")) as server, sync_playwright() as pw:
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
        context.set_offline(True)
        page.reload()
        page.get_by_role("button", name="Add task", exact=True).click()
        page.locator('[name=title]').fill("Offline example")
        page.get_by_role("button", name="Save").click()
        page.locator(".hero").get_by_text("Offline example", exact=True).wait_for()
        page.get_by_text("Check-in times · Tallinn").click()
        page.locator("[name=morning]").fill("10:00")
        page.get_by_text("Save times").click()
        page.locator("aside select").wait_for(state="hidden")
        page.locator("[name=morning]").fill("08:30")
        page.get_by_text("Save times").click()
        page.get_by_text("Check in with ChatGPT").click()
        prompt = page.get_by_label("Question for ChatGPT").input_value()
        assert "Offline example" not in prompt
        token = next(line.split()[0] for line in prompt.splitlines() if line.endswith(" DONE"))
        reply = page.get_by_label("ChatGPT reply")
        reply.fill(token+" DONE")
        page.get_by_text("Review reply").click()
        page.get_by_text("Confirm change").wait_for()
        assert page.get_by_role("button", name="Complete Offline example").count()==1
        reply.fill(token+" NEXT Proofread")
        assert page.get_by_text("Confirm change").count()==0
        page.get_by_text("Review reply").click()
        page.get_by_text("Confirm change").click()

        page.get_by_text("Check-in saved on this device").wait_for()
        page.close()
        page = context.new_page()
        page.goto(url)
        page.locator(".hero").get_by_text("Offline example", exact=True).wait_for()
        page.get_by_text("Proofread", exact=True).wait_for()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert not page.evaluate("async () => !!(await caches.match('/api/tasks'))")
        assert not page.evaluate("async () => (await Promise.all((await caches.keys()).map(async k => (await (await caches.open(k)).keys()).map(r=>r.url)))).flat().some(u=>u.includes('api/'))")
        context.close()
        print(width, "offline reload, edit and reopen passed")
    browser.close()
    server.shutdown()
