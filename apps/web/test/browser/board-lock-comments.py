"""Local discussion and pagination without a collaboration server."""
from playwright.sync_api import sync_playwright, expect
from board_lock_support import BASE, isolate

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/chromium")
    ctx = browser.new_context(viewport={"width": 1440, "height": 900})
    ctx.route("**/*", isolate)
    ctx.route_web_socket("**/collab/**", lambda ws: ws.close())
    page = ctx.new_page()
    page.goto(BASE + "/workflows/demo")

    def click(name):
        page.get_by_role("button", name=name, exact=True).click()

    def graph():
        return page.evaluate("""async () =>
          (await import('/src/features/workflow/localBoardStore.ts')).readLocalDocument('demo')""")

    lock = page.locator("[data-board-lock]")
    page.locator(".react-flow__node").first.wait_for()
    page.wait_for_timeout(900)
    before = graph()
    assert before
    lock.click()
    for i in range(6):
        click("新增留言")
        page.get_by_label("在白板選擇留言位置").click(position={"x": 180 + i*70, "y": 240})
        page.locator(".board-comment-form textarea").fill(f"**第{i}則**")
        click("送出留言")
        expect(page.locator(".board-comment-messages strong").last).to_have_text(f"第{i}則")
        click("關閉留言討論")
    click("白板留言")
    click("未解決")
    items = page.locator(".board-comment-list-item")
    expect(items).to_have_count(5)
    click("下一頁")
    expect(items).to_have_count(1)
    click("上一頁")
    expect(items).to_have_count(5)
    click("已解決")
    expect(items).to_have_count(0)
    expect(lock).to_have_attribute("aria-pressed", "true")
    assert graph() == before
    print("PASS local Markdown, filters, pages and IndexedDB isolation")
    browser.close()
