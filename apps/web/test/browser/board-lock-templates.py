"""Exercise persisted local groups, one of each catalog template."""
from playwright.sync_api import sync_playwright, expect
from board_lock_support import BASE, isolate, transport

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/chromium")
    ctx = browser.new_context(viewport={"width": 1440, "height": 900})
    ctx.route("**/*", isolate)
    ctx.route_web_socket("**/collab/**", lambda ws: ws.close())
    page = ctx.new_page()
    page.set_default_timeout(30000)
    page.goto(BASE + "/workflows/demo")
    boards = page.evaluate("""async () => {
      const {boardTemplates} = await import('/src/features/workflow/templates/catalog.ts')
      const {instantiateTemplate} = await import('/src/features/workflow/templates/instantiate.ts')
      const {writeLocalDocument} = await import('/src/features/workflow/localBoardStore.ts')
      const list = []
      for (const t of boardTemplates) {
        const id = 'local-'+t.id
        const {nodes,edges,group} = instantiateTemplate(t,{x:500,y:400})
        for (const n of nodes) {
          n.data.templateGrouped = true
          n.draggable = n.connectable = false
        }
        await writeLocalDocument({id,nodes,edges,groups:[group]})
        list.push({id,name:t.name,owner:'self',storage:'local',createdAt:1})
      }
      localStorage.setItem('overdrive:boards',JSON.stringify(list))
      return list
    }""")
    lock = page.locator('[data-board-lock]')
    add = page.locator('.template-expand-button')
    panel = page.locator('.template-group-panel')
    handles = page.locator('.template-group-handle,.template-group-move')
    nodes = page.locator('.react-flow__node')

    for board in boards:
        print(board["id"])
        page.goto(BASE + "/workflows/" + board["id"])
        nodes.first.wait_for()
        page.wait_for_timeout(700)

        def graph():
            return page.evaluate("""async id =>
              (await import('/src/features/workflow/localBoardStore.ts')).readLocalDocument(id)""", board["id"])

        for i in range(nodes.count()):
            nodes.nth(i).dispatch_event("click")
            page.wait_for_timeout(80)
            if add.count():
                break
        panel.wait_for()
        handles.first.wait_for()
        before = graph()
        count = nodes.count()
        add.first.evaluate("b=>{window.oldAdd=b; b.focus()}")
        if board["id"] == "local-flowchart":
            add.first.evaluate("b=>b.click()")
            page.locator(".template-flow-menu").wait_for()
        lock.click()
        expect(page.locator(".template-expansion-preview,.template-flow-menu")).to_have_count(0)
        nodes.nth(i).dispatch_event("click")
        expect(panel.locator('input')).to_have_attribute("readonly", "")
        expect(panel.locator('button')).to_be_disabled()
        expect(handles).to_have_count(0)
        expect(add).to_have_count(0)
        page.keyboard.press("Control+c")
        page.keyboard.press("Control+v")
        page.keyboard.press("Delete")
        page.evaluate("oldAdd.click()")
        page.wait_for_timeout(650)
        assert before == graph()
        lock.click()
        page.evaluate("oldAdd.click()")
        expect(nodes).to_have_count(count)
        nodes.nth(i).dispatch_event("click")
        handles.first.wait_for()
        add.first.evaluate("b=>b.click()")
        if page.locator('.template-flow-menu').count():
            page.locator('.template-flow-menu button').first.evaluate("b=>b.click()")
        page.wait_for_timeout(900)
        assert nodes.count() > count
        assert len(graph()["groups"][0]["nodeIds"]) > count
        page.keyboard.press("Escape")
        if board["id"] in ("local-flowchart", "local-timeline"):
            edges = page.locator(".react-flow__edge")
            insert = page.locator(".template-expand-button:not([data-node-id])")
            for j in range(edges.count()):
                edges.nth(j).dispatch_event("click", {"clientX": 350, "clientY": 350})
                page.wait_for_timeout(90)
                if insert.count():
                    break
            insert.first.wait_for()
            size = nodes.count()
            lock.click()
            expect(insert).to_have_count(0)
            edges.nth(j).dispatch_event("click")
            expect(insert).to_have_count(0)
            expect(nodes).to_have_count(size)
            lock.click()
            edges.nth(j).dispatch_event("click", {"clientX": 350, "clientY": 350})
            insert.first.evaluate("b=>b.click()")
            if board["id"] == "local-flowchart":
                page.locator(".template-flow-menu button").first.evaluate("b=>b.click()")
            page.wait_for_timeout(500)
            assert nodes.count() > size
            page.keyboard.press("Escape")
            print("PASS insertion", board["id"])
        lock.focus()
        size = nodes.count()
        page.keyboard.press("Control+v")
        expect(nodes).to_have_count(size + count)
        page.keyboard.press("Control+z")
        expect(nodes).to_have_count(size)
        print("PASS", board["name"])

    ctx.route("**/src/features/workflow/collaboration/useCollaborativeWorkflow.ts*", transport)
    ctx.route("**/api/auth/board-session", lambda r: r.fulfill(json={"kind": "member", "personal": True, "canCreateServer": True}))
    ctx.route("**/api/boards/board-group", lambda r: r.fulfill(json={
        "graph": before, "board": {"id": "board-group", "name": "Group", "accessRole": "editor"},
        "moduleRevisions": {"canvas": 1, "workflow": 1}}))
    page.evaluate("g=>sessionStorage.setItem('seed', JSON.stringify(g))", before)
    for path in ["/workflows/board-group", "/template-test.html"]:
        page.goto(BASE + path)
        nodes.first.wait_for()
        nodes.nth(i).dispatch_event("click")
        handles.first.wait_for()
        version = page.evaluate("documentVersion()")
        lock.click()
        expect(handles).to_have_count(0)
        expect(add).to_have_count(0)
        expect(panel.locator('button')).to_be_disabled()
        assert page.evaluate("documentVersion()") == version
        lock.click()
        handles.first.wait_for()
        print("PASS simulated transport", path)
    browser.close()
