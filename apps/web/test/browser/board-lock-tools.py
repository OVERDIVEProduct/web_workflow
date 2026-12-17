"""Run against npm run dev -w web -- --port 5197, using Python Playwright."""
import json
import re
from playwright.sync_api import sync_playwright, expect
from board_lock_support import BASE, isolate, transport


def note(kind, x):
    return {"id": kind, "type": "stickyNote", "position": {"x": x, "y": 360},
            "width": 160, "height": 160, "draggable": True, "connectable": True,
            "data": {"label": kind, "config": {"kind": kind, "fontSize": 16}}}


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/chromium")
    context = browser.new_context(viewport={"width": 1540, "height": 1000})
    context.route("**/*", isolate)
    context.route_web_socket("**/collab/**", lambda ws: ws.close())
    page = context.new_page()
    page.set_default_timeout(30000)
    errors, alerts = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("dialog", lambda d: (alerts.append(d.message), d.accept()))
    page.goto(BASE + "/workflows/demo")
    page.locator(".react-flow__node").first.wait_for()
    page.wait_for_timeout(900)
    seed = page.evaluate("""async () =>
        (await import('/src/features/workflow/localBoardStore.ts')).readLocalDocument('demo')""")
    seed["id"] = "local-tools"
    seed["nodes"].extend([note("sticky", 80), note("text", 390), note("shape", 700)])
    page.evaluate("""async graph => {
      localStorage.setItem('overdrive:boards', JSON.stringify([{
        id: graph.id, name: 'tools', storage: 'local', owner: 'self', createdAt: 1
      }]));
      await (await import('/src/features/workflow/localBoardStore.ts')).writeLocalDocument(graph);
    }""", seed)
    page.goto(BASE + "/workflows/local-tools")
    lock = page.locator("[data-board-lock]")
    editor = page.locator(".sticky-note-input")
    nodes = page.locator(".react-flow__node")

    def button(label):
        return page.get_by_role("button", name=label, exact=True).first

    def item(kind):
        return page.locator(f'.react-flow__node[data-id="{kind}"]')

    def toggle(pressed):
        lock.click()
        expect(lock).to_have_attribute("aria-pressed", str(pressed).lower())

    def key(k):
        lock.focus()
        page.keyboard.press(k)

    def graph():
        return page.evaluate("""async () =>
            (await import('/src/features/workflow/localBoardStore.ts')).readLocalDocument('local-tools')""")

    def export():
        button("匯出白板 JSON").click()
        with page.expect_download() as download:
            button("下載目前畫面 JSON").click()
        result = json.loads(download.value.path().read_text())
        button("關閉").click()
        return result

    expect(nodes).to_have_count(6)
    page.wait_for_timeout(650)
    sticky = item("sticky")
    sticky.click()
    button("超連結").click()
    link = page.get_by_label("連結網址")
    link.fill("invalid")
    toggle(False)
    expect(link).to_have_value("invalid")
    link.fill("https://example.org/")
    toggle(True)
    expect(sticky.locator("a")).to_have_attribute("href", "https://example.org/")
    toggle(False)
    sticky.dblclick()
    editor.fill("有效文字")
    toggle(True)
    expect(sticky).to_contain_text("有效文字")
    toggle(False)
    sticky.dblclick()
    editor.fill("取消")
    editor.press("Escape")
    expect(sticky).to_contain_text("有效文字")
    sticky.dblclick()
    editor.fill("失焦")
    editor.blur()
    expect(sticky).to_contain_text("失焦")
    sticky.dblclick()
    editor.fill("完成")
    editor.press("End")
    editor.press("Enter")
    page.keyboard.insert_text("第二行")
    expect(editor).to_have_value("完成\n第二行")
    editor.press("Control+Enter")
    expect(sticky).to_contain_text("完成")
    sticky.dblclick()
    editor.fill("")
    cdp = context.new_cdp_session(page)
    cdp.send("Input.imeSetComposition", {"text": "輸入", "selectionStart": 2, "selectionEnd": 2})
    toggle(False)
    assert any("組字" in message for message in alerts), alerts
    expect(editor).to_have_value("輸入")
    cdp.send("Input.insertText", {"text": "輸入完成"})
    toggle(True)
    expect(sticky).to_contain_text("輸入完成")
    print("PASS text, Escape, Blur, Enter, IME and lock order")
    page.wait_for_timeout(750)
    before = graph()
    for label in ["新增便條紙", "文字", "圖形", "匯入白板 JSON"]:
        tool = button(label)
        expect(tool).to_be_disabled()
        assert "唯讀" in tool.get_attribute("title")
        assert tool.evaluate("b=>{b.focus();b.click();return document.activeElement!==b && getComputedStyle(b).opacity<1}")
    for label in ["選取", "移動畫布", "新增留言", "預覽", "Execute Workflow", "匯出白板 JSON"]:
        expect(button(label)).to_be_enabled()
    button("節點工具").click()
    expect(page.locator(".editor-tool-card").first).to_be_visible()
    assert page.locator(".editor-tool-card:enabled").count() == 0
    button("範本").click()
    expect(page.locator(".template-card:disabled")).to_have_count(6)
    button("範本").click()
    for kind in ["sticky", "text", "shape"]:
        obj = item(kind)
        obj.dblclick()
        expect(obj).to_have_class(re.compile(r"\bselected\b"))
        expect(editor).to_have_count(0)
        expect(page.locator(".annotation-panel").last).to_be_visible()
        expect(page.get_by_label("字級")).to_be_disabled()
        expect(page.locator(".annotation-edit-controls :enabled")).to_have_count(0)
        expect(page.locator(".react-flow__resize-control")).to_have_count(0)
        expect(page.get_by_label("物件尺寸")).to_be_visible()
        if kind == "sticky":
            source = button("拖曳便利貼到白板")
            expect(source).to_be_disabled()
            box = source.bounding_box()
            page.mouse.move(box["x"] + 25, box["y"] + 25)
            page.mouse.down()
            page.mouse.move(520, 470, steps=8)
            page.mouse.up()
            expect(nodes).to_have_count(6)
            expect(page.locator(".sticky-drag-ghost")).to_have_count(0)
        position = obj.evaluate("n=>n.style.transform")
        box = obj.bounding_box()
        page.mouse.move(box["x"]+30, box["y"]+30)
        page.mouse.down()
        page.mouse.move(box["x"]+55, box["y"]+65, steps=6)
        page.mouse.up()
        assert position == obj.evaluate("n=>n.style.transform")
    edge = page.locator(".react-flow__edge-interaction").first
    rect = edge.bounding_box()
    page.mouse.click(rect["x"] + rect["width"]/2, rect["y"] + rect["height"]/2)
    expect(page.locator(".arrow-text")).to_have_attribute("readonly", "")
    expect(page.get_by_label("線寬")).to_be_disabled()
    expect(page.locator(".arrow-panel button[aria-pressed]:enabled")).to_have_count(0)
    print("PASS tools, styles, resize and edges")
    button("返回畫布").click()
    key("Control+a")
    expect(page.locator(".react-flow__node.selected")).to_have_count(6)
    for k in ["Control+s", "Control+c", "Control+v", "Delete", "Backspace", "Control+z", "Control+y"]:
        key(k)
    expect(nodes).to_have_count(6)
    key("Escape")
    expect(page.locator(".react-flow__node.selected")).to_have_count(0)
    sticky.click()
    key("Control+c")
    assert before == graph()
    payload = export()
    serialized = json.dumps(payload)
    assert "isBoardLocked" not in serialized
    assert "nopan" not in serialized
    for name in ("draggable", "connectable"):
        assert f'"{name}": false' not in serialized
    toggle(False)
    assert payload["modules"] == export()["modules"]
    key("Control+v")
    expect(nodes).to_have_count(7)
    key("Delete")
    expect(nodes).to_have_count(6)
    key("Control+z")
    expect(nodes).to_have_count(7)
    key("Control+y")
    expect(nodes).to_have_count(6)
    print("PASS keyboard, clipboard, restoration and export")
    toggle(True)
    button("新增留言").click()
    page.get_by_label("在白板選擇留言位置").click(position={"x": 400, "y": 280})
    comment = page.locator(".board-comment-form textarea")
    comment.fill("中文留言")
    comment.press("Control+a")
    comment.press("Control+c")
    comment.press("Backspace")
    expect(comment).to_have_value("")
    comment.press("Control+v")
    expect(comment).to_have_value("中文留言")
    comment.press("Control+a")
    comment.press("Delete")
    expect(comment).to_have_value("")
    button("取消").click()
    expect(nodes).to_have_count(6)
    print("PASS comment input")
    toggle(False)
    file_input = page.locator(".board-transfer-dialog input[type=file]")
    data = {"name": "tools.json", "mimeType": "application/json", "buffer": serialized.encode()}
    confirm = button("建立新白板")

    def cancel_read():
        button("匯入白板 JSON").click()
        page.evaluate("""() => {
          const original = File.prototype.text;
          File.prototype.text = function () {
            File.prototype.text = original;
            return new Promise(resolve => {window.resume = () => resolve(original.call(this))});
          };
        }""")
        file_input.set_input_files(data)
        page.wait_for_function("typeof window.resume === 'function'")
        # The dialog covers the button. Exercise the real click handler under the modal.
        lock.evaluate("b=>b.click()")
        expect(lock).to_have_attribute("aria-pressed", "true")
        expect(file_input).to_have_count(0)
        toggle(False)
        button("匯入白板 JSON").click()
        page.evaluate("resume()")
        page.wait_for_timeout(300)
        expect(confirm).to_be_disabled()
        button("關閉").click()

    cancel_read()
    button("匯入白板 JSON").click()
    file_input.set_input_files(data)
    expect(confirm).to_be_enabled()
    confirm.evaluate("""b=>{
      b.click(); b.click();
      document.querySelector('[data-board-lock]').click();
    }""")
    assert any("正在建立" in message for message in alerts), alerts
    page.wait_for_url(re.compile(r".*/workflows/local-[0-9a-f]{8}-.*"))
    assert page.evaluate("JSON.parse(localStorage.getItem('overdrive:boards')).length") == 2
    print("PASS delayed import, duplicate confirm, pending submission")

    context.route("**/src/features/workflow/collaboration/useCollaborativeWorkflow.ts*", transport)
    context.route("**/api/auth/board-session", lambda r: r.fulfill(json={
        "kind": "member", "canCreateServer": True, "principalId": "test", "devAvailable": False
    }))
    page.evaluate("""seed => {
      sessionStorage.setItem('seed', JSON.stringify(seed));
      sessionStorage.setItem('mockReceipts','1');
    }""", seed)
    imports = []

    def mock_import(route):
        imports.append(route.request.post_data_json)
        route.fulfill(status=409, json={"error": "intentional isolated rejection"})

    context.route("**/api/boards/import", mock_import)
    context.route("**/api/boards/*/export", lambda r: r.fulfill(json=payload))
    for role in ["editor", "viewer", "guest-viewer", "guest-editor"]:
        bid = "board-tools-" + role
        context.route("**/api/boards/" + bid, lambda r: r.fulfill(json={
            "graph": seed, "board": {"id": bid, "name": "Tools", "accessRole": role, "projectId": "test"},
            "moduleRevisions": {"canvas": 1, "workflow": 1}
        }))
        page.goto(BASE + "/workflows/" + bid)
        sticky.wait_for()
        expect(page.locator(".editor-durability-status")).to_have_attribute("data-saved", "true")
        version = page.evaluate("documentVersion()")
        toggle(True)
        expect(button("匯入白板 JSON")).to_be_disabled()
        expect(button("新增便條紙")).to_be_disabled()
        sticky.dblclick()
        expect(editor).to_have_count(0)
        if role == "guest-editor":
            expect(button("Execute Workflow")).to_be_disabled()
        if role == "editor":
            expect(button("分享設定")).to_be_enabled()
            expect(button("Execute Workflow")).to_be_enabled()
            expect(button("預覽")).to_be_enabled()
            button("匯出白板 JSON").click()
            with page.expect_download() as download:
                button("匯出伺服器正式版本").click()
            assert json.loads(download.value.path().read_text()) == payload
            button("關閉").click()
        assert version == page.evaluate("documentVersion()")
        toggle(False)
        if role == "editor":
            cancel_read()
            assert not imports
            button("匯入白板 JSON").click()
            file_input.set_input_files(data)
            expect(confirm).to_be_enabled()
            expect(page.locator(".editor-durability-status")).to_have_attribute("data-saved", "true")
            confirm.evaluate("b=>{b.click();b.click();document.querySelector('[data-board-lock]').click()}")
            expect(page.locator(".board-transfer-error")).to_be_visible()
            assert len(imports) == 1, (page.locator(".board-transfer-error").inner_text(), len(imports), errors)
            expect(lock).to_have_attribute("aria-pressed", "false")
            button("關閉").click()
        elif role == "guest-editor":
            expect(button("新增便條紙")).to_be_enabled()
            expect(button("Execute Workflow")).to_be_disabled()
        else:
            expect(button("匯入白板 JSON")).to_be_disabled()
            expect(button("圖形")).to_be_disabled()
            expect(button("Execute Workflow")).to_be_disabled()
        print("PASS simulated", role)
    assert not errors, errors
    browser.close()
