import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter, Link} from 'react-router';
import {useDemoConfirmation} from '../../src/features/workflow/demo/useDemoConfirmation';
import {useLocalBoardPersistence} from '../../src/features/workflow/useLocalBoardPersistence';
import {useCollaborativeWorkflow, type Graph} from '../../src/features/workflow/collaboration/useCollaborativeWorkflow';
import '../../src/styles/global.css';

const initial: Graph = {nodes:[], edges:[]};
function Local() {
  const {confirm, confirmation} = useDemoConfirmation();
  const local = useLocalBoardPersistence(true, {id:'navigation-local', ...initial}, confirm);
  return <>{confirmation}<p data-status={local.status}>{local.status}</p></>;
}
function Collaborative() {
  const {confirm, confirmation} = useDemoConfirmation();
  const [graph, setGraph] = useState(initial);
  const board = useCollaborativeWorkflow('navigation-fixture', initial, confirm, setGraph);
  return <>{confirmation}<p data-ready={board.ready} data-dirty={board.durability.dirty}>{graph.nodes.length}</p>
    <button onClick={() => {
      const next = {nodes:[], edges:[], groups:[]};
      board.publish({...next, nodes:[{id:crypto.randomUUID(), type:'text', position:{x:0,y:0}, data:{label:'test'}}]}, graph);
    }}>Edit</button></>;
}
function Fixture() {
  const [clicks, setClicks] = useState(0);
  const [mounted, setMounted] = useState(true);
  return <BrowserRouter>
    {mounted && (new URLSearchParams(location.search).get('mode') === 'collab' ? <Collaborative/> : <Local/>)}
    <Link to="/navigation-destination" onClick={() => setClicks(value => value + 1)}>Leave</Link>
    <p data-clicks={clicks}>{clicks}</p>
    <button id="unmount" onClick={() => setMounted(false)}>Unmount</button>
  </BrowserRouter>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
