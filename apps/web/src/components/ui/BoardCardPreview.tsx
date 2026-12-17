import { Component, Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Board } from '../../features/workflow/boardState';
import type { WorkflowDocument } from '../../features/workflow/types/workflow';
import { loadThumbnailDocument } from '../../features/workflow/preview/thumbnailDocument';
import { accountChanged } from '../../features/profile/api/registrationApi';
import { boardSessionChanged } from '../../features/workflow/api/anonymousSession';

const ThumbnailCanvas = lazy(() => import('../../features/workflow/preview/BoardThumbnailCanvas'));

class PreviewBoundary extends Component<{ children: ReactNode; onFailure: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onFailure(); }
  render() { return this.state.failed ? null : this.props.children; }
}

function SavedPreview({ board, list }: { board: Board; list: boolean }) {
  const container = useRef<HTMLDivElement>(null);
  const [nearby, setNearby] = useState(false);
  const [graph, setGraph] = useState<WorkflowDocument | null>(null);
  const [ready, setReady] = useState(false);
  const [identity, setIdentity] = useState(0);

  useEffect(() => {
    const reset = () => { setGraph(null); setReady(false); setIdentity(value => value + 1); };
    window.addEventListener(accountChanged, reset);
    window.addEventListener(boardSessionChanged, reset);
    return () => {
      window.removeEventListener(accountChanged, reset);
      window.removeEventListener(boardSessionChanged, reset);
    };
  }, []);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    if (typeof IntersectionObserver === 'undefined') { setNearby(true); return; }
    const observer = new IntersectionObserver(entries => {
      setNearby(entries.some(entry => entry.isIntersecting));
    }, { rootMargin: '200px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!nearby || board.storage === 'demo') { setGraph(null); setReady(false); return; }
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
    setGraph(null);
    setReady(false);
    void loadThumbnailDocument(board, signal).then(document => {
      if (!signal.aborted && document?.nodes.some(node => !node.hidden)) setGraph(document);
    }).catch(() => { /* Empty, denied, offline and invalid boards keep the default illustration. */ });
    return () => controller.abort();
  }, [nearby, board.id, board.storage, identity]);

  return <div className="board-preview" ref={container} aria-hidden="true">
    {!ready && <img src="/images/navigation/board-preview.svg" width={list ? 60 : 112} height={list ? 39 : 72} alt="" />}
    {graph && <div className="board-card-content-preview" data-ready={ready} inert>
      <PreviewBoundary onFailure={() => { setReady(false); setGraph(null); }}>
        <Suspense fallback={null}><ThumbnailCanvas document={graph} onReadyChange={setReady} /></Suspense>
      </PreviewBoundary>
    </div>}
  </div>;
}

export default function BoardCardPreview({ board, list }: { board: Board; list: boolean }) {
  // A confirmed saved revision must never keep a previous image, including after clearing a board.
  return <SavedPreview key={`${board.id}:${board.updatedAt ?? board.createdAt}`} board={board} list={list} />;
}
