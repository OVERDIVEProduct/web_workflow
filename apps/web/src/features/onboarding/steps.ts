export type Stage = 'home' | 'create' | 'editor';
export type Step = [selector: string, title: string, description: string];

const bell: Step = ['.comment-bell button', '通知', '查看留言與其他協作通知，掌握最新動態。'];
const home: Step[] = [
  ['', '歡迎使用 OVERDRIVE！', '讓我們快速認識平台的主要功能。'],
  ['[data-tour="navDashboard"]', '總覽', '查看白板與團隊數量，快速掌握最近使用的白板。'],
  ['[data-tour="navBoards"]', '白板清單', '查看及管理你的白板，也能快速開啟既有白板。'],
  ['.nav-create', '建立白板', '建立新的白板，開始整理想法與規劃流程。'],
  ['[data-tour="navTeams"]', '團隊管理', '管理團隊及成員，與其他使用者共同協作。'],
  ['[data-tour="settings"]', '設定', '調整平台的相關設定。'],
  bell,
];
const create: Step[] = [
  ['.board-form input[name="name"]', '白板名稱', '輸入白板名稱，方便日後管理與辨識。'],
  ['.board-form .dimension-grid', '長度、寬度、像素', '可以設定白板尺寸，也可以保留空白使用自由畫布。'],
  ['.board-form .mode-grid', '白板模式', '依照需求選擇可用的模式。標示即將推出的模式尚未開放。'],
  ['[data-tour="templates"]', '範本選擇', '輸入名稱、選取「範本選擇」後，按「下一步」即可瀏覽內建範本。'],
  ['.board-form button[type="submit"]', '建立白板', '完成設定後，點擊建立即可進入白板編輯器。使用範本時，請先選好範本。'],
];

export function stepsFor(stage: Stage, editable: boolean, n8n: boolean): Step[] {
  if (stage === 'home') return home;
  if (stage === 'create') return create;
  const steps: Step[] = [
    ['.editor-wrap', '中央畫布', editable ? '這是你的工作區，可以自由建立與安排內容。' : '目前為唯讀模式，可以在這裡檢視白板內容。'],
    ['.editor-dock', '編輯工具列', editable ? '使用選取、移動、文字、圖形等工具編輯白板。' : '使用選取和移動工具瀏覽畫布。'],
    ['.editor-canvas-controls', '畫布控制區', editable ? '調整縮放比例、畫面視野與編輯鎖定。' : '調整縮放比例與畫面視野。'],
    ['#app-sidebar .nav-list', '左側導覽列', '快速切換總覽、白板清單及其他頁面。'],
  ];
  if (editable) steps.push(
    ['[data-tour="comment"]:enabled', '留言', '在白板中留下討論內容，與其他成員交流。'],
    ['button.editor-invite:not(.editor-preview-button):enabled', '分享', '邀請成員並管理白板的存取權限。'],
  );
  steps.push(['.editor-preview-button:enabled', '預覽', '隱藏編輯介面，以展示模式查看白板。'], bell);
  if (editable && n8n) steps.push(
    ['#editor-node-tools, [aria-controls="editor-node-tools"]:enabled', '節點工具面板', '從節點工具面板搜尋並加入工作流程節點。'],
    ['.editor-run-button:enabled', 'Execute Workflow', '準備好節點與連線後，按此執行工作流程。'],
  );
  if (editable && !n8n) steps.push(['[data-tour="catalog"]:enabled', '範本', '開啟範本面板，選擇要放到畫布上的內容。']);
  return steps;
}
