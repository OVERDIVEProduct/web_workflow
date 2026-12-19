import {useEffect,useState} from 'react';
import {ArrowLeft} from 'lucide-react';
import {Link,useNavigate,useParams,useSearchParams} from 'react-router';
import {ROUTES} from '../app/routes';
import {getDemoRoom,type DemoRoom} from '../features/workflow/api/demoRooms';
import WorkflowEditor from '../features/workflow/components/WorkflowEditor';
import {readLocalDocument,addLocalDocument} from '../features/workflow/localBoardStore';
import type {WorkflowDocument} from '../features/workflow/types/workflow';

export default function DemoBoardPage(){
  const {roomId,draftId}=useParams();
  const [search]=useSearchParams();
  const token=search.get('token')??'';
  // Changing routes or capabilities must discard the prior room and provider.
  return <DemoBoardContent key={JSON.stringify([roomId,draftId,token])} roomId={roomId} draftId={draftId} token={token}/>;
}

function DemoBoardContent({roomId,draftId,token}:{roomId?:string;draftId?:string;token:string}){
  const navigate=useNavigate();
  const [room,setRoom]=useState<DemoRoom>();
  const [error,setError]=useState('');
  const [backup,setBackup]=useState<WorkflowDocument>();
  const [draftReady,setDraftReady]=useState(false);
  const [header,setHeader]=useState<HTMLDivElement|null>(null);
  useEffect(()=>{
    if(draftId){
      if(!/^demo-draft-[0-9a-f-]{36}$/.test(draftId)){setError('本機範例白板網址無效。');return;}
      let live=true;
      void readLocalDocument(draftId).then(document=>{
        if(!live)return;
        if(document)setDraftReady(true);else setError('此瀏覽器沒有這份範例白板副本。');
      }).catch(()=>{if(live)setError('本機範例白板讀取失敗。');});
      return()=>{live=false;};
    }
    if(!roomId)return;
    let live=true;
    setRoom(undefined);setError('');setBackup(undefined);
    if(!/^[A-Za-z0-9_-]{43}$/.test(roomId)||!/^[A-Za-z0-9_-]{43}$/.test(token)){
      setError('分享網址或憑證無效。');return;
    }
    void getDemoRoom(roomId,token).then(value=>{if(live)setRoom(value);}).catch(cause=>{
      if(!live)return;
      setError(cause instanceof Error?cause.message:'範例房間無法連線。');
      void readLocalDocument(`demo-${roomId}`).then(value=>{if(live)setBackup(value);}).catch(()=>{});
    });
    return()=>{live=false;};
  },[roomId,token,draftId]);
  return <div className="demo-board-page">
    <header className="topbar demo-board-navigation" aria-label="範例白板導覽">
      <Link to={ROUTES.home} className="icon-control demo-home-link" aria-label="返回首頁" title="返回首頁"><ArrowLeft size={20}/></Link>
      <span className="topbar-title">範例白板</span>
      <span className="demo-board-badge">DEMO</span>
      <div ref={setHeader} className="demo-board-header workflow-header-actions" aria-label="白板功能" />
    </header>
    {error?<div role="alert" className="demo-room-error"><p>{error}</p><Link to={ROUTES.demo}>返回本機範例白板</Link>
      {backup&&<button type="button" onClick={async()=>{
        try{
          const id='demo-draft-'+crypto.randomUUID();
          await addLocalDocument({...backup,id});navigate(`/demo/drafts/${id}`);
        }catch(cause){setError(cause instanceof Error?cause.message:'本機備份恢復失敗。');}
      }}>從此瀏覽器的房間備份恢復</button>}</div>
      :(roomId&&!room)||(draftId&&!draftReady)?<p role="status">正在確認範例白板…</p>
      :<section className="workflow-page" aria-label="範例白板">
        <WorkflowEditor workflowId={room?`demo-${room.id}`:draftId??'demo'} demoMode demoRoom={room} demoHeader={header}/>
      </section>}
  </div>;
}
