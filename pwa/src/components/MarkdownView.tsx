// Markdown 渲染（react-markdown + remark-gfm）；可在设置中关闭，退化为纯文本
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface MarkdownViewProps {
  content: string;
  enabled: boolean;
}

export default function MarkdownView({ content, enabled }: MarkdownViewProps) {
  if (!enabled) {
    return (
      <div className="md-body whitespace-pre-wrap">
        <p>{content}</p>
      </div>
    );
  }
  return (
    <div className="md-body">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
    </div>
  );
}
