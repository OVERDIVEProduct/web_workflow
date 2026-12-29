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
// These comments still belong to the original three-board examples.
export const discussions = {
  live: [thread(1, '其他區有更多車，也要放進前五名嗎？', '先限定大安區，再比較可借的車輛數。每次執行都會更新排行。')],
  commute: [thread(0, '出門前要先打開電腦嗎？', '不用。只要後端服務仍在執行，啟用的排程就會依預定時間查詢。')],
  home,
  offline: [thread(2, '沒有網路時，怎麼確認排序是對的？', '用固定的八筆資料試跑。前五站應該依序有 24、19、15、11、7 輛車。')],
};

// The five-member scenarios reuse the same board IDs and note anchors, not the old conversations.
export const scenarioDiscussions = {
  live: [thread(1, '只剩五輛車，值班同事要過去看嗎？', '先列進補車清單，再打電話問站上同事。車數隨時會變。')],
  commute: [thread(0, '八點那一輪沒查到資料，交班簿怎麼寫？', '寫查詢失敗，記下時間。等連線恢復再查一次。')],
  discussion: [
    thread(0, '調度單要寫全名嗎？', '要，總館附近還有別站，寫全名才不會跑錯。'),
    thread(1, '兩邊的站況都要再問一次嗎？', '要，尤其是空位，早上還車的人很多。'),
    thread(2, '交班時只記移了幾輛就好嗎？', '回報欄也要留兩站的車數、空位和核對時間。', true),
  ],
  offline: [thread(2, '同一站兩張清單都有，該搬進去還是搬出來？', '先請站上的人核對，車柱故障也可能讓空位變少。')],
  research: [thread(0, '尖峰時間只剩幾輛車，誰先確認？', '我先問站上的同事，再把核對時間寫在交班簿。')],
  journey: [thread(2, '出車前，站上的人說車數變了怎麼辦？', '先停一下，重查兩站的車跟空位，再跟駕駛確認。')],

  highOrder: [
    thread(0, '同一筆訂單買兩件，金額還要乘二嗎？', '不用，商城給的金額已經加總過，一張訂單只核對一次。', true),
    thread(2, '清單出來，值班同事就收到了嗎？', '目前只會列清單，還要有人交給值班同事。'),
  ],
  batch: [thread(1, '剛好三萬元的那一筆也要看嗎？', '要，三萬元就交給同事複查。', true)],
  stock: [
    thread(1, '下限是十件，剩十件也要補嗎？', '低於十件才列進清單，剛好十件先不補。', true),
    thread(2, '倉庫問要補哪一款？兩個都寫無線滑鼠。', '我對過編號了，066 剩五件，031 還有十件。這兩款先補 066。'),
  ],
  sales: [thread(1, '這兩款同名的滑鼠要合併嗎？', '分開看才知道哪一款賣得多，請把品號一起留著。')],
  planning: [thread(1, '手機畫面小，價格篩選要藏在選單裡嗎？', '預算有限的學生會先看價格，就放在搜尋欄下面。')],
  checkout: [thread(1, '超商取貨也要填住家地址嗎？', '不用，包裹送到門市。選好門市就可以了，只有宅配才要填地址。', true)],

  marketing: [thread(1, '梅花湖這段要是下雨，整天都得重排嗎？', '上午先保留，我來找下午能換的室內行程。')],
  assets: [thread(0, '傳藝園區散場後，大家在哪裡等車？', '原車下車處集合，我會先去遊覽車停車場接人。')],
  signup: [thread(1, '付款狀態空白，算待付嗎？', '先請報名窗口查清楚，缺資料的那筆不能直接算進去。')],
  eventMap: [
    thread(1, '有人今天才匯款，怎麼確認？', '請窗口再給一份完整名冊，先核對團號和旅客編號。'),
    thread(2, '車行問我們什麼時候能回覆？', '我先問最晚能保留到幾點，等你核對完人數再決定。'),
  ],
  registrationStats: [thread(2, '剛好六成也要換場地嗎？', '這團先看超過六成的時段，換不換還要跟帶隊的人討論。')],
  timeline: [thread(0, '果園散場後，遊覽車要開到哪裡接人？', '先在果園入口點名，等人到齊再請司機靠過來。')],

  architecture: [
    thread(0, '我改了便條，另一個視窗從哪裡收到？', '白板的協作連線會送出這次修改，流程進度走另一條連線。'),
    thread(2, '服務重開後，為什麼還看得到便條，卻找不到上次的執行結果？', '白板內容有存進 MySQL，完整執行結果只暫存在執行服務裡。'),
  ],
  login: [thread(2, '如果右邊登入失敗，左邊也要登出嗎？', '左邊保持登入。右邊先檢查帳號、網路和登入提示。')],
  progress: [thread(1, '明天怎麼認出哪一則是現場的回覆？', '每輪換個代號，便條跟新留言都寫上這次的代號。')],
  incident: [thread(1, '流程跑得慢也算重大異常嗎？', '這次演練把它列為 warning，先留下來觀察。')],
  testReport: [thread(2, '最慢的那一筆就是同步失敗的原因嗎？', '還不能這樣說。這份是模擬耗時，真的出問題要另外查當時的紀錄。')],
  presentation: [thread(1, '兩個視窗沒同步，還要繼續改便條嗎？', '先記下時間跟代號，改看先前存好的留言，說明這次沒同步。')],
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
