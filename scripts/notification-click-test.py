"""Exercise the installed service worker without showing real notifications."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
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
        click("Tasks")
        click("Add task")
        page.locator("[name=title]").fill("Unfinished draft")
        tap("daymark-deadline")
        assert page.locator("[name=title]").input_value()=="Unfinished draft"
        page.keyboard.press("Escape")
        page.wait_for_selector("#deadline-card:focus")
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
