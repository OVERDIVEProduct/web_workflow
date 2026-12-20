import { useEffect, useId, useRef, useState } from 'react';
import * as Y from 'yjs';
import { Position, type EdgeProps } from '@xyflow/react';
import ArrowEdge from '../../features/workflow/components/ArrowEdge';
import { Check } from 'lucide-react';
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
import './productFeatures.css';

const origin = { x: 0, y: 0 };
const settings = { ...defaultPreviewSettings, margins: 'normal' } as const;
const success = new Map(flowNodes.map(node => [node.id, { status: 'success', stale: false }]));
const author = { id: 'account:feature-you', name: '體驗者', avatar: memberAvatars[2] };
const designer = { id: 'account:feature-designer', name: '設計夥伴', avatar: memberAvatars[0] };
const planner = { id: 'account:feature-planner', name: '企劃夥伴', avatar: memberAvatars[1] };
const tabs = [
  { label: '留言討論', title: '討論留在問題旁，回覆更有脈絡', description: '在白板上留言、回覆，並將完成的討論標記為已解決。', points: ['留言定位在白板上', '追蹤未解決與已解決討論'] },
  { label: '執行結果', title: '每一步的結果，都能看清楚', description: '查看節點輸入、輸出與執行狀態，定位問題並重新驗證。', points: ['查看每個節點的輸入與輸出', '辨識執行狀態與問題所在'] },
  { label: '預覽展示', title: '切換預覽，讓成果更容易說明', description: '使用預覽與簡報模式，向團隊展示白板內容、流程與成果。', points: ['聚焦白板內容', '縮放與適應畫面'] },
];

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

function FeatureBoard({ workflow = false, presentation = false, proposal = false }: { workflow?: boolean; presentation?: boolean; proposal?: boolean }) {
  return <NodeExecutionStates.Provider value={success}>
    <div className="feature-board" aria-label={workflow ? '工作流節點示範' : '白板內容示範'}>
      <BoardPreviewCanvas nodes={proposal ? proposalNodes : workflow ? flowNodes : ideaNodes} edges={proposal ? proposalEdges : workflow ? flowEdges : ideaEdges} nodeTypes={nodeTypes} edgeTypes={proposal ? proposalEdgeTypes : edgeTypes} settings={settings} offset={origin} thumbnail={!presentation} />
    </div>
  </NodeExecutionStates.Provider>;
}

function CollaborationDemo() {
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

function CommentsDemo() {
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

function ExecutionDemo() {
  return <div className="feature-execution-demo">
    <ExecutionPanel run={demoRun} previousRuns={[]} error="" onClose={() => {}} onCancel={() => {}} active={false} staleNodeIds={new Set()} />
  </div>;
}

export default function ProductFeatures() {
  const [active, setActive] = useState(0);
  const id = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  return <section className="public-section product-features" id="features" aria-labelledby={`${id}-title`}>
    <h2 className="public-section-title" id={`${id}-title`}>產品特色</h2>
    <article className="public-feature feature-row">
      <FeatureBoard proposal />
      <div className="feature-copy"><h3>把想法放上白板，讓討論有方向</h3><p>用便利貼、文字、形狀與連線，將零散想法整理成清楚的計畫。</p></div>
    </article>
    <article className="public-feature public-feature-reverse feature-row">
      <div className="feature-row-visual"><FeatureBoard workflow /></div>
      <div className="feature-copy"><h3>串起工作步驟，讓流程動起來</h3><p>以節點組合工作流程，串接 HTTP 請求、資料整理與條件判斷。</p></div>
    </article>
    <article className="public-feature feature-row">
      <CollaborationDemo />
      <div className="feature-copy"><h3>團隊在同一張白板，一起推進</h3><p>邀請夥伴共同編輯白板，集中整理想法與調整內容。</p></div>
    </article>
    <div className="feature-tour">
      <div className="feature-tabs" role="tablist" aria-label="更多產品特色">
        {tabs.map((tab, index) => <button key={tab.label} type="button" role="tab" id={`${id}-tab-${index}`} aria-selected={index === active} aria-controls={`${id}-panel-${index}`} tabIndex={index === active ? 0 : -1} ref={element => { buttons.current[index] = element; }}
          onClick={() => setActive(index)} onKeyDown={event => {
            let next: number;
            if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
            else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
            else if (event.key === 'Home') next = 0;
            else if (event.key === 'End') next = tabs.length - 1;
            else return;
            event.preventDefault(); setActive(next); buttons.current[next]?.focus();
          }}>{tab.label}</button>)}
      </div>
      {tabs.map((tab, index) => <div key={tab.label} role="tabpanel" id={`${id}-panel-${index}`} aria-labelledby={`${id}-tab-${index}`} hidden={index !== active} tabIndex={0}>
        {index === active && <div className="feature-tour-content">
          <div className="feature-copy"><h3>{tab.title}</h3><p>{tab.description}</p><ul>{tab.points.map(point => <li key={point}><Check size={16} aria-hidden="true" />{point}</li>)}</ul></div>
          <div className="feature-tour-demo" role="img" aria-label={`${tab.label}功能示意，僅供展示`}>
            <div className="feature-tour-static" inert>
              {index === 0 ? <CommentsDemo /> : index === 1 ? <ExecutionDemo /> : <FeatureBoard presentation />}
            </div>
          </div>
        </div>}
      </div>)}
    </div>
  </section>;
}
