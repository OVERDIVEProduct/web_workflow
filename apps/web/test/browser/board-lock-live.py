"""Two browser contexts and the isolated board collaboration gateway."""
from board_lock_mysql import BASE, db
from playwright.sync_api import sync_playwright, expect

seed = db("seed")
bid = seed["id"]


def snapshot():
    return db("snapshot", bid)


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def lock(page):
    return page.locator("[data-board-lock]")


def note(page):
    return page.locator('.react-flow__node[data-id="note"]')


def edit(page, value):
    note(page).dblclick()
    editor = page.locator(".sticky-note-input")
    editor.fill(value)
    return editor


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/chromium")
    alerts = []

    def client(user):
        ctx = browser.new_context(viewport={"width": 1540, "height": 1280})
        ctx.add_cookies([{"url": BASE, "name": "overdrive_account_session", "value": user["token"]}])
        ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = ctx.new_page()
        page.add_init_script("""window.WebSocket = class extends WebSocket { constructor(...args) { super(...args); if (this.url.includes("/collab/")) window.live = this; } };""")
        page.set_default_timeout(20000)
        page.on("dialog", lambda d: (alerts.append(d.message), d.dismiss()))
        page.on("pageerror", lambda e: print(str(e)[:150]))
        page.on("response", lambda r: print(r.status, r.url[:100]) if r.status >= 400 else None)
        page.goto(BASE + "/workflows/" + bid)
        page.wait_for_timeout(900)

        page.locator('.editor-durability-status[data-saved=true]').wait_for()
        return page

    a = client(seed["a"])
    b = client(seed["b"])
    edit(a, "before lock")
    lock(a).click()
    expect(lock(a)).to_have_attribute("aria-pressed", "true")
    expect(note(b)).to_contain_text("before lock")
    before = snapshot()["graph"]
    note(a).dblclick()
    expect(a.locator(".sticky-note-input")).to_have_count(0)
    a.keyboard.press("Delete")
    a.keyboard.press("Control+z")
    a.keyboard.press("Control+v")
    expect(button(a, "新增便條紙")).to_be_disabled()
    assert snapshot()["graph"] == before
    edit(b, "remote").press("Control+Enter")
    expect(note(a)).to_contain_text("remote")
    assert snapshot()["graph"] != before
    print("PASS two sessions, real Yjs and MySQL")
    before = snapshot()["graph"]
    button(a, "新增留言").click()
    a.get_by_label("在白板選擇留言位置").click(position={"x": 400, "y": 280})
    a.locator(".board-comment-form textarea").fill("中文 **測試**")
    button(a, "送出留言").click()
    b.locator("button.board-comment-marker").click()
    b.locator(".board-comment-reply textarea").fill("回覆")
    button(b, "送出回覆").click()
    a.get_by_text("回覆", exact=True).first.wait_for()
    button(a, "留言操作").press("Enter")
    button(a, "編輯留言").press("Enter")
    a.locator(".board-comment-messages textarea").fill("編輯後")
    button(a, "儲存").press("Enter")
    b.get_by_text("編輯後", exact=True).wait_for()
    lock(b).click()
    button(b, "標記為已解決").click()
    expect(b.locator("button.board-comment-marker")).to_have_count(0)
    data = snapshot()
    assert data["graph"] == before and "編輯後" in str(data["comments"]) and "回覆" in str(data["comments"])
    print("PASS real comments", list(data["comments"][0]))
    assert any(row["resolved"] for row in data["comments"])
    expect(lock(a)).to_have_attribute("aria-pressed", "true")
    expect(lock(b)).to_have_attribute("aria-pressed", "true")
    button(b, "白板留言").click()
    button(b, "已解決").click()
    b.locator(".board-comment-list-item").first.click()
    button(b, "重新開啟留言").click()
    expect(a.locator("button.board-comment-marker")).to_have_count(1)
    button(b, "留言操作").press("Enter")
    button(b, "刪除留言").press("Enter")
    button(b, "確認刪除").click()
    b.wait_for_timeout(550)
    reopened = snapshot()
    assert any(row["is_deleted"] for row in reopened["comments"])
    assert not any(row["resolved"] for row in reopened["comments"])
    assert reopened["graph"] == before
    print("PASS overview, filter, reopen, reply delete")
    button(b, "關閉留言討論").click()
    button(b, "關閉留言總覽").click()
    lock(b).click()
    expect(lock(b)).to_have_attribute("aria-pressed", "false")
    note(b).click()
    lock(b).focus()
    b.keyboard.press("Control+c")
    b.keyboard.press("Control+v")
    expect(a.locator(".react-flow__node")).to_have_count(4)
    b.keyboard.press("Delete")
    expect(a.locator(".react-flow__node")).to_have_count(3)
    box = note(b).bounding_box()
    x, y = box["x"]+30, box["y"]+30
    b.mouse.move(x, y)
    b.mouse.down()
    b.mouse.move(x+60, y+40, steps=8)
    b.mouse.up()
    b.wait_for_timeout(500)
    assert note(a).evaluate("n=>n.style.transform") == note(b).evaluate("n=>n.style.transform")
    assert snapshot()["graph"] != before
    a.context.set_offline(True)
    a.evaluate("window.live.close()")
    a.wait_for_timeout(500)
    edit(b, "offline").press("Control+Enter")
    expect(note(a)).to_contain_text("remote")
    a.context.set_offline(False)
    expect(note(a)).to_contain_text("offline", timeout=20000)
    expect(lock(a)).to_have_attribute("aria-pressed", "true")
    print("PASS remote create/delete/drag and real reconnect")
    lock(a).click()
    expect(lock(a)).to_have_attribute("aria-pressed", "false")
    draft = edit(a, "draft A")
    edit(b, "conflict B").press("Control+Enter")
    b.wait_for_timeout(650)
    lock(a).click()
    expect(lock(a)).to_have_attribute("aria-pressed", "false")
    expect(draft).to_have_value("draft A")
    assert "conflict B" in str(snapshot()["graph"])
    note(b).click()
    lock(b).focus()
    b.keyboard.press("Delete")
    expect(a.get_by_label("已刪除物件的文字草稿")).to_have_value("draft A")
    lock(a).click()
    expect(lock(a)).to_have_attribute("aria-pressed", "false")
    button(a, "關閉草稿").click()
    lock(a).click()
    expect(lock(a)).to_have_attribute("aria-pressed", "true")
    assert len(snapshot()["graph"]["nodes"]) == 2
    print("PASS conflict and deletion with draft")
    db("viewer", bid, seed["a"]["email"])
    lock(a).click()
    expect(lock(a)).to_have_attribute("aria-pressed", "false")
    expect(button(a, "新增便條紙")).to_be_disabled()
    expect(a.get_by_text("檢視者（唯讀）", exact=True)).to_be_visible()
    lock(b).click()
    b.reload()
    expect(lock(b)).to_have_attribute("aria-pressed", "false")
    expect(b.locator(".react-flow__node")).to_have_count(2)
    print("PASS viewer transition, reload")
    lock(a).click()
    button(b, "範本").click()
    b.locator(".template-card").filter(has_text="組織架構圖").click()
    b.locator(".react-flow__pane").dispatch_event("click", {"clientX": 500, "clientY": 420})
    templates = ".react-flow__node[data-id]:not([data-id=trigger]):not([data-id=output])"
    b.locator(templates).first.wait_for()
    count = b.locator(templates).count()
    expect(a.locator(templates)).to_have_count(count)
    b.locator(templates).first.dispatch_event("click")
    b.locator(".template-expand-button").first.evaluate("el=>el.click()")
    expect(a.locator(templates)).to_have_count(count + 1)
    expect(a.locator(".template-expand-button")).to_have_count(0)
    persisted = snapshot()["graph"]
    assert len(persisted["nodes"]) == count + 3
    expected_edges = sorted(e["id"] for e in persisted["edges"])
    for peer in [a, b]:
        edges = peer.locator(".react-flow__edge")
        expect(edges).to_have_count(len(expected_edges))
        assert sorted(edges.evaluate_all("els=>els.map(el=>el.dataset.id)")) == expected_edges
    print("PASS remote template expansion and links")
    a.close()
    b.close()
    before = snapshot()["graph"]
    for index, guest in enumerate(seed["guests"]):
        page = client(guest)
        lock(page).click()
        expect(button(page, "新增便條紙")).to_be_disabled()
        expect(button(page, "Execute Workflow")).to_be_enabled(enabled=index == 0)
        lock(page).click()
        expect(lock(page)).to_have_attribute("aria-pressed", "false")
        expect(button(page, "Execute Workflow")).to_be_enabled(enabled=index == 0)
        if index == 0:
            expect(button(page, "新增便條紙")).to_be_enabled()
        else:
            expect(button(page, "新增便條紙")).to_be_disabled()
        assert snapshot()["graph"] == before
        page.close()
        print("PASS invited", "editor" if index == 0 else "viewer")

    # Use a fresh board with an editor grant and no prior undo history.
    seed = db("seed")
    bid = seed["id"]
    page = client(seed["a"])
    lock(page).click()
    expect(lock(page)).to_have_attribute("aria-pressed", "true")
    before = snapshot()["graph"]
    note(page).click()
    assert "selected" in note(page).get_attribute("class")
    lock(page).focus()
    for key in ["Control+c", "Control+v", "Delete", "Control+z", "Control+y"]:
        page.keyboard.press(key)
    expect(page.locator(".react-flow__node")).to_have_count(3)
    viewport = page.locator(".react-flow__viewport").first
    old = viewport.get_attribute("style")
    page.mouse.move(1050, 680)
    page.mouse.down()
    page.mouse.move(1100, 730, steps=8)
    page.mouse.up()
    assert old != viewport.get_attribute("style")
    assert snapshot()["graph"] == before
    lock(page).click()
    expect(lock(page)).to_have_attribute("aria-pressed", "false")
    lock(page).focus()
    for key, count in [("Control+v", 4), ("Control+z", 3), ("Control+y", 4)]:
        page.keyboard.press(key)
        expect(page.locator(".react-flow__node")).to_have_count(count)
        page.locator('.editor-durability-status[data-saved=true]').wait_for()
    print("PASS locked selection, pan and copy, unlocked paste, undo and redo")
    browser.close()
