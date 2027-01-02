import {useDemoConfirmation} from './useDemoConfirmation';
import {useEffect, useState} from 'react';
import {useNavigate} from 'react-router';
import {Clipboard, LogOut, RefreshCw} from 'lucide-react';
import {usePreferences} from '../../preferences/preferences';
import {t, type TranslationKey} from '../../preferences/translations';
import {exportBoardJson,parseBoardJson} from '../api/boardTransfer';
import {canSaveDemo,createDemoRoom,demoRoomUrl,type DemoPermissions,type DemoRoom} from '../api/demoRooms';
import {readLocalDocument} from '../localBoardStore';
import type {DemoOperations} from '../components/DemoBoardActions';
import {useDemoControls} from './DemoContext';
import {DemoDialog,useDemoTask} from './DemoDialog';
import {draftPath,rememberOwner,roleKey,roomAccess,roomPath} from './demoLibrary';

const permissions: [keyof DemoPermissions, TranslationKey][] = [
  ['sharingEnabled','demoAllowJoin'],
  ['allowEditorRun','demoAllowRun'],
  ['allowEditorShare','demoAllowShare'],
  ['allowEditorCopy','demoAllowCopy'],
  ['allowViewerComments','demoAllowComments'],
  ['allowViewerResults','demoAllowResults'],
];

function InviteRole(){
  const {language} = usePreferences();
  const {shareRole,setShareRole} = useDemoControls();
  return <div className="demo-row" role="group" aria-label={t(language,'demoLinkRole')}>
    {(['viewer','editor'] as const).map(role=><button key={role} type="button" className="demo-button"
      aria-pressed={shareRole===role} onClick={()=>setShareRole(role)}>{t(language,role==='editor'?'demoEditorLink':'demoViewerLink')}</button>)}
  </div>;
}

export function DemoShareDialog(props: DemoOperations) {
  const {room} = useDemoControls();
  return room ? <RoomSettings {...props} room={room}/> : <StartRoom {...props}/>;
}

function StartRoom({workflowId,snapshot,ready,busy:running}:DemoOperations) {
  const {language} = usePreferences();
  const {name,open,shareRole} = useDemoControls();
  const navigate = useNavigate();
  const [title,setTitle] = useState(name.slice(0,60));
  const [nickname,setNickname] = useState(()=>t(language,'demoGuest',{id:crypto.randomUUID().slice(0,4)}));
  const {busy,failure,perform} = useDemoTask();
  return <DemoDialog busy={busy} failure={failure} title={t(language,'share')} close={()=>open(null)}>
    <form onSubmit={event=>{
      event.preventDefault();
      void perform(async()=>{
        const source = await snapshot();
        const graph = parseBoardJson(JSON.stringify(exportBoardJson({
          graph:source,boardName:title.trim(),includePinnedData:false,
        }))).graph;
        const created = await createDemoRoom(graph,title.trim(),nickname.trim());
        rememberOwner(created,workflowId);
        navigate(roomPath(created.id,'owner'),{state:{newRoom:true,shareRole}});
      });
    }}>
      <p className="demo-note">{t(language,'demoCreateInfo')}</p>
      <label>{t(language,'demoRoomName')}<input value={title} maxLength={60} required onChange={event=>setTitle(event.target.value)}/></label>
      <label>{t(language,'displayName')}<input value={nickname} maxLength={24} required onChange={event=>setNickname(event.target.value)}/></label>
      <InviteRole/>
      <p>{t(language,'demoPrivacy')}</p>
      <div className="demo-footer">
        <button type="button" className="demo-button" onClick={()=>open(null)}>{t(language,'cancel')}</button>
        <button type="submit" className="primary-button" disabled={!title.trim() || !nickname.trim() || !ready || running}>
          {t(language,busy?'processing':'editorCreateRoom')}
        </button>
      </div>
    </form>
  </DemoDialog>;
}

