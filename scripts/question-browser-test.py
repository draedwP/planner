"""Synthetic owner confirmation against the loopback server."""
from datetime import date as local_date, timedelta
import os, secrets, socket, subprocess, time
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"))
    for width, case in [(390,"normal"),(1280,"normal"),(390,"lost"),(1280,"lost"),(1280,"move")]:
        lost = case=="lost"
        move = case=="move"
        owner, reader = secrets.token_hex(32), secrets.token_hex(32)
        url = "http://127.0.0.1:4198"
        env = dict(PATH=os.environ["PATH"], PORT="4198", DAYMARK_DB=":memory:",
                   DAYMARK_KEY=owner, DAYMARK_QUESTION_KEY=reader, DAYMARK_MORNING="00:00")
        server = subprocess.Popen(["node", "scripts/private.ts"], env=env)
        try:
            context = browser.new_context(viewport={"width":width,"height":844})
            page = context.new_page()
            page.set_default_timeout(5000)
            for _ in range(100):
                assert server.poll() is None
                try:
                    with socket.create_connection(("127.0.0.1",4198), timeout=.2):
                        break
                except OSError:
                    time.sleep(.1)
            else:
                raise TimeoutError("Private server did not start")
            page.goto(url)
            def click(label):
                page.get_by_text(label, exact=True).click()
            click("Add task")
            page.locator("[name=title]").fill("Practice")
            if move:
                page.locator("[name=plan]").fill("2020-01-01T10:00")
                page.locator("[name=due]").fill("2035-01-01T10:00")
            click("Area, estimate and reminders")
            page.locator("[name=area]").fill("Example area")
            page.locator("[name=estimate]").fill("35")
            click("Save")
            click("Private sync · Europe/Tallinn")
            page.locator("[name=access]").fill(owner)
            click("Sync now")
            page.get_by_text("Verified 1 items").wait_for()
            def get(path, key):
                return page.request.get(url+"/api/"+path, headers={"Authorization":"Bearer "+key})
            prompt = get("question",reader).json()["prompt"]
            assert "Example area" not in prompt and "Practice" not in prompt
            token = next(line.split()[0] for line in prompt.splitlines() if line.endswith(" DONE"))
            date, period = prompt.split()[1:3]
            hour = "10" if period=="Morning" else "19"
            page.clock.set_fixed_time(date+"T"+hour+":00:00Z")
            page.reload()
            page.evaluate("""slot=>window.dispatchEvent(new CustomEvent("daymark-reminder",
                {detail:{target:"check-in",tag:"check-in:"+slot}}))""",date+" "+period)
            click("Use ChatGPT across devices")
            assert page.locator("[name=access]").evaluate("el=>el===document.activeElement")
            click("Load server question")
            page.get_by_text("Enter your private sync key first.",exact=True).wait_for()
            page.locator("[name=access]").fill(owner)
            page.route("**/api/question/current",lambda r:r.abort(),times=1)
            click("Load server question")
            page.get_by_text("Could not load the question",exact=False).wait_for()
            stale = get("question/current",owner).json()
            stale["task"]["revision"] += 1
            page.route("**/api/question/current",lambda r:r.fulfill(json=stale),times=1)
            click("Load server question")
            page.get_by_text("Sync first and check the main task",exact=False).wait_for()
            question = page.get_by_label("Server question for ChatGPT",exact=True)
            assert not question.count()
            click("Load server question")
            assert question.input_value()==prompt
            assert token not in page.evaluate("JSON.stringify(localStorage)")
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            assert get("tasks",owner).json()["version"]==1
            if not lost:
                source = page
                page = browser.new_page(viewport={"width":1280 if width==390 else 390,"height":844})
                page.set_default_timeout(5000)
                page.clock.set_fixed_time(date+"T"+hour+":00:00Z")
                page.goto(url)
                click("Private sync · Europe/Tallinn")
                page.locator("[name=access]").fill(owner)
                click("Sync now")
                page.get_by_text("Verified 1 items").wait_for()
                click("Use ChatGPT across devices")
                source_field = source.get_by_label("Server check-in reply")
                source_field.fill(token+" DONE")
                source.get_by_text("Review server reply",exact=True).click()
                confirm = source.get_by_text("Confirm server change",exact=True)
                confirm.wait_for()
                if width==1280:
                    source.get_by_text("Auto-sync this session",exact=True).click()
                    source.get_by_text("Stop auto-sync",exact=True).wait_for()
                context.set_offline(True)
                source.wait_for_function("() => !navigator.onLine")
                confirm.wait_for(state="detached")
                assert source_field.input_value()==token+" DONE"
                assert source.get_by_text("Review server reply",exact=True).is_disabled()
                assert not question.count()
                assert not source.evaluate("localStorage.getItem('daymark.pending.1')")
            field = page.get_by_label("Server check-in reply")
            field.fill(token+" DONE")
            def wrong_period(route):
                preview = route.fetch().json()
                preview["slot"] = "2001-01-01 Morning"
                route.fulfill(json=preview)
            page.route("**/api/question",wrong_period,times=1)
            click("Review server reply")
            page.get_by_text("Sync first and check that Today",exact=False).wait_for()
            assert not page.get_by_text("Confirm server change").count()
            click("Review server reply")
            page.get_by_text("Practice · Mark complete").wait_for()
            if move:
                field.fill(token+" MOVE "+date+" 14:30")
            else:
                field.fill(token+" NEXT Revise")
            assert not page.get_by_text("Confirm server change").count()
            click("Review server reply")
            page.get_by_text("Practice · Move to" if move else "Practice · Keep open").wait_for()
            assert get("tasks",owner).json()["version"] == 1
            if lost:
                # Unchanged draft survives a network interruption, never its approval.
                context.set_offline(True)
                page.get_by_text("Offline. Reconnect",exact=False).wait_for()
                assert not page.get_by_text("Confirm server change").count()
                context.set_offline(False)
                page.get_by_text("Offline. Reconnect",exact=False).wait_for(state="detached")
                assert not page.get_by_text("Confirm server change").count()
                assert field.input_value()==token+" NEXT Revise"
                click("Review server reply")
                page.get_by_text("Practice · Keep open").wait_for()
                # The connection can fail before the server sees any write.
                page.route("**/api/question",lambda r:r.abort(),times=1)
                click("Confirm server change")
                click("Check saved result")
                page.get_by_text("No matching receipt found",exact=False).wait_for()
                assert get("tasks",owner).json()["version"]==1
                assert not page.get_by_text("Verified on the server").count()
                click("Discard local reply")
                page.get_by_text("Reply discarded locally.",exact=False).wait_for()
                assert not field.input_value() and not field.is_disabled()
                field.fill(token+" NEXT Revise")
                click("Review server reply")
                page.get_by_text("Practice · Keep open").wait_for()
                uploads = []
                def interrupt(route):
                    if route.request.method=="PUT":
                        uploads.append(1)
                        assert route.fetch().ok
                        route.abort()
                    else:
                        route.continue_()
                page.route("**/api/question",interrupt)
            click("Confirm server change")
            if lost:
                page.locator("button:enabled",has_text="Check saved result").wait_for()
                assert field.is_disabled()
                assert page.get_by_text("Review server reply",exact=True).count()==0
                assert not page.get_by_text("Verified on the server").count()
                assert get("tasks",owner).json()["version"]==2
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                stored = page.evaluate("JSON.stringify(localStorage)")
                assert all(value not in stored for value in (owner,token,"Revise"))
                observer = context.new_page()
                observer.goto(url)
                observer.get_by_text("Check-in awaiting verification",exact=True).wait_for()
                page.close()
                page = context.new_page()
                page.set_default_timeout(5000)
                page.route("**/api/question",interrupt)
                page.goto(url)
                page.get_by_text("Check-in awaiting verification",exact=True).wait_for()
                click("Private sync · Europe/Tallinn")
                click("Reply to a server check-in")
                field = page.get_by_label("Server check-in reply")
                assert not field.input_value() and field.is_disabled()
                assert not page.locator("[name=access]").input_value()
                context.set_offline(True)
                page.get_by_text("Offline. Reconnect",exact=False).wait_for()
                assert page.get_by_text("Check saved result",exact=True).is_disabled()
                assert page.evaluate("!!localStorage.getItem('daymark.pending.1')")
                context.set_offline(False)
                click("Check saved result")
                page.get_by_text("Enter your private sync key first.",exact=True).wait_for()
                page.locator("[name=access]").fill(owner)
                page.route("**/api/question/status",lambda r:r.fulfill(status=503),times=1)
                click("Check saved result")
                page.get_by_text("Unable to check",exact=False).wait_for()
                page.route("**/api/question/status",lambda r:r.fulfill(json={"slot":"wrong","task":{}}),times=1)
                click("Check saved result")
                page.get_by_text("The saved result does not match",exact=False).wait_for()
                click("Check saved result")
                assert uploads==[1]
            page.get_by_text("Verified on the server").wait_for()
            page.wait_for_function("() => JSON.parse(localStorage['daymark.local.1']).rows[0].revision === 2")
            if lost:
                observer.get_by_text("Check-in awaiting verification",exact=True).wait_for(state="detached")
                observer.close()
            assert not page.get_by_text("Check-in awaiting verification",exact=True).count()
            assert not page.evaluate("localStorage.getItem('daymark.pending.1')")
            assert field.input_value()==""
            assert get("tasks",owner).json()["version"]==2
            assert token not in page.evaluate("JSON.stringify(localStorage)")
            row = get("tasks",owner).json()["rows"][0]
            assert not row["done"] and row["revision"] == 2
            if move:
                from datetime import datetime
                from zoneinfo import ZoneInfo
                start = datetime.fromisoformat(row["plannedAt"].replace("Z","+00:00"))
                assert start.astimezone(ZoneInfo("Europe/Tallinn")).strftime("%Y-%m-%d %H:%M")==date+" 14:30"
                assert row["dueAt"]=="2035-01-01T08:00:00.000Z" and row["moves"]==1
            else:
                assert row["nextStep"]=="Revise"
            assert page.evaluate("JSON.parse(localStorage['daymark.local.1']).rows[0]")==row
            assert get("question",reader).status == 204
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            if not lost:
                context.set_offline(False)
                source.wait_for_function("() => navigator.onLine")
                if width==390:
                    source.get_by_text("Review server reply",exact=True).click()
                    source.get_by_text("This server check-in has changed",exact=False).wait_for()
                    assert not confirm.count()
                    retry = source.get_by_text("Sync and review Today",exact=True)
                    source.route("**/api/tasks",lambda r:r.fulfill(status=503),times=1)
                    retry.click()
                    source.get_by_text("Server temporarily unavailable",exact=False).wait_for()
                    assert not confirm.count()
                    retry.click()
                    source.wait_for_function("() => document.activeElement.id==='today-title'")
                source.get_by_text("Check-in confirmed on the server",exact=True).wait_for()
                source.wait_for_function("""() => document.querySelector('[aria-label="Server check-in reply"]').value === ''""")
                assert not confirm.count()
                assert not source.evaluate("localStorage.getItem('daymark.pending.1')")
                assert source.evaluate("JSON.parse(localStorage['daymark.local.1']).rows[0]")==row
                assert get("tasks",owner).json()["version"]==2
                source.close()
            # A second device should not ask the same question after pulling the task.
            other = browser.new_page(viewport={"width":1280 if width==390 else 390,"height":844})
            other.set_default_timeout(3000)
            date, period = prompt.split()[1:3]
            hour = "10" if period=="Morning" else "19"
            other.clock.set_fixed_time(date+"T"+hour+":00:00Z")
            other.goto(url)
            other.get_by_text("Private sync · Europe/Tallinn",exact=True).click()
            other.locator("[name=access]").fill(owner)
            other.get_by_text("Sync now",exact=True).click()
            other.get_by_text("Verified 1 items").wait_for()
            other.get_by_text("Check-in confirmed on the server",exact=True).wait_for()
            assert other.locator("#daily-card").count()==0
            other.locator(".hero").get_by_text("Example area · 35 min").wait_for()
            other.reload()
            other.get_by_text("Check-in confirmed on the server",exact=True).wait_for()
            tomorrow = local_date.fromisoformat(date) + timedelta(days=1)
            other.clock.set_fixed_time(tomorrow.isoformat()+"T10:00:00Z")
            other.reload()
            other.locator("#daily-card").wait_for()
            other.close()
            print(width, case, "preview, edit, confirmation and verified sync passed")
            context.close()
        finally:
            server.terminate()
            server.wait()
    browser.close()
