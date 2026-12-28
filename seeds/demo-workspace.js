import { demoFlow } from './demo-graphs.js';
import { discordHint } from './demo-discord.js';
import { discussions } from './demo-comments.js';
import { automationGraph, automaticAvailable } from './demo-automation.js';

// A–E identify the presentation accounts. Only team membership and board ACLs grant access.
export const demoMembers = [
  { email: 'demo@od.test', displayName: 'A｜林若晴（擁有者）', role: '擁有者', previous: ['林若晴'] },
  { email: 'edit@od.test', displayName: 'B｜林子維（編輯者）', role: '編輯者', previous: ['林子維', '陳柏宇'] },
  { email: 'view@od.test', displayName: 'C｜許子涵（檢視者）', role: '檢視者', previous: ['許子涵'] },
  { email: 'member@od.test', displayName: 'D｜王浩然（跨團隊成員）', role: '跨團隊成員' },
  { email: 'guest@od.test', displayName: 'E｜陳思妤（外部會員）', role: '外部會員' },
];

function team(suffix, name, includeD = false) {
  const roles = ['擁有者', '編輯者', '檢視者'];
  if (includeD) roles.push('編輯者');
  return { id: '8165b084-9c4b-4ecc-bbfd-0b5a8b1c' + suffix, name, owner: 0, roles };
}
const city = team('0151', '城市移動小組');
const store = team('0153', '星選電商團隊', true);
const events = team('0154', '活動企劃小組', true);
const product = team('0155', 'OVERDRIVE 開發團隊');
export const demoTeams = [city, store, events, product];

function project(suffix, team, name, description) {
  return { id: '7a6cc613-57a7-4416-9ca2-65c397fd' + suffix, team, name, description };
}
const bike = project('0152', city, '台北單車情報站', '整合站點資訊，讓通勤者快速找到可借車輛及還車空位。');
const research = project('0153', city, '智慧交通研究', '從通勤訪談與旅程圖找出轉乘的困難。');
const website = project('0154', store, '購物網站開發', '設計從商品探索到收到包裹的購物體驗。');
const operations = project('0155', store, '訂單自動化管理', '接收測試訂單、分流高額交易，定時整理庫存與銷量。');
const meetup = project('0156', events, '年度技術交流會', '安排講者、活動當天的時程與報名審核。');
const campaign = project('0157', events, '行銷宣傳計畫', '從社群招募到開場提醒，追蹤宣傳素材和投稿進度。');
const system = project('0158', product, 'OVERDRIVE 系統開發', '從架構、登入流程到版本驗收，追蹤團隊開發進度。');
const showcase = project('0159', product, '專題成果發表', '安排雙視窗展示、排練交接，挑出最耗時的測試。');
export const demoProjects = [bike, research, website, operations, meetup, campaign, system, showcase];

const colors = ['#CBE1FF', '#FFF2A8', '#BDEEDD'];

function card(id, kind, label, x, y, width, height, config) {
  return { id, type: 'stickyNote', position: { x, y }, width, height,
    data: { label, config: { kind, textAlign: 'center', color: '#263445', ...config } } };
}

function arrow(source, target, label = '') {
  return { id: source + '-' + target, type: 'overdrive', source, target, label,
    sourceHandle: 'out', targetHandle: 'in', style: { stroke: '#798BA4', strokeWidth: 2 },
    data: { arrowPath: 0, arrowEnd: 1 } };
}

