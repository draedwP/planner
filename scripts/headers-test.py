"""Run after npm run build with Python Playwright and Chromium installed. Synthetic data only."""
import os
import secrets
import socket
import subprocess
import tempfile
import time
from playwright.sync_api import sync_playwright

port = "4201"
url = "http://127.0.0.1:" + port
key = secrets.token_hex(32)
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    env = dict(os.environ, DAYMARK_KEY=key, DAYMARK_DB=tmp + "/test.sqlite", PORT=port)
    server = subprocess.Popen(["node", "scripts/private.ts"], env=env)
    try:
        for _ in range(100):
            assert server.poll() is None
            try:
                with socket.create_connection(("127.0.0.1", int(port)), timeout=.2):
                    break
            except OSError:
                time.sleep(.1)
        else:
            raise TimeoutError("Private server did not start")
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"))
        page = browser.new_page()
        page.set_default_timeout(4000)
        page.add_init_script("""window.blocked = [];
            addEventListener('securitypolicyviolation', e => blocked.push(e.violatedDirective));""")
        response = page.goto(url)
        for path in ("/", "/sw.js", "/api/tasks", "/missing"):
            sent = page.request.get(url + path).headers
            assert "frame-ancestors 'none'" in sent["content-security-policy"], path
            assert sent["referrer-policy"] == "no-referrer", path
        page.evaluate("navigator.serviceWorker.ready.then(() => true)")
        page.get_by_text("Add task", exact=True).click()
        page.locator("[name=title]").fill("Practice")
        page.get_by_text("Save", exact=True).click()
        page.locator("footer summary").filter(has_text="Private sync").click()
        page.locator("[name=access]").fill(key)
        page.get_by_text("Sync now", exact=True).click()
        page.get_by_text("Verified 1 items", exact=False).wait_for()
        page.get_by_text("Back up and restore", exact=True).click()
        with page.expect_download() as download:
            page.get_by_text("Download backup (.json)", exact=True).click()
        assert os.path.getsize(download.value.path()) > 100
        assert page.evaluate("blocked") == []
        # An injected script could neither run inline nor send data elsewhere.
        page.evaluate("""() => { const s = document.createElement('script');
            s.textContent = 'window.injected = true'; document.body.append(s); }""")
        page.evaluate("fetch('http://127.0.0.1:9/x').catch(() => null)")
        assert page.evaluate("window.injected") is None
        assert {entry.split("-")[0] for entry in page.evaluate("blocked")} == {"script", "connect"}
        framed = browser.new_page()
        framed.set_content("<iframe src='%s'></iframe>" % url)
        framed.wait_for_timeout(500)
        assert framed.frames[1].locator("nav").count() == 0
        browser.close()
        print("App works under the policy, and injected scripts, other hosts and framing are blocked")
    finally:
        server.terminate()
        server.wait(timeout=5)
