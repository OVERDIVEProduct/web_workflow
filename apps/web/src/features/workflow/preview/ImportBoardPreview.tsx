import { Component, type ReactNode } from 'react';
import BoardPreviewCanvas from './BoardPreviewCanvas';
import { nodeTypes, edgeTypes } from './graphRenderers';
import { defaultPreviewSettings } from './previewLayout';
import { usePreferences } from '../../preferences/preferences';
import { t } from '../../preferences/translations';
import type { TransferGraph } from '../api/boardTransfer';
import './boardPreview.css';
import '@xyflow/react/dist/style.css';

class PreviewBoundary extends Component<{ children: ReactNode; failure: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <p role="status">{this.props.failure}</p> : this.props.children;
  }
}

export default function ImportBoardPreview({ graph }: { graph: TransferGraph }) {
  const { language } = usePreferences();
  if (!graph.nodes.some(node => !node.hidden)) return <p role="status">{t(language, 'transferPreviewEmpty')}</p>;
  return <PreviewBoundary failure={t(language, 'transferPreviewFailed')}>
    <BoardPreviewCanvas nodes={graph.nodes} edges={graph.edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
      settings={defaultPreviewSettings} offset={{ x: 0, y: 0 }} thumbnail />
  </PreviewBoundary>;
}
