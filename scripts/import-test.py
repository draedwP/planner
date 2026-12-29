"""Run after npm run build with Python Playwright and Chromium installed. Synthetic data only."""
from datetime import datetime, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from threading import Thread
from playwright.sync_api import sync_playwright

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory="dist"))
Thread(target=server.serve_forever, daemon=True).start()

def event(*lines):
    return ["BEGIN:VEVENT", *lines, "END:VEVENT"]

calendar = "\r\n".join([
    "BEGIN:VCALENDAR", "VERSION:2.0",
    *event("UID:lecture", "SUMMARY:Lecture", "DTSTART;TZID=Europe/Tallinn:20260907T100000",
           "RRULE:FREQ=WEEKLY;WKST=MO;UNTIL=20270531T205959Z;BYDAY=MO,WE"),
    *event("UID:lecture", "SUMMARY:Lecture moved", "DTSTART;TZID=Europe/Tallinn:20270323T160000",
           "RECURRENCE-ID;TZID=Europe/Tallinn:20270322T100000"),
    *event("UID:standup", "SUMMARY:Standup", "DTSTART;TZID=FLE Standard Time:20260105T090000",
           "RRULE:FREQ=WEEKLY;BYDAY=MO"),
    *event("UID:rent", "SUMMARY:Rent", "DTSTART;VALUE=DATE:20260101", "RRULE:FREQ=MONTHLY"),
    "END:VCALENDAR", ""])

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"))
    for width in (390, 1280):
        context = browser.new_context(viewport={"width": width, "height": 844}, service_workers="block")
        page = context.new_page()
        page.set_default_timeout(4000)
        page.clock.set_fixed_time(datetime(2027, 3, 22, 8, tzinfo=timezone.utc))
        page.goto("http://127.0.0.1:%d" % server.server_port)
        page.locator("nav button").filter(has_text="Calendar").click()
        page.get_by_text("Import calendar (.ics)", exact=False).click()
        page.get_by_label("Calendar file").set_input_files(
            {"name": "x.ics", "mimeType": "text/calendar", "buffer": calendar.encode()})
        page.get_by_text("1 skipped", exact=False).wait_for()
        page.get_by_text("Use snapshot", exact=True).click()
        page.get_by_text("Imported 22 Mar · 10:00", exact=False).wait_for()

        def shown():
            return [text.replace("\n", " ") for text in page.locator(".week .selected .block").all_inner_texts()]

        def next_day():
            page.get_by_label("Next day").click()

        assert shown() == ["09:00 · Read only Standup"], shown()
        next_day()
        assert shown() == ["16:00 · Read only Lecture moved"], shown()
        next_day()
        assert shown() == ["10:00 · Read only Lecture"], shown()
        for _ in range(5):
            next_day()
        # Monday 29 March follows the clock change. Local times stay the same.
        assert shown() == ["09:00 · Read only Standup", "10:00 · Read only Lecture"], shown()
        page.reload()
        page.get_by_text("Standup", exact=False).first.wait_for()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        context.close()
        print(width, "weekday, open-ended, moved and Outlook events shown at Tallinn times")
    browser.close()
server.shutdown()
