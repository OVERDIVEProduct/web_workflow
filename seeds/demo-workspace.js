import { dispatchFlow } from './demo-graphs.js';
import { scenarioDiscussions } from './demo-comments.js';
import { automationGraph, automaticAvailable, sampleData } from './demo-automation.js';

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
const city = team('0151', '城市單車營運團隊');
const store = team('0153', '星選電商團隊', true);
const events = team('0154', '旅行社國內旅遊部', true);
const product = team('0155', 'OVERDRIVE 開發團隊');
export const demoTeams = [city, store, events, product];

function project(suffix, team, name, description) {
  return { id: '7a6cc613-57a7-4416-9ca2-65c397fd' + suffix, team, name, description };
}
const bike = project('0152', city, '站點監控與調度', '早班巡檢大安區 YouBike 站點，核對補車和移車需求後交班。');
const research = project('0153', city, '站點營運規劃', '整理借不到車和沒地方還車的原因，訂出現場調度步驟。');
const website = project('0154', store, '購物網站開發', '開學季手機購物，從挑選無線滑鼠到選擇配送方式。');
const operations = project('0155', store, '訂單自動化管理', '依總額分流測試訂單，再比對同名商品的銷量與庫存。');
const meetup = project('0156', events, '宜蘭出團管理', 'YL-0515 核對付款名冊、確認成團條件，找出需要雨備的行程。');
const campaign = project('0157', events, '宜蘭兩天一夜行程規劃', 'YL-0515 模擬團，規劃 2027/05/15～05/16 的景點、集合時間及雨天替代方案。');
const system = project('0158', product, 'OVERDRIVE 系統開發', '排練雙視窗協作，從登入、同步到異常通報逐項確認。');
const showcase = project('0159', product, '專題成果發表', '核對測試耗時，安排明天的雙人操作和備案。');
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
  const note = (i, text, x, y) => nodes.push(card('idea-' + i, 'sticky', text, x, y, 320, 178,
    { backgroundColor: colors[i], fontSize: 18 }));
  let width = 1152;
  let rowY = 125;
  let notesY = 295;

  const dispatch = layout === 'dispatch';
  if (dispatch || layout === 'workflow') {
    const flow = dispatch ? dispatchFlow(key) : automationGraph(key, automaticAvailable);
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
    // A plain canvas card, never a notification node or an invitation to send data.
    shape('result-note', detail, 72, notesY + 208, width, 76, '#EAE6FF');
  }

  nodes.push(card(dispatch ? 'ranking-title' : 'heading', 'text', title, 72, 20, width, 62, { fontSize: 30, bold: true }));
  if (layout === 'map') {
    shape('root', detail, 84, 329, 265, 146, '#EAE6FF', 0);
    columns.forEach(([label, text], i) => {
      const y = 110 + i * 203;
      shape('stage-' + i, label, 495, y + 44, 252, 90, colors[i]);
      note(i, text, 892, y);
      edges.push(arrow('root', 'stage-' + i), arrow('stage-' + i, 'idea-' + i));
    });
    return { nodes, edges, groups: [] };
  }
  if (layout === 'decision') {
    const [start, question, yes, no] = detail;
    shape('start', start, 72, 162, 288, 160, '#CBE1FF', 0);
    shape('decision', question, 427, 135, 332, 214, '#FFF2A8', 3);
    shape('yes', yes, 900, 114, 280, 90, '#BDEEDD');
    shape('no', no, 900, 276, 280, 90, '#FFD7B4');
    edges.push(arrow('start', 'decision'), arrow('decision', 'yes', '是'), arrow('decision', 'no', '否'));
    notesY = 415;
  }
  if (layout === 'system') {
    // Follow one edit or one execution update from left to right. Only the
    // first lane persists a document. Run events never carry the full output.
    shape('web', '瀏覽器\n修改便條', 72, 115, 222, 110, '#CBE1FF');
    shape('collab', '白板協作通道\nYjs · WebSocket', 364, 115, 258, 110, '#CBE1FF');
    shape('api', '主 API\n核對權限並保存', 692, 115, 222, 110, '#CBE1FF');
    shape('mysql', 'MySQL\n白板更新與快照', 1002, 115, 222, 110, '#CBE1FF');
    shape('worker', 'Worker\n執行流程節點', 72, 278, 222, 110, '#FFF2A8');
    shape('execution', '執行服務\nRunStore 暫存結果', 364, 278, 258, 110, '#FFF2A8');
    shape('events', '執行狀態通道\nWebSocket', 692, 278, 222, 110, '#FFF2A8');
    shape('result', '瀏覽器\n另用 REST 讀結果', 1002, 278, 222, 110, '#FFF2A8');
    edges.push(arrow('web', 'collab'), arrow('collab', 'api'), arrow('api', 'mysql'),
      arrow('worker', 'execution'), arrow('execution', 'events'), arrow('events', 'result'));
    notesY = 440;
  }
  if (layout === 'dispatchSteps') {
    detail.forEach((label, i) => {
      shape('step-' + i, label, 72 + i * 240, rowY, 192, 112, i < 2 ? colors[0] : colors[2]);
      if (i) edges.push(arrow('step-' + (i - 1), 'step-' + i));
    });
  }
  columns.forEach(([label, text], i) => {
    const x = 72 + i * (width - 320) / 2;
    if (['decision', 'system', 'dispatchSteps'].includes(layout)) {
      note(i, text ? label + '\n\n' + text : label, x, notesY);
      return;
    }
    if (layout === 'path') {
      shape('stage-' + i, label, x + 20, rowY, 280, 122, colors[i], i === 0 ? 0 : i === 2 ? 7 : 2);
      if (i) edges.push(arrow('stage-' + (i - 1), 'stage-' + i));
    } else {
      const id = dispatch ? ['phase-trigger', 'phase-filter', 'phase-set'][i] : 'stage-' + i;
      shape(id, label, x, rowY, 320, 76, colors[i]);
    }
    note(i, text, x, notesY);
    if (layout === 'columns') {
      nodes.push(card('status-' + i, 'text', detail[i], x, notesY + 190, 320, 50,
        { color: '#53647A', fontSize: 17, bold: true }));
    }
  });
  return { nodes, edges, groups: [] };
}

