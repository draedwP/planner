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
        # Simulate the OS opening the window. Drop the first delivery as if
        # React had not mounted yet, then use the real worker and offline page.
        worker = context.service_workers[0]
        launch = worker.evaluate("""async tag=>{
            const clients = self.clients;
            const list = clients.matchAll.bind(clients);
            let opened;
            const opening = new Promise(resolve=>opened=resolve);
            clients.matchAll = async()=>[];
            clients.openWindow = async path=>{
                opened(path);
                for(let i=0;i<100;i++){
                    const [client] = await list({type:"window"});
                    if(client) return client;
                    await new Promise(resolve=>setTimeout(resolve,50));
                }
                throw Error("No launch window");
            };
            const event = new Event("notificationclick");
            event.notification = {tag, close(){}};
            event.waitUntil = value => self.launchWork=value;
            self.dispatchEvent(event);
            return await opening;
        }""",deadline("2027-01-01T10:00:00.000Z"))
        assert launch=="/#deadline"
        page = context.new_page()
        page.set_default_timeout(5000)
        page.clock.set_fixed_time("2027-01-01T07:00:00Z")
        page.add_init_script("""
          window.attempts=0;
          navigator.serviceWorker.addEventListener("message",e=>{
            if(e.data?.type==="daymark-reminder" && ++window.attempts===1)
              e.stopImmediatePropagation();
          });
        """)
        page.goto(url.rstrip("/")+launch)
        page.locator("#alerted-deadline").get_by_text("Later",exact=True).wait_for()
        worker.evaluate("async()=>{await self.launchWork; delete self.clients.matchAll; delete self.clients.openWindow;}")
        assert page.url==url and page.evaluate("window.attempts")>=2
        click("Close reminder")
        # A repeated message for the same click must not reopen a dismissed card.
        page.evaluate("""tag=>{
            const data={type:"daymark-reminder", target:"deadline", tag, clickId:"duplicate-test"};
            window.replay=()=>navigator.serviceWorker.dispatchEvent(new MessageEvent("message",{data}));
            window.replay();
        }""",deadline("2027-01-01T10:00:00.000Z"))
        click("Close reminder")
        page.evaluate("window.replay()")
        page.evaluate("()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))")
        assert not page.locator("#alerted-deadline").count()
        # A newer tap cancels the retries of an older, unacknowledged one.
        tags = worker.evaluate("""async first=>{
          const sent=[];
          const client={postMessage(message,ports){
            sent.push(message.tag);
            if(message.tag!==first) ports[0].postMessage(message.clickId);
          },focus:async()=>{},url:self.location.origin+"/"};
          self.clients.matchAll=async()=>[client];
          function dispatch(tag){
            const event=new Event("notificationclick");
            event.notification={tag,close(){}};
            let work;
            event.waitUntil=v=>work=v;
            self.dispatchEvent(event);
            return work;
          }
          try {
            const older=dispatch(first);
            await new Promise(resolve=>setTimeout(resolve,10));
            await Promise.all([older,dispatch("check-in:2027-01-01 Morning")]);
            return sent;
          } finally {delete self.clients.matchAll;}
        }""",deadline("2027-01-01T10:00:00.000Z"))
        assert tags==[deadline("2027-01-01T10:00:00.000Z"),"check-in:2027-01-01 Morning"]
        page.reload()
        page.wait_for_selector("#deadline-card")
        assert not page.locator("#alerted-deadline").count()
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
