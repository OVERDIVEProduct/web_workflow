import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ReactFlow } from "@xyflow/react";
import StickyNoteNode from "../../src/features/workflow/nodes/StickyNoteNode";
import ArrowEdge from "../../src/features/workflow/components/ArrowEdge";
import { StickyNoteActionsProvider } from "../../src/features/workflow/nodes/StickyNoteActions";
import { boardTemplates } from "../../src/features/workflow/templates/catalog";
import { addFlowObject, instantiateTemplate } from "../../src/features/workflow/templates/instantiate";
import "../../src/styles/global.css";
import "../../src/features/workflow/components/editorChrome.css";
import "@xyflow/react/dist/style.css";

const instances = boardTemplates.map((template, i) => ({ template,
  graph: instantiateTemplate(template, { x: 900, y: i * 2200 + template.height / 2 }) }));
const initial = instances.flatMap(item => item.graph.nodes);
const nodeTypes = { stickyNote: StickyNoteNode };
const edgeTypes = { overdrive: ArrowEdge };
function Fixture() {
  const [nodes, setNodes] = useState(initial);
  return <div className="editor-wrap" style={{ width: 2200, height: 14000 }}>
    <StickyNoteActionsProvider actions={{ canResize: false, stopCapture() {}, onEditingChange() {},
      commitText(id, label) { setNodes(previous => previous.map(n => n.id === id ? { ...n, data: { ...n.data, label } } : n)); } }}>
      <ReactFlow nodes={nodes} edges={instances.flatMap(item => item.graph.edges)} nodeTypes={nodeTypes} edgeTypes={edgeTypes} />
    </StickyNoteActionsProvider>
  </div>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
const wait = (ms = 100) => new Promise(resolve => setTimeout(resolve, ms));
function check(ok: unknown, message: string) { if (!ok) throw new Error(message); }
async function run() {
  for (let attempt = 0; attempt < 80 && document.querySelectorAll('.template-annotation').length !== 86; attempt++) await wait();
  await document.fonts.ready;
  await wait(300);
  const flow = instances.find(item => item.template.id === 'flowchart')!.graph;
  check(flow.edges.length === 6 && flow.edges.every(edge => edge.data?.arrowStart === 0 && edge.data?.arrowEnd === 1 &&
    edge.data?.arrowPath === 0 && edge.style?.stroke === '#B1B1B7' && edge.style?.strokeWidth === 2), 'Flowchart must default to open end arrows');
  for (const edge of flow.edges) {
    const root = document.querySelector<SVGGElement>(`[data-id="${edge.id}"]`)!;
    const path = root.querySelector<SVGPathElement>('.react-flow__edge-path')!;
    const arrow = root.querySelector<SVGPathElement>('marker path')!;
    check(path.getAttribute('marker-end') && arrow?.getAttribute('d') === 'M5 2L11 6L5 10', 'Flowchart open arrow did not render');
    check(getComputedStyle(path).stroke === 'rgb(177, 177, 183)' && getComputedStyle(path).strokeWidth === '2px', 'Flowchart line appearance changed');
  }
  const addedFlow = addFlowObject('process', { nodeId: flow.nodes[0].id, side: 'right' }, flow.nodes, flow.edges);
  check(addedFlow?.edges.every(edge => edge.data?.arrowEnd === 1), 'New flow object must preserve arrow default');
  check(instances.filter(item => item.template.id !== 'flowchart').every(item =>
    item.graph.edges.every(edge => edge.data?.arrowEnd === 0)), 'Other template defaults changed');
  for (const node of initial) {
    const root = document.querySelector<HTMLElement>(`[data-id="${node.id}"] .template-annotation`)!;
    check(root, 'Missing template object');
    const rect = root.getBoundingClientRect(), style = getComputedStyle(root);
    check(Math.abs(rect.width - node.data.templateGeometry!.width) < 1 &&
      Math.abs(rect.height - node.data.templateGeometry!.height) < 1, `Wrong geometry: ${node.data.label}`);
    check(style.fontSize === '22px' && style.lineHeight === '33px' && style.fontWeight === '400', 'Wrong template typography');
    const region = root.querySelector<HTMLElement>('.shape-text-region')!;
    const body = root.querySelector<HTMLElement>('.sticky-note-text')!;
    check(style.textAlign === 'center' && getComputedStyle(region).justifyContent === 'safe center', 'Template must be centered');
    check(body.scrollWidth <= body.clientWidth + 1, `Short label wrapped outside width: ${node.data.label}`);
    if (node.data.label) check(Math.abs(body.getBoundingClientRect().top + body.getBoundingClientRect().height / 2 -
      (region.getBoundingClientRect().top + region.getBoundingClientRect().height / 2)) < 2, `Text is not vertically centered: ${node.data.label}`);
  }
  const journey = instances.find(item => item.template.id === 'journey-map')!;
  const notes = journey.graph.nodes.filter(n => n.data.config?.kind === 'sticky');
  check(notes.length === 20 && notes.every(n => n.data.templateGeometry!.width === 290 && n.data.templateGeometry!.height === 290), 'Journey notes must be square');
  for (let row = 0; row < 5; row++) {
    const label = journey.graph.nodes.find(n => n.data.journeyCell?.column === -1 && n.data.journeyCell.row === row)!;
    const note = notes.find(n => n.data.journeyCell?.row === row)!;
    check(label.position.y + 56 === note.position.y + 145, 'Journey row labels must align with note centers');
  }
  const note = document.querySelector<HTMLElement>(`[data-id="${notes[0].id}"] .template-annotation`)!;
  note.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  await wait();
  const input = note.querySelector<HTMLTextAreaElement>('textarea')!;
  check(input && getComputedStyle(input).textAlign === 'center', 'Editor alignment differs');
  const region = input.parentElement!.getBoundingClientRect(), box = input.getBoundingClientRect();
  check(Math.abs(box.top + box.height / 2 - region.top - region.height / 2) < 2, 'Editor must be vertically centered');
  return { passed: true, templates: 6, objects: 86, journeySquares: 20, centeredDisplayAndEditor: true };
}
run().then(result => { document.getElementById('result')!.textContent = JSON.stringify(result); })
  .catch(error => { document.getElementById('result')!.textContent = JSON.stringify({ passed: false, error: String(error) }); });
