import BoardPreviewCanvas from './BoardPreviewCanvas';
import { nodeTypes, edgeTypes } from './graphRenderers';
import { defaultPreviewSettings } from './previewLayout';
import type { WorkflowDocument } from '../types/workflow';
import '../components/editorChrome.css';
import './boardPreview.css';

const origin = { x: 0, y: 0 };

export default function BoardThumbnailCanvas({ document, onReadyChange }: {
  document: WorkflowDocument;
  onReadyChange: (ready: boolean) => void;
}) {
  return <BoardPreviewCanvas nodes={document.nodes} edges={document.edges}
    nodeTypes={nodeTypes} edgeTypes={edgeTypes} settings={defaultPreviewSettings}
    offset={origin} thumbnail onReadyChange={onReadyChange} />;
}
