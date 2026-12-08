export type Side = "left" | "right" | "top" | "bottom";
type Shape = "rounded" | "rectangle" | "diamond" | "ellipse" | "note" | "text";

export type TemplateNode = Readonly<{
  id: string;
  label: string;
  shape: Shape;
  x: number;
  y: number;
  width: number;
  height: number;
  fill: string;
  fontSize: number;
}>;

type Endpoint = readonly [id: string, side: Side];
export type TemplateEdge = Readonly<{
  source: Endpoint;
  target: Endpoint;
  path: 0 | 1 | 2;
  arrow: boolean;
  label?: string;
}>;

export type BoardTemplate = Readonly<{
  id: string;
  name: string;
  width: number;
  height: number;
  nodes: readonly TemplateNode[];
  edges: readonly TemplateEdge[];
}>;

export const templateLineColor = "#B1B1B7";
export const templateBorderColor = "#85858d";
export function getTemplateTextPadding(shape: Shape, scale = 1, milestone = false) {
  const horizontal = shape === "note" || shape === "text" ? 5.5
    : shape === "diamond" ? 32 : shape === "ellipse" ? (milestone ? 5.4 : 21.75) : 15;
  return [5.5, horizontal, 5.5, horizontal].map(value => value * scale);
}
const blue = "#d8eeff";
const cyan = "#d9f7f4";
const green = "#def5e3";
const yellow = "#fff2c5";
const pink = "#fbe0ed";
const gray = "#e8e8e9";

function node(id: string, label: string, x: number, y: number, width: number, height: number,
  fill: string, shape: Shape = "rounded", fontSize = 22): TemplateNode {
  return { id, label, shape, x, y, width, height, fill, fontSize };
}

function edge(source: Endpoint, target: Endpoint, path: TemplateEdge["path"] = 2,
  arrow = false, label?: string): TemplateEdge {
  return { source, target, path, arrow, label };
}

const mindNodes = [node("core", "核心主題", 490, 345, 220, 110, yellow)];
const mindEdges: TemplateEdge[] = [];
for (const [i, fill] of [blue, green, pink, cyan].entries()) {
  const left = i % 2 === 0;
  const y = i < 2 ? 95 : 635;
  const inner = left ? "right" : "left";
  const outer = left ? "left" : "right";
  const branch = `branch-${i}`;
  mindNodes.push(node(branch, `子主題 ${i + 1}`, left ? 250 : 760, y, 190, 70, fill));
  mindEdges.push(edge(["core", outer], [branch, inner]));
  for (const [j, dy] of [-95, 95].entries()) {
    const leaf = `leaf-${i}-${j}`;
    mindNodes.push(node(leaf, "延伸主題", left ? 0 : 1020, y + dy, 180, 70,
      ["#edf7ff", "#edf9f0", "#fdf0f6", "#edfafa"][i]));
    mindEdges.push(edge([branch, outer], [leaf, inner]));
  }
}

const flowchart: BoardTemplate = {
  id: "flowchart", name: "流程圖", width: 1200, height: 600,
  nodes: [
    node("start", "開始", 47, 250, 100, 100, green, "ellipse"),
    node("process", "處理流程", 218, 250, 160, 100, blue, "rectangle"),
    node("decision", "條件判斷", 460, 215, 200, 170, yellow, "diamond"),
    node("yes", "處理流程 A", 790, 0, 175, 100, blue, "rectangle"),
    node("no", "處理流程 B", 790, 500, 175, 100, blue, "rectangle"),
    node("end", "結束", 1078, 250, 100, 100, pink, "ellipse"),
  ],
  edges: [
    edge(["start", "right"], ["process", "left"], 0, true),
    edge(["process", "right"], ["decision", "left"], 0, true),
    edge(["decision", "top"], ["yes", "left"], 0, true, "是"),
    edge(["decision", "bottom"], ["no", "left"], 0, true, "否"),
    edge(["yes", "right"], ["end", "top"], 0, true),
    edge(["no", "right"], ["end", "bottom"], 0, true),
  ],
};

