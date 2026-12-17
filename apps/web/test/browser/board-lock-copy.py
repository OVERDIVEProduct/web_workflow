"""Run with the isolated Vite test server on port 5197."""
from playwright.sync_api import sync_playwright, expect
from board_lock_support import BASE, isolate, transport

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/chromium")
    ctx = browser.new_context()
    ctx.route("**/*", isolate)
    ctx.route_web_socket("**/collab/**", lambda ws: ws.close())
    ctx.route("**/src/features/workflow/collaboration/useCollaborativeWorkflow.ts*", transport)
    ctx.route("**/api/auth/board-session", lambda r: r.fulfill(json={
        "kind": "member", "canCreateServer": True, "personal": True, "principalId": "copy-test"}))
    requests = []

    def save(route):
        requests.append(route.request.post_data_json["document"])
        if len(requests) == 1:
            route.fulfill(status=409, json={})
        else:
            route.fulfill(json={"boardId": "board-testcopy"})

    ctx.route("**/api/boards/import", save)
    page = ctx.new_page()
    page.set_default_timeout(30000)
    page.on("dialog", lambda d: d.accept())
    page.goto(BASE + "/workflows/demo")
    page.get_by_text("另存本機白板", exact=True).click()
    page.wait_for_url("**/workflows/local-*")
    source = page.url.split("/")[-1]
    copy = page.get_by_text("另存至帳號", exact=True)
    expect(copy).to_be_enabled()
    page.wait_for_timeout(800)

    def graph():
        return page.evaluate("""async id =>
            (await import('/src/features/workflow/localBoardStore.ts')).readLocalDocument(id)""", source)

    before = graph()
    ctx.route("**/api/boards/board-testcopy", lambda r: r.fulfill(json={
        "graph": before, "board": {"id": "board-testcopy", "name": "Copy", "accessRole": "owner"},
        "moduleRevisions": {"canvas": 1, "workflow": 1}}))
    page.evaluate("seed=>sessionStorage.setItem('seed', JSON.stringify(seed))", before)
    lock = page.locator("[data-board-lock]")
    lock.click()
    copy.evaluate("b=>{b.click();b.click()}")
    expect(copy).to_be_enabled()
    expect(lock).to_have_attribute("aria-pressed", "true")
    assert len(requests) == 1
    copy.click()
    page.wait_for_url("**/workflows/board-testcopy")
    expect(lock).to_have_attribute("aria-pressed", "false")
    assert len(requests) == 2 and before == graph()
    assert requests[0]["modules"] == requests[1]["modules"]
    assert all(key not in str(requests) for key in ["isBoardLocked", "pinnedData", "commentStore"])
    print("PASS simulated personal account copy, retry and isolation")
    browser.close()
