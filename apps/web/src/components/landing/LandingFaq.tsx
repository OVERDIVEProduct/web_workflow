import { useId } from 'react';
import './landingFaq.css';

const questions = [
  {
    question: '如何建立第一張白板？',
    answer: '進入工作區後，點選「建立白板」，依畫面提示完成建立，就能開始整理想法。還不知道從哪裡開始？可以先放一張便利貼，寫下你想和團隊討論的主題。',
  },
  {
    question: '便利貼、文字、形狀和工作流節點有什麼不同？',
    answer: '便利貼適合記錄想法，文字適合補充標題與說明，形狀搭配連線則能畫出流程或關係。工作流節點用來實際處理工作，例如發送 HTTP 請求、整理資料或判斷條件。你可以在同一張白板上規劃想法，再串起需要執行的步驟。',
  },
  {
    question: '如何連接物件、調整大小或復原操作？',
    answer: '選取物件後，從邊緣的連接點拖到另一個物件的連接點，就能建立關係線。調整形狀大小時，拖曳藍色控制點即可；按住 Shift 可以維持比例。操作不小心改錯時，使用「復原」回到上一步，需要時也能「重做」。',
  },
  {
    question: '如何邀請團隊成員或外部協作者？',
    answer: '有分享管理權限時，點選白板右上角的「分享」，就能設定團隊成員的存取範圍，或透過 Email 邀請團隊外的正式會員。記得依合作需要選擇「檢視者」或「編輯者」；只複製白板連結，不會自動讓對方取得權限喔。',
  },
  {
    question: '為什麼我能看白板，卻不能編輯？',
    answer: '先看看自己是否開啟了白板編輯鎖定，或正處於預覽模式。如果仍無法編輯，可能是目前只有檢視權限，或白板尚未完成載入與同步。需要修改內容時，可以請白板管理者確認你的權限。',
  },
  {
    question: '網路中斷後，還能繼續編輯嗎？',
    answer: '要看白板目前的載入狀態與使用模式。本機草稿可在本機操作；已載入的協作白板短暫斷線時，部分情況仍可繼續編輯，但不代表變更已同步給團隊。建議先保留頁面、查看連線與儲存提示，必要時匯出備份；若畫面提示權限失效或停止編輯，請先依提示處理。',
  },
  {
    question: '如何匯出備份，或將備份重新匯入？',
    answer: '在白板工具列選擇「匯出」，就能下載支援內容的 JSON 備份。需要恢復時，再透過「匯入」選取檔案，系統會檢查內容並建立新的白板。留言、分享權限等資料不包含在畫布備份中，匯入完成後也請留意新白板是正式白板還是本機草稿。',
  },
  {
    question: '白板上的形狀連線，會自動執行工作嗎？',
    answer: '不會喔。便利貼、文字與形狀之間的連線，是用來表達流程和關係。若希望系統實際處理資料，需要使用工作流節點，完成設定與串接後，再啟動執行。',
  },
  {
    question: '工作流執行失敗，要在哪裡查看原因？',
    answer: '打開執行結果面板，選取發生問題的節點，就能查看錯誤訊息及該步驟的輸入、輸出。可以先從標示失敗的節點開始，檢查設定與上游資料，調整後再測試；如果提示登入或權限失效，則需要先恢復存取權限。',
  },
  {
    question: '留言會保存嗎？如何回覆或標記為已解決？',
    answer: '正式白板的留言會隨協作資料同步，請留意連線與同步狀態。開啟留言討論後，就能輸入回覆；問題處理完成時，可標記為「已解決」，需要繼續討論時再重新開啟。',
    note: '本機草稿的留言只暫存在目前頁面，重新整理或離開後不會保留。',
  },
  {
    question: '如何使用範本？哪些範本需要解鎖？',
    answer: '從白板工具列開啟範本面板，選擇適合的版型，就能快速建立討論架構。目前流程圖、組織架構圖與時間軸可直接使用；心智圖、學習地圖及使用者旅程圖需要付費解鎖。範本卡片會標示是否已解鎖，使用前可以先確認。',
  },
];

export default function LandingFaq() {
  const id = useId();
  return <section className="public-section public-faq" id="faq" aria-labelledby={`${id}-title`}>
    <h2 className="public-section-title" id={`${id}-title`}>常見問題</h2>
    <div className="faq-list">
      {questions.map((item, index) => <details key={item.question} className="faq-item" name={`${id}-accordion`} open={index === 0}>
        <summary className="faq-question" onKeyDown={event => {
          // Canvas shortcuts elsewhere on the page must not consume Space here.
          if (event.key !== ' ') return;
          event.preventDefault();
          event.stopPropagation();
          const item = event.currentTarget.parentElement as HTMLDetailsElement;
          if (!event.repeat) item.open = !item.open;
        }}><span>{item.question}</span></summary>
        <div className="faq-answer"><p>{item.answer}</p>{item.note && <p><strong>{item.note}</strong></p>}</div>
      </details>)}
    </div>
  </section>;
}
