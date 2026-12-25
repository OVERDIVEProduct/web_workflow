import { YJS_DURABILITY_MESSAGE } from "../../../../packages/shared/src/yjsDurability.js";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import AppLayout from "../../src/components/layout/AppLayout";
import WorkflowPage from "../../src/pages/WorkflowPage";
import { instantiateTemplate } from "../../src/features/workflow/templates/instantiate";
import { boardTemplates } from "../../src/features/workflow/templates/catalog";
import "../../src/styles/global.css";
import "@xyflow/react/dist/style.css";

const template = instantiateTemplate(boardTemplates[0], { x: 440, y: 360 });
const nodes = [
  { id: "note", type: "stickyNote", position: { x: -250, y: 0 }, data: { label: "**共同白板**", config: { kind: "sticky" } } },
  { id: "text", type: "stickyNote", position: { x: -220, y: 210 }, data: { label: "預覽文字", config: { kind: "text" } } },
  { id: "shape", type: "stickyNote", position: { x: 200, y: -160 }, data: { label: "形狀", config: { kind: "shape" } } },
  { id: "trigger", type: "manualTrigger", position: { x: 550, y: -150 }, data: { label: "觸發" } },
  { id: "output", type: "output", position: { x: 1050, y: -100 }, data: { label: "輸出" } },
];
const edges = [
  { id: "flow", type: "overdrive", source: "trigger", target: "output", sourceHandle: "main",
    label: "執行線", data: { arrowPath: 2, arrowEnd: 2 } },
];

localStorage.setItem("overdrive:registered-account-id", "preview-user");
let confirmations = 0;
const send = WebSocket.prototype.send;
WebSocket.prototype.send = function (data) {
  if (data instanceof Uint8Array && data[0] === YJS_DURABILITY_MESSAGE) confirmations++;
  send.call(this, data);
};
let writes = 0;
let runStatus = "running";
window.fetch = async (input, init) => {
  const url = new URL(String(input), location.origin);
  const method = init?.method ?? "GET";
  if (method !== "GET") writes++;
  if (url.pathname.endsWith("/api/auth/board-session")) return Response.json({ kind: "member", principalId: "preview-user", canCreateServer: true });
  if (url.pathname.endsWith("/sharing")) return Response.json({ accountId: "preview-user" });
  if (url.pathname.endsWith("/runs/live") || url.pathname.endsWith("/runs/history")) return Response.json({ runs: [] });
  for (const id of ["test", "empty"]) {
    if (url.pathname.endsWith("/api/boards/" + id + "/access")) return Response.json({
      boardId: id, accountId: "preview-user", projectId: null, directTeamId: null, accessRole: "owner",
    });
    if (url.pathname.endsWith("/api/boards/" + id)) return Response.json({
      board: { id, name: id, accessRole: "owner" }, moduleRevisions: { canvas: 1, workflow: 1 },
      graph: id === "test" ? { nodes, edges } : { nodes: [], edges: [] },
    });
  }
  if (url.pathname.endsWith("/runs")) return Response.json({ runId: "test-run" });
  if (url.pathname.endsWith("/runs/test-run")) return Response.json({ id: "test-run", status: runStatus, nodeRuns: [] });
  return Response.json({}, { status: 404 });
};

let navigate: ReturnType<typeof useNavigate>;
function Navigation() {
  navigate = useNavigate();
  return null;
}
createRoot(document.getElementById("root")!).render(
  <MemoryRouter initialEntries={["/workflows/test"]}>
    <Navigation />
    <Routes><Route element={<AppLayout />}><Route path="/workflows/:id" element={<WorkflowPage />} /></Route></Routes>
  </MemoryRouter>,
);

