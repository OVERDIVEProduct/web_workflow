import { createRoot } from 'react-dom/client';
import { useBoardRunSummaries } from '../../src/features/workflow/api/useBoardRunSummaries';

function Fixture() {
  const runs = useBoardRunSummaries('/api', 'board-a', true, true);
  return <output id="runs">{JSON.stringify(runs)}</output>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
