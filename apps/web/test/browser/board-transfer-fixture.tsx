import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import BoardTransferDialog from '../../src/features/workflow/components/BoardTransferDialog';
import { exportBoardJson, type ParsedBoardImport } from '../../src/features/workflow/api/boardTransfer';
import { importBoardJsonToServer, exportBoardJsonFromServer } from '../../src/features/workflow/api/workflowApi';
import { updatePreferences } from '../../src/features/preferences/preferences';
import '../../src/styles/global.css';
import '../../src/features/workflow/components/editorChrome.css';

updatePreferences({language:'en'});
const graph={nodes:[],edges:[],groups:[]};
function Fixture(){
  const [mode,setMode]=useState<'import'|'export'>();
  const [server,setServer]=useState(false);
  const [allowed,setAllowed]=useState(true);
  const [count,setCount]=useState(0);
  const [fail,setFail]=useState(false);
  const submitting=useRef(false);
  const mayImport=useRef(true);
  mayImport.current=allowed;
  async function onImport(data:ParsedBoardImport){
    if(server) await importBoardJsonToServer(undefined,exportBoardJson({boardName:data.board.name,graph:data.graph,includePinnedData:true}));
    else if(fail)throw new Error('DOMException: private browser storage details');
    setCount(c=>c+1);
  }
  return <>
    <button onClick={()=>setMode('import')}>Open import</button>
    <button onClick={()=>setMode('export')}>Open export</button>
    <button onClick={()=>updatePreferences({language:'en'})}>English</button>
    <button onClick={()=>updatePreferences({language:'zh-TW'})}>Chinese</button>
    <label><input type="checkbox" checked={server} onChange={e=>setServer(e.target.checked)} />Server mode</label>
    <label><input type="checkbox" checked={fail} onChange={e=>setFail(e.target.checked)} />Fail local storage</label>
    <label><input type="checkbox" checked={allowed} onChange={e=>setAllowed(e.target.checked)} />Allow import</label>
    <output id="created">{count}</output>
    {mode&&<BoardTransferDialog key={mode} mode={mode} boardName="Transfer test" graph={graph}
      mayImport={()=>mayImport.current} submitting={submitting} onClose={()=>setMode(undefined)}
      onImport={onImport} serverImportAvailable={server} serverExportAvailable={server}
      onExport={server?()=>exportBoardJsonFromServer('board-transfer-test',false):undefined} />}
  </>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
