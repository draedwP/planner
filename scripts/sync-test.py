"""Run after npm run build with Python Playwright and Chromium installed."""
import os
import secrets
import socket
import subprocess
import tempfile
import time
from playwright.sync_api import sync_playwright

url = "http://127.0.0.1:4197"
key = secrets.token_hex(32)
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    env = dict(os.environ, DAYMARK_KEY=key, DAYMARK_DB=tmp+"/test.sqlite", PORT="4197")
    server = subprocess.Popen(["node", "scripts/private.ts"], env=env)
    try:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"))
        for _ in range(100):
            assert server.poll() is None
            try:
                with socket.create_connection(("127.0.0.1",4197),timeout=.2):
                    break
            except OSError:
                time.sleep(.1)
        else:
            raise TimeoutError("Private server did not start")
        a, b = [browser.new_page(viewport={"width":w,"height":844}) for w in (1280,390)]
        for p in (a,b):
            p.set_default_timeout(4000)
            p.goto(url)
            p.locator("footer summary").filter(has_text="Private sync").click()
            p.locator("[name=access]").fill(key)
        api = url+"/api/tasks"
        assert a.request.get(api).status == 401
        headers = {"Authorization":"Bearer "+key}
        def sync(p, version):
            with p.expect_response(lambda r:r.url==api and r.request.method=="GET") as response:
                p.get_by_text("Sync now", exact=True).click()
            assert response.value.json()["version"] == version
            p.get_by_text("Sync now", exact=True).wait_for()
            assert "Verified" in p.locator("footer").inner_text()
        a.get_by_text("Add task", exact=True).click()
        a.locator("[name=title]").fill("Practice")
        a.get_by_text("Save",exact=True).click()
        sync(a,0)
        sync(b,1)
        for device in (a,b):
            device.get_by_text("Check-in times · Tallinn",exact=True).click()
            device.get_by_text("Server · 08:30 and 20:30",exact=False).wait_for()
        def save_times(device, morning, evening):
            device.locator("[name=morning]").fill(morning)
            device.locator("[name=evening]").fill(evening)
            device.get_by_text("Save times",exact=True).click()
            device.get_by_text("Share saved times · "+morning+" and "+evening,exact=True).wait_for()
        save_times(a,"07:15","19:45")
        a.get_by_text("Share saved times · 07:15 and 19:45",exact=True).click()
        a.get_by_text("Verified shared times",exact=False).wait_for()
        save_times(b,"09:00","21:00")
        b.get_by_text("Share saved times · 09:00 and 21:00",exact=True).click()
        b.get_by_text("Another device changed the times",exact=False).wait_for()
        sync(b,1)
        b.get_by_text("Server · 07:15 and 19:45",exact=False).wait_for()
        assert b.locator("[name=morning]").input_value()=="09:00"
        b.get_by_text("Follow server times",exact=True).click()
        b.get_by_text("Following the private server",exact=False).wait_for()
        assert b.locator("[name=morning]").input_value()=="07:15"
        save_times(a,"07:30","20:15")
        a.get_by_text("Share saved times · 07:30 and 20:15",exact=True).click()
        a.get_by_text("Verified shared times · 07:30",exact=False).wait_for()
        sync(b,1)
        b.get_by_text("Server · 07:30 and 20:15",exact=False).wait_for()
        for device in (a,b):
            assert device.locator("[name=evening]").input_value()=="20:15"
            assert device.evaluate("document.documentElement.scrollWidth <= innerWidth")
            device.get_by_text("Check-in times · Tallinn",exact=True).click()
        print("Shared times, stale edit protection, local override and following passed")
        assert b.request.put(api, headers=headers, data={"version":0,"rows":[]}).status == 409
        b.context.set_offline(True)
        b.get_by_role("button", name="Practice", exact=True).click()
        b.locator("[name=step]").fill("Review")
        b.get_by_text("Save",exact=True).click()
        a.get_by_role("button", name="Complete Practice").click()
        sync(a,1)
        b.context.set_offline(False)
        sync(b,2)
        sync(a,3)
        rows = a.request.get(api,headers=headers).json()["rows"]
        assert len(rows)==2 and rows[0]["done"] and rows[1]["nextStep"]=="Review"
        endpoint = url+"/api/check-in"
        change = {"id":rows[1]["id"], "expectedRevision":rows[1]["revision"],
                  "kind":"progress", "nextStep":"Proofread"}
        assert a.request.post(endpoint, data=change).status == 401
        result = a.request.post(endpoint, headers=headers, data=change).json()
        assert result["task"]["nextStep"]=="Proofread" and not result["task"]["done"]
        assert a.request.post(endpoint, headers=headers, data=change).status == 409
        sync(a,4)
        assert "Proofread" in a.locator("body").inner_text()
        print("Two-device sync, authorization, stale writes and offline conflicts passed")
        for p in (a,b):
            p.get_by_text("Auto-sync this session",exact=True).click()
            p.get_by_text("Stop auto-sync",exact=True).wait_for()
            assert p.evaluate("!JSON.stringify(localStorage).includes(document.querySelector('[name=access]').value)")
        def add(p, title):
            p.get_by_text("Add task", exact=True).click()
            p.locator("[name=title]").fill(title)
            p.get_by_text("Save",exact=True).click()
        with a.expect_response(lambda r:r.url==api and r.request.method=="PUT"):
            add(a,"Auto synthetic")
        b.bring_to_front()
        b.evaluate("window.dispatchEvent(new Event('focus'))")
        b.get_by_role("button", name="Complete Auto synthetic", exact=True).wait_for()
        b.context.set_offline(True)
        add(b, "Queued offline")
        b.get_by_text("Auto-sync on · Local changes pending",exact=True).wait_for()
        with b.expect_response(lambda r:r.url==api and r.request.method=="PUT"):
            b.context.set_offline(False)
        b.get_by_text("No pending edits",exact=False).wait_for()
        for device, label in [(a,"Desktop"), (b,"Phone")]:
            device.bring_to_front()
            device.locator("footer summary").filter(has_text="Private sync").click()
            device.get_by_text("Last verified sync",exact=False).wait_for()
            def outage(route):
                if route.request.method == "PUT":
                    route.fulfill(status=503,body="")
                else:
                    route.continue_()
            device.route(api,outage)
            add(device,label+" outage")
            device.get_by_text("Retry now",exact=True).wait_for()
            assert device.get_by_text("Local changes pending",exact=False).is_visible()
            assert device.evaluate("document.documentElement.scrollWidth <= innerWidth")
            device.unroute(api,outage)
            with device.expect_response(lambda r:r.url==api and r.request.method=="PUT"):
                if device==a:
                    device.get_by_text("Retry now",exact=True).click()
                else:
                    device.context.set_offline(True)
                    device.get_by_text("Offline · Sync resumes",exact=False).wait_for()
                    device.context.set_offline(False)
            device.get_by_text("Retry now",exact=True).wait_for(state="detached")
            device.get_by_text("No pending edits",exact=False).wait_for()
            device.locator("footer summary").filter(has_text="Private sync").click()
        titles = [item["title"] for item in a.request.get(api,headers=headers).json()["rows"]]
        assert titles.count("Desktop outage")==titles.count("Phone outage")==1
        print("Desktop retry and phone reconnect after failed uploads saved each edit once")
        b.get_by_text("Stop auto-sync",exact=True).click()
        assert b.locator("[name=access]").input_value()==""
        assert any(t["title"]=="Queued offline" for t in a.request.get(api,headers=headers).json()["rows"])
        b.locator("[name=access]").fill("0"*64)
        with b.expect_response(lambda r:r.url==api and r.status==401):
            b.get_by_text("Auto-sync this session",exact=True).click()
        b.get_by_text("Sync unavailable.",exact=False).wait_for()
        assert b.get_by_text("Stop auto-sync",exact=True).count()==0
        b.get_by_text("Sync paused. Open Private sync",exact=False).wait_for()
        # Simulate the server committing the edit but the tab losing its receipt.
        a.bring_to_front()
        def lose_receipt(route):
            if route.request.method=="PUT":
                assert route.fetch().ok
                route.abort()
            else:
                route.continue_()
        a.route(api,lose_receipt)
        add(a,"Lost receipt")
        a.get_by_text("Retry now",exact=True).wait_for()
        a.unroute(api,lose_receipt)
        after_upload = a.request.get(api,headers=headers).json()
        assert sum(t["title"]=="Lost receipt" for t in after_upload["rows"])==1
        a.reload()
        a.get_by_text("Last verified sync",exact=False).wait_for()
        a.get_by_text("Auto-sync this session",exact=True).wait_for(state="attached")
        assert a.locator("[name=access]").input_value()==""
        a.locator("footer summary").filter(has_text="Private sync").click()
        a.locator("[name=access]").fill(key)
        sync(a,after_upload["version"])
        assert a.request.get(api,headers=headers).json()["version"]==after_upload["version"]
        assert a.get_by_text("Local changes pending",exact=False).count()==0
        print("Lost upload receipt reconciled after reload without another write")
        print("Session start, edit push, focus pull, reconnect, stop and reload passed")
        a.get_by_text("Check-in times · Tallinn",exact=True).click()
        save_times(a,"08:05","20:05")
        def drop_time_response(route):
            assert route.fetch().ok
            route.abort()
        a.route("**/api/schedule",drop_time_response,times=1)
        a.get_by_text("Share saved times · 08:05 and 20:05",exact=True).click()
        a.get_by_text("Sharing interrupted",exact=False).wait_for()
        server.terminate()
        server.wait()
        server = subprocess.Popen(["node","scripts/private.ts"],env=env)
        for _ in range(100):
            assert server.poll() is None
            try:
                with socket.create_connection(("127.0.0.1",4197),timeout=.2):
                    break
            except OSError:
                time.sleep(.1)
        sync(a,after_upload["version"])
        a.get_by_text("Server · 08:05 and 20:05",exact=False).wait_for()
        assert a.request.get(api,headers=headers).json()["shared"]["revision"]==3
        print("Lost schedule response recovered after server restart without a second write")
        a.get_by_text("Add task",exact=True).click()
        a.locator("[name=title]").fill("Routine")
        a.locator("[name=plan]").fill("2029-01-01T10:00")
        a.locator("[name=due]").fill("2029-01-01T11:00")
        a.locator("[name=repeat]").select_option("1")
        a.get_by_text("Save",exact=True).click()
        sync(a,a.request.get(api,headers=headers).json()["version"])
        snapshot = a.request.get(api,headers=headers).json()
        series = [r for r in snapshot["rows"] if r["title"]=="Routine"]
        assert len(series)==4
        for width,index in [(390,1),(1280,2)]:
            device = browser.new_page(viewport={"width":width,"height":844})
            device.set_default_timeout(5000)
            device.goto(url)
            device.get_by_text("Private sync · Europe/Tallinn",exact=True).click()
            device.locator("[name=access]").fill(key)
            sync(device,snapshot["version"])
            item = series[index]
            device.evaluate("""row=>window.dispatchEvent(new CustomEvent("daymark-reminder",
                {detail:{target:"deadline",tag:JSON.stringify(["deadline",row.id,row.dueAt,60])}}))""",item)
            card = device.locator("#alerted-deadline")
            card.get_by_text("Routine",exact=True).wait_for()
            item.update(done=True,revision=item["revision"]+1)
            assert a.request.put(api,headers=headers,data=snapshot).ok
            snapshot["version"]+=1
            refresh = card.get_by_text("Sync this reminder",exact=True)
            refresh.wait_for()
            device.context.set_offline(True)
            card.get_by_text("Offline",exact=False).wait_for()
            assert refresh.is_disabled()
            device.context.set_offline(False)
            device.route("**/api/tasks",lambda r:r.fulfill(status=503),times=1)
            refresh.click()
            card.get_by_text("Sync failed",exact=False).wait_for()
            refresh.click()
            card.get_by_text("This deadline changed or is no longer open.").wait_for()
            assert not card.locator(".entry").count()
            assert device.evaluate("JSON.parse(localStorage['daymark.local.1']).rows")==snapshot["rows"]
            assert a.request.get(api,headers=headers).json()["version"]==snapshot["version"]
            assert device.evaluate("document.documentElement.scrollWidth <= innerWidth")
            device.close()
            print(width,"stale daily occurrence, offline and sync retry passed")
        browser.close()
    finally:
        server.terminate()
        server.wait()
