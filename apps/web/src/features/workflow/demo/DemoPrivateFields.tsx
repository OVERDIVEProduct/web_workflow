import { createContext, useContext, useState } from 'react';
import type { DemoRoom } from '../api/demoRooms';
import { usePreferences } from '../../preferences/preferences';
import { t } from '../../preferences/translations';
import { postDemo, type DemoInputs, type PrivateInput } from './demoExecution';
import './demoPrivateFields.css';

export const DemoInputContext = createContext<{
  inputs: DemoInputs; id: string; canRun: boolean; room?: DemoRoom;
} | null>(null);
export const useDemoInputs = () => useContext(DemoInputContext);

export function DemoPrivateFields({ kind, url }: { kind: 'http' | 'discord' | 'hook'; url?: string }) {
  const demo = useDemoInputs();
  const { language } = usePreferences();
  const [value, setValue] = useState<PrivateInput>(() => demo?.inputs.get(demo.id) ?? {});
  const [status, setStatus] = useState('');
  const [testing, setTesting] = useState(false);
  if (!demo) return null;
  const { inputs, id, room, canRun } = demo;
  function save(next: PrivateInput) {
    inputs.set(id, next);
    setValue(next);
    setStatus('');
  }
  async function test() {
    if (!value.url || !canRun || testing) return;
    setTesting(true);
    try {
      await postDemo('discord/test', { url: value.url, ...(room && { roomId: room.id, token: room.token }) });
      setStatus(t(language, 'demoPrivateOK'));
    } catch (error) { setStatus((error as Error).message); }
    finally { setTesting(false); }
  }
  if (kind === 'hook') return <div className="demo-private-field">
    <label>{t(language, 'demoHookBody')}
      <textarea className="nce-field-control" rows={4} placeholder='{"event":"hello"}' spellCheck={false}
        value={value.json ?? ''} onChange={event => save({ json: event.target.value })} />
    </label>
    <small>{t(language, 'demoHookBodyHint')}</small>
  </div>;
  const discord = kind === 'discord';
  const fixed = url?.startsWith('https://') && URL.canParse(url);
  const label = t(language, discord ? 'demoPrivateUrl' : 'demoPrivateKey');
  return <div className="demo-private-field">
    {!discord && <small>{t(language, 'demoPublicApiHint')}</small>}
    <label>{label}
      {!discord && <select value={value.header ?? 'Authorization'} aria-label={t(language, 'workflowHeaders')}
        onChange={e => save({ ...value, header: e.target.value as PrivateInput['header'] })}>
        <option>Authorization</option><option>X-API-Key</option>
      </select>}
      <input className="nce-field-control" type="password" autoComplete="off" spellCheck={false}
        aria-label={label} disabled={testing || (!discord && !fixed)}
        placeholder={discord ? 'https://discord.com/api/webhooks/…' : value.header === 'X-API-Key' ? 'X-API-Key' : 'Bearer …'}
        value={(discord ? value.url : value.apiKey) ?? ''}
        onChange={e => save(discord ? { url: e.target.value.trim() } :
          { header: value.header ?? 'Authorization', apiKey: e.target.value, boundUrl: url })} />
    </label>
    <small>{t(language, !discord && (!fixed || (value.apiKey && value.boundUrl !== url)) ? 'demoKey' : 'demoPrivateHint')}</small>
    {discord && <small>{t(language, 'demoDiscordLimit')}</small>}
    <div>
      {discord && <button type="button" disabled={!canRun || !value.url || testing} onClick={test}>{t(language, 'demoPrivateCheck')}</button>}
      <button type="button" disabled={testing || (!value.url && !value.apiKey)} onClick={() => save({})}>{t(language, 'demoPrivateClear')}</button>
    </div>
    {status && <p role="status">{status}</p>}
  </div>;
}
