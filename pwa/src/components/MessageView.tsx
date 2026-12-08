// 单条消息视图
// - 用户：右对齐中性气泡（最大 92%）
// - 助手：无气泡、全宽左对齐；思考折叠卡 + 工具调用卡片
// - 操作行（时间戳 / 信息 / 复制 / 再问）：桌面 hover 才显形，触屏常驻
import { memo, useState } from 'react';
import type { DisplayMessage } from '../chat/display';
import { buildBlocks, plainText, splitThink } from '../chat/messageBlocks';
import MarkdownView from './MarkdownView';
import ToolCard from './ToolCard';
import { useSettings } from '../stores/settings';

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 思考折叠卡 */
function ThoughtCard({ content }: { content: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="my-2 overflow-hidden rounded-2xl bg-reasoning">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-1.5 px-3.5 py-2.5 text-left text-xs font-medium text-secondary transition-colors hover:text-primary"
      >
        <span
          className={`inline-block transition-transform duration-200 ${open ? 'rotate-90' : ''}`}
          aria-hidden
        >
          ›
        </span>
        思考
      </button>
      {open && (
        <div className="border-t border-line-light px-3.5 py-3">
          <pre className="max-h-[50vh] overflow-y-auto whitespace-pre-wrap break-words text-[13px] leading-relaxed text-secondary">
            {content}
          </pre>
        </div>
      )}
    </div>
  );
}

export default memo(function MessageView({
  message,
  onResend,
}: {
  message: DisplayMessage;
  /** 「再问」：把这条用户消息填回输入框 */
  onResend?: (text: string) => void;
}) {
  const { immersive, enableMarkdown, displayUsername } = useSettings();
  const [copied, setCopied] = useState(false);
  const [showInfo, setShowInfo] = useState(false);

  const copyable = message.raw ? plainText(message.raw).trim() : '';
  async function copy() {
    if (!copyable) return;
    try {
      await navigator.clipboard.writeText(copyable);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* 剪贴板不可用（非安全上下文）时忽略 */
    }
  }

  const isUser = message.role === 'user';
  const model = message.model?.split('/').pop();
  const elapsed =
    message.raw?.info.time?.completed && message.raw.info.time.created
      ? Math.max(0, message.raw.info.time.completed - message.raw.info.time.created)
      : undefined;

  return (
    <div className="group w-full px-1">
      {!immersive && (
        <div className="flex w-full pb-0.5 pt-2 text-[11px] text-muted">
          {isUser ? (
            <span className="ml-auto">
              {displayUsername || 'User'} · {formatTime(message.timestamp)}
            </span>
          ) : (
            <span>
              {model && <span className="text-accent">{model} · </span>}
              {formatTime(message.timestamp)}
            </span>
          )}
        </div>
      )}

      {isUser ? (
        <div className="flex justify-end">
          <div className="max-w-[92%] whitespace-pre-wrap break-words rounded-2xl bg-user-bubble px-4 py-2.5 text-[15px] leading-7 text-user-fg">
            {message.raw ? plainText(message.raw) : ''}
          </div>
        </div>
      ) : message.isLoading ? (
        <div className="flex items-center gap-1.5 py-1 text-[13px] text-secondary">
          <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-line border-t-accent" />
          思考中…
        </div>
      ) : message.error ? (
        <div className="rounded-2xl border border-unread/30 bg-unread/5 px-3.5 py-3">
          <div className="flex items-center gap-1.5 text-[12px] font-medium text-unread">
            <span aria-hidden>⚠</span>
            回复失败
          </div>
          <p className="mt-1 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-secondary">
            {message.error}
          </p>
        </div>
      ) : message.streamText !== undefined || message.streamReasoning !== undefined ? (
        <div className="w-full">
          {message.streamReasoning && (
            <div className="my-2 overflow-hidden rounded-2xl bg-reasoning">
              <div className="flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-secondary">
                <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
                思考中…
              </div>
              <div className="max-h-[50vh] overflow-y-auto border-t border-line-light px-3.5 py-3">
                <pre className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-secondary">
                  {message.streamReasoning}
                </pre>
              </div>
            </div>
          )}
          {message.streamText &&
            splitThink(message.streamText).map((seg, i) =>
              seg.kind === 'thought' ? (
                seg.closed ? (
                  // 这一块说完了 → 折叠
                  <ThoughtCard key={`t${i}`} content={seg.content} />
                ) : (
                  // 还在说 → 展开给用户看
                  <div key={`t${i}`} className="my-2 overflow-hidden rounded-2xl bg-reasoning">
                    <div className="flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-secondary">
                      <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
                      思考中…
                    </div>
                    <div className="max-h-[50vh] overflow-y-auto border-t border-line-light px-3.5 py-3">
                      <pre className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-secondary">
                        {seg.content}
                      </pre>
                    </div>
                  </div>
                )
              ) : (
                <MarkdownView key={`m${i}`} content={seg.content} enabled={enableMarkdown} />
              ),
            )}
          <span className="mt-0.5 inline-block h-4 w-0.5 animate-pulse bg-accent" />
        </div>
      ) : (
        <div className="w-full">
          {message.raw &&
            buildBlocks(message.raw).map((block, i) => {
              if (block.kind === 'text') {
                return block.content.trim() ? (
                  <MarkdownView key={i} content={block.content} enabled={enableMarkdown} />
                ) : null;
              }
              if (block.kind === 'thought') {
                return <ThoughtCard key={i} content={block.content} />;
              }
              return <ToolCard key={i} items={block.items} />;
            })}
        </div>
      )}

      {/* 操作行：时间戳 + 信息 + 复制 + 再问 */}
      {!message.isLoading && (
        <div
          className={`msg-actions mt-1 flex h-5 items-center gap-2.5 text-[10px] text-muted ${
            isUser ? 'justify-end' : 'justify-start'
          }`}
        >
          <span className="tabular-nums">{formatTime(message.timestamp)}</span>
          {(model || elapsed !== undefined) && (
            <button
              onClick={() => setShowInfo((v) => !v)}
              className="rounded px-1 transition-colors hover:bg-hover hover:text-secondary"
            >
              信息
            </button>
          )}
          {copyable && (
            <button
              onClick={() => void copy()}
              className="rounded px-1 transition-colors hover:bg-hover hover:text-secondary"
            >
              {copied ? '已复制' : '复制'}
            </button>
          )}
          {isUser && onResend && copyable && (
            <button
              onClick={() => onResend(copyable)}
              className="rounded px-1 transition-colors hover:bg-hover hover:text-secondary"
            >
              再问
            </button>
          )}
          {showInfo && (
            <span className="rounded bg-hover px-1.5 py-0.5 text-[10px] text-secondary">
              {model ? `模型 ${model}` : ''}
              {model && elapsed !== undefined ? ' · ' : ''}
              {elapsed !== undefined ? `耗时 ${(elapsed / 1000).toFixed(1)}s` : ''}
            </span>
          )}
        </div>
      )}
    </div>
  );
});
