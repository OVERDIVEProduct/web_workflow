import { useId } from "react";
import { BaseEdge, getBezierPath, getSmoothStepPath, getStraightPath, type EdgeProps } from "@xyflow/react";

export default function ArrowEdge(props: EdgeProps) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const kind = props.data?.arrowPath ?? 0;
  const [path, labelX, labelY] = kind === 2 ? getStraightPath(props) : kind === 1 ? getBezierPath(props) : getSmoothStepPath(props);
  const color = String(props.style?.stroke ?? "#444445");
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
        <g stroke={color} strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" fill="white">
          {shape === 1 ? <path d="M5 2L11 6L5 10" fill="none" /> : shape === 2 ? <path d="M4 6L11 2V10Z" /> : shape === 3 ? <path d="M11 6L4 2V10Z" /> : shape === 4 ? <circle cx="7.5" cy="6" r="3.5" /> : <path d="M11 6L7 2L3 6L7 10Z" />}
        </g>
      </marker>;
    })}</defs>
    <BaseEdge id={props.id} path={path} labelX={labelX} labelY={labelY} label={props.label} labelStyle={props.labelStyle}
      labelShowBg={props.labelShowBg} labelBgStyle={props.labelBgStyle} labelBgPadding={props.labelBgPadding} labelBgBorderRadius={props.labelBgBorderRadius}
      markerStart={marker("start")} markerEnd={marker("end")} interactionWidth={props.interactionWidth} style={{stroke: "#444445", ...props.style}} />
  </>;
}
