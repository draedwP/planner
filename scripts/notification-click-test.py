"""Exercise the installed service worker without showing real notifications."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from threading import Thread
from playwright.sync_api import sync_playwright

with ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory="dist")) as server, sync_playwright() as pw:
    Thread(target=server.serve_forever,daemon=True).start()
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"))
    url = f"http://127.0.0.1:{server.server_port}/"
    for width in (390,1280):
        context = browser.new_context(viewport={"width":width,"height":844})
        page = context.new_page()
        page.set_default_timeout(3000)
        page.clock.set_fixed_time("2027-01-01T07:00:00Z")
        page.goto(url)
        page.wait_for_function("navigator.serviceWorker.controller !== null")
        def click(label):
            page.get_by_role("button", name=label, exact=True).click()
        def tap(tag):
            context.service_workers[0].evaluate("""async tag=>{
                const event = new Event("notificationclick");
                event.notification = {tag, close(){}};
                let work;
                event.waitUntil = value => work = value;
                self.dispatchEvent(event);
                try { await work; } catch(e) { if(e.name!=="InvalidAccessError") throw e; }
            }""",tag)
        click("Add task")
        page.locator("[name=title]").fill("Example")
        click("Save")
        click("Calendar")
        tap("check-in:2027-01-01 Morning")
        page.wait_for_selector("#daily-card:focus")
        tap("check-in:2027-01-01 Morning#1")
        page.wait_for_selector("#daily-card:focus")
        tap("check-in:2026-12-31 Evening")
        page.wait_for_selector("#old-check-in:focus")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        click("Close check-in reminder")
        assert not page.locator("#old-check-in").count()
        click("Tasks")
        click("Add task")
        page.locator("[name=title]").fill("Unfinished draft")
        tap("daymark-deadline")
        assert page.locator("[name=title]").input_value()=="Unfinished draft"
        page.keyboard.press("Escape")
        page.wait_for_selector("#deadline-card:focus")
        for title, due in [("First","10:00"),("Later","12:00")]:
            click("Add task")
            page.locator("[name=title]").fill(title)
            page.locator("[name=due]").fill("2027-01-01T"+due)
            click("Save")
            page.locator("dialog").wait_for(state="hidden")
        task_id = page.evaluate("JSON.parse(localStorage['daymark.local.1']).rows.find(t=>t.title==='Later').id")
        def deadline(instant):
            return json.dumps(["deadline",task_id,instant,60],separators=(",",":"))
        click("Calendar")
        tap(deadline("2027-01-01T10:00:00.000Z")+"#1")
        page.locator("#alerted-deadline").get_by_text("Later",exact=True).wait_for()
        assert "First" in page.locator("#deadline-card").inner_text()
        assert task_id not in page.url
        tap(deadline("2027-01-02T10:00:00.000Z"))
        page.get_by_text("This deadline changed or is no longer open.").wait_for()
        assert len(context.pages)==1
        context.set_offline(True)
        page.close()
        page = context.new_page()
        page.set_default_timeout(4000)
        page.clock.set_fixed_time("2027-01-01T07:00:00Z")
        page.goto(url+"#check-in")
        page.wait_for_selector("#daily-card:focus")
        assert page.url==url
        print(width,"check-in, preserved editor, deadline and offline launch passed")
        context.close()
    browser.close()
    server.shutdown()
