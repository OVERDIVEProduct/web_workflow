"""Real local editor and IndexedDB. Do not execute the demo HTTP node."""
from playwright.sync_api import sync_playwright, expect
from board_lock_support import BASE, isolate

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/chromium")
    ctx = browser.new_context(viewport={"width": 1440, "height": 900})
    ctx.route("**/*", isolate)
    ctx.route_web_socket("**/collab/**", lambda ws: ws.close())
    page = ctx.new_page()
    page.set_default_timeout(15000)
    alerts = []
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("dialog", lambda d: (alerts.append(d.message), d.dismiss()))
    page.goto(BASE + "/workflows/demo")
    lock = page.locator("[data-board-lock]")
    trigger = page.locator('[data-id="trigger-1"].react-flow__node')
    text = page.locator("#initial-items")
    trigger.dblclick()
    text.fill("[")
    lock.click(timeout=4000)
    expect(lock).to_have_attribute("aria-pressed", "false")
    assert alerts
    expect(text).to_have_value("[")
    text.fill('[{"check":42}]')
    lock.click()
    expect(lock).to_have_attribute("aria-pressed", "true")
    expect(text).not_to_be_editable()
    expect(page.locator(".nce-execute")).to_be_disabled()
    expect(page.locator(".nce-pin-data")).to_be_disabled()
    page.wait_for_timeout(800)

    def graph():
        return page.evaluate("""async () =>
          (await import('/src/features/workflow/localBoardStore.ts')).readLocalDocument('demo')""")

    before = graph()
    assert next(n for n in before["nodes"] if n["id"] == "trigger-1")["data"]["config"]["initialItems"] == [{"check": 42}]
    page.locator(".nce-back").click()
    page.locator('[data-id="http-1"].react-flow__node').dblclick()
    page.locator(".nce-main :is(input,textarea,select)").first.wait_for(state="attached")
    assert not page.locator(".nce-main .nce-scroll :is(input,textarea):not([readonly]):enabled").count()
    page.locator(".nce-tabs button").nth(1).click()
    page.wait_for_timeout(5200)
    page.locator(".nce-back").click()
    assert graph() == before
    expect(page.get_by_text("Execute Workflow", exact=True)).to_be_enabled()
    page.get_by_role("button", name="預覽", exact=True).click()
    page.get_by_role("button", name="關閉預覽").click()
    expect(lock).to_have_attribute("aria-pressed", "true")
    trigger.dblclick()
    lock.click()
    expect(text).to_be_editable()
    assert graph() == before
    print("PASS config invalid/valid lock, read-only HTTP and trigger, step/pin, timers and restoration")
    page.locator(".nce-back").click()
    page.evaluate("""async graph => {
      const id = "local-pinned"
      const {createLocalBoard} = await import('/src/features/workflow/boards.ts')
      graph.nodes.find(n=>n.id==="trigger-1").data.pinnedData={
        version:1, outputItemsByPort:{main:[{json:{check:1}}]}, sourceRunId:"fixture", pinnedAt:new Date().toISOString()
      }
      await createLocalBoard({id, name:'Pinned', storage:'local',owner:'self',createdAt:1},{...graph,id})
    }""", before)
    page.goto(BASE + "/workflows/local-pinned")
    trigger.wait_for()
    page.wait_for_timeout(850)
    lock.click()
    trigger.dblclick()
    expect(page.locator(".nce-pin-data")).to_contain_text("取消釘選")
    expect(page.locator(".nce-pin-data")).to_be_disabled()
    page.locator(".nce-back").click()
    pinned = page.evaluate("""async () =>
        (await import('/src/features/workflow/localBoardStore.ts')).readLocalDocument('local-pinned')""")
    assert next(n for n in pinned["nodes"] if n["id"] == "trigger-1")["data"]["pinnedData"]["sourceRunId"] == "fixture"
    print("PASS preview and unpin guard")
    assert not errors, errors
    browser.close()
