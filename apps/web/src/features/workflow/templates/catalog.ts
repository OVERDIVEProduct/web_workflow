import { t } from "../../preferences/translations";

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

function buildTemplates(language: "zh-TW" | "en"): readonly BoardTemplate[] {
  const mindNodes = [node("core", t(language, "templateCore"), 490, 345, 220, 110, yellow)];
  const mindEdges: TemplateEdge[] = [];
  for (const [i, fill] of [blue, green, pink, cyan].entries()) {
    const left = i % 2 === 0;
    const y = i < 2 ? 95 : 635;
    const inner = left ? "right" : "left";
    const outer = left ? "left" : "right";
    const branch = `branch-${i}`;
    mindNodes.push(node(branch, t(language, "templateBranch", { n: i + 1 }), left ? 250 : 760, y, 190, 70, fill));
    mindEdges.push(edge(["core", outer], [branch, inner]));
    for (const [j, dy] of [-95, 95].entries()) {
      const leaf = `leaf-${i}-${j}`;
      mindNodes.push(node(leaf, t(language, "templateLeaf"), left ? 0 : 1020, y + dy, 180, 70,
        ["#edf7ff", "#edf9f0", "#fdf0f6", "#edfafa"][i]));
      mindEdges.push(edge([branch, outer], [leaf, inner]));
    }
  }

  const flowchart: BoardTemplate = {
    id: "flowchart", name: t(language, "boardModeFlowchart"), width: 1200, height: 600,
    nodes: [
      node("start", t(language, "templateStart"), 47, 250, 100, 100, green, "ellipse"),
      node("process", t(language, "templateProcess"), 218, 250, 160, 100, blue, "rectangle"),
      node("decision", t(language, "templateDecision"), 460, 215, 200, 170, yellow, "diamond"),
      node("yes", t(language, "templateProcessA"), 790, 0, 175, 100, blue, "rectangle"),
      node("no", t(language, "templateProcessB"), 790, 500, 175, 100, blue, "rectangle"),
      node("end", t(language, "templateEnd"), 1078, 250, 100, 100, pink, "ellipse"),
    ],
    edges: [
      edge(["start", "right"], ["process", "left"], 0, true),
      edge(["process", "right"], ["decision", "left"], 0, true),
      edge(["decision", "top"], ["yes", "left"], 0, true, t(language, "templateYes")),
      edge(["decision", "bottom"], ["no", "left"], 0, true, t(language, "templateNo")),
      edge(["yes", "right"], ["end", "top"], 0, true),
      edge(["no", "right"], ["end", "bottom"], 0, true),
    ],
  };

  const orgNodes = [node("lead", t(language, "templateLead"), 480, 0, 240, 110, yellow)];
  const orgEdges: TemplateEdge[] = [];
  for (const [i, fill] of [blue, green, pink].entries()) {
    const x = i * 420;
    const team = `team-${i}`;
    orgNodes.push(node(team, t(language, "templateTeam", { n: i + 1 }), x + 65, 330, 230, 110, fill));
    orgEdges.push(edge(["lead", "bottom"], [team, "top"], 0));
    for (let j = 0; j < 2; j++) {
      const member = `member-${i}-${j}`;
      orgNodes.push(node(member, t(language, "templateMember", { n: j + 1 }), x + j * 198, 700, 162, 100,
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
      node(event, t(language, "templateEvent", { n: i + 1 }), x, above ? 0 : 350, 240, 150, fill),
    );
    timelineEdges.push(edge([milestone, above ? "top" : "bottom"], [event, above ? "bottom" : "top"]));
    if (i > 0) timelineEdges.push(edge([`milestone-${i - 1}`, "right"], [milestone, "left"]));
  }

  const learningNodes: TemplateNode[] = [];
  const learningEdges: TemplateEdge[] = [];
  for (const [i, title] of [t(language, "templateBasics"), t(language, "templatePractice"), t(language, "templateAdvanced"), t(language, "templateReview")].entries()) {
    const x = i * 390;
    const y = (3 - i) * 150;
    const fill = [blue, cyan, green, yellow][i];
    const titleId = `stage-${i}`;
    learningNodes.push(node(titleId, t(language, "templateStage", { n: i + 1, title }), x, y, 230, 76, fill));
    for (let j = 0; j < 3; j++) {
      learningNodes.push(node(`task-${i}-${j}`, t(language, "templateTask", { n: j + 1 }), x, y + 100 + j * 114, 230, 90,
        ["#edf7ff", "#edfafa", "#edf9f0", "#fff8e3"][i], "note"));
    }
    learningNodes.push(node(`goal-${i}`, i === 3 ? t(language, "templateFinalGoal") : t(language, "templateGoal"), x, y + 452, 230, 98, fill));
    if (i > 0) learningEdges.push(edge([`stage-${i - 1}`, "right"], [titleId, "left"], 0));
  }

  const journeyRows = [
    [t(language, "templateActions"), t(language, "templateAction"), blue], [t(language, "templateTouchpoints"), t(language, "templateChannel"), cyan],
    [t(language, "templateNeeds"), t(language, "templateNeeds"), yellow],
    [t(language, "templatePain"), t(language, "templateProblem"), pink], [t(language, "templateOpportunities"), t(language, "templateSuggestion"), green],
  ] as const;
  const journeyNodes = journeyRows.map(([title], i) => node(`row-${i}`, title, 0, 227 + i * 365.5, 210, 112, gray));
  for (const [i, stage] of [t(language, "templateDiscover"), t(language, "templateOnboarding"), t(language, "templateExperience"), t(language, "templateFeedback")].entries()) {
    const x = 260 + i * 350;
    journeyNodes.push(node(`stage-${i}`, stage, x, 0, 290, 100, [blue, cyan, green, yellow][i]));
    for (const [j, [, label, fill]] of journeyRows.entries()) {
      journeyNodes.push(node(`cell-${i}-${j}`, label, x, 138 + j * 365.5, 290, 290, fill, "note"));
    }
  }

  return Object.freeze([
    { id: "mind-map", name: t(language, "boardModeMindMap"), width: 1200, height: 800, nodes: mindNodes, edges: mindEdges },
    flowchart,
    { id: "org-chart", name: t(language, "editorOrgChart"), width: 1200, height: 800, nodes: orgNodes, edges: orgEdges },
    { id: "timeline", name: t(language, "editorTimeline"), width: 1200, height: 500, nodes: timelineNodes, edges: timelineEdges },
    { id: "learning-map", name: t(language, "editorLearningMap"), width: 1400, height: 1000, nodes: learningNodes, edges: learningEdges },
    { id: "journey-map", name: t(language, "editorUserJourneyMap"), width: 1600, height: 1890, nodes: journeyNodes, edges: [] },
  ].map(template => Object.freeze({
    ...template,
    nodes: Object.freeze(template.nodes.map(item => Object.freeze(item))),
    edges: Object.freeze(template.edges.map(link => Object.freeze({
      ...link, source: Object.freeze(link.source), target: Object.freeze(link.target),
    }))),
  })));
}

// Keep the canonical graph used by placement and legacy layout detection stable.
export const boardTemplates = buildTemplates("zh-TW");
const englishPreviews = buildTemplates("en");
export function templatePreview(template: BoardTemplate, language: "zh-TW" | "en") {
  return language === "en" ? englishPreviews.find(item => item.id === template.id) ?? template : template;
}
