import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { initialYjsSnapshot } from '../apps/api/src/boardModules/boardPersistenceService.js';
import { validateCommentUpdate } from '../apps/api/src/boardModules/commentAccess.js';
import { projectComments } from '../apps/api/src/boardModules/commentProjection.js';
import { projectYjsGraph } from '../packages/shared/src/yjsDurability.js';
import {
  createComment, getCommentStore, replyToComment, resolveComment,
} from '../apps/web/src/features/workflow/comments/commentStore.ts';

// Attach each conversation to the top right of an editable note.
function thread(index, question, reply, resolved = false) {
  return { note: 'idea-' + index, question, reply, resolved };
}
const home = [
  thread(0, '首頁要先選站名，還是先找目的地？', '先找目的地。第一次來的人可能不知道附近的站名。'),
  thread(1, '只剩一個空位時，怎麼提醒騎車的人？', '在數字旁加上「即將滿站」，也列出下一個可還車的站。'),
  thread(2, '沒有空位的站點還要推薦嗎？', '已改成有空位才推薦，滿站時直接列出附近的替代站點。', true),
];
export const discussions = {
  live: [thread(1, '其他區有更多車，也要放進前五名嗎？', '先限定大安區，再比較可借的車輛數。每次執行都會更新排行。')],
  commute: [thread(0, '出門前要先打開電腦嗎？', '不用。只要後端服務仍在執行，啟用的排程就會依預定時間查詢。')],
  home, // Original three-board fixture.
  discussion: home,
  offline: [thread(2, '沒有網路時，怎麼確認排序是對的？', '用固定的八筆資料試跑。前五站應該依序有 24、19、15、11、7 輛車。')],
  research: [thread(0, '步行距離要從哪裡開始算？', '從捷運出口開始，等紅燈的時間也要算進去。')],
  journey: [thread(2, '滿站時會卡在哪一步？', '現在要重新搜尋，建議直接列出有空位的鄰站。')],
  highOrder: [
    thread(0, '同一款筆電買兩台，怎麼算門檻？', '看整筆訂單總額，兩台合計 89,800 元，算一次高額訂單。', true),
    thread(2, '一般訂單也需要通知值班人員嗎？', '只提醒高額訂單。一般訂單在輸出節點就能看到。'),
  ],
  batch: [thread(1, '剛好三萬元要分到哪邊？', '等於門檻也算高額，方便交由人工複查。', true)],
  stock: [
    thread(1, '庫存還有十件也列入嗎？', '這次只列不足十件的商品。', true),
    thread(2, '試跑完還會一直收到補貨提醒嗎？', '手動試跑只會執行一次。若另外啟用了排程，記得在展示後停用。'),
  ],
  sales: [thread(1, '為什麼不照營收排序？', '這次要找出最多人買的商品，營收另外看。')],
  planning: [thread(1, '搜尋列下面第一排放什麼？', '放品牌和價格篩選，方便有預算限制的同學。')],
  checkout: [thread(1, '超商取貨也要輸入地址嗎？', '改成選擇取貨門市即可。', true)],
  eventMap: [
    thread(1, '講者休息室可以同時當備用教室嗎？', '場地太小，改留右側的多功能教室。'),
    thread(2, '現場臨時報名也走同一個入口嗎？', '入口右邊加一張諮詢桌，避免擋住報到隊伍。'),
  ],
  signup: [thread(1, '未完成報名的人在哪裡？', '在篩選節點能看到，兩份輸出只列已確認的報名。')],
  registrationStats: [thread(2, '選出高峰日後還要做什麼？', '比對當天送出的宣傳信，檢查哪一種內容最受歡迎。')],
  timeline: [thread(0, '幾點要到場布置？', '八點半集合，先試麥克風和投影。')],
  marketing: [thread(1, '報名成功的人還要再看到招募廣告嗎？', '改寄交通資訊和行前提醒，取消招募信。')],
  assets: [thread(0, '短片要讓人看到什麼？', '先在左邊貼上便條，右邊同步出現時再切到全畫面。')],
  architecture: [
    thread(0, '兩個畫面如何同步便條紙？', '白板透過 WebSocket 交換 Yjs 更新，工作流程進度走另一條通道。'),
    thread(2, '重開服務後還找得到哪些資料？', 'MySQL 留著白板內容和排程。完整執行結果是暫存，重啟後可能消失。'),
  ],
  login: [thread(2, '示範忘記密碼時用哪個帳號？', '用另外的測試帳號示範，保留台上兩個視窗的登入狀態。')],
  progress: [thread(1, '兩個視窗要怎麼分工？', '我加便條紙，請你在另一個視窗回覆留言。')],
  incident: [thread(1, '一般提醒也會進值班頻道嗎？', '只篩選嚴重事件，一般提醒可以在篩選節點查看。')],
  presentation: [thread(1, '如果現場連不上站點資料呢？', '切到 YouBike 離線備援，先說明使用八筆模擬資料。')],
  testReport: [thread(2, '這五項能代表真實效能嗎？', '這裡使用模擬資料練習整理報表，正式數字要看實際測試報告。')],
};

// Use the editor's comment format and the server's author validation. Both
// the SQL projection and Yjs snapshot must describe the very same messages.
export function demoSnapshot(boardId, graph, threads, owner, editor) {
  const doc = new Y.Doc();
  const previous = new Y.Doc();
  const verifiedAuthors = new Map();
  function writeAs(member, action) {
    const actor = { userId: member.id, displayName: member.displayName };
    action({ id: 'account:' + member.id, name: member.displayName });
    const change = validateCommentUpdate(previous, doc, actor);
    assert.ok(change && (!change.requiresOwner || member.id === owner.id));
    for (const [id, author] of change.verifiedAuthors) verifiedAuthors.set(id, author);
    Y.applyUpdate(previous, Y.encodeStateAsUpdate(doc, Y.encodeStateVector(previous)));
  }
  try {
    Y.applyUpdate(doc, initialYjsSnapshot(graph).stateUpdate);
    const store = getCommentStore(doc);
    for (const { note, question, reply, resolved } of threads) {
      const { position, width } = graph.nodes.find(node => node.id === note);
      const point = { x: position.x + width - 36, y: position.y + 14 };
      let thread;
      writeAs(owner, author => { thread = createComment(store, author, point, question); });
      writeAs(editor, author => assert.ok(replyToComment(store, thread, author, reply)));
      if (resolved) writeAs(owner, () => resolveComment(store, thread, true));
    }
    return {
      stateUpdate: Y.encodeStateAsUpdate(doc), stateVector: Y.encodeStateVector(doc),
      projectedGraph: projectYjsGraph(doc), comments: projectComments(boardId, doc), verifiedAuthors,
    };
  } finally {
    doc.destroy();
    previous.destroy();
  }
}
