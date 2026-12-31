"""Run after npm run build. Pairs a synthetic phone and desktop with a private server."""
import json
import os
import secrets
import subprocess
import urllib.request
from playwright.sync_api import sync_playwright

KEY, URL = secrets.token_hex(32), "http://127.0.0.1:4214"
server = subprocess.Popen(["node", "scripts/private.ts"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          env={**os.environ, "PORT": "4214", "DAYMARK_DB": ":memory:", "DAYMARK_KEY": KEY})


def rows():
    request = urllib.request.Request(URL + "/api/tasks", headers={"Authorization": "Bearer " + KEY})
    with urllib.request.urlopen(request) as response:
        return json.load(response)["rows"]


def add(title):
    """Save a task the way a chat does, while the app is closed."""
    headers = {"Authorization": "Bearer " + KEY}
    with urllib.request.urlopen(urllib.request.Request(URL + "/api/tasks", headers=headers)) as response:
        data = json.load(response)
    row = {"id": title, "title": title, "nextStep": None, "revision": 1, "plannedAt": None, "dueAt": None,
           "done": False, "moves": 0, "event": False}
    body = json.dumps({"version": data["version"], "rows": data["rows"] + [row]}).encode()
    urllib.request.urlopen(urllib.request.Request(URL + "/api/tasks", body, headers, method="PUT")).close()


def opened(browser, width):
    page = browser.new_context(viewport={"width": width, "height": 844}).new_page()
    page.set_default_timeout(5000)
    for _ in range(100):
        try:
            page.goto(URL)
            break
        except Exception:
            page.wait_for_timeout(50)
    sync_panel(page)
    return page


def sync_panel(page):
    page.locator("footer summary").filter(has_text="Private sync").click()


def press(page, name):
    page.get_by_role("button", name=name, exact=True).click()


def synced(page):
    press(page, "Sync now")
    page.get_by_text("Verified", exact=False).first.wait_for()


try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM"))
        for width, other in ((1280, 390), (390, 1280)):
            owner, device = opened(browser, width), opened(browser, other)
            owner.locator("[name=access]").fill(KEY)
            synced(owner)
            press(owner, "Create code on this device")
            code = owner.locator(".device-pairing strong").inner_text()
            # The new code must not end up in the field that pairs this device.
            assert owner.get_by_label("One-time sign-in code").input_value() == ""
            assert owner.locator("[name=access]").input_value() == KEY

            device.get_by_label("New device name").fill("Synthetic device %d" % other)
            device.get_by_label("One-time sign-in code").fill(code)
            press(device, "Pair this device")
            device.get_by_text("This device is paired", exact=False).wait_for()
            token = device.locator("[name=access]").input_value()
            assert token != KEY and len(token) == 64
            synced(device)
            assert device.evaluate("document.documentElement.scrollWidth <= innerWidth")
            press(device, "Create code on this device")
            device.get_by_text("Only the owner key", exact=False).wait_for()

            # A paired device stays signed in and shows changes made elsewhere as soon as it opens.
            title = "Synthetic change %d" % other
            add(title)
            device.reload()
            device.get_by_text(title).first.wait_for()
            sync_panel(device)
            assert device.locator("[name=access]").input_value() == token

            # Opening offline shows the saved copy. The missed change arrives once the connection returns.
            device.wait_for_function("() => navigator.serviceWorker.controller !== null")
            device.context.set_offline(True)
            late = "Synthetic late change %d" % other
            add(late)
            device.reload()
            device.get_by_text(title).first.wait_for()
            device.get_by_text("Offline · Sync resumes on reconnect").wait_for()
            assert device.get_by_text(late).count() == 0
            device.context.set_offline(False)
            device.get_by_text(late).first.wait_for()
            sync_panel(device)

            # Stopping auto-sync is remembered on this device until it is started again.
            press(device, "Stop auto-sync")
            device.get_by_text("Auto-sync stopped", exact=False).wait_for()
            assert device.locator("[name=access]").input_value() == token
            device.reload()
            sync_panel(device)
            device.wait_for_timeout(500)
            assert device.get_by_role("button", name="Stop auto-sync").count() == 0
            press(device, "Auto-sync this device")
            device.get_by_role("button", name="Stop auto-sync").wait_for()

            # The owner key is never stored, so that device still starts signed out.
            owner.reload()
            sync_panel(owner)
            assert owner.locator("[name=access]").input_value() == ""
            assert owner.get_by_role("button", name="Stop auto-sync").count() == 0
            owner.locator("[name=access]").fill(KEY)
            synced(device)

            press(owner, "Manage paired devices")
            owner.locator("li").filter(has_text="Synthetic device %d" % other).get_by_role("button", name="Revoke").click()
            owner.get_by_text("Device access revoked.").wait_for()
            # A revoked device pauses on opening and keeps its saved tasks.
            device.reload()
            device.get_by_text("Sync paused. Open Private sync for details.").wait_for()
            assert device.get_by_text(title).count() > 0
            sync_panel(device)
            assert device.get_by_role("button", name="Stop auto-sync").count() == 0
            press(device, "Forget this device’s sign-in")
            device.get_by_text("Sign-in removed", exact=False).wait_for()
            device.reload()
            sync_panel(device)
            assert device.locator("[name=access]").input_value() == ""
            assert token not in device.evaluate("JSON.stringify(localStorage)")
            print("Pairing, staying signed in, revoking and forgetting passed at", other, "px")
        assert [row["title"] for row in rows()] == [
            "Synthetic change 390", "Synthetic late change 390", "Synthetic change 1280", "Synthetic late change 1280"]
        browser.close()
finally:
    server.kill()
