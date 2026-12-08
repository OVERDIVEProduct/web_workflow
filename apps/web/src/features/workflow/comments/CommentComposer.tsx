import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Bold, Code, Eye, Italic, Link, List, Send } from "lucide-react";
import MarkdownText from "../components/MarkdownText";

export const CommentDrafts = createContext<Set<string> | undefined>(undefined);

const formats = [
  { name: "粗體", Icon: Bold, wrap: (text: string) => ["**", text || "文字", "**"] },
  { name: "斜體", Icon: Italic, wrap: (text: string) => ["*", text || "文字", "*"] },
  { name: "項目清單", Icon: List, wrap: (text: string) => ["- ", (text || "文字").replace(/\n/g, "\n- "), ""] },
  { name: "行內程式碼", Icon: Code, wrap: (text: string) => ["`", text || "程式碼", "`"] },
  { name: "超連結", Icon: Link, wrap: (text: string) => ["[", text || "連結文字", "](https://)"] },
];

export function CommentComposer({ label, submitLabel, initial = "", compact = false, iconSubmit = false, disabled = false,
  onSubmit, onCancel }: {
  label: string;
  submitLabel: string;
  initial?: string;
  compact?: boolean;
  iconSubmit?: boolean;
  disabled?: boolean;
  onSubmit: (body: string) => boolean | void;
  onCancel?: () => void;
}) {
  const [body, setBody] = useState(initial);
  const [preview, setPreview] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const selection = useRef<{ start: number; end: number }>(undefined);
  const drafts = useContext(CommentDrafts);
  const id = useId();
  const original = useRef(initial);
  const dirty = onCancel && submitLabel === "儲存" ? body !== original.current : Boolean(body.trim());

  useLayoutEffect(() => {
    if (dirty) drafts?.add(id);
    return () => { drafts?.delete(id); };
  }, [dirty, drafts, id]);

  useLayoutEffect(() => {
    const range = selection.current;
    if (!range || !input.current) return;
    selection.current = undefined;
    input.current.focus();
    input.current.setSelectionRange(range.start, range.end);
  }, [body]);

  function applyFormat(index: number) {
    const field = input.current;
    if (!field) return;
    const { selectionStart: start, selectionEnd: end } = field;
    const [before, selected, after] = formats[index].wrap(body.slice(start, end));
    const prefix = index === 2 && start > 0 && body[start - 1] !== "\n" ? "\n" : "";
    const from = start + prefix.length + before.length;
    selection.current = { start: from, end: from + selected.length };
    setBody(body.slice(0, start) + prefix + before + selected + after + body.slice(end));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!body.trim() || disabled || onSubmit(body) === false) return;
    setBody("");
    setPreview(false);
  }

  return <form className="board-comment-form" onSubmit={submit}>
    <div className="board-comment-format" role="group" aria-label="Markdown 格式">
      {formats.map(({ name, Icon }, index) => (
        <button type="button" key={name} title={name} aria-label={name} disabled={preview || disabled}
          onMouseDown={event => event.preventDefault()} onClick={() => applyFormat(index)}>
          <Icon size={16} aria-hidden="true" />
        </button>
      ))}
      <button type="button" title="Markdown 預覽" aria-label="Markdown 預覽" aria-pressed={preview}
        onClick={() => {
          if (preview) requestAnimationFrame(() => input.current?.focus());
          setPreview(value => !value);
        }}><Eye size={16} aria-hidden="true" /></button>
    </div>
    <textarea ref={input} aria-label={label} placeholder={label} value={body} hidden={preview}
      readOnly={disabled} rows={compact ? 2 : 5} onChange={event => setBody(event.target.value)} />
    {preview && <div className="board-comment-preview" aria-label="Markdown 預覽內容">
      {body.trim() ? <MarkdownText text={body} /> : <p>尚無預覽內容</p>}
    </div>}
    <div className="board-comment-form-footer">
      <small>支援 Markdown</small>
      <div className="board-comment-actions">
        {onCancel && <button type="button" onClick={onCancel}>取消</button>}
        <button className="board-comment-primary" type="submit" disabled={!body.trim() || disabled}
          title={iconSubmit ? submitLabel : undefined} aria-label={iconSubmit ? submitLabel : undefined}>
          {iconSubmit ? <Send size={16} aria-hidden="true" /> : submitLabel}
        </button>
      </div>
    </div>
  </form>;
}
