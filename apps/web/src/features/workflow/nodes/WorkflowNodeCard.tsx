import { Handle, Position, type NodeProps } from "@xyflow/react";
import { createContext, useContext } from "react";
import type { WorkflowNode } from "../types/workflow";

const names: Record<NonNullable<WorkflowNode["type"]>, string> = {
  manualTrigger: "Trigger",
  httpRequest: "HTTP Request",
  filter: "Filter",
  set: "Set Data",
  sort: "排序",
  limit: "限制",
  if: "條件判斷",
  output: "輸出",
  stickyNote: "便條紙",
};

export type NodeExecutionState = { status: string; stale: boolean; count?: number };
export const NodeExecutionStates = createContext<ReadonlyMap<string, NodeExecutionState>>(new Map());

export default function WorkflowNodeCard({
  id,
  data,
  type,
  selected,
}: NodeProps<WorkflowNode>) {
  const result = useContext(NodeExecutionStates).get(id);
  let state = "enable";
  if (result?.status === "running") state = "activate";
  if (result?.status === "success") state = "success";
  if (result?.stale || result?.status === "failed") state = "error";
  if (selected) state = "activate";
  return (
    <div className="workflow-node" data-kind={type} data-state={state} title={data.label}>
      {type !== "manualTrigger" && (
        <Handle type="target" position={Position.Left} />
      )}
      <span className="workflow-node-icon" aria-hidden="true" style={{ maskImage: `url(/images/editor/node-${type}.svg)` }} />
      <div className="workflow-node-label">{names[type] ?? "Node"}</div>
      {!result?.stale && (result?.count ?? 0) > 1 && <div className="workflow-node-caption">{result?.count} runs</div>}
      {result?.stale && <div className="workflow-node-caption">待重新測試</div>}
      {type === "if" ? (
        <>
          <Handle
            type="source"
            id="true"
            position={Position.Right}
            className="true-port"
            style={{ top: 37 }}
          />
          <Handle
            type="source"
            id="false"
            position={Position.Right}
            className="false-port"
            style={{ top: 82 }}
          />
          <div className="if-port-label">True / False</div>
        </>
      ) : (
        type !== "output" && (
          <Handle type="source" id="main" position={Position.Right} />
        )
      )}
    </div>
  );
}
