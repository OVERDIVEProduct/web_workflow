import { Handle, Position, type NodeProps } from "@xyflow/react";
import { createContext, useContext, type ReactNode } from "react";
import type { WorkflowNode } from "../types/workflow";
import { getNodeDefinition, getNodeDisplayLabel, getNodeTypeLabel, isDefaultNodeLabel } from "./registry";
import { t } from "../../preferences/translations";
import { usePreferences } from "../../preferences/preferences";

const stickyNoteName = "便條紙";

export type NodeExecutionState = { status: string; stale: boolean; count?: number };
export const NodeExecutionStates = createContext<ReadonlyMap<string, NodeExecutionState>>(new Map());

/** Shared visual shell for editor nodes and the read-only home animation. */
export function WorkflowNodeVisual({ kind, state, title, children }: {
  kind: string; state: string; title?: string; children?: ReactNode;
}) {
  const definition = getNodeDefinition(kind);
  const { language } = usePreferences();
  const isDefault = isDefaultNodeLabel(kind, title);
  const displayName = isDefault ? getNodeTypeLabel(kind, language)
    : getNodeDisplayLabel(kind, title ?? definition?.displayName, language);

  return (
    <div
      className="workflow-node"
      data-kind={kind}
      data-state={state}
      title={displayName}
    >
      {definition?.Icon ? (
        <definition.Icon size={50} aria-hidden="true" />
      ) : (
        <span
          className="workflow-node-icon"
          aria-hidden="true"
          style={{
            maskImage: `url(/images/editor/node-${definition?.icon ?? kind}.svg)`,
          }}
        />
      )}
      <div className="workflow-node-label">
        {kind === "stickyNote" ? stickyNoteName : displayName}
      </div>
      {children}
    </div>
  );
}

export default function WorkflowNodeCard({
  id,
  data,
  type,
  selected,
  isConnectable,
}: NodeProps<WorkflowNode>) {
  const { language } = usePreferences();
  const result = useContext(NodeExecutionStates).get(id);
  const definition = getNodeDefinition(type);
  const port = { isConnectable, isConnectableStart: isConnectable, isConnectableEnd: isConnectable };
  let state = "enable";
  if (result?.status === "running") state = "activate";
  if (result?.status === "success") state = "success";
  if (result?.stale || result?.status === "failed") state = "error";
  if (selected) state = "activate";
  return (
    <WorkflowNodeVisual kind={type ?? ''} state={state} title={data.label}>
      {(definition?.inputHandles.length ?? 0) > 0 && (
        <Handle {...port} type="target" position={Position.Left} />
      )}
      {!result?.stale && (result?.count ?? 0) > 1 && <div className="workflow-node-caption">{t(language, "executionRuns", { count: result?.count ?? 0 })}</div>}
      {result?.stale && <div className="workflow-node-caption">{t(language, "executionStale")}</div>}
      {definition?.outputHandles.length === 2 ? (
        <>
          {definition.outputHandles.map((handle, index) => (
            <Handle {...port}
              key={handle}
              type="source"
              id={handle}
              position={Position.Right}
              className={`${handle}-port`}
              style={{ top: index === 0 ? 37 : 82 }}
            />
          ))}
          <div className="if-port-label">{definition.outputHandles.map((handle) => handle === "true" ? t(language, "branchTrue") : handle === "false" ? t(language, "branchFalse") : handle).join(" / ")}</div>
        </>
      ) : (
        definition?.outputHandles.map((handle) => <Handle {...port} key={handle} type="source" id={handle} position={Position.Right} />)
      )}
    </WorkflowNodeVisual>
  );
}
