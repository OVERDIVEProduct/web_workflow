import { useState } from "react";
import { createRoot } from "react-dom/client";
import { AnnotationPanel, type AnnotationKind } from "../../src/features/workflow/components/AnnotationPanel";
import ArrowPanel from "../../src/features/workflow/components/ArrowPanel";
import "../../src/styles/global.css";
import "../../src/features/workflow/components/editorChrome.css";

let changes = 0;
const kinds = ['sticky', 'text', 'shape', 'arrow'] as const;
function Panel({ kind }: { kind: AnnotationKind | 'arrow' }) {
  const [open, setOpen] = useState(true);
  return <section data-tool={kind}>{open ? kind === 'arrow'
    ? <ArrowPanel edge={{ id: 'test', source: 'a', target: 'b' }} onChange={() => changes++} onBack={() => setOpen(false)} />
    : <AnnotationPanel style={{ kind }} onChange={() => changes++} onBack={() => setOpen(false)} />
    : <span>已返回畫布</span>}</section>;
}
createRoot(document.getElementById('root')!).render(<div style={{ display: 'flex' }}>
  {kinds.map(kind => <Panel key={kind} kind={kind} />)}
</div>);
const wait = (ms = 80) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string) { if (!value) throw new Error(message); }
async function run() {
  for (let attempt = 0; attempt < 60 && document.querySelectorAll('.color-open').length !== 4; attempt++) await wait();
  for (const kind of kinds) {
    const panel = document.querySelector<HTMLElement>(`[data-tool="${kind}"]`)!;
    const button = panel.querySelector<HTMLButtonElement>('.color-open')!;
    const bounds = button.getBoundingClientRect(), style = getComputedStyle(button);
    check(bounds.width === 24 && bounds.height === 24, `${kind}: wrong button size`);
    check(style.borderTopWidth === '0px' && style.backgroundColor === 'rgba(0, 0, 0, 0)', `${kind}: unwanted button chrome`);
    check(style.color === 'rgb(219, 219, 224)', `${kind}: wrong default icon color`);
    button.focus();
    await wait();
    check(getComputedStyle(button).color === 'rgb(68, 68, 69)', `${kind}: wrong focus color`);
    button.blur();
    const colorLabel = kind === 'arrow' ? '編輯線條顏色' : '編輯文字顏色';
    panel.querySelector<HTMLButtonElement>(`[aria-label="${colorLabel}"]`)!.click();
    await wait();
    check(panel.querySelector('.color-editor'), `${kind}: color editor did not open`);
    panel.querySelector<HTMLButtonElement>('[aria-label="返回樣式"]')!.click();
    await wait();
    check(panel.querySelector('.color-open') && !panel.querySelector('.color-editor'), `${kind}: color editor did not return to source tool`);
    panel.querySelector<HTMLButtonElement>('.color-open')!.click();
    await wait();
    check(!panel.querySelector('aside') && panel.textContent === '已返回畫布', `${kind}: back action failed`);
  }
  check(changes === 0, 'Navigation changed saved styles');
  return { passed: true, tools: 4, backNavigation: true, colorEditorReturn: true, stylesPreserved: true };
}
run().then(result => { document.getElementById('result')!.textContent = JSON.stringify(result); })
  .catch(error => { document.getElementById('result')!.textContent = JSON.stringify({ passed: false, error: String(error) }); });
