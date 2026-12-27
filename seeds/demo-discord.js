import { discordTemplates } from '../packages/shared/src/discordTemplates.js';

// A real Discord node requires an account connection even when disconnected.
// Keep the board runnable before setup and teach the exact parallel route.
const sources = {
  live: '「整理站點資訊」',
  commute: '「整理站點資訊」',
  highOrder: '「人工審核」',
  stock: '「缺貨優先」',
  signup: '「已滿 18 歲？」的 True 出口',
  incident: '「僅限重大異常」',
};

export function discordHint(key, x, y, width) {
  if (!Object.hasOwn(sources, key)) return;
  const label = `Discord 通知　｜　由${sources[key]}另接 Discord，保留原輸出\n選擇測試頻道連線與「${discordTemplates[key].title}」範本，預覽後再傳送。`;
  return {
    id: 'discord-hint', type: 'stickyNote', position: { x, y }, width, height: 88,
    data: { label, config: { kind: 'shape', shapeIndex: 2, backgroundColor: '#EAEAFF',
      color: '#3B437D', borderWidth: 0, textAlign: 'center', fontSize: 18 } },
  };
}