function RoomSettings({room,leave,ready,busy:running}:DemoOperations & {room:DemoRoom}){
  const {confirm, confirmation} = useDemoConfirmation();
  const {language} = usePreferences();
  const {open,manage,shareRole} = useDemoControls();
  const navigate = useNavigate();
  const {busy,failure,perform} = useDemoTask();
  const [nickname,setNickname] = useState(room.nickname);
  const [title,setTitle] = useState(room.name);
  const [copied,setCopied] = useState('');
  const [manual,setManual] = useState('');
  const owner = room.role==='owner';
  const token = shareRole==='editor' ? room.editorToken : room.viewerToken;
  const link = token && demoRoomUrl(room.id,token);
  const {sharingEnabled} = room.permissions;
  useEffect(()=>{void manage({action:'state'});},[manage]);
  return <DemoDialog busy={busy} failure={failure} title={room.name} close={()=>open(null)}>
    {confirmation}
    <p className="demo-room-line">
      <b>{t(language,roleKey(room.role))}</b>
      {' · '}{t(language,'roomExpiresAt',{date:new Date(room.expiresAt).toLocaleString(language)})}
    </p>
    {sharingEnabled && link ? <>
      <InviteRole/>
      <p>{t(language,shareRole==='editor'?'demoEditorsCan':'demoViewersCan')}</p>
      <div className="demo-row">
        <button type="button" className="primary-button" onClick={()=>void perform(async()=>{
          const current = await manage({action:'state'});
          const allowed = shareRole==='editor' ? current?.editorToken : current?.viewerToken;
          if (!allowed) return;
          const share = demoRoomUrl(room.id,allowed);
          try {
            await navigator.clipboard.writeText(share);
            setCopied(share);
            setManual('');
          } catch { setManual(share); }
        })}><Clipboard size={16}/>{t(language,shareRole==='editor'?'demoCopyEditor':'copyViewerUrl')}</button>
        {owner && <button type="button" className="demo-button" onClick={async()=>{
          if(await confirm(t(language,'demoRotateConfirm')))
            void perform(async()=>{await manage({action:'rotate',role:shareRole});});
        }}><RefreshCw size={15}/>{t(language,'demoRotate')}</button>}
      </div>
      {copied===link && <p role="status">{t(language,'collaborationLinkCopied')}</p>}
      {manual===link && <label>{t(language,'copyLinkToInviteCollaborators')}
        <input readOnly value={link} onFocus={event=>event.target.select()}/>
      </label>}
    </> : <p className="demo-note">{t(language,sharingEnabled?'demoNoInvite':'demoSharingStopped')}</p>}
    <div className="demo-details">
      {owner && <form className="demo-inline" onSubmit={event=>{
        event.preventDefault();
        void perform(async()=>{await manage({action:'rename',name:title.trim()});});
      }}>
        <label>{t(language,'demoRoomName')}<input value={title} required maxLength={60} onChange={event=>setTitle(event.target.value)}/></label>
        <button className="demo-button" type="submit" disabled={!title.trim()||title.trim()===room.name}>{t(language,'rename')}</button>
      </form>}
      <form className="demo-inline" onSubmit={event=>{
        event.preventDefault();
        void perform(async()=>{await manage({action:'nickname',nickname:nickname.trim()});});
      }}>
        <label>{t(language,'displayName')}<input value={nickname} required maxLength={24} onChange={event=>setNickname(event.target.value)}/></label>
        <button className="demo-button" disabled={!nickname.trim()||nickname.trim()===room.nickname} type="submit">{t(language,'save')}</button>
      </form>
    </div>
    {owner && <details className="demo-settings">
      <summary>{t(language,'demoPermissions')}</summary>
      {permissions.map(([key,label])=><label key={key} className="demo-check">
        <input type="checkbox" checked={room.permissions[key]} onChange={async event=>{
          const flag = event.target.checked;
          if (key==='sharingEnabled' && !flag && !await confirm(t(language,'demoPauseConfirm'))) return;
          void perform(async()=>{await manage({action:'permissions',permissions:{[key]:flag}});});
        }}/>{t(language,label)}
      </label>)}
      <p>{t(language,'demoPermissionNote')}</p>
    </details>}
    <details className="demo-settings">
      <summary>{t(language,'demoPeople',{count:room.participants.filter(person=>person.online).length})}</summary>
      <ul className="demo-list">
        {room.participants.map(person=><li key={person.id}>
          <div className="demo-entry">
            <strong>{person.nickname} {person.id===room.participantId&&t(language,'you')}</strong>
            <small>{t(language,roleKey(person.role))} · {t(language,person.online?'demoOnline':'demoOffline')}</small>
          </div>
          {owner && person.role!=='owner' && <button type="button" className="demo-button" onClick={async()=>{
            if(await confirm(t(language,'demoRemoveConfirm',{name:person.nickname})))
              void perform(async()=>{await manage({action:'remove',participantId:person.id});});
          }}>{t(language,'remove')}</button>}
        </li>)}
      </ul>
    </details>
    <div className="demo-footer">
      {owner && <button type="button" className="demo-button demo-danger" disabled={!ready||running} onClick={async()=>{
        if(await confirm(t(language,'demoCloseConfirm'))) void perform(async()=>{
          await leave();
          await manage({action:'close'});
        });
      }}>{t(language,'demoCloseRoom')}</button>}
      <button type="button" className="demo-button" disabled={!ready||running} onClick={()=>void perform(async()=>{
        await leave();
        const source = roomAccess(room.id,room.role)?.source;
        navigate(draftPath(source && source !== 'demo' && await readLocalDocument(source) ? source : 'demo'));
      })}><LogOut size={15}/>{t(language,'demoLeave')}</button>
      {canSaveDemo(room) && <button type="button" className="demo-button" disabled={!ready||running}
        onClick={()=>open('copy')}>{t(language,'editorLocalCopy')}</button>}
    </div>
  </DemoDialog>;
}
