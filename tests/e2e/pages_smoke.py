import sys, json
from playwright.sync_api import sync_playwright
import os
BASE = os.environ.get("BASE_URL", "http://localhost:3000")
who = sys.argv[1] if len(sys.argv) > 1 else "admin@northwind.test"
routes = sys.argv[2].split(",") if len(sys.argv) > 2 else []
width = int(sys.argv[3]) if len(sys.argv) > 3 else 1440
theme = sys.argv[4] if len(sys.argv) > 4 else "light"
tag = sys.argv[5] if len(sys.argv) > 5 else "d"
errs = []
with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": width, "height": 900}, color_scheme=theme)
    pg = ctx.new_page()
    pg.on("console", lambda m: errs.append(f"[{pg.url}] console.{m.type}: {m.text}") if m.type in ("error","warning") else None)
    pg.on("pageerror", lambda e: errs.append(f"[{pg.url}] pageerror: {e}"))
    pg.goto(BASE + "/login"); pg.wait_for_selector("#email")
    pg.fill("#email", who); pg.fill("#password", "Demo@12345"); pg.click("button[type=submit]")
    pg.wait_for_selector(".sidebar", timeout=10000)
    for r in routes:
        pg.goto(BASE + r); pg.wait_for_timeout(1200)
        name = r.strip("/").replace("/", "_").replace("?", "_").replace("=", "-") or "root"
        pg.screenshot(path=f"shots/{tag}_{who.split('@')[0]}_{name}.png", full_page=False)
        txt = pg.inner_text("#page")[:160].replace("\n"," | ")
        print(f"{r:32s} {txt}")
    b.close()
print("ERRORS:", len(errs))
for e in errs[:30]: print(e)