// Keep editable canvas elements separate from executable nodes. Board titles come
// from the project list, while notes and their anchors have stable, board-local IDs.
function scene(title, columns, layout, key, detail) {
  const nodes = [], edges = [];
  const shape = (id, label, x, y, width, height, backgroundColor, shapeIndex = 2) =>
    nodes.push(card(id, 'shape', label, x, y, width, height, {
      shapeIndex, backgroundColor, borderColor: '#8295AC', borderWidth: 1, fontSize: 19, bold: true,
    }));
  const note = (i, text, x, y) => nodes.push(card('idea-' + i, 'sticky', text, x, y, 320, 152,
    { backgroundColor: colors[i], fontSize: 18 }));
  let width = 1152;
  let rowY = 125;
  let notesY = 295;

  if (layout === 'workflow') {
    const flow = automationGraph(key, automaticAvailable);
    // A fork can place an Output node on a second row. Leave room below every branch.
    const flowWidth = Math.max(...flow.nodes.map(n => n.position.x + 132));
    width = Math.max(width, flowWidth);
    for (const node of flow.nodes) {
      const position = { x: 72 + (width - flowWidth) / 2 + node.position.x, y: 117 + node.position.y };
      nodes.push({ ...node, position });
      rowY = Math.max(rowY, position.y + 173);
    }
    edges.push(...flow.edges);
    notesY = rowY + 100;
    const hint = discordHint(key, 72, notesY + 185, width);
    if (hint) nodes.push(hint);
  }

  nodes.push(card('heading', 'text', title, 72, 20, width, 62, { fontSize: 30, bold: true }));
  if (layout === 'map') {
    shape('root', detail, 84, 300, 265, 126, '#EAE6FF', 0);
    columns.forEach(([label, text], i) => {
      const y = 110 + i * 177;
      shape('stage-' + i, label, 495, y + 31, 252, 90, colors[i]);
      note(i, text, 892, y);
      edges.push(arrow('root', 'stage-' + i), arrow('stage-' + i, 'idea-' + i));
    });
    return { nodes, edges, groups: [] };
  }
  if (layout === 'decision') {
    const [start, question, yes, no] = detail;
    shape('start', start, 82, 177, 242, 130, '#CBE1FF', 0);
    shape('decision', question, 465, 135, 298, 214, '#FFF2A8', 3);
    shape('yes', yes, 900, 114, 280, 90, '#BDEEDD');
    shape('no', no, 900, 276, 280, 90, '#FFD7B4');
    edges.push(arrow('start', 'decision'), arrow('decision', 'yes', '是'), arrow('decision', 'no', '否'));
    notesY = 415;
  }
  if (layout === 'system') {
    shape('web', 'React 白板', 72, 225, 195, 90, '#CBE1FF');
    shape('proxy', 'Nginx', 329, 205, 186, 130, '#EAE6FF', 8);
    shape('api', '主 API', 605, 125, 205, 90, '#BDEEDD');
    shape('execution', '執行服務', 605, 325, 205, 90, '#FFF2A8');
    shape('mysql', 'MySQL', 967, 125, 220, 90, '#DCEBFF');
    shape('worker', 'Worker', 967, 325, 220, 90, '#FFD7B4');
    edges.push(arrow('web', 'proxy'), arrow('proxy', 'api'), arrow('proxy', 'execution'),
      arrow('api', 'mysql'), arrow('execution', 'mysql'), arrow('execution', 'worker'));
    notesY = 470;
  }
  columns.forEach(([label, text], i) => {
    const x = 72 + i * (width - 320) / 2;
    if (layout === 'decision' || layout === 'system') {
      note(i, label + '\n\n' + text, x, notesY);
      return;
    }
    if (layout === 'path') {
      shape('stage-' + i, label, x + 20, rowY, 280, 122, colors[i], i === 0 ? 0 : i === 2 ? 7 : 2);
      if (i) edges.push(arrow('stage-' + (i - 1), 'stage-' + i));
    } else {
      shape('stage-' + i, label, x, rowY, 320, 76, colors[i]);
    }
    note(i, text, x, notesY);
    if (layout === 'columns') {
      nodes.push(card('status-' + i, 'text', detail[i], x, notesY + 170, 320, 50,
        { color: '#53647A', fontSize: 17, bold: true }));
    }
  });
  return { nodes, edges, groups: [] };
}

function board(number, key, project, name, layout, columns, detail) {
  return {
    id: 'board-1766000000000-oddemo' + String(number).padStart(2, '0'), key, project, name,
    priority: layout === 'workflow' ? 'high' : 'medium', description: columns.map(([label]) => label).join(' → '),
    graph: () => scene(name, columns, layout, key, detail), automation: layout === 'workflow',
    threads: discussions[key] ?? [],
  };
}

