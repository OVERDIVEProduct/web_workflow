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

let writes = 0;
let runStatus = "running";
window.fetch = async (input, init) => {
  const url = new URL(String(input), location.origin);
  const method = init?.method ?? "GET";
  if (method !== "GET") writes++;
  if (url.pathname.endsWith("/api/workflows/test")) return Response.json({ id: "test", graph: { nodes, edges } });
  if (url.pathname.endsWith("/api/workflows/empty")) return Response.json({ id: "empty", graph: { nodes: [], edges: [] } });
  if (url.pathname === "/api/runs") return Response.json({ runId: "test-run" });
  if (url.pathname === "/api/runs/test-run") return Response.json({ id: "test-run", status: runStatus, nodeRuns: [] });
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
const presenting = () => surface().dataset.presenting === "true";
const key = (target: HTMLElement, value: string, modifier = false) =>
  target.dispatchEvent(new KeyboardEvent("keydown", { key: value, ctrlKey: modifier, bubbles: true, cancelable: true }));
function field(label: string) {
  const input = [...document.querySelectorAll(".board-preview-settings label")]
    .find(item => item.firstChild?.textContent === label)?.querySelector("select,input");
  assert(input, `Missing field ${label}`);
  return input;
}
function checkHeader(label: string) {
  const order = [...query(".workflow-header-actions").querySelectorAll("button")].map(item => item.textContent?.trim());
  const invite = order.indexOf("邀請協作");
  const preview = order.indexOf("預覽");
  assert(invite >= 0 && preview === invite + 1 && order.indexOf(label) > preview, `Header order with ${label}`);
}

async function run() {
  const doc = new Y.Doc();
  const peer = new WebsocketProvider(import.meta.env.VITE_COLLAB_WS_URL, "overdrive-test", doc, { disableBc: true });
  try {
    await waitFor(() => !!document.querySelector(".editor-run-button:not(:disabled)")
      && doc.getMap("nodes").has("note"), "editor and independent WebSocket peer");
    doc.transact(() => {
      for (const node of template.nodes) {
        const { position, data: { label, ...data }, ...rest } = node;
        doc.getMap("nodes").set(node.id, new Y.Map<string | number>([
          ["base", JSON.stringify({ ...rest, data })], ["x", position.x], ["y", position.y], ["label", label],
        ]));
      }
      for (const edge of template.edges) doc.getMap("edges").set(edge.id, JSON.stringify(edge));
    });
    await waitFor(() => document.querySelector(".editor-wrap .template-annotation"), "template data on real board");
    checkHeader("Execute Workflow");
    const launch = button("預覽");
    const style = getComputedStyle(launch);
    assert(style.backgroundColor === "rgb(255, 255, 255)" && style.borderTopWidth === "3px"
      && style.height === getComputedStyle(button("邀請協作")).height, "secondary appearance");

    button("Execute Workflow").click();
    await waitFor(() => !!document.querySelector(".editor-run-cancel"), "Stop state");
    checkHeader("Stop");
    runStatus = "success";
    await waitFor(() => !document.querySelector(".editor-run-cancel"), "run finished");
    button("關閉").click();
    await waitFor(() => !!document.querySelector(".editor-run-history"), "View execution state");
    checkHeader("View execution");

    const editor = query(".workflow-editor-layout .editor-wrap");
    const viewport = query(".workflow-editor-layout .react-flow__viewport");
    query(".react-flow__controls-zoomin").click();
    await delay(350);
    const viewportBefore = viewport.style.transform;
    const initialWrites = writes;
    const sourceState = JSON.stringify(doc.getMap("nodes").toJSON());
    launch.focus();
    launch.click();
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

    (doc.getMap("nodes").get("note") as Y.Map<unknown>).set("label", "**遠端修改**");
    await waitFor(() => modal.textContent?.includes("遠端修改"), "live update from independent peer");
    assert(writes === initialWrites, "preview did not persist remote update through API");

    const scaling = field("縮放方式");
    scaling.value = "actual";
    scaling.dispatchEvent(new Event("change", { bubbles: true }));
    await waitFor(() => !!document.querySelector(".board-preview-settings fieldset"), "actual-size settings");

    const native = surface().requestFullscreen.bind(surface());
    let trustedActivation = false;
    surface().requestFullscreen = () => {
      trustedActivation = navigator.userActivation.isActive;
      return native();
    };
    button("開始展示").dataset.testNativeClick = "yes";
    await waitFor(presenting, "presentation starts from trusted click");
    assert(trustedActivation && query(".board-preview-settings").hidden, "native request and presentation UI");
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
      surface().requestFullscreen = async () => {
        simulatedElement = surface();
        document.dispatchEvent(new Event("fullscreenchange"));
      };
      document.exitFullscreen = async () => {
        simulatedElement = null;
        document.dispatchEvent(new Event("fullscreenchange"));
      };
      button("開始展示").click();
      await waitFor(() => presenting() && document.fullscreenElement === surface(), "simulated fullscreen entry");
    }
    key(surface(), "ArrowRight");
    await waitFor(() => field("水平").value === "10", "presentation offset");
    const wide = query(".board-preview-paper").getBoundingClientRect().width;
    document.body.dataset.testResize = "narrow";
    await waitFor(() => query(".board-preview-paper").getBoundingClientRect().width < wide - 20, "presentation resizes");
    document.body.dataset.testResize = "restore";
    await document.exitFullscreen();
    await waitFor(() => !presenting(), "fullscreenchange exit");
    if (!nativeFullscreen) {
      Reflect.deleteProperty(document, "fullscreenElement");
      document.exitFullscreen = originalExit;
    }
    assert(field("水平").value === "10" && scaling.value === "actual", "settings and position retained");

    Object.defineProperty(surface(), "requestFullscreen", { configurable: true, value: () => Promise.reject(new Error("denied")) });
    button("開始展示").click();
    await waitFor(presenting, "rejected request falls back");
    assert(!document.fullscreenElement && query(".board-preview-settings").hidden, "normal presentation fallback");
    await waitFor(() => query(".board-preview-exit").dataset.visible === "false", "three-second idle hide");
    const exit = query<HTMLButtonElement>(".board-preview-exit");
    key(surface(), "Tab");
    await waitFor(() => exit.dataset.visible === "true", "keyboard reveals exit");
    await waitFor(() => exit.dataset.visible === "false", "idle controls hide again");
    surface().dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", bubbles: true }));
    await waitFor(() => exit.dataset.visible === "true", "touch reveals exit");
    exit.focus();
    await delay(3100);
    assert(exit.dataset.visible === "true" && document.activeElement === exit, "focused exit stays visible");
    exit.click();
    await waitFor(() => !presenting(), "exit button");

    Object.defineProperty(surface(), "requestFullscreen", { configurable: true, value: undefined });
    button("開始展示").click();
    await waitFor(presenting, "unsupported fullscreen falls back");
    key(surface(), "Escape");
    await waitFor(() => !presenting(), "Escape returns to settings");
    button("取消").click();
    await waitFor(() => !document.querySelector("dialog.board-preview-modal"), "cancel closes preview");
    assert(document.activeElement === launch, "focus restored to preview button");
    assert(viewport.style.transform === viewportBefore, "editor viewport preserved");
    assert(writes === initialWrites, "presentation did not write data");
    editor.focus();
    key(editor, "s", true);
    await waitFor(() => writes === initialWrites + 1, "editor shortcut restored");

    navigate("/workflows/empty");
    await waitFor(() => !editor.isConnected && !!document.querySelector(".editor-preview-button"), "empty route");
    button("預覽").click();
    await waitFor(() => !!document.querySelector(".board-preview-message")?.textContent?.includes("目前白板尚無可預覽的內容"), "empty board preview");
    query<HTMLButtonElement>("[aria-label='關閉預覽']").click();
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
  nativeFullscreen => { query("#result").textContent = JSON.stringify({ passed: true, nativeFullscreen, cases: ["formal header states", "native modal and no writes", "live WebSocket peer", "trusted fullscreen request and fullscreenchange", "presentation viewport resize", "fallback and Escape", "idle, touch and keyboard focus", "settings, viewport, focus and shortcut restoration", "empty board"] }); },
  error => { query("#result").textContent = JSON.stringify({ passed: false, error: String(error) }); },
);
