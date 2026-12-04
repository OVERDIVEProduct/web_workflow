import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import "./markdownText.css";

export default function MarkdownText({ text, bullets }: { text: string; bullets?: boolean }) {
  // Keep the stored source intact when the existing list style is enabled.
  const source = bullets ? text.split("\n").map(line => `- ${line}`).join("\n") : text;
  return <div className="annotation-markdown">
    <Markdown remarkPlugins={[remarkGfm]} skipHtml disallowedElements={["img"]}
      components={{
        a: ({ children, href, title }) => <a className="nodrag nopan" href={href} title={title}
          target="_blank" rel="noopener noreferrer" onDoubleClick={event => event.stopPropagation()}>{children}</a>,
      }}>
      {source}
    </Markdown>
  </div>;
}
