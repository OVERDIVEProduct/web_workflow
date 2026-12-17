"""Dedicated test account only. Never run HTTP, payment or external nodes."""
from board_lock_mysql import BASE, db
from playwright.sync_api import sync_playwright, expect

seed = db("seed")
graph = db("snapshot", seed["id"])["graph"]
graph["nodes"] = [n for n in graph["nodes"] if n["type"] != "stickyNote"]
assert [n["type"] for n in graph["nodes"]] == ["manualTrigger", "output"]

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/chromium")
    ctx = browser.new_context(viewport={"width": 1440, "height": 900})
    ctx.add_cookies([{"url": BASE, "name": "overdrive_account_session", "value": seed["b"]["token"]}])
    ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
    page = ctx.new_page()
    page.set_default_timeout(20000)
    page.on("dialog", lambda d: d.accept() if "另存" in d.message else d.dismiss())
    page.on("response", lambda r: print(r.status, r.url[:100]) if r.status >= 400 else None)
    page.goto(BASE + "/workflows/demo")
    page.wait_for_load_state("networkidle")
    page.wait_for_function("id=>localStorage.getItem('overdrive:registered-account-id')===id", arg=seed["b"]["userId"])
    page.evaluate("""async graph => {
      const id = "local-execute"
      const {createLocalBoard} = await import('/src/features/workflow/boards.ts')
      await createLocalBoard({id, name:'safe', storage:'local',owner:'self',createdAt:1},{...graph,id})
    }""", graph)
    page.goto(BASE + "/workflows/local-execute")
    lock = page.locator("[data-board-lock]")
    copy = page.get_by_text("另存至帳號", exact=True)
    copy.wait_for()
    page.wait_for_timeout(950)
    page.locator('.editor-durability-status[data-saved=true]').wait_for()
    lock.click()

    def source():
        return page.evaluate("""async () =>
          (await import('/src/features/workflow/localBoardStore.ts')).readLocalDocument('local-execute')""")

    before = source()
    copy.click()
    page.wait_for_url("**/workflows/board-*")
    page.locator('.editor-durability-status[data-saved=true]').wait_for()
    expect(lock).to_have_attribute("aria-pressed", "false")
    assert before == source()
    board = page.url.split("/")[-1]
    saved = db("snapshot", board)
    assert not saved["comments"]
    assert sorted(n["type"] for n in saved["graph"]["nodes"]) == ["manualTrigger", "output"]
    assert "isBoardLocked" not in str(saved)
    print("PASS real account copy")
    lock.click()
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
