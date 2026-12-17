"""Run with Python Playwright and Chromium against npm run dev -w web -- --port 5197."""
from playwright.sync_api import sync_playwright, expect

from board_lock_support import BASE, isolate, transport


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/chromium")
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    context.route("**/*", isolate)
    context.route_web_socket("**/collab/**", lambda ws: ws.close())
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("dialog", lambda d: d.accept() if d.type == "beforeunload" else d.dismiss())
    page.set_default_timeout(30000)
    page.goto(BASE + "/workflows/demo")
    buttons = page.locator(".editor-canvas-controls button")
    lock = buttons.last
    node = page.locator('.react-flow__node[data-id="http-1"]')
    viewport = page.locator(".react-flow__viewport").first

    def transform(element):
        return element.evaluate("n => n.style.transform")

    def drag(x, y):
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + 64, y + 48, steps=10)
        page.mouse.up()
        page.wait_for_timeout(180)

    def move_node():
        box = node.bounding_box()
        drag(box["x"] + 35, box["y"] + 35)

    def shortcut(key):
        lock.focus()
        page.keyboard.press(key)
        page.wait_for_timeout(180)

    def graph():
        return page.evaluate("""async () =>
            (await import('/src/features/workflow/localBoardStore.ts')).readLocalDocument('demo')""")

    node.wait_for()
    page.wait_for_timeout(750)
    expect(buttons).to_have_count(4)
    assert len(set(buttons.evaluate_all("ns=>ns.map(n=>n.offsetWidth+'x'+n.offsetHeight)"))) == 1
    expect(lock).to_have_attribute("aria-label", "鎖定個人白板編輯")
    expect(lock).to_have_attribute("title", "鎖定個人白板編輯")
    assert buttons.first.bounding_box()["y"] < lock.bounding_box()["y"]
    page.evaluate("""async () => {
        const test = await import('/test/browser/board-lock-fixture.ts');
        test.checkLockLifecycle();
    }""")
    assert page.locator(".react-flow__handle.connectable").count() > 0
    start = transform(node)
    move_node()
    moved = transform(node)
    assert moved != start
    page.wait_for_timeout(750)
    before = graph()
    assert before and len(before["nodes"]) == 3
    lock.click()
    expect(lock).to_have_attribute("aria-pressed", "true")
    expect(page.get_by_role("button", name="移動畫布")).to_have_attribute("aria-pressed", "true")
    expect(lock).to_have_attribute("aria-label", "解除個人白板鎖定")
    expect(lock).to_have_attribute("title", "解除個人白板鎖定")
    assert "draggable" not in node.get_attribute("class")
    node.click()
    assert "selected" in node.get_attribute("class")
    shortcut("Control+c")
    for key in ["Control+v", "Delete", "Control+z", "Control+y"]:
        shortcut(key)
        assert transform(node) == moved
        expect(page.locator(".react-flow__node")).to_have_count(3)
    move_node()
    assert transform(node) == moved
    assert not page.locator(".react-flow__handle.connectable").count()
    source = page.locator('[data-id="trigger-1"] .react-flow__handle.source').first.bounding_box()
    target = page.locator('[data-id="output-1"] .react-flow__handle.target').first.bounding_box()
    page.mouse.move(source["x"] + source["width"]/2, source["y"] + source["height"]/2)
    page.mouse.down()
    page.mouse.move(target["x"] + target["width"]/2, target["y"] + target["height"]/2, steps=8)
    expect(page.locator(".react-flow__connection")).to_have_count(0)
    page.mouse.up()
    expect(page.locator(".react-flow__edge")).to_have_count(len(before["edges"]))
    for i in range(3):
        old = transform(viewport)
        buttons.nth(i).click()
        page.wait_for_timeout(450)
        assert transform(viewport) != old
    old = transform(viewport)
    drag(850, 650)
    assert transform(viewport) != old
    old = transform(viewport)
    mini = page.locator(".react-flow__minimap svg").first.bounding_box()
    drag(mini["x"] + 55, mini["y"] + 46)
    assert transform(viewport) != old
    expect(page.get_by_text("Execute Workflow", exact=True)).to_be_enabled()
    expect(page.get_by_role("button", name="新增留言")).to_be_enabled()
    assert before == graph()
    lock.click()
    shortcut("Control+z")
    assert transform(node) == start
    shortcut("Control+y")
    assert transform(node) == moved
    for _ in range(5):
        lock.click()
    expect(lock).to_have_attribute("aria-pressed", "true")
    other = context.new_page()
    other.goto(page.url)
    expect(other.locator(".editor-canvas-controls button").last).to_have_attribute("aria-pressed", "false")
    other.close()
    page.reload()
    expect(lock).to_have_attribute("aria-pressed", "false")
    expect(page.get_by_text("另存本機白板", exact=True)).to_be_enabled()
    lock.click()
    expect(page.get_by_text("恢復預設", exact=True)).to_be_disabled()
    saved = graph()
    page.get_by_text("另存本機白板", exact=True).evaluate("b=>{b.click();b.click()}")

    page.wait_for_url("**/workflows/local-*")
    page.locator(".react-flow__node").first.wait_for()
    lock.click()
    expect(lock).to_have_attribute("aria-pressed", "true")
    expect(page.locator(".react-flow__node.draggable")).to_have_count(0)
    assert saved == graph()
    assert page.evaluate("JSON.parse(localStorage.getItem('overdrive:boards')).length") == 1
    assert "isBoardLocked" not in str(graph())
    print("PASS local controls, selection, history, persistence, tabs and reload")

    context.route("**/src/features/workflow/collaboration/useCollaborativeWorkflow.ts*", transport)
    page.evaluate("seed=>sessionStorage.setItem('seed', JSON.stringify(seed))", before)
    context.route("**/api/auth/board-session", lambda r: r.fulfill(json={
        "kind": "member", "canCreateServer": True, "devAvailable": False
    }))
    for role in ["editor", "viewer"]:
        bid = "board-lock-" + role
        context.route("**/api/boards/" + bid, lambda r: r.fulfill(json={
            "graph": before, "board": {"id": bid, "name": "Lock", "accessRole": role},
            "moduleRevisions": {"canvas": 0, "workflow": 0}
        }))
        page.goto(BASE + "/workflows/" + bid)
        node.wait_for()
        page.wait_for_timeout(350)
        expect(lock).to_have_attribute("aria-pressed", "false")
        version = page.evaluate("documentVersion()")
        lock.click()
        move_node()
        shortcut("Control+z")
        assert version == page.evaluate("documentVersion()")
        assert "draggable" not in node.get_attribute("class")
        page.evaluate("remoteMove()")
        page.wait_for_timeout(250)
        assert "123px" in transform(node)
        lock.click()
        assert ("draggable" in node.get_attribute("class")) == (role == "editor")
        print("PASS simulated server role", role)
    assert not errors, errors
    browser.close()
