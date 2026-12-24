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
    question: '如何邀請團隊成員或外部協作者？',
    answer: '有分享管理權限時，點選白板右上角的「分享」，就能在成員名單設定團隊成員的權限。若對方尚未加入團隊，請輸入對方的完整 Email，確認已註冊後，選擇「檢視者」或「編輯者」並設定邀請有效期限，再按「發送邀請」。只複製白板連結，不會自動讓對方取得權限喔。',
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
    question: '工作流執行失敗，要在哪裡查看原因？',
    answer: '打開執行結果面板，選取發生問題的節點，就能查看錯誤訊息及該步驟的輸入、輸出。可以先從標示失敗的節點開始，檢查設定與上游資料，調整後再測試；如果提示登入或權限失效，則需要先恢復存取權限。',
  },
  {
    question: '留言會保存嗎？如何回覆或標記為已解決？',
    answer: '正式白板的留言會隨協作資料同步，請留意連線與同步狀態。開啟留言討論後，就能輸入回覆；問題處理完成時，可標記為「已解決」，需要繼續討論時再重新開啟。',
    note: '本機草稿的留言只暫存在目前頁面，重新整理或離開後不會保留。',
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
