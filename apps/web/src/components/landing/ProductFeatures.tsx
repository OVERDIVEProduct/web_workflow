import { lazy, useId, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import DeferredFeatureVisual from './DeferredFeatureVisual';
import './productFeatures.css';

const FeatureBoard = lazy(() => import('./ProductFeatureDemos').then(module => ({ default: module.FeatureBoard })));
const CollaborationDemo = lazy(() => import('./ProductFeatureDemos').then(module => ({ default: module.CollaborationDemo })));
const CommentsDemo = lazy(() => import('./ProductFeatureDemos').then(module => ({ default: module.CommentsDemo })));
const ExecutionDemo = lazy(() => import('./ProductFeatureDemos').then(module => ({ default: module.ExecutionDemo })));

const tabs = [
  { label: '留言討論', title: '討論留在問題旁，回覆更有脈絡', description: '在白板上留言、回覆，並將完成的討論標記為已解決。', points: ['留言定位在白板上', '追蹤未解決與已解決討論'] },
  { label: '執行結果', title: '每一步的結果，都能看清楚', description: '查看節點輸入、輸出與執行狀態，定位問題並重新驗證。', points: ['查看每個節點的輸入與輸出', '辨識執行狀態與問題所在'] },
  { label: '預覽展示', title: '切換預覽，讓成果更容易說明', description: '使用預覽與簡報模式，向團隊展示白板內容、流程與成果。', points: ['聚焦白板內容', '縮放與適應畫面'] },
];

export default function ProductFeatures() {
  const [active, setActive] = useState(0);
  const id = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  return <section className="public-section product-features" id="features" aria-labelledby={`${id}-title`}>
    <h2 className="public-section-title" id={`${id}-title`}>產品特色</h2>
    <article className="public-feature feature-row">
      <DeferredFeatureVisual><FeatureBoard proposal /></DeferredFeatureVisual>
      <div className="feature-copy"><h3>把想法放上白板，讓討論有方向</h3><p>用便利貼、文字、形狀與連線，將零散想法整理成清楚的計畫。</p></div>
    </article>
    <article className="public-feature public-feature-reverse feature-row">
      <div className="feature-row-visual"><DeferredFeatureVisual><FeatureBoard workflow /></DeferredFeatureVisual></div>
      <div className="feature-copy"><h3>串起工作步驟，讓流程動起來</h3><p>以節點組合工作流程，串接 HTTP 請求、資料整理與條件判斷。</p></div>
    </article>
    <article className="public-feature feature-row">
      <DeferredFeatureVisual collaboration><CollaborationDemo /></DeferredFeatureVisual>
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
              <DeferredFeatureVisual tour>{index === 0 ? <CommentsDemo /> : index === 1 ? <ExecutionDemo /> : <FeatureBoard presentation />}</DeferredFeatureVisual>
            </div>
          </div>
        </div>}
      </div>)}
    </div>
  </section>;
}
