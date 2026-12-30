import { createRoot } from 'react-dom/client';
import BoardPreviewCanvas from '../../src/features/workflow/preview/BoardPreviewCanvas';
import { nodeTypes, edgeTypes } from '../../src/features/workflow/preview/graphRenderers';
import { createStarterGraph } from '../../src/features/workflow/nodes/workflowNodeFactory';
import '../../src/styles/global.css';
import '../../src/features/workflow/components/editorChrome.css';
import '../../src/features/workflow/preview/boardPreview.css';
import '@xyflow/react/dist/style.css';

const graph = createStarterGraph();
createRoot(document.getElementById('root')!).render(<>
  <style>{`html,body,#root{margin:0;width:1200px;height:630px;overflow:hidden;background:#fff}
    .board-preview-stage{width:1200px;height:630px;padding:48px;box-sizing:border-box}
    .react-flow__attribution{display:none}`}</style>
  <BoardPreviewCanvas {...graph} nodeTypes={nodeTypes} edgeTypes={edgeTypes} thumbnail
    settings={{ pageSize: { preset: 'custom', width: 1200, height: 630 }, orientation: 'landscape', margins: 'normal', scale: { mode: 'fit' }, showGrid: false }}
    offset={{ x: 0, y: 0 }} onReadyChange={ready => { document.documentElement.dataset.previewReady = String(ready); }} />
</>);
