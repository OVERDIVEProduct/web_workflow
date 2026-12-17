import type { EdgeProps, NodeTypes } from '@xyflow/react';
import ArrowEdge from '../components/ArrowEdge';
import StickyNoteNode from '../nodes/StickyNoteNode';
import WorkflowNodeCard from '../nodes/WorkflowNodeCard';
import { executableNodeKinds } from '../nodes/registry';

function WorkflowArrowEdge(props: EdgeProps) {
  const routing = props.data?.flowRouting as { offset?: unknown; stepPosition?: unknown } | undefined;
  if (typeof routing?.offset === 'number' && typeof routing.stepPosition === 'number') {
    return <ArrowEdge {...props} {...{ offset: routing.offset, stepPosition: routing.stepPosition }} />;
  }
  return <ArrowEdge {...props} />;
}

export const edgeTypes = { overdrive: WorkflowArrowEdge };
export const nodeTypes: NodeTypes = {
  ...Object.fromEntries(executableNodeKinds.map(kind => [kind, WorkflowNodeCard])) as NodeTypes,
  stickyNote: StickyNoteNode,
};
