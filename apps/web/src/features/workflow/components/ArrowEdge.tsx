import { useId, type CSSProperties } from "react";
import { BaseEdge, EdgeText, getBezierPath, getSmoothStepPath, getStraightPath, type EdgeProps } from "@xyflow/react";
import { defaultArrowFontSize } from "../arrowLabelStyle";

export default function ArrowEdge(props: EdgeProps) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const fontSize = props.labelStyle?.fontSize ?? defaultArrowFontSize;
  const kind = props.data?.arrowPath ?? 0;
  const [path, labelX, labelY] = kind === 2 ? getStraightPath(props) : kind === 1 ? getBezierPath(props) : getSmoothStepPath(props);
  // Selection/focus must keep the configured color on both the line and markers.
  const { stroke, ...lineStyle } = props.style ?? {};
  const color = "var(--xy-edge-stroke, var(--xy-edge-stroke-default, #B1B1B7))";
  const colorStyle = { "--xy-edge-stroke": stroke, "--xy-edge-stroke-selected": color } as CSSProperties;
  function marker(side: "start" | "end") {
    const shape = props.data?.[side === "start" ? "arrowStart" : "arrowEnd"];
    if (typeof shape !== "number") return side === "start" ? props.markerStart : props.markerEnd;
    return shape ? `url(#${id}-${side})` : undefined;
  }
  return <>
    <defs>{(["start", "end"] as const).map(side => {
      const shape = props.data?.[side === "start" ? "arrowStart" : "arrowEnd"];
      if (typeof shape !== "number" || !shape) return null;
      return <marker key={side} id={`${id}-${side}`} viewBox="0 0 12 12" refX="11" refY="6" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto-start-reverse" overflow="visible">
        <g className="overdrive-edge-marker" style={colorStyle} stroke={color} strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" fill="white">
          {shape === 1 ? <path d="M5 2L11 6L5 10" fill="none" /> : shape === 2 ? <path d="M4 6L11 2V10Z" /> : shape === 3 ? <path d="M11 6L4 2V10Z" /> : shape === 4 ? <circle cx="7.5" cy="6" r="3.5" /> : <path d="M11 6L7 2L3 6L7 10Z" />}
        </g>
      </marker>;
    })}</defs>
    <BaseEdge id={props.id} path={path}
      markerStart={marker("start")} markerEnd={marker("end")} interactionWidth={props.interactionWidth} style={{ ...lineStyle, ...colorStyle }} />
    {/* EdgeText measures on label changes only; remeasure when its font size changes. */}
    <EdgeText key={String(fontSize)} x={labelX} y={labelY} label={props.label}
      labelStyle={{ ...props.labelStyle, fontSize }} labelShowBg={props.labelShowBg}
      labelBgStyle={props.labelBgStyle} labelBgPadding={props.labelBgPadding} labelBgBorderRadius={props.labelBgBorderRadius} />
  </>;
}