const orgNodes = [node("lead", "負責人", 480, 0, 240, 110, yellow)];
const orgEdges: TemplateEdge[] = [];
for (const [i, fill] of [blue, green, pink].entries()) {
  const x = i * 420;
  const team = `team-${i}`;
  orgNodes.push(node(team, `部門 ${i + 1}`, x + 65, 330, 230, 110, fill));
  orgEdges.push(edge(["lead", "bottom"], [team, "top"], 0));
  for (let j = 0; j < 2; j++) {
    const member = `member-${i}-${j}`;
    orgNodes.push(node(member, `成員 ${j + 1}`, x + j * 198, 700, 162, 100,
      ["#edf7ff", "#edf9f0", "#fdf0f6"][i]));
    orgEdges.push(edge([team, "bottom"], [member, "top"], 0));
  }
}

const timelineNodes: TemplateNode[] = [];
const timelineEdges: TemplateEdge[] = [];
for (const [i, fill] of [blue, yellow, green, pink].entries()) {
  const x = i * 320;
  const milestone = `milestone-${i}`;
  const event = `event-${i}`;
  const above = i % 2 === 0;
  timelineNodes.push(
    node(milestone, "", x + 102, 232, 36, 36, gray, "ellipse"),
    node(event, `YYYY/MM/DD\n階段 ${i + 1}\n事件說明`, x, above ? 0 : 350, 240, 150, fill),
  );
  timelineEdges.push(edge([milestone, above ? "top" : "bottom"], [event, above ? "bottom" : "top"]));
  if (i > 0) timelineEdges.push(edge([`milestone-${i - 1}`, "right"], [milestone, "left"]));
}

const learningNodes: TemplateNode[] = [];
const learningEdges: TemplateEdge[] = [];
for (const [i, title] of ["基礎學習", "實作練習", "進階應用", "成果驗收"].entries()) {
  const x = i * 390;
  const y = (3 - i) * 150;
  const fill = [blue, cyan, green, yellow][i];
  const titleId = `stage-${i}`;
  learningNodes.push(node(titleId, `階段 ${i + 1}｜${title}`, x, y, 230, 76, fill));
  for (let j = 0; j < 3; j++) {
    learningNodes.push(node(`task-${i}-${j}`, `□ 學習項目 ${j + 1}`, x, y + 100 + j * 114, 230, 90,
      ["#edf7ff", "#edfafa", "#edf9f0", "#fff8e3"][i], "note"));
  }
  learningNodes.push(node(`goal-${i}`, i === 3 ? "最終學習目標" : "階段目標", x, y + 452, 230, 98, fill));
  if (i > 0) learningEdges.push(edge([`stage-${i - 1}`, "right"], [titleId, "left"], 0));
}

const journeyRows = [
  ["使用者行為", "行為內容", blue], ["接觸點", "接觸管道", cyan],
  ["想法與需求", "想法與需求", yellow],
  ["痛點", "問題描述", pink], ["改善機會", "改善建議", green],
] as const;
const journeyNodes = journeyRows.map(([title], i) => node(`row-${i}`, title, 0, 227 + i * 365.5, 210, 112, gray));
for (const [i, stage] of ["認識產品", "開始使用", "操作體驗", "使用回饋"].entries()) {
  const x = 260 + i * 350;
  journeyNodes.push(node(`stage-${i}`, stage, x, 0, 290, 100, [blue, cyan, green, yellow][i]));
  for (const [j, [, label, fill]] of journeyRows.entries()) {
    journeyNodes.push(node(`cell-${i}-${j}`, label, x, 138 + j * 365.5, 290, 290, fill, "note"));
  }
}

export const boardTemplates: readonly BoardTemplate[] = Object.freeze([
  { id: "mind-map", name: "心智圖", width: 1200, height: 800, nodes: mindNodes, edges: mindEdges },
  flowchart,
  { id: "org-chart", name: "組織架構圖", width: 1200, height: 800, nodes: orgNodes, edges: orgEdges },
  { id: "timeline", name: "時間軸", width: 1200, height: 500, nodes: timelineNodes, edges: timelineEdges },
  { id: "learning-map", name: "學習地圖", width: 1400, height: 1000, nodes: learningNodes, edges: learningEdges },
  { id: "journey-map", name: "使用者旅程圖", width: 1600, height: 1890, nodes: journeyNodes, edges: [] },
].map(template => Object.freeze({
  ...template,
  nodes: Object.freeze(template.nodes.map(item => Object.freeze(item))),
  edges: Object.freeze(template.edges.map(link => Object.freeze({
    ...link, source: Object.freeze(link.source), target: Object.freeze(link.target),
  }))),
})));
