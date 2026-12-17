"""Dedicated test account only. Never run HTTP, payment or external nodes."""
from board_lock_mysql import BASE, db
from playwright.sync_api import sync_playwright, expect

seed = db("seed-run")
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/chromium")
    ctx = browser.new_context(viewport={"width": 1440, "height": 900})
    ctx.add_cookies([{"url": BASE, "name": "overdrive_account_session", "value": seed["b"]["token"]}])
    ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
    page = ctx.new_page()
    page.set_default_timeout(20000)
    page.on("dialog", lambda d: d.accept() if "另存" in d.message else d.dismiss())
    page.on("response", lambda r: print(r.status, r.url[:100]) if r.status >= 400 else None)
    board = seed["id"]
    page.goto(BASE + "/workflows/" + board)
    page.locator('.editor-durability-status[data-saved=true]').wait_for()
    lock = page.locator("[data-board-lock]")
    saved = db("snapshot", board)
    assert not saved["comments"]
    assert sorted(n["type"] for n in saved["graph"]["nodes"]) == ["manualTrigger", "output"]
    assert "isBoardLocked" not in str(saved)

    lock.click()
    expect(lock).to_have_attribute("aria-pressed", "true")
    with page.expect_response("**/boards/" + board + "/runs") as response:
        page.get_by_text("Execute Workflow", exact=True).click()
    assert response.value.ok, response.value.text()[:200]
    run = response.value.json()["runId"]
    page.wait_for_timeout(1800)
    url = BASE + "/api/boards/" + board + "/runs/"
    result = ctx.request.get(url + run).json()
    assert result["status"] == "success", result.get("error")
    assert any(item["id"] == run for item in ctx.request.get(url+"history").json()["runs"])
    assert saved == db("snapshot", board)
    export = ctx.request.get(BASE + "/backend/api/boards/" + board + "/export")
    assert export.ok and "isBoardLocked" not in export.text()
    assert all("draggable" not in n and "connectable" not in n for n in saved["graph"]["nodes"])
    print("PASS locked owner workflow, history, export and unchanged MySQL graph")
    browser.close()