const delay = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms));
function assert(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
function query<T extends HTMLElement = HTMLElement>(selector: string): T {
  const item = document.querySelector<T>(selector);
  assert(item, `Missing ${selector}`);
  return item;
}
function button(label: string) {
  const item = [...document.querySelectorAll("button")].find(node => node.textContent?.trim() === label);
  assert(item, `Missing button ${label}`);
  return item;
}
async function waitFor(condition: () => unknown, description: string) {
  for (let retry = 0; retry < 140; retry++) {
    if (condition()) return;
    await delay();
  }
  throw new Error(`Timed out: ${description}`);
}
const surface = () => query(".board-preview-dialog");
const presenting = () => !!document.querySelector(".board-preview-exit");
const key = (target: HTMLElement, value: string, modifier = false) =>
  target.dispatchEvent(new KeyboardEvent("keydown", { key: value, ctrlKey: modifier, bubbles: true, cancelable: true }));
function checkHeader(label: string) {
  const order = [...query(".workflow-header-actions").querySelectorAll("button")].map(item => item.textContent?.trim());
  const invite = order.indexOf("分享");
  const preview = order.indexOf("預覽");
  assert(invite >= 0 && preview === invite + 1 && order.indexOf(label) > preview, `Header order with ${label}`);
}

async function run() {
  const doc = new Y.Doc();
  const peer = new WebsocketProvider(`ws://${location.host}/collab`, "overdrive-test", doc, { disableBc: true });
  try {
    await waitFor(() => peer.synced && !!document.querySelector(".editor-run-button:not(:disabled)"), "editor and independent WebSocket peer");
    doc.transact(() => {
      for (const node of [...nodes, ...template.nodes]) {
        const { position, data: { label, ...data }, ...rest } = node;
        doc.getMap("nodes").set(node.id, new Y.Map<string | number>([
          ["base", JSON.stringify({ ...rest, data })], ["x", position.x], ["y", position.y], ["label", label],
        ]));
      }
      for (const edge of [...edges, ...template.edges]) doc.getMap("edges").set(edge.id, JSON.stringify(edge));
    });
    await waitFor(() => document.querySelector(".editor-wrap .template-annotation"), "template data on real board");
    checkHeader("執行工作流程");
    const launch = button("預覽");
    const style = getComputedStyle(launch);
    assert(style.backgroundColor === "rgb(255, 255, 255)" && style.borderTopWidth === "3px"
      && style.height === getComputedStyle(button("分享")).height, "secondary appearance");

    button("執行工作流程").click();
    await waitFor(() => !!document.querySelector(".editor-run-cancel"), "Stop state");
    checkHeader("停止執行");
    runStatus = "success";
    await waitFor(() => !document.querySelector(".editor-run-cancel"), "run finished");
    button("關閉").click();
    await waitFor(() => !!document.querySelector(".editor-run-history"), "View execution state");
    checkHeader("查看執行紀錄");

    const editor = query(".workflow-editor-layout .editor-wrap");
    const viewport = query(".workflow-editor-layout .react-flow__viewport");
    query(".react-flow__controls-zoomin").click();
    await delay(350);
    const viewportBefore = viewport.style.transform;
    const initialWrites = writes;
    const sourceState = JSON.stringify(doc.getMap("nodes").toJSON());
    launch.focus();
    const native = Element.prototype.requestFullscreen;
    let trustedActivation = false;
    Element.prototype.requestFullscreen = function () {
      trustedActivation = navigator.userActivation.isActive;
      return native.call(this);
    };
    launch.dataset.testNativeClick = "yes";
    await waitFor(() => document.querySelector(".board-preview-flow[data-ready=true]"), "mixed preview via formal editor");
    const modal = query<HTMLDialogElement>("dialog.board-preview-modal");
    assert(modal.matches(":modal"), "native modal blocks background");
    assert(query(".workflow-editor-layout .editor-wrap") === editor, "editor remains mounted");
    assert(query(".board-preview-flow").textContent?.includes("共同白板")
      && modal.querySelector(".annotation-geometry") && modal.querySelector(".template-annotation")
      && modal.querySelector(".workflow-node") && modal.querySelector("path.react-flow__edge-path"),
      `mixed renderer content: ${modal.querySelectorAll(".annotation-geometry,.template-annotation,.workflow-node,path.react-flow__edge-path").length}`);
    editor.focus();
    assert(modal.contains(document.activeElement), "background focus blocked");
    for (const [value, modifier] of [["Delete", false], ["Backspace", false], ["z", true], ["s", true]] as const) key(surface(), value, modifier);
    await delay(100);
    assert(writes === initialWrites && JSON.stringify(doc.getMap("nodes").toJSON()) === sourceState, "no preview-triggered writes");

    const transform = () => query(".board-preview-flow .react-flow__viewport").style.transform;
    const fit = transform();
    query('.board-presentation-controls [aria-label="放大"]').click();
    await waitFor(() => transform() !== fit, "manual presentation zoom");
    const manual = transform();
    assert(viewport.style.transform === viewportBefore && JSON.stringify(doc.getMap("nodes").toJSON()) === sourceState,
      "zoom isolated from editor and peer");
    const remote = doc.getMap("nodes").get("note") as Y.Map<unknown>;
    doc.transact(() => {
      remote.set("x", -4500);
      remote.set("label", "**遠端修改**");
    });
    await waitFor(() => modal.textContent?.includes("遠端修改"), "live update from independent peer");
    await delay(150);
    assert(transform() === manual, "remote update preserves manual view");
    assert(writes === initialWrites, "preview did not persist remote update through API");
    query('.board-presentation-controls [aria-label="適應畫面"]').click();
    await waitFor(() => transform() !== manual && transform() !== fit, "refit uses updated bounds");
    const remoteFit = transform();
    remote.set("x", -250);
    await waitFor(() => transform() !== remoteFit, "automatic fit resumes after reset");

    assert(trustedActivation && presenting() && !modal.querySelector(".board-preview-settings, .board-preview-paper"),
      "trusted click enters presentation directly");
    await delay(500);
    const nativeFullscreen = document.fullscreenElement === surface();
    const originalExit = document.exitFullscreen;
    let simulatedElement: Element | null = null;
    if (!nativeFullscreen) {
      key(surface(), "Escape");
      await waitFor(() => !presenting(), "an unsettled native request can be exited");
      // Some headless window managers leave the native request pending.
      // Exercise the fullscreenchange contract separately in that environment.
      Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => simulatedElement });
      Element.prototype.requestFullscreen = async () => {
        simulatedElement = surface();
        document.dispatchEvent(new Event("fullscreenchange"));
      };
      document.exitFullscreen = async () => {
        simulatedElement = null;
        document.dispatchEvent(new Event("fullscreenchange"));
      };
      launch.click();
      await waitFor(() => presenting() && document.fullscreenElement === surface(), "simulated fullscreen entry");
    }
    const wide = query(".board-preview-flow").getBoundingClientRect().width;
    document.body.dataset.testResize = "narrow";
    await waitFor(() => query(".board-preview-flow").getBoundingClientRect().width < wide - 20, "presentation resizes");
    document.body.dataset.testResize = "restore";
    await document.exitFullscreen();
    await waitFor(() => !presenting(), "fullscreenchange exit");
    if (!nativeFullscreen) {
      Reflect.deleteProperty(document, "fullscreenElement");
      document.exitFullscreen = originalExit;
    }

    Object.defineProperty(Element.prototype, "requestFullscreen", { configurable: true, value: () => Promise.reject(new Error("denied")) });
    launch.click();
    await waitFor(presenting, "rejected request falls back");
    assert(!document.fullscreenElement && !document.querySelector(".board-preview-settings"), "normal presentation fallback");
    await waitFor(() => query(".board-preview-exit").dataset.visible === "false", "three-second idle hide");
    assert(getComputedStyle(query(".board-presentation-controls")).opacity === "0", "zoom controls hide");
    const exit = query<HTMLButtonElement>(".board-preview-exit");
    key(surface(), "Tab");
    await waitFor(() => exit.dataset.visible === "true", "keyboard reveals exit");
    await waitFor(() => exit.dataset.visible === "false", "idle controls hide again");
    surface().dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", bubbles: true }));
    await waitFor(() => exit.dataset.visible === "true", "touch reveals exit");
    const zoomIn = query<HTMLButtonElement>('.board-presentation-controls [aria-label="放大"]');
    zoomIn.focus();
    await delay(3100);
    assert(getComputedStyle(query(".board-presentation-controls")).opacity === "1", "active zoom controls stay visible");
    const autoView = transform();
    zoomIn.click();
    await waitFor(() => transform() !== autoView, "manual view before exit");
    exit.focus();
    await delay(3100);
    assert(exit.dataset.visible === "true" && document.activeElement === exit, "focused exit stays visible");
    exit.click();
    await waitFor(() => !presenting(), "exit button");

    Object.defineProperty(Element.prototype, "requestFullscreen", { configurable: true, value: undefined });
    launch.click();
    await waitFor(presenting, "unsupported fullscreen falls back");
    await waitFor(() => transform() === autoView, "reopening resets presentation viewport");
    key(surface(), "Escape");
    await waitFor(() => !presenting(), "Escape returns to editor");
    Element.prototype.requestFullscreen = native;
    assert(!document.querySelector("dialog.board-preview-modal"), "preview closed");
    assert(document.activeElement === launch, "focus restored to preview button");
    assert(viewport.style.transform === viewportBefore, "editor viewport preserved");
    assert(writes === initialWrites, "presentation did not write data");
    editor.focus();
    const beforeSave = confirmations;
    key(editor, "s", true);
    await waitFor(() => confirmations === beforeSave + 1, "editor shortcut restored");

    navigate("/workflows/empty");
    await waitFor(() => !editor.isConnected && !!document.querySelector(".editor-preview-button:not(:disabled)"), "empty route");
    button("預覽").click();
    await waitFor(() => !!document.querySelector(".board-preview-message")?.textContent?.includes("目前白板尚無可預覽的內容"), "empty board preview");
    query<HTMLButtonElement>(".board-preview-exit").click();
    return nativeFullscreen;
  } finally {
    peer.destroy();
    doc.destroy();
  }
}

if (new URLSearchParams(location.search).has("manual")) {
  document.addEventListener("fullscreenchange", () => {
    const state = document.getElementById("result")!;
    state.dataset.nativeFullscreen = String(document.fullscreenElement?.classList.contains("board-preview-dialog") ?? false);
  });
} else run().then(
  nativeFullscreen => { query("#result").textContent = JSON.stringify({ passed: true, nativeFullscreen, cases: ["formal header states", "native modal and no writes", "live WebSocket peer", "manual and automatic peer updates", "zoom controls idle and focus", "fresh viewport on reopen", "trusted fullscreen request and fullscreenchange", "presentation viewport resize", "fallback and Escape", "idle, touch and keyboard focus", "viewport, focus and shortcut restoration", "empty board"] }); },
  error => { query("#result").textContent = JSON.stringify({ passed: false, error: String(error) }); },
);
