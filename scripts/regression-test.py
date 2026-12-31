"""Run after npm run build with Python Playwright and Chromium installed. Synthetic data only."""
from contextlib import contextmanager
import json
import os
import secrets
import socket
import subprocess
import tempfile
import time
from playwright.sync_api import Error as PlaywrightError, sync_playwright

url = "http://127.0.0.1:4196"
key = secrets.token_hex(32)
store = "daymark.local.1"
failures = []

def task(id, **changes):
    return {"id": id, "title": "Task " + id, "nextStep": None, "revision": 1, "plannedAt": None,
            "dueAt": None, "done": False, "moves": 0, "event": False, **changes}

def check(name, passed):
    print("ok  " if passed else "FAIL", name)
    if not passed:
        failures.append(name)

with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    env = dict(os.environ, DAYMARK_KEY=key, DAYMARK_DB=tmp + "/test.sqlite", PORT="4196")
    server = subprocess.Popen(["node", "scripts/private.ts"], env=env)
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"))

    @contextmanager
    def app(rows, width=1280, now=None):
        context = browser.new_context(viewport={"width": width, "height": 844})
        page = context.new_page()
        page.set_default_timeout(4000)
        if now:
            page.clock.set_fixed_time(now)
        page.goto(url)
        page.evaluate("([k, d]) => localStorage.setItem(k, d)",
                      [store, json.dumps({"rows": rows, "timer": None})])
        page.reload()
        page.wait_for_timeout(100)
        try:
            yield page
        except PlaywrightError as error:
            check(str(error).splitlines()[0], False)
        finally:
            context.close()

    def saved(page):
        return json.loads(page.evaluate("k => localStorage.getItem(k)", store))

    def start_sync(page):
        page.locator("footer summary", has_text="Private sync").click()
        page.locator("[name=access]").fill(key)
        page.get_by_text("Sync now", exact=True).click()

    try:
        for _ in range(100):
            assert server.poll() is None
            try:
                with socket.create_connection(("127.0.0.1",4196),timeout=.2):
                    break
            except OSError:
                time.sleep(.1)
        else:
            raise TimeoutError("Private server did not start")
        morning = "2027-01-12T10:00:00Z"

        for width in (390,1280):
            with app([],width,now=morning) as page:
                spring = width == 390
                day = "2027-03-27" if spring else "2027-10-30"
                last = "2027-03-28" if spring else "2027-10-31"
                page.get_by_text("Add task",exact=True).click()
                page.locator("[name=title]").fill("Routine")
                page.locator("[name=plan]").fill(day+"T01:00")
                due = page.locator("[name=due]")
                due.fill(day+"T03:30")
                page.locator("[name=repeat]").select_option("1")
                page.locator("[name=count]").fill("2")
                page.locator(".repeat").get_by_text("Deadline at 03:30 on "+last,exact=False).wait_for()
                page.get_by_text("Save",exact=True).click()
                page.locator("dialog [role=alert]").wait_for()
                check("no partial series", saved(page)["rows"]==[])
                due.fill(day+"T05:30")
                page.locator(".repeat").get_by_text("Last deadline "+last+" 05:30",exact=False).wait_for()
                page.get_by_text("Save",exact=True).click()
                page.locator("dialog").wait_for(state="hidden")
                rows = saved(page)["rows"]
                check("corrected Tallinn series "+last, len(rows)==2 and rows[1]["dueAt"]==last+("T02:30:00.000Z" if spring else "T03:30:00.000Z"))
            with app([task("kept")],width,now=morning) as page:
                page.locator("nav button",has_text="Calendar").click()
                page.get_by_text("Import calendar (.ics)").click()
                calendar = b"BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART;VALUE=DATE:20270112\nDTEND;VALUE=DATE:20270114\nSUMMARY:Example break\nEND:VEVENT\nEND:VCALENDAR"
                page.get_by_label("Calendar file").set_input_files({
                    "name":"example.ics","mimeType":"text/calendar","buffer":calendar})
                page.get_by_text("Use snapshot").click()
                selected = page.locator(".week .selected .block.fixed")
                selected.get_by_text("All day · Read only").wait_for()
                check("all-day snapshot is read only",selected.evaluate("e=>e.tagName==='DIV'"))
                page.get_by_role("button",name="Next day").click()
                selected.get_by_text("All day · Read only").wait_for()
                page.get_by_role("button",name="Next day").click()
                check("all-day end excluded",selected.count()==0)
                page.reload()
                page.locator("aside").get_by_text("All day · Read only").wait_for()
                check("import stays out of sync rows",saved(page)["rows"]==[task("kept")])
                check("all-day layout fits",page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
                page.locator("nav button",has_text="Calendar").click()
                page.get_by_text("Import calendar (.ics)").click()
                repeats = b"BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART;VALUE=DATE:20270112\nRRULE:FREQ=DAILY;COUNT=3\nEXDATE;VALUE=DATE:20270113\nSUMMARY:Workshop\nEND:VEVENT\nBEGIN:VEVENT\nDTSTART;VALUE=DATE:20270112\nRRULE:FREQ=YEARLY\nEND:VEVENT\nEND:VCALENDAR"
                upload = {"name":"series.ics","mimeType":"text/calendar","buffer":repeats}
                page.get_by_label("Calendar file").set_input_files(upload)
                page.get_by_text("2 events · 1 skipped").wait_for()
                page.locator("details",has_text="Import calendar").get_by_text("Cancel",exact=True).click()
                selected.get_by_text("Example break").wait_for()
                page.get_by_label("Calendar file").set_input_files(upload)
                page.get_by_text("Use snapshot").click()
                selected.get_by_text("Workshop").wait_for()
                page.reload()
                page.locator("aside").get_by_text("Workshop").wait_for()
                page.locator("nav button",has_text="Calendar").click()
                page.get_by_role("button",name="Next day").click()
                check("excluded recurrence is absent",selected.count()==0)
                page.get_by_role("button",name="Next day").click()
                selected.get_by_text("Workshop").wait_for()
                check("repeating import stays local",saved(page)["rows"]==[task("kept")])
            with app([],width,now=morning) as page:
                page.get_by_text("Add task",exact=True).click()
                page.locator("[name=title]").fill("Example")
                check("optional fields collapsed by default", not page.locator("[name=area]").is_visible())
                page.get_by_text("Area, estimate and reminders",exact=True).click()
                page.locator("[name=area]").fill("  Study  ")
                page.locator("[name=estimate]").fill("0")
                page.get_by_text("Save",exact=True).click()
                check("reject zero estimate", not saved(page)["rows"])
                page.locator("[name=estimate]").fill("35")
                page.get_by_text("Save",exact=True).click()
                page.locator(".hero").get_by_text("Study · 35 min").wait_for()
                page.reload()
                page.locator("nav button",has_text="Tasks").click()
                page.get_by_text("Study · 35 min").click()
                check("details survive reload",page.locator("[name=estimate]").input_value()=="35")
                page.locator("[name=area]").fill("")
                page.locator("[name=estimate]").fill("")
                page.get_by_text("Save",exact=True).click()
                page.locator("dialog").wait_for(state="hidden")
                item = saved(page)["rows"][0]
                check("clear both details", "area" not in item and "estimateMinutes" not in item)
                check("no horizontal overflow",page.evaluate("document.documentElement.scrollWidth <= innerWidth"))

        with app([task("a")], now=morning) as page:
            page.locator("aside select").select_option("progress")
            page.locator("aside input[name=value]").click()
            page.keyboard.type("Plan next one")
            check("typing n in a field does not open the editor",
                  page.locator("aside input[name=value]").input_value() == "Plan next one"
                  and not page.locator("dialog").evaluate("d => d.open"))
        with app([task("a")], now=morning) as page:
            page.wait_for_function("document.title === 'Daymark' && !!document.querySelector('#daily-card')")
            page.keyboard.press("n")
            page.locator("dialog[open]").wait_for()
            check("the n shortcut still opens the editor", page.locator("dialog").evaluate("d => d.open"))

        with app([task("a"), task("b")]) as page:
            # Hold another tab's lock so a completion is still saving while a new task is typed.
            page.evaluate("""k => { navigator.locks.request(k, () => new Promise(r => window.release = r)); }""", store)
            page.get_by_role("button", name="Complete Task a").click()
            page.keyboard.press("n")
            page.locator("[name=title]").fill("Half typed")
            page.evaluate("release()")
            page.wait_for_function("k => JSON.parse(localStorage.getItem(k)).rows[0].done", arg=store)
            page.wait_for_timeout(100)
            check("an earlier save finishing does not discard a new draft",
                  page.locator("dialog").evaluate("d => d.open")
                  and page.locator("[name=title]").input_value() == "Half typed")
            page.get_by_text("Save", exact=True).click()
            page.wait_for_function("() => !document.querySelector('dialog').open")
            check("saving still closes the editor", len(saved(page)["rows"]) == 3)

        with app([task("a"), task("b")]) as page:
            held = []
            # Hold only the first request.
            page.route("**/api/tasks", lambda route: route.continue_() if held else held.append(route))
            start_sync(page)
            page.wait_for_timeout(200)
            page.get_by_role("button", name="Complete Task a").click()
            page.wait_for_timeout(300)
            check("tasks can be saved while a sync is waiting", saved(page)["rows"][0]["done"])
            held[0].continue_()
            page.locator("footer p[role=status]").filter(has_text="Verified 2 items").wait_for()
            data = saved(page)
            check("an edit made during a sync is kept and still pending",
                  [r["done"] for r in data["rows"]] == [True, False] and not data["synced"][0]["done"])
            page.get_by_text("Sync now", exact=True).click()
            page.wait_for_function("k => JSON.parse(localStorage.getItem(k)).synced[0].done", arg=store)
            check("the next sync uploads it without a conflict", len(saved(page)["rows"]) == 2)

        with app([task("original")],width=390,now=morning) as page:
            page.locator("aside select").select_option("complete")
            # A competing edit is already saved, but the page hasn't processed its storage event yet.
            page.evaluate("([key, urgent])=>{const data=JSON.parse(localStorage[key]); data.rows.push(urgent); localStorage[key]=JSON.stringify(data)}",
                          [store,task("urgent",dueAt="2027-01-12T10:15:00Z")])
            page.get_by_text("Save check-in",exact=True).click()
            page.get_by_text("Your main task changed. Refresh and review it again.").wait_for()
            check("stale main task stays open",not any(t["done"] for t in saved(page)["rows"]))

        long = "https://example.test/" + "x" * 160
        with app([task("a", nextStep=long)], width=390) as page:
            check("a long next step does not widen the page",
                  page.evaluate("document.documentElement.scrollWidth <= innerWidth"))

        with app([task("a"), task("b")], width=390, now=morning) as page:
            page.locator("aside select").select_option("progress")
            page.locator("aside input[name=value]").fill("   ")
            page.get_by_text("Save check-in", exact=True).click()
            box = page.get_by_role("alert").bounding_box()
            check("a rejected check-in shows its error on screen", 0 <= box["y"] < 844)

        with app([task("a")], now=morning) as page:
            page.locator("nav button", has_text="Calendar").click()
            check("the selected day is exposed to assistive technology",
                  page.locator(".week [aria-current=date]").inner_text() == "Tue 12")
    finally:
        browser.close()
        server.terminate()
        server.wait()
if failures:
    raise SystemExit(str(len(failures)) + " regressions")
