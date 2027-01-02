import {useDemoConfirmation} from './useDemoConfirmation';
import {useEffect, useState} from 'react';
import {useNavigate} from 'react-router';
import {Check, Copy, FilePlus2, Files, Pencil, RotateCcw, Trash2, Upload} from 'lucide-react';
import {usePreferences} from '../../preferences/preferences';
import {t, type TranslationKey} from '../../preferences/translations';
import {canSaveDemo} from '../api/demoRooms';
import {BoardTransferError} from '../api/boardTransferFeedback';
import {readLocalDocument} from '../localBoardStore';
import {createStarterGraph} from '../nodes/workflowNodeFactory';
import type {DemoOperations} from '../components/DemoBoardActions';
import {useDemoControls} from './DemoContext';
import {DemoDialog, useDemoTask} from './DemoDialog';
import {
  allDrafts, allRooms, draftInfo, draftPath, forgetDraft, forgetRoom, newDraft, recoverRoom, rememberDraft,
  roleKey, roomPath, type DraftInfo,
} from './demoLibrary';

const sections = ['demoLocalBoards', 'demoHosted', 'demoJoined', 'demoExpired'] as const;
type Section = typeof sections[number];
type Edit = {key:'demoBlank'|'demoNewStarter'|'rename'|'uiCopy'; source?: DraftInfo; name:string};

