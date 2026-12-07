from playwright.sync_api import sync_playwright, expect
import os
B = os.environ.get("BASE_URL", "http://localhost:3000")
errs = []
def ctx_page(b, w=1440, scheme="light"):
    c = b.new_context(viewport={"width": w, "height": 900}, color_scheme=scheme, accept_downloads=True)
    p = c.new_page()
    p.on("pageerror", lambda e: errs.append(f"pageerror {e}"))
    p.on("console", lambda m: errs.append(f"{m.type}: {m.text}") if m.type == "error" else None)
    return c, p
def login(p, email):
    p.goto(B + "/login"); p.fill("#email", email); p.fill("#password", "Demo@12345"); p.click("button[type=submit]")
    p.wait_for_selector(".sidebar")
def ok(msg): print("PASS", msg)

with sync_playwright() as pw:
    b = pw.chromium.launch()
    # 1. Manager creates a task through the quick-create drawer
    c, p = ctx_page(b); login(p, "manager@northwind.test")
    p.click("[data-quick]"); p.click(".menu-item:has-text('Task')")
    p.wait_for_selector(".drawer")
    p.fill(".drawer [name=title]", "UI test: cut vertical teaser")
    p.check(".drawer [data-multi=assignee_ids] label:has-text('Omar Farooq') input")
    p.select_option(".drawer [name=priority]", "urgent")
    p.click(".drawer button[type=submit]")
    p.wait_for_url("**/tasks/*"); expect(p.locator("h1")).to_have_text("UI test: cut vertical teaser"); ok("manager created task via drawer")
    task_url = p.url
    # validation error shows inline
    p.click("[data-quick]"); p.click(".menu-item:has-text('Project')"); p.wait_for_selector(".drawer")
    p.click(".drawer button[type=submit]"); p.wait_for_selector(".drawer .form-error.notice"); ok("form validation error displayed")
    p.keyboard.press("Escape")
    # global search
    p.keyboard.press("Control+k"); p.fill(".palette input", "Lumen"); p.wait_for_selector(".palette-item:has-text('Lumen')")
    p.keyboard.press("ArrowDown"); p.keyboard.press("Enter"); p.wait_for_timeout(800); ok(f"search navigated to {p.url.replace(B,'')}")
    # export
    p.goto(B + "/analytics?type=task_completion"); p.wait_for_selector("[data-fmt=xlsx]")
    with p.expect_download() as d: p.click("[data-fmt=xlsx]")
    assert d.value.suggested_filename.endswith(".xlsx"); ok("excel export downloaded: " + d.value.suggested_filename)
    # kanban drag
    p.goto(B + "/tasks?view=board"); p.wait_for_selector(".kcard")
    card = p.locator(".kcard:has-text('UI test: cut vertical teaser')").first
    card.drag_to(p.locator("[data-col=in_progress] .kcol-head")); p.wait_for_timeout(800)
    expect(p.locator("[data-col=in_progress] .kcard:has-text('UI test: cut vertical teaser')")).to_have_count(1); ok("kanban drag changed status")
    c.close()

    # 2. Employee: check in, report, task flow, submit video
    c, p = ctx_page(b); login(p, "omar@northwind.test")
    p.goto(B + "/workspace"); p.wait_for_selector("[data-att]")
    if p.locator("[data-checkin]").count(): p.click("[data-checkin]"); p.wait_for_selector(".toast"); ok("employee checked in")
    else: ok("employee already checked in today (seed)")
    p.click("[data-report]"); p.wait_for_selector(".drawer")
    p.fill(".drawer [name=description]", "Edited vertical teaser and exported for review."); p.fill(".drawer [name=start_time]", "10:00"); p.fill(".drawer [name=end_time]", "13:00")
    p.click(".drawer button[type=submit]"); p.wait_for_selector(".toast:has-text('Report submitted')"); ok("daily report submitted")
    p.goto(task_url); p.click("[data-status=in_progress]") if p.locator("[data-status=in_progress]").count() else None
    p.wait_for_selector("[data-status=under_review]"); p.click("[data-status=under_review]"); p.wait_for_selector(".badge:has-text('Under review')"); ok("employee submitted task for review")
    p.goto(B + "/videos?tab=mine"); p.wait_for_selector("tr.clickable")
    p.click("tr.clickable:has-text('DHA villa episode 2')"); p.wait_for_selector("[data-submit]")
    p.click("[data-submit]"); p.fill(".modal [name=preview_url]", "https://drive.google.com/file/d/abc123/view"); p.fill(".modal [name=note]", "First cut")
    p.click(".modal button[type=submit]"); p.wait_for_selector(".badge:has-text('Pending review')"); ok("editor submitted video for approval")
    vid_url = p.url
    c.close()

    # 3. Dept manager approves video; sees notification
    c, p = ctx_page(b, scheme="dark"); login(p, "sara@northwind.test")
    p.goto(B + "/notifications"); p.wait_for_selector(".list-item:has-text('DHA villa episode 2')"); ok("reviewer notified")
    p.goto(vid_url); p.click("[data-approve]"); p.click(".modal button[type=submit]")
    p.wait_for_selector(".badge:has-text('Approved')"); ok("reviewer approved video")
    assert p.evaluate("document.documentElement.dataset.theme") == "dark"; ok("dark mode follows system preference")
    p.screenshot(path="shots/flow_video_approved_dark.png")
    c.close()

    # 4. Mobile driver: nav drawer + record trip
    c, p = ctx_page(b, 390); login(p, "ali@northwind.test")
    p.click("[data-open-nav]"); p.wait_for_timeout(300); p.click(".sidebar .nav-item:has-text('Drivers & Transport')")
    p.wait_for_selector("[data-new]"); p.click("[data-new]"); p.wait_for_selector(".drawer")
    p.fill(".drawer [name=pickup]", "Office"); p.fill(".drawer [name=destination]", "Airport"); p.fill(".drawer [name=distance_km]", "22")
    p.click(".drawer button[type=submit]"); p.wait_for_url("**/transport/trips/*"); expect(p.locator("h1")).to_contain_text("Office → Airport"); ok("driver recorded trip on mobile")
    p.screenshot(path="shots/flow_mobile_trip.png")
    c.close()
    b.close()
print("console/page errors:", len(errs)); [print(" ", e) for e in errs[:20]]
