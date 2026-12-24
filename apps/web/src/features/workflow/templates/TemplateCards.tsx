import { usePreferences } from "../../preferences/preferences";
import { t } from "../../preferences/translations";
import { useId } from "react";
import { Check, LockKeyhole } from 'lucide-react';
import { paidTemplate } from '../../../../../../packages/shared/src/templateAccess.js';
import { getBezierPath, getSmoothStepPath, getStraightPath, Position } from "@xyflow/react";
import { boardTemplates, templatePreview, templateLineColor, type BoardTemplate } from "./catalog";
import { templateEndpoint, templateShapeIndex } from "./instantiate";
import { shapes } from "../components/shapeOptions";
import { defaultArrowFontSize } from "../arrowLabelStyle";

const positions = { left: Position.Left, right: Position.Right, top: Position.Top, bottom: Position.Bottom };

export function TemplateThumbnail({ template, placement = false }: { template: BoardTemplate; placement?: boolean }) {
  const markerId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const viewBox = placement ? `0 0 ${template.width} ${template.height}`
    : `-16 -16 ${template.width + 32} ${template.height + 32}`;
  const objects = new Map(template.nodes.map(node => [node.id, node]));
  return (
    <svg className={placement ? "template-placement-art" : "template-thumbnail"} viewBox={viewBox} aria-hidden="true">
      <defs>
        <marker id={markerId} markerWidth="12" markerHeight="12" refX="11" refY="6" orient="auto" markerUnits="userSpaceOnUse" viewBox="0 0 12 12">
          <path d="M5 2L11 6L5 10" fill="none" stroke={templateLineColor} strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </marker>
      </defs>
      {template.edges.map(edge => {
        const source = templateEndpoint(objects.get(edge.source[0])!, edge.source[1]);
        const target = templateEndpoint(objects.get(edge.target[0])!, edge.target[1]);
        const points = { sourceX: source.x, sourceY: source.y, targetX: target.x, targetY: target.y,
          sourcePosition: positions[edge.source[1]], targetPosition: positions[edge.target[1]] };
        const getPath = edge.path === 0 ? getSmoothStepPath : edge.path === 1 ? getBezierPath : getStraightPath;
        const [path, x, y] = getPath(points);
        return <g key={`${edge.source[0]}-${edge.target[0]}`}>
          <path d={path} fill="none" stroke={templateLineColor} strokeWidth={2} markerEnd={edge.arrow ? `url(#${markerId})` : undefined} />
          {edge.label && <text x={x} y={y - 10} textAnchor="middle" fontSize={defaultArrowFontSize}>{edge.label}</text>}
        </g>;
      })}
      {template.nodes.map(node => {
        const lines = node.label.split("\n");
        const shape = node.shape !== "note" && node.shape !== "text" ? shapes[templateShapeIndex[node.shape]] : null;
        return <g key={node.id} transform={`translate(${node.x} ${node.y})`}>
          {shape ? <path d={shape[1]} fill={node.fill} transform={`scale(${node.width / 100} ${node.height / 100})`} />
            : <rect width={node.width} height={node.height} rx={6} fill={node.fill} />}
          <text x={node.width / 2} textAnchor="middle" dominantBaseline="central" fontSize={node.fontSize}
            fontFamily="Noto Sans TC, Microsoft JhengHei, sans-serif" fontWeight={400} fill="#444445">
            {lines.map((line, index) => <tspan key={index} x={node.width / 2}
              y={node.height / 2 + (index - (lines.length - 1) / 2) * node.fontSize * 1.5}>{line}</tspan>)}
          </text>
        </g>;
      })}
    </svg>
  );
}

export function TemplateCards({ disabled = false, selectedId, onSelect, columns = 2, unlocked, checking = false }: {
  disabled?: boolean;
  selectedId?: string;
  onSelect: (template: BoardTemplate) => void;
  columns?: 2 | 3;
  unlocked?: readonly string[];
  checking?: boolean;
}) {
  const { language } = usePreferences();
  return (
    <div className="template-cards" data-columns={columns} role="group" aria-label={t(language, "template")}>
      {boardTemplates.map(template => {
        const preview = templatePreview(template, language);
        return (
          <button className="template-card" key={template.id} type="button"
            disabled={disabled} title={disabled ? t(language, "editorReadOnlyTemplate") : undefined}
            aria-pressed={template.id === selectedId} onClick={event => {
              if (!disabled) { event.currentTarget.focus({ preventScroll: true }); onSelect(template); }
            }}>
            <TemplateThumbnail template={preview} />
            <span>{preview.name}</span>
            {unlocked && paidTemplate(template.id) && <small className="template-card-access">
              {unlocked.includes(template.id) ? <Check size={13} /> : <LockKeyhole size={13} />}
              {checking ? t(language, "editorCheckingAccess") : unlocked.includes(template.id) ? t(language, "editorUnlocked") : t(language, "paidUnlock")}
            </small>}
          </button>
        );
      })}
    </div>
  );
}