export function DemoLibraryDialog({workflowId, ready, busy:running, canWrite, snapshot, leave, restore, onImport, onExport}: DemoOperations) {
  const {confirm, confirmation} = useDemoConfirmation();
  const {language} = usePreferences();
  const {room,open,rename} = useDemoControls();
  const navigate = useNavigate();
  const [section,select] = useState<Section>('demoLocalBoards');
  const [drafts,setDrafts] = useState<DraftInfo[]>();
  const [rooms,setRooms] = useState(allRooms);
  const [edit,setEdit] = useState<Edit>();
  const {failure,busy,perform} = useDemoTask();
  const allowed = canSaveDemo(room);
  const date = (timestamp:number) => timestamp ? new Date(timestamp).toLocaleString(language,{dateStyle:'short',timeStyle:'short'}) : '—';
  const filtered = rooms.filter(record=>{
    if (record.closed && !record.revoked) return section==='demoExpired';
    return section===(record.role==='owner' ? 'demoHosted' : 'demoJoined');
  });
  const locked = running || !ready;
  useEffect(()=>{
    let active = true;
    const load = async () => {const list = await allDrafts(); if(active){setDrafts(list);setRooms(allRooms());}};
    // StrictMode remounts effects before the first IndexedDB transaction resolves.
    // Start only for the live mount, so a stale read cannot hold the action lock.
    queueMicrotask(()=>{if (active) void perform(load);});
    const refresh = () => {void perform(load);};
    window.addEventListener('storage',refresh);
    return ()=>{active=false;window.removeEventListener('storage',refresh);};
  },[]);
  const switchTo = (path:string) => {
    void perform(async()=>{await leave(); navigate(path);});
  };
  function submit(action:Edit) {
    void perform(async()=>{
      const name = action.name.trim();
      if (!name) return;
      if (action.key==='rename' && action.source) {
        rememberDraft(action.source.id,name);
        if(action.source.id===workflowId) rename(name);
        setDrafts(await allDrafts());
        setEdit(undefined);
        return;
      }
      await leave();
      let graph;
      if (action.source) {
        graph = await readLocalDocument(action.source.id);
        if (!graph && action.source.id!=='demo') throw new BoardTransferError('transferNotFound');
      }
      const initial = graph ?? (action.key==='demoBlank' ? {nodes:[],edges:[]} : createStarterGraph());
      navigate(draftPath(await newDraft(name,initial)));
    });
  }
  function icon(label:TranslationKey, name:string, onClick:()=>void, image:React.ReactNode, disabled=false){
    const text = t(language,label);
    return <button type="button" className="icon-control" disabled={disabled} title={text} aria-label={text+' · '+name} onClick={onClick}>
      {image}
    </button>;
  }
  return <DemoDialog title={t(language,edit?.key ?? 'demoLibrary')} busy={busy} failure={failure}
    close={()=>open(null)}>
    {confirmation}
    {edit ? <form onSubmit={event=>{event.preventDefault();submit(edit);}}>
      <label>{t(language,'boardName')}
        <input autoFocus value={edit.name} maxLength={120} required onChange={event=>setEdit({...edit,name:event.target.value})}/>
      </label>
      <div className="demo-footer">
        <button type="button" className="demo-button" onClick={()=>setEdit(undefined)}>{t(language,'back')}</button>
        <button className="primary-button" type="submit" disabled={!edit.name.trim() || locked}>
          {t(language,busy?'processing':'save')}
        </button>
      </div>
    </form> : <>
      <nav aria-label={t(language,'demoLibrary')} className="demo-row demo-tabs">
        {sections.map(label=><button type="button" key={label} className="demo-button" aria-pressed={section===label}
          onClick={()=>{select(label);setRooms(allRooms());}}>{t(language,label)}</button>)}
      </nav>
      {section==='demoLocalBoards' ? <>
        <p>{t(language,'demoLocalNotice')}</p>
        <div className="demo-row">
          <button type="button" className="primary-button" disabled={locked}
            onClick={()=>setEdit({key:'demoBlank',name:t(language,'demoBlank')})}><FilePlus2 size={16}/>{t(language,'demoBlank')}</button>
          <button type="button" className="demo-button" disabled={locked}
            onClick={()=>setEdit({key:'demoNewStarter',name:t(language,'demoStarter')})}><Files size={16}/>{t(language,'demoNewStarter')}</button>
          {canWrite && <button type="button" className="demo-button" disabled={locked}
            onClick={()=>{open(null);onImport();}}><Upload size={16}/>{t(language,'import')}</button>}
        </div>
        <h3>{t(language,'demoRecent')}</h3>
        {!drafts && <p>{t(language,'landingLoading')}</p>}
        <ul className="demo-list">
          {drafts?.map(d=>{
            const current = d.id===workflowId;
            return <li key={d.id} data-current={current}>
              <button className="demo-entry" type="button" aria-current={current ? 'page' : undefined}
                onClick={()=>current ? open(null) : switchTo(draftPath(d.id))} disabled={locked&&!current}>
                <strong>{current&&<Check size={15}/>}{d.name}</strong>
                <small>{t(language,'demoSavedAt',{date:date(draftInfo(d.id).saved)})}</small>
              </button>
              {icon('rename',d.name,()=>setEdit({key:'rename',name:d.name,source:d}),<Pencil size={16}/>)}
              {icon('uiCopy',d.name,()=>setEdit({key:'uiCopy',name:t(language,'demoCopyName',{name:d.name}).slice(0,120),source:d}),<Copy size={16}/>,locked)}
              {d.id!=='demo' && icon('boardDelete',d.name,async()=>{
                if(!await confirm(t(language,'demoDeleteDraft',{name:d.name})))return;
                void perform(async()=>{
                  if(current) await leave();
                  await forgetDraft(d.id);
                  if(current) navigate('/demo',{replace:true});
                  else setDrafts(await allDrafts());
                });
              },<Trash2 size={16}/>,current&&locked)}
            </li>;
          })}
        </ul>
      </> : <>
        <p>{t(language,section==='demoExpired'?'demoExpiredNotice':'demoRoomsNotice')}</p>
        {!filtered.length && <p className="demo-note">{t(language,'demoNoRooms')}</p>}
        <ul className="demo-list">
          {filtered.map(entry=>{
            const current = room?.id===entry.id && room.role===entry.role;
            const status = entry.revoked ? t(language,'demoDenied') : entry.closed ? t(language,'roomExpired')
              : t(language,'roomExpiresAt',{date:date(entry.expiresAt)});
            const name = <><strong>{current&&<Check size={15}/>}{entry.name}</strong>
              <small>{t(language,roleKey(entry.role))} · {status}</small></>;
            return <li key={entry.id+entry.role} data-current={current}>
              {entry.closed ? <>
                <div className="demo-entry">{name}</div>
                {entry.copy && <button type="button" className="demo-button" disabled={locked}
                  onClick={()=>void perform(async()=>{await leave();navigate(draftPath(await recoverRoom(entry)));})}>
                  <RotateCcw size={15}/>{t(language,'demoRecoverShort')}
                </button>}
                {icon('remove',entry.name,async()=>{
                  if(await confirm(t(language,'demoForget',{name:entry.name}))) {
                    forgetRoom(entry);
                    setRooms(allRooms());
                  }
                },<Trash2 size={16}/>)}
              </> : <button className="demo-entry" type="button" onClick={()=>current?open('share'):switchTo(roomPath(entry.id,entry.role))}
                disabled={locked&&!current}>{name}</button>}
            </li>;
          })}
        </ul>
      </>}
      <div className="demo-row demo-secondary">
        {allowed && <button type="button" className="demo-button" disabled={locked} onClick={()=>open('copy')}>{t(language,'editorLocalCopy')}</button>}
        {allowed && <button type="button" className="demo-button" disabled={!ready} onClick={()=>{open(null);onExport();}}>{t(language,'export')}</button>}
        {workflowId==='demo' && <button type="button" className="demo-button" disabled={!canWrite||locked}
          onClick={async()=>{
            if (!await confirm(t(language,'demoResetBackup'))) return;
            void perform(async()=>{
              await newDraft(t(language,'demoBeforeReset'),await snapshot());
              restore();
              open(null);
            });
          }}>{t(language,'restoreDefaults')}</button>}
        {room && <button type="button" className="demo-button" onClick={()=>open('share')}>{t(language,'demoRoomSettings')}</button>}
      </div>
    </>}
  </DemoDialog>;
}
