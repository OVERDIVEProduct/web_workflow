import { useEffect, useState } from 'react';
import * as Y from 'yjs';
import { Position, type EdgeProps } from '@xyflow/react';
import ArrowEdge from '../../features/workflow/components/ArrowEdge';
import BoardPreviewCanvas from '../../features/workflow/preview/BoardPreviewCanvas';
import { nodeTypes, edgeTypes } from '../../features/workflow/preview/graphRenderers';
import { defaultPreviewSettings } from '../../features/workflow/preview/previewLayout';
import { NodeExecutionStates } from '../../features/workflow/nodes/WorkflowNodeCard';
import CollaboratorCursor from '../../features/workflow/components/CollaboratorCursor';
import UserAvatar from '../ui/UserAvatar';
import { memberAvatars } from '../../features/profile/defaultAvatar';
import { CommentBubble, CommentDiscussion, useBoardComments } from '../../features/workflow/comments/BoardComments';
import { createComment, getCommentStore, replyToComment, type CommentStore } from '../../features/workflow/comments/commentStore';
import ExecutionPanel from '../../features/workflow/components/ExecutionPanel';
import { ideaNodes, ideaEdges, flowNodes, flowEdges, proposalNodes, proposalEdges, demoRun } from './featureDemoData';
import '@xyflow/react/dist/style.css';
import '../../features/workflow/preview/boardPreview.css';

const origin = { x: 0, y: 0 };
const settings = { ...defaultPreviewSettings, margins: 'normal' } as const;
const success = new Map(flowNodes.map(node => [node.id, { status: 'success', stale: false }]));
const author = { id: 'account:feature-you', name: '體驗者', avatar: memberAvatars[2] };
const designer = { id: 'account:feature-designer', name: '設計夥伴', avatar: memberAvatars[0] };
const planner = { id: 'account:feature-planner', name: '企劃夥伴', avatar: memberAvatars[1] };
// Read-only illustration: anchor at the visible outline, not the outer edge of
// the editor's larger invisible handle hit area. The actual ArrowEdge is reused.
function ProposalEdge(props: EdgeProps) {
  const source = proposalNodes.find(node => node.id === props.source)!;
  const target = proposalNodes.find(node => node.id === props.target)!;
  const down = props.sourceHandleId === 'out-bottom';
  const sourceInset = source.data.config?.kind === 'shape' ? .01 : 0;
  const targetInset = target.data.config?.kind === 'shape' ? .01 : 0;
  return <ArrowEdge {...props}
    sourceX={source.position.x + source.width! * (down ? .5 : 1 - sourceInset)}
    sourceY={source.position.y + source.height! * (down ? 1 - sourceInset : .5)}
    sourcePosition={down ? Position.Bottom : Position.Right}
    targetX={target.position.x + target.width! * (down ? .5 : targetInset)}
    targetY={target.position.y + target.height! * (down ? targetInset : .5)}
    targetPosition={down ? Position.Top : Position.Left} />;
}
const proposalEdgeTypes = { ...edgeTypes, overdrive: ProposalEdge };

export function FeatureBoard({ workflow = false, presentation = false, proposal = false }: { workflow?: boolean; presentation?: boolean; proposal?: boolean }) {
  return <NodeExecutionStates.Provider value={success}>
    <div className="feature-board" aria-label={workflow ? '工作流節點示範' : '白板內容示範'}>
      <BoardPreviewCanvas nodes={proposal ? proposalNodes : workflow ? flowNodes : ideaNodes} edges={proposal ? proposalEdges : workflow ? flowEdges : ideaEdges} nodeTypes={nodeTypes} edgeTypes={proposal ? proposalEdgeTypes : edgeTypes} settings={settings} offset={origin} thumbnail={!presentation} />
    </div>
  </NodeExecutionStates.Provider>;
}

export function CollaborationDemo() {
  return <div className="feature-collaboration">
    <div className="feature-people" aria-label="示範協作者">
      <UserAvatar kind="member" identity="feature-designer" fallbackSrc={memberAvatars[0]} width={28} height={28} alt="設計夥伴" />
      <UserAvatar kind="member" identity="feature-planner" fallbackSrc={memberAvatars[1]} width={28} height={28} alt="企劃夥伴" />
      <span>一起整理團隊提案</span>
    </div>
    <FeatureBoard />
    <div className="feature-cursor-one"><CollaboratorCursor x={0} y={0} name="設計夥伴" color="#6f83be" /></div>
    <div className="feature-cursor-two"><CollaboratorCursor x={0} y={0} name="企劃夥伴" color="#dc9090" /></div>
  </div>;
}

export function CommentsDemo() {
  const [store, setStore] = useState<CommentStore>();
  const threads = useBoardComments(store);
  useEffect(() => {
    const doc = new Y.Doc();
    const local = getCommentStore(doc);
    const id = createComment(local, designer, { x: 240, y: 120 }, '這個步驟先整理需求，再安排執行順序，可以嗎？');
    if (id) replyToComment(local, id, planner, '可以，這樣討論時會更清楚。');
    setStore(local);
    return () => doc.destroy();
  }, []);
  const thread = threads[0];
  return <div className="feature-comment-demo">
    <div className="feature-comment-context"><span className="board-comment-marker" aria-hidden="true"><CommentBubble author={designer} /></span><span>團隊提案 · 流程討論</span></div>
    {store && thread && <section className="board-comment-panel feature-comment-panel" aria-label="留言討論示範">
      <header className="feature-comment-heading"><strong>留言討論</strong><button type="button" className="team-secondary">標記為已解決</button></header>
      <CommentDiscussion thread={thread} unavailable={false} store={store} author={author} guard={() => {}} confirmDelete={() => {}} />
    </section>}
  </div>;
}

export function ExecutionDemo() {
  return <div className="feature-execution-demo">
    <ExecutionPanel demo run={demoRun} previousRuns={[]} error="" onClose={() => {}} onCancel={() => {}} active={false} staleNodeIds={new Set()} />
  </div>;
}

