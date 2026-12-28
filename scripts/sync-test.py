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
        b.get_by_text("Stop auto-sync",exact=True).click()
        assert b.locator("[name=access]").input_value()==""
        assert any(t["title"]=="Queued offline" for t in a.request.get(api,headers=headers).json()["rows"])
        b.locator("[name=access]").fill("0"*64)
        with b.expect_response(lambda r:r.url==api and r.status==401):
            b.get_by_text("Auto-sync this session",exact=True).click()
        b.get_by_text("Sync unavailable.",exact=False).wait_for()
        assert b.get_by_text("Stop auto-sync",exact=True).count()==0
        a.reload()
        a.get_by_text("Auto-sync this session",exact=True).wait_for(state="attached")
        assert a.locator("[name=access]").input_value()==""
        print("Session start, edit push, focus pull, reconnect, stop and reload passed")
        browser.close()
    finally:
        server.terminate()
        server.wait()
