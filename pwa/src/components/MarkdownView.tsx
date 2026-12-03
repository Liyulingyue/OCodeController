// Markdown 渲染（react-markdown + remark-gfm）；可在设置中关闭，退化为纯文本
// 代码块渲染成独立卡片：语言标签 + 行号槽 + 复制；超长自动折叠
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useState, type ReactNode } from 'react';

interface MarkdownViewProps {
  content: string;
  enabled: boolean;
}

/** 取出 mdast 节点里的纯文本（复制按钮用） */
function nodeText(node: unknown): string {
  if (node == null) return '';
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join('');
  if (typeof node === 'object') {
    const props = (node as { props?: { children?: ReactNode } }).props;
    if (props) return nodeText(props.children);
  }
  return '';
}

/** 代码块卡片：头部（语言标签 + 折叠 + 复制）+ 行号槽 + 代码体 */
function CodeCard({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const child = Array.isArray(children) ? children[0] : children;
  const cls = (child as { props?: { className?: string } })?.props?.className || '';
  const lang = /language-([\w+#-]+)/.exec(cls)?.[1] || '';
  const text = nodeText(child);
  const lines = text.split('\n');
  const long = lines.length > 18;

  async function copy() {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* 非安全上下文下剪贴板不可用，忽略 */
    }
  }

  return (
    <div className="my-2.5 overflow-hidden rounded-xl border border-line-light bg-code-bg">
      <div className="flex items-center justify-between gap-2 bg-code-header px-3 py-1.5">
        <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-code-header-fg">
          {lang || 'code'}
        </span>
        <div className="flex items-center gap-1">
          {long && (
            <button
              onClick={() => setExpanded((v) => !v)}
              className="rounded px-1.5 py-0.5 text-[11px] text-code-header-fg transition-colors hover:bg-hover hover:text-secondary"
            >
              {expanded ? '收起' : `展开全部 ${lines.length} 行`}
            </button>
          )}
          {text && (
            <button
              onClick={() => void copy()}
              className="rounded px-1.5 py-0.5 text-[11px] text-code-header-fg transition-colors hover:bg-hover hover:text-secondary"
            >
              {copied ? '已复制' : '复制'}
            </button>
          )}
        </div>
      </div>
      <div className={`code-body ${long && !expanded ? 'max-h-[300px] overflow-hidden' : ''}`}>
        <div className="code-gutter" aria-hidden>
          {lines.map((_, i) => (
            <span key={i}>{i + 1}</span>
          ))}
        </div>
        <pre className="code-lines">
          {lines.map((l, i) => (
            <span className="code-line" key={i}>
              {l || ' '}
            </span>
          ))}
        </pre>
      </div>
    </div>
  );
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
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ pre: CodeCard }}>
        {content}
      </ReactMarkdown>
    </div>
  );
}