// IDs 01–03 belong to the original city demo. Retired boards 08 and 12 keep their
// old IDs in existing workspaces. New boards start at 19 and never reuse those IDs.
export const demoBoards = [
  { id: 'board-1766000000000-oddemo01', key: 'live', project: bike, name: '01｜YouBike 即時排行', priority: 'high',
    description: '讀取臺北市 YouBike 即時資料，列出大安區可借車輛最多的五站。', graph: () => demoFlow(false), threads: discussions.live },
  { ...board(2, 'discussion', bike, '04｜首頁設計與協作討論', 'decision', [
    ['出發前', '先選目的地，再看附近\n有哪些還車站點。'],
    ['快到站時', '放大剩餘車位，\n一眼就知道能不能還。'],
    ['遇到滿站', '直接推薦還有空位的鄰站，\n附上步行時間。'],
  ], ['選擇目的地', '還有空位？', '前往還車', '改找附近站點']), restricted: true },
  { id: 'board-1766000000000-oddemo03', key: 'offline', project: bike, name: '03｜YouBike 離線備援', priority: 'low',
    description: '用八筆模擬資料試跑，對照便條紙和留言核對排行。', graph: () => demoFlow(true), threads: discussions.offline },
  { id: 'board-1766000000000-oddemo19', key: 'commute', project: bike, name: '02｜每日通勤情報', priority: 'high',
    description: '每天出發前整理大安區站點，提醒通勤者哪些地方還有車可借。', graph: () => demoFlow(false, true), threads: discussions.commute },
  board(4, 'research', research, '01｜交通需求分析心智圖', 'map', [
    ['上班尖峰', '早上八點到站沒車，\n先找步行五分鐘內的鄰站。'],
    ['轉乘捷運', '出口多的車站，\n站名要帶出口編號。'],
    ['晚間還車', '回家前先查空位，\n避免繞到滿站。'],
  ], '通勤者的三個難題'),
  board(5, 'journey', research, '02｜使用者旅程圖', 'path', [
    ['出發前', '小晴查到捷運站只剩兩輛車，\n決定提早五分鐘出門。'],
    ['騎乘中', '遇到臨時封路，\n停在安全處查看替代路線。'],
    ['抵達後', '站點已滿，改去隔壁站，\n確認還車成功再離開。'],
  ]),
  board(20, 'highOrder', operations, '01｜高額訂單即時通知', 'workflow', [
    ['模擬商城下單', '試跑兩筆訂單\n滑鼠 1,290 元、筆電 89,800 元。'],
    ['金額達三萬元', '逐筆依訂單總額判斷，\n剛好三萬元也要複查。'],
    ['只通知高額訂單', '筆電交給值班同事確認，\n滑鼠走一般流程。'],
  ]),
  board(9, 'batch', operations, '02｜批次訂單分類', 'workflow', [
    ['模擬訂單批次', '範例含 100 筆訂單，\n先拆開再逐筆判斷。'],
    ['金額門檻', '30,000 元以上列為高額，\n其餘走一般流程。'],
    ['兩個輸出', '範例為高額 12 筆、一般 88 筆。\n分類不會實際扣款。'],
  ]),
  board(10, 'stock', operations, '03｜商品庫存不足提醒', 'workflow', [
    ['每分鐘檢查', '啟用後每分鐘檢查\n100 項模擬商品的庫存。'],
    ['低庫存', '找出庫存少於 10 件的商品，\n優先顯示庫存最低的。'],
    ['補貨參考', '範例有 10 項商品，\n不會自動下採購單。'],
  ]),
  board(11, 'sales', operations, '04｜每日銷售排行榜', 'workflow', [
    ['每日 18:00', '結帳前整理 100 項商品的\n模擬銷售紀錄。'],
    ['依銷量排序', '銷售件數由多至少，\n比較當天熱銷品項。'],
    ['前十名', '從輸出清單挑選\n下週首頁的精選商品。'],
  ]),
  board(7, 'planning', website, '01｜購物網站架構圖', 'map', [
    ['主題館', '首頁主題為開學季裝備，\n主打鍵盤和耳機。'],
    ['商品搜尋', '手機頁面頂端放搜尋列，\n下方提供品牌和價格篩選。'],
    ['會員中心', '登入後顯示歷史訂單，\n可依訂單編號查詢物流。'],
  ], '星選購物首頁'),
  board(6, 'checkout', website, '02｜購物車與結帳流程', 'decision', [
    ['購物車', '送出前核對型號、\n件數和折扣。'],
    ['選擇配送', '超商取貨或宅配到府，\n分別顯示預計到貨日。'],
    ['完成付款', '顯示付款狀態與訂單編號，\n等待倉庫出貨。'],
  ], ['確認商品', '超商取貨？', '選擇門市', '填寫收件地址']),
  board(13, 'eventMap', meetup, '01｜活動企劃心智圖', 'map', [
    ['議程', '開場短講、產品實作\n與開發者交流。'],
    ['場地', '主舞台與實作教室，\n另留無障礙動線。'],
    ['人力', '入口兩人報到，\n每間教室一位助教。'],
  ], '年度技術交流會'),
  board(15, 'signup', meetup, '02｜活動報名資格審核', 'workflow', [
    ['300 筆模擬報名', '將整批報名拆成單筆資料，\n逐一核對確認狀態。'],
    ['資格判斷', '僅處理 240 筆已確認報名，\n再依是否年滿 18 歲分組。'],
    ['名單核對', '範例中 180 人符合資格，\n60 人未滿 18 歲。'],
  ]),
  board(21, 'registrationStats', meetup, '03｜每日報名統計', 'workflow', [
    ['每日 09:00', '例會前整理近七天的\n模擬報名人數。'],
    ['依人數排序', '找出報名最踴躍的日期，\n對照當天發布的宣傳素材。'],
    ['前三名', '挑選三個高峰日，\n作為下波宣傳的參考。'],
  ]),
  board(14, 'timeline', meetup, '04｜活動時程與人員分工', 'path', [
    ['09:00 報到', '浩然與子維核對報名名單，\n引導到主會場。'],
    ['10:00 實作', '若晴帶大家用範例資料\n搭建第一條自動化流程。'],
    ['12:00 交流', '浩然主持講者問答，\n子維回收活動意見。'],
  ]),
  board(22, 'marketing', campaign, '01｜社群行銷策略', 'map', [
    ['活動前兩週', '社群首波發布講者介紹，\n附上早鳥報名表。'],
    ['活動前三天', '發送交通資訊與行前提醒，\n附上場地入口照片。'],
    ['活動隔天', '整理實作範例和活動照片，\n邀請參加者填寫回饋。'],
  ], '從報名到回訪'),
  board(23, 'assets', campaign, '02｜活動宣傳素材討論', 'columns', [
    ['短影音', '剪出 15 秒白板協作片段，\n保留兩邊畫面的游標。'],
    ['社群主圖', '直式 1080 × 1350\n主標和日期放在上半部。'],
    ['行前通知', '信件放入地圖與報到時間，\n提醒自備筆電。'],
  ], ['子維　待剪輯', '若晴　待審稿', '浩然　已排程']),
  board(24, 'architecture', system, '01｜系統架構圖', 'system', [
    ['瀏覽器', '白板上編輯圖形與流程，\n透過 WebSocket 同步。'],
    ['兩個服務', '主 API 處理白板協作，\n執行服務負責啟動工作流程。'],
    ['儲存與執行', 'MySQL 保存白板及觸發設定，\nWorker 處理各節點資料。'],
  ]),
  board(25, 'login', system, '02｜會員登入流程圖', 'decision', [
    ['登入表單', '確認 Email 格式，\n密碼欄位預設隱藏。'],
    ['登入成功', '進入工作區，\n顯示自己的團隊與白板。'],
    ['登入失敗', '顯示可理解的錯誤訊息，\n提供忘記密碼入口。'],
  ], ['送出帳號密碼', '驗證通過？', '進入工作區', '重新輸入或重設密碼']),
  board(26, 'progress', system, '03｜開發進度與工作分配', 'columns', [
    ['待處理', '補上小螢幕預覽，\n確認執行面板可捲動。'],
    ['進行中', '用兩個瀏覽器驗證登入恢復，\n同步檢查白板留言。'],
    ['已驗收', '同一份白板能匯出再匯入，\n保留流程、圖形與連接線。'],
  ], ['前端　子維', '測試　若晴', '整合　子維']),
  board(27, 'incident', system, '04｜系統異常通報', 'workflow', [
    ['接收監控事件', '試跑三筆模擬監控事件，\n核對服務及嚴重程度。'],
    ['只看嚴重異常', '篩選標為 critical 的事件，\n避免一般訊息打擾值班人員。'],
    ['值班通知', '範例中有兩筆需要處理，\n交由值班人員檢查。'],
  ]),
  board(28, 'presentation', showcase, '01｜Demo 展示流程', 'path', [
    ['工作區', '若晴登入並建立新專案，\n子維開啟協作白板。'],
    ['自動化', '查詢站點、送出測試訂單，\n驗證定時執行的庫存提醒。'],
    ['團隊協作', '雙視窗新增便條與留言，\n最後展示匯出與匯入結果。'],
  ]),
  board(29, 'testReport', showcase, '02｜測試結果整理', 'workflow', [
    ['40 個測試案例', '讀取模擬測試結果，\n每筆包含執行時間。'],
    ['依耗時排序', '先看花費時間最多的項目，\n找出適合優先改善的步驟。'],
    ['耗時前五名', '將清單交給測試同事，\n對照實際測試環境。'],
  ]),
  board(16, 'plan', null, '01｜本週工作計畫', 'path', [
    ['週一確認需求', '整理借還車訪談紀錄，\n列出通勤者最常問的問題。'],
    ['週三製作原型', '標記附近可用站點，\n比較兩版首頁。'],
    ['週五回顧', '收集試用回饋，\n確認下週優先順序。'],
  ]),
  board(17, 'tasks', null, '02｜個人待辦事項', 'columns', [
    ['待處理', '向場地方確認投影設備。'],
    ['進行中', '準備兩個瀏覽器視窗，\n排練多人協作。'],
    ['已完成', '核對大安區站點排序。'],
  ], ['週三前', '今天 15:00', '已歸檔']),
  board(18, 'ideas', null, '03｜創意靈感收集', 'map', [
    ['找車', '收藏常用站點，\n縮短通勤前查詢時間。'],
    ['還車', '用顏色與文字提示剩餘車位。'],
    ['無障礙', '地圖以外也提供\n可讀的清單模式。'],
  ], '通勤途中想到的事'),
  board(30, 'expenses', null, '04｜個人消費資料分析', 'workflow', [
    ['30 筆模擬支出', '檢視日常消費紀錄，\n不需連結銀行帳戶。'],
    ['依金額排序', '金額較大的支出排在前面。'],
    ['前五筆支出', '挑選下個月值得\n重新分配預算的項目。'],
  ]),
];
