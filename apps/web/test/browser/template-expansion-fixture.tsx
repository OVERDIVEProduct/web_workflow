import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import WorkflowEditor from "../../src/features/workflow/components/WorkflowEditor";
import { createLocalBoard } from "../../src/features/workflow/boards";
import { readLocalDocument } from "../../src/features/workflow/localBoardStore";
import { boardTemplates } from "../../src/features/workflow/templates/catalog";
import { instantiateTemplate, ungroupTemplateNodes } from "../../src/features/workflow/templates/instantiate";
import "../../src/styles/global.css";
import "@xyflow/react/dist/style.css";

const root = createRoot(document.getElementById("root")!);
const delay = (ms = 50) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw Error(message); }
async function until(test: () => unknown, message: string) {
  for (let i = 0; i < 100; i++) { if (test()) return; await delay(); }
  throw Error(message);
}
function query<T extends Element = HTMLElement>(selector: string) {
  const result = document.querySelector<T>(selector); check(result, `Missing ${selector}`); return result;
}
function preview() {
  return [...document.querySelectorAll<SVGGElement>(".template-expansion-preview-object")].map(object => ({
    id: object.dataset.previewId!, x: Number(object.dataset.previewX), y: Number(object.dataset.previewY),
    width: Number(object.dataset.previewWidth), height: Number(object.dataset.previewHeight),
  }));
}
async function run() {
  window.fetch = async () => Response.json({}, { status: 404 });
  const results = [];
  for (const template of boardTemplates) {
    const id = `local-expansion-${crypto.randomUUID()}`;
    const instance = instantiateTemplate(template, { x: 650, y: 450 });
    const nodes = ungroupTemplateNodes(instance.group, instance.nodes);
    const anchor = template.id === "mind-map" ? nodes.find(node => node.data.mindMapRoot)
      : template.id === "journey-map" ? nodes.find(node => node.data.journeyCell?.row === -1)
        : template.id === "learning-map" ? nodes.find(node => node.data.learningCell?.order === 0)
          : template.id === "timeline" ? nodes.find(node => node.data.timelineRole === "milestone")
            : nodes.find(node => node.data.config?.kind === "shape");
    check(anchor, `${template.id}: no anchor`);
    await createLocalBoard({ id, name: template.name, owner: "self", ownerName: "測試", storage: "local", createdAt: Date.now() },
      { id, nodes, edges: instance.edges, groups: [] });
    root.render(<MemoryRouter key={id}><WorkflowEditor workflowId={id} /></MemoryRouter>);
    await until(() => document.querySelector(`[data-id="${anchor.id}"]`), `${template.id}: not loaded`);
    await delay(250);
    query(`[data-id="${anchor.id}"] .sticky-note-text`).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await until(() => document.querySelector(".template-expand-button"), `${template.id}: no controls`);
    const controls = [...document.querySelectorAll<HTMLButtonElement>(".template-expand-button")];
    const checkCentered = (button: HTMLButtonElement) => {
      if (!button.dataset.nodeId) return;
      const node = query(`[data-id="${button.dataset.nodeId}"]`).getBoundingClientRect();
      const dot = button.getBoundingClientRect();
      const vertical = button.dataset.side === "top" || button.dataset.side === "bottom";
      check(Math.abs(vertical ? dot.x + dot.width / 2 - node.x - node.width / 2
        : dot.y + dot.height / 2 - node.y - node.height / 2) < 1,
        `${template.id}: ${button.dataset.side} dot is not centered on its object`);
    };
    for (const button of controls) {
      checkCentered(button);
      check(button.textContent?.trim() !== "+" && button.querySelector("svg path"), `${template.id}: old plus icon`);
      check(button.getAttribute("aria-label") && button.dataset.side, `${template.id}: missing direction/label`);
      check(getComputedStyle(button, "::before").width === "8px" &&
        getComputedStyle(button.querySelector("svg")!).opacity === "0", `${template.id}: idle control is not a small dot`);
      check(getComputedStyle(button).width === "28px", `${template.id}: missing larger hit area`);
    }
    const control = controls.find(button => button.dataset.side === "right") ?? controls[0];
    control.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    await until(() => preview().length, `${template.id}: no preview on pointer enter`);
    controls.forEach(checkCentered);
    check(getComputedStyle(control, "::before").width === "20px" &&
      getComputedStyle(control.querySelector("svg")!).opacity === "1", `${template.id}: nearby dot did not become an arrow`);
    check(controls.filter(button => button !== control).every(button => getComputedStyle(button, "::before").width === "8px"),
      `${template.id}: unrelated directions expanded`);
    control.dispatchEvent(new PointerEvent("pointerout", { bubbles: true })); await delay();
    check(!preview().length, `${template.id}: preview remains after pointer leave`);
    check(getComputedStyle(control, "::before").width === "8px", `${template.id}: arrow did not return to dot`);
    control.focus({ preventScroll: true });
    await until(() => preview().length, `${template.id}: no preview on focus`);
    if (new URLSearchParams(location.search).has("preview")) {
      document.getElementById("result")!.textContent = JSON.stringify({ passed: true, preview: template.id });
      return;
    }
    check(getComputedStyle(query(".template-expansion-preview")).pointerEvents === "none", "Preview intercepts pointer events");
    await delay(500);
    const before = await readLocalDocument(id);
    check(before?.nodes.length === nodes.length && before.edges.length === instance.edges.length, `${template.id}: preview mutated graph`);
    control.blur(); control.dispatchEvent(new PointerEvent("pointerout", { bubbles: true })); await delay();
    check(!preview().length, `${template.id}: preview remains after leave/blur`);
    control.focus({ preventScroll: true }); await until(() => preview().length, "No second preview");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    // The real shortcut is scoped to the editor layout.
    query(".workflow-editor-layout").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await delay(); check(!preview().length, `${template.id}: Esc did not dismiss preview`);
    control.blur(); control.focus({ preventScroll: true }); await until(() => preview().length, "Preview did not return");
    let expected = preview();
    control.click();
    if (template.id === "flowchart") {
      await until(() => document.querySelector('[data-flow-type="decision"]'), "Flow menu disappeared");
      query<HTMLButtonElement>('[data-flow-type="decision"]').focus({ preventScroll: true });
      await delay();
      await until(() => preview().length, "No decision preview");
      expected = preview();
    }
    // For normal buttons the committed IDs come from the last focused preview.
    // Flowchart previews are generated for the chosen menu item before committing.
    if (template.id === "flowchart") query<HTMLButtonElement>('[data-flow-type="decision"]').click();
    await until(() => document.querySelectorAll(".react-flow__node").length > nodes.length, `${template.id}: nothing added`);
    check(!preview().length, `${template.id}: preview remains after commit`);
    await delay(600);
    const saved = await readLocalDocument(id);
    check(saved && saved.nodes.length > nodes.length, `${template.id}: addition not saved`);
    const added = saved.nodes.filter(node => !nodes.some(previous => previous.id === node.id));
    for (const item of expected) {
      const actual = added.find(node => node.id === item.id);
      check(actual && actual.position.x === item.x && actual.position.y === item.y &&
        actual.data.templateGeometry?.width === item.width && actual.data.templateGeometry?.height === item.height,
        `${template.id}: preview differs from committed placement`);
    }
    results.push({ template: template.id, added: added.length });
  }
  document.getElementById("result")!.textContent = JSON.stringify({ passed: true, templates: results });
}
run().catch(error => { document.getElementById("result")!.textContent = JSON.stringify({ passed: false, error: String(error), stack: error.stack }); });
