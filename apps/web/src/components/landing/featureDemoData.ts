import type { WorkflowEdge, WorkflowNode } from '../../features/workflow/types/workflow';
import type { WorkflowRun } from '../../features/workflow/components/ExecutionPanel';

// Public, fictional examples; never loaded from a user's boards or execution API.
// Dedicated to the first feature; collaboration and presentation keep their examples.
export const proposalNodes: WorkflowNode[] = [
  { id: 'proposal-title', type: 'stickyNote', position: { x: 247.5, y: 0 }, width: 400, height: 40, data: { label: '團隊活動提案', config: { kind: 'text', fontSize: 24, textAlign: 'center' } } },
  { id: 'proposal-needs', type: 'stickyNote', position: { x: 0, y: 60 }, width: 140, height: 140, data: { label: '大家想\n參加什麼？', config: { kind: 'sticky', fontSize: 18, backgroundColor: '#FFF2A8' } } },
  { id: 'proposal-ideas', type: 'stickyNote', position: { x: 0, y: 260 }, width: 140, height: 140, data: { label: '有哪些\n活動點子？', config: { kind: 'sticky', fontSize: 18, backgroundColor: '#A8DAFF' } } },
  { id: 'proposal-organize', type: 'stickyNote', position: { x: 220, y: 180 }, width: 160, height: 100, data: { label: '整理活動方案', config: { kind: 'shape', shapeIndex: 2, fontSize: 20, backgroundColor: '#D3BDFF', borderColor: '#444445', borderWidth: 1 } } },
  { id: 'proposal-direction', type: 'stickyNote', position: { x: 445, y: 130 }, width: 200, height: 200, data: { label: '方案可\n執行？', config: { kind: 'shape', shapeIndex: 3, fontSize: 14, backgroundColor: '#FFD3A8', borderColor: '#444445', borderWidth: 1 } } },
  { id: 'proposal-action', type: 'stickyNote', position: { x: 735, y: 180 }, width: 160, height: 100, data: { label: '安排活動分工', config: { kind: 'shape', shapeIndex: 2, fontSize: 20, backgroundColor: '#B3EFBD', borderColor: '#444445', borderWidth: 1 } } },
  { id: 'proposal-info', type: 'stickyNote', position: { x: 465, y: 400 }, width: 160, height: 110, data: { label: '補充方案細節', config: { kind: 'shape', shapeIndex: 7, fontSize: 20, backgroundColor: '#FFA8DB', borderColor: '#444445', borderWidth: 1 } } },
];
export const proposalEdges: WorkflowEdge[] = [
  { id: 'needs-organize', source: 'proposal-needs', target: 'proposal-organize', sourceHandle: 'out', targetHandle: 'in' },
  { id: 'ideas-organize', source: 'proposal-ideas', target: 'proposal-organize', sourceHandle: 'out', targetHandle: 'in' },
  { id: 'organize-direction', source: 'proposal-organize', target: 'proposal-direction', sourceHandle: 'out', targetHandle: 'in' },
  { id: 'direction-action', source: 'proposal-direction', target: 'proposal-action', sourceHandle: 'out', targetHandle: 'in', label: '是' },
  { id: 'direction-info', source: 'proposal-direction', target: 'proposal-info', sourceHandle: 'out-bottom', targetHandle: 'in-top', label: '否' },
].map(edge => ({ ...edge, type: 'overdrive', style: { stroke: '#B1B1B7', strokeWidth: 2 }, labelStyle: { fontSize: 18, fill: '#444445' }, labelBgPadding: [5, 3], labelBgBorderRadius: 3, data: { arrowPath: 0, arrowStart: 0, arrowEnd: 1 } }));

export const ideaNodes: WorkflowNode[] = [
  { id: 'idea', type: 'stickyNote', position: { x: 0, y: 20 }, width: 160, height: 160, data: { label: '收集團隊想法', config: { kind: 'sticky', backgroundColor: '#FFF2A8' } } },
  { id: 'plan', type: 'stickyNote', position: { x: 245, y: 20 }, width: 160, height: 160, data: { label: '整理下一步', config: { kind: 'shape', shapeIndex: 2 } } },
  { id: 'text', type: 'stickyNote', position: { x: 100, y: 230 }, width: 230, height: 40, data: { label: '從想法開始，一起完成計畫', config: { kind: 'text', textAlign: 'center' } } },
];
export const ideaEdges: WorkflowEdge[] = [{ id: 'idea-plan', source: 'idea', target: 'plan', sourceHandle: 'out', targetHandle: 'in', type: 'overdrive', style: { stroke: '#B1B1B7', strokeWidth: 2 }, data: { arrowPath: 0, arrowStart: 0, arrowEnd: 1 } }];
export const flowNodes: WorkflowNode[] = [
  { id: 'trigger', type: 'manualTrigger', position: { x: 0, y: 60 }, data: { label: 'Trigger' } },
  { id: 'http', type: 'httpRequest', position: { x: 225, y: 60 }, data: { label: 'HTTP Request' } },
  { id: 'output', type: 'output', position: { x: 450, y: 60 }, data: { label: 'Output' } },
];
export const flowEdges: WorkflowEdge[] = [
  { id: 'trigger-http', source: 'trigger', target: 'http', type: 'overdrive', data: { arrowEnd: 1 } },
  { id: 'http-output', source: 'http', target: 'output', type: 'overdrive', data: { arrowEnd: 1 } },
];
export const demoRun: WorkflowRun = {
  id: 'feature-demo', status: 'success',
  nodeRuns: [
    { id: 'trigger-run', nodeId: 'Trigger', status: 'success', durationMs: 1, inputItems: [], outputItemsByPort: { main: [{ json: { task: '整理團隊提案' } }] } },
    { id: 'http-run', nodeId: 'HTTP Request', status: 'success', durationMs: 128, inputItems: [{ json: { task: '整理團隊提案' } }], outputItemsByPort: { main: [{ json: { status: 'ready', count: 3 } }] } },
    { id: 'output-run', nodeId: 'Output', status: 'success', durationMs: 2, inputItems: [{ json: { status: 'ready', count: 3 } }], outputItemsByPort: { main: [{ json: { status: 'ready', count: 3 } }] } },
  ],
};