function board(number, key, project, name, layout, columns, detail) {
  const title = project?.team === events ? name + '　｜　YL-0515　2027/05/15～05/16' : name;
  return {
    id: 'board-1766000000000-oddemo' + String(number).padStart(2, '0'), key, project, name,
    priority: key === 'offline' ? 'low' : ['workflow', 'dispatch'].includes(layout) ? 'high' : 'medium',
    description: columns.map(([label]) => label.replaceAll('\n', ' ')).join(' → '),
    graph: () => scene(title, columns, layout, key, detail), automation: layout === 'workflow',
    threads: scenarioDiscussions[key] ?? [],
  };
}

// Keep the local itinerary aligned with the four forecast windows. Do not
// convert these Taipei timestamps to the timezone of the machine running Seed.
const { periods } = sampleData('registrationStats');
function visit({ startTime, endTime, town, activity }) {
  return startTime.slice(11, 16) + '～' + endTime.slice(11, 16) + '\n' + town + ' ' + activity;
}

// IDs 01–03 belong to the original city demo. Retired boards 08 and 12 keep their
// old IDs in existing workspaces. New boards start at 19 and never reuse those IDs.
export const demoBoards = [
  board(1, 'live', bike, '01｜即時站點監控', 'dispatch', [
    ['臺北市即時資料', '早班巡檢大安區\n先查站名和目前的車位。'],
    ['哪裡快沒車？', '可借車輛剩 5 輛以內，\n就列為待補車站點。'],
    ['哪裡快停滿？', '可還車位剩 5 格以內，\n就列為待移車站點。'],
  ], '值班紀錄　｜　清單空白先看查詢是否成功，沒有收到資料就記錄異常。'),
  { ...board(2, 'discussion', bike, '04｜調度任務與人員分工', 'columns', [
    ['待處理', '臺北市立圖書館總館\n→ 師大公園\n待確認調度量\n若晴負責調車'],
    ['處理中', '子維負責現場核對\n確認兩站能借幾輛、能還幾輛\n再回報核對時間。'],
    ['已完成', '早班交接表已備妥\n每趟都要記錄兩站的車數、\n空位和實際移車量。'],
  ], ['若晴　等候現場回報', '子維　核對站況', '交班紀錄']), restricted: true },
  board(3, 'offline', bike, '03｜單車調度模擬', 'dispatch', [
    ['8 筆模擬站況', '固定一份早班資料，\n先挑出大安區的站點。'],
    ['確認來源站', '先看哪裡快沒空位，\n再確認還有幾輛能移走。'],
    ['確認目的站', '找出快沒車的站點，\n留意還有幾格能放車。'],
  ], '調度前討論　｜　假設這段時間沒人借還，移幾輛能讓兩站的車數和空位都超過 5？'),
  board(19, 'commute', bike, '02｜每日站點巡檢', 'dispatch', [
    ['早班 08:00', '排程啟用後，\n每天台北時間八點查一次。'],
    ['大安區站況', '查詢當下的車數和空位，\n兩張清單分別核對。'],
    ['交給值班人員', '如果同一站兩邊都有，\n先問現場再決定怎麼調。'],
  ], '單次巡檢　｜　每次只列當下的候選站。車輛和人員由值班同事安排。'),
  board(4, 'research', research, '01｜站點營運問題分析', 'map', [
    ['借不到車', '附近剛下課，車一下就沒了。\n先問站上還剩幾輛能借。'],
    ['無處還車', '空位少的站先問清楚，\n有沒有車柱暫停使用？'],
    ['資料可能過時', '如果電話回報跟畫面不一樣，\n先核對最後更新時間。'],
  ], '早班站況\n為什麼要調車？'),
  board(5, 'journey', research, '02｜單車調度作業流程', 'dispatchSteps', [
    ['系統篩選', '可借剩 5 輛以內或\n可還剩 5 格以內就列入。'],
    ['現場核對', '子維查兩站現況。\n若晴再決定由誰移幾輛。'],
    ['完成回報', '填上時間、車數和空位，\n留給下一班核對。'],
  ], ['查站點資料', '分列補車站\n與移車站', '現場核對', '決定人員\n和車數', '回報兩站\n最新狀況']),

  board(20, 'highOrder', operations, '01｜高額訂單即時通知', 'workflow', [
    ['商城訂單', '同一張訂單可能買好幾件，\n總額已經加好。'],
    ['三萬元門檻', '總額滿 30,000 元就複查。\n一張訂單核對一次。'],
    ['值班分工', '一般訂單照常處理，\n高額訂單交給同事確認。'],
  ], '值班交接　｜　這裡只分出兩份清單，還沒接上通知服務。'),
  board(9, 'batch', operations, '02｜批次訂單分類', 'workflow', [
    ['整批拆單', '以訂單編號為單位，\n逐筆核對商城提供的總額。'],
    ['核對門檻', '比對 ORD-088 和 ORD-089，\n剛好三萬元要交給誰？'],
    ['核對總筆數', '人工審核加一般處理，\n應該跟這批訂單總數相同。'],
  ], '對帳　｜　已分類的訂單留給同事查核，沒有執行扣款。'),
  board(10, 'stock', operations, '03｜商品庫存不足提醒', 'workflow', [
    ['每分鐘檢查', '啟用後每分鐘讀一次\n相同的模擬庫存。'],
    ['低於 10 件', '先看剩最少的品項，\n剛好十件先不列入。'],
    ['核對品號', '兩款無線滑鼠同名，\n對照 SKU-066 和 SKU-031。'],
  ], '倉庫備忘　｜　補貨清單只供核對，採購數量由倉庫決定。'),
  board(11, 'sales', operations, '04｜每日銷售排行榜', 'workflow', [
    ['每天 18:00', '以這份模擬銷量做盤點，\n不會跟著測試商城增減。'],
    ['按件數排序', '銷售件數由多到少，\n同名商品依品號分開看。'],
    ['熱銷前十名', '把無線滑鼠的品號記下來，\n再跟倉庫核對剩幾件。'],
  ], '晚班盤點　｜　兩款都賣得好，庫存夠不夠？'),
  board(7, 'planning', website, '01｜購物網站架構圖', 'map', [
    ['品牌', '手機搜尋「無線滑鼠」，\n先看常用的品牌。'],
    ['價格', '開學季預算 1,500 元，\n價格篩選放在搜尋欄下方。'],
    ['型號', '挑到 SKU-066 這一款，\n一隻 1,290 元。'],
  ], '開學季\n手機挑無線滑鼠'),
  board(6, 'checkout', website, '02｜購物車與結帳流程', 'decision', [
    ['核對購物車', 'SKU-066 無線滑鼠\n1 隻，合計 1,290 元。'],
    ['超商取貨', '核對門市名稱和地址，\n避免選到附近的另一家。'],
    ['宅配到府', '確認收件地址無誤，\n再送出訂單。'],
  ], ['核對品號與件數\n確認訂單總額', '超商取貨？', '選擇取貨門市', '宅配填寫地址']),

  board(13, 'eventMap', meetup, '01｜成團條件確認', 'decision', [
    ['已付款 __ 人'], ['待付款 __ 人'], ['是否保留車位'],
  ], ['核對完整名冊\n同團、編號不重複', '已付款滿 20 人？', '達標，確認車位', '未達，追蹤待付款']),
  board(15, 'signup', meetup, '02｜旅客報名與付款核對', 'workflow', [
    ['接收報名名冊', '窗口提供旅客編號、代稱、\n團號和付款狀態。'],
    ['核對團號與付款', '只核對 YL-0515 的名單。\n付款狀態由報名窗口提供。'],
    ['分開對帳', '分別清點已付和待付名冊，\n再人工核對重複編號。'],
  ], '成團前　｜　請用同一團的完整名冊。單次新報名只代表這次收到的資料。'),
  board(21, 'registrationStats', meetup, '03｜出發前天氣確認', 'workflow', [
    ['每天 08:00', '啟用後早上八點檢查，\n行程時間看各段的起訖。'],
    ['比對四段行程', '這份是固定的模擬預報，\n要更新得換一份資料。'],
    ['安排雨備', '降雨機率超過 60% 的時段，\n請帶隊同事討論備案。'],
  ], '行程會議　｜　預報沒涵蓋的時段要再查一次，不能當作不會下雨。'),
  board(14, 'timeline', meetup, '04｜雨天備案規劃', 'columns', [
    ['原行程', '第二天下午梅花湖散步'],
    ['室內備案', '先找冬山鄉附近的室內場地，\n確認遊覽車能不能停。'],
    ['待確認', '問清楚能容納多少人、\n可預約時段和集合地點。'],
  ], ['子維　核對交通', '若晴　詢問場地', '浩然　確認人數']),
  board(22, 'marketing', campaign, '01｜宜蘭景點討論', 'map', [
    ['傳藝園區', '上午留三小時逛園區，\n午餐前回到下車處。'],
    ['梅花湖', '第二天下午要在戶外走路，\n下雨能換哪個室內場地？'],
    ['羅東夜市', '晚上分組逛夜市，\n九點在入口集合。'],
  ], '宜蘭兩天一夜\n景點怎麼排？'),
  board(23, 'assets', campaign, '02｜兩天一夜行程安排', 'path', [
    ['第一天　05/15', visit(periods[0]) + '\n' + visit(periods[1]) + '\n子維帶隊，原下車處集合'],
    ['第二天上午　05/16', visit(periods[2]) + '\n浩然帶隊，果園入口集合'],
    ['第二天下午　05/16', visit(periods[3]) + '\n若晴帶隊，湖邊入口集合\n下午備案待確認'],
  ]),

  board(24, 'architecture', system, '01｜系統架構圖', 'system', [
    ['便條怎麼同步？', '主 API 保存修改後，\n再傳給同一張白板的夥伴。'],
    ['執行狀態怎麼看？', '狀態連線只通知進度，\n點開節點再讀取資料。'],
    ['重開後留下什麼？', '已保存的便條還在。\n執行結果過期後可能找不到。'],
  ]),
  board(25, 'login', system, '02｜會員登入流程圖', 'decision', [
    ['各自登入', '左邊若晴，右邊子維，\n分別使用獨立瀏覽器設定檔。'],
    ['核對身分', '兩邊都要看到自己的名字，\n再開同一張進度白板。'],
    ['登入失敗', '先確認帳號和錯誤提示。\n若連不上，檢查網路和服務。'],
  ], ['輸入帳號及密碼', '登入成功？', '進入工作區', '依提示檢查原因']),
  board(26, 'progress', system, '03｜開發進度與工作分配', 'columns', [
    ['待處理', '若晴先核對兩邊的白板名稱，\n再確認各自登入的帳號。'],
    ['進行中', '雙視窗便條測試\n本輪代號 __\n子維修改，若晴核對。'],
    ['已驗收', '測試帳號分開登入，\n投影畫面可以同時看到兩邊。'],
  ], ['若晴　左側畫面', '子維　右側畫面', '彩排前準備']),
  board(27, 'incident', system, '04｜系統異常通報', 'workflow', [
    ['接收模擬事件', '演練時核對服務名稱、\n嚴重程度和問題描述。'],
    ['找出重大異常', '只列出 critical，\nwarning 留給同事追蹤。'],
    ['值班核對', '同事看到清單後，\n先確認哪個服務需要處理。'],
  ], '值班演練　｜　這些是假設的事件，未連接監控或通知服務。'),
  board(28, 'presentation', showcase, '01｜Demo 展示流程', 'path', [
    ['子維修改', '子維在右邊填入本輪代號，\n新增一則留言。'],
    ['若晴核對', '若晴在左邊比對代號並回覆，\n子維確認看得到回覆。'],
    ['未同步就換備案', '記下時間和代號，\n改看先前已儲存的留言。'],
  ]),
  board(29, 'testReport', showcase, '02｜測試結果整理', 'workflow', [
    ['40 筆模擬測試', '保留案例編號、功能、\n執行時間和測試結果。'],
    ['按耗時排序', '由慢到快排列，\n再看前五筆的結果。'],
    ['排查優先順序', '分開看耗時和通過與否，\n再安排複查。'],
  ], '排查備忘　｜　這份模擬清單只能練習整理資料，無法判定現場同步問題的原因。'),

  board(16, 'plan', null, '01｜本週工作計畫', 'path', [
    ['週一挑範例', '選一個問題，\n確認有資料可以試跑。'],
    ['週三排練', '跟子維一起排練雙視窗，\n記下需要停留的地方。'],
    ['週五確認順序', '確認開場、操作和收尾，\n再走一次備案。'],
  ]),
  board(17, 'tasks', null, '02｜個人待辦事項', 'columns', [
    ['待處理', '到教室接投影機，\n確認後排看得清楚。'],
    ['進行中', '核對兩個瀏覽器設定檔，\n分別登入不同帳號。'],
    ['已完成', '離線樣本已備好，\n外部資料連不上時可以用。'],
  ], ['投影設備', '帳號準備', '備用資料']),
  board(18, 'ideas', null, '03｜創意靈感收集', 'map', [
    ['開場', '先講同事遇到的問題，\n讓大家猜會看到什麼。'],
    ['雙視窗', '兩邊排在一起，\n用當場選的代號核對。'],
    ['沒網路的備案', '先備妥本機服務和固定資料，\n也留一份彩排畫面。'],
  ], '明天怎麼開場？'),
  board(30, 'expenses', null, '04｜個人消費資料分析', 'workflow', [
    ['30 筆模擬支出', '按日期、類別和金額\n核對這個月的消費。'],
    ['依金額排序', '每筆支出從高排到低，\n先看最大的幾筆。'],
    ['本月前五筆', '挑出下個月可以調整的花費，\n不變更原有紀錄。'],
  ], '個人記帳　｜　這份資料只供自己練習，沒有連接銀行。'),
];
