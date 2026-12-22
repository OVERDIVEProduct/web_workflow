import { Component, type ReactNode } from 'react';
import BoardPreviewCanvas from './BoardPreviewCanvas';
import { nodeTypes, edgeTypes } from './graphRenderers';
import { defaultPreviewSettings } from './previewLayout';
import type { TransferGraph } from '../api/boardTransfer';
import './boardPreview.css';
import '@xyflow/react/dist/style.css';

class PreviewBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <p role="status">無法顯示預覽，仍可查看右側資訊。</p> : this.props.children;
  }
}

export default function ImportBoardPreview({ graph }: { graph: TransferGraph }) {
  if (!graph.nodes.some(node => !node.hidden)) return <p role="status">此白板沒有可預覽的內容。</p>;
  return <PreviewBoundary>
    <BoardPreviewCanvas nodes={graph.nodes} edges={graph.edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
      settings={defaultPreviewSettings} offset={{ x: 0, y: 0 }} thumbnail />
  </PreviewBoundary>;
}
