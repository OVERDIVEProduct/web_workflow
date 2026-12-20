import { createRoot } from 'react-dom/client';
import SharedExecutionPanel from '../../src/features/workflow/components/SharedExecutionPanel';
createRoot(document.getElementById('root')!).render(<SharedExecutionPanel base="/api" boardId="board-a" runId="run-a" canCancel={new URLSearchParams(location.search).get('role') !== 'viewer'} onClose={() => {}} />);
