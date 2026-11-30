// 单条消息视图：用户气泡 / 助手气泡（含可折叠的思考与执行过程）
import { useState } from 'react';
import type { DisplayMessage } from '../chat/display';
import { buildBlocks, plainText } from '../chat/messageBlocks';
import MarkdownView from './MarkdownView';
import { useSettings } from '../stores/settings';

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function Collapsible({ label, content }: { label: string; content: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="my-0.5 w-full">
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full rounded bg-line-light px-2 py-1.5 text-center text-[11px] text-secondary"
      >
        {label}（{open ? '收起' : '展开'}）
      </button>
      {open && (
        <pre className="mt-1 whitespace-pre-wrap rounded bg-code-bg px-2.5 py-2 text-left text-xs text-secondary">
          {content}
        </pre>
      )}
    </div>
  );
}

export default function MessageView({ message }: { message: DisplayMessage }) {
  const { immersive, enableMarkdown, displayUsername } = useSettings();

  return (
    <div className="w-full px-2.5">
      {!immersive && (
        <div className="flex w-full px-1 pb-0.5 pt-2 text-[11px] text-muted">
          {message.role === 'user' ? (
            <span className="ml-auto">
              {displayUsername || 'User'} · {formatTime(message.timestamp)}
            </span>
          ) : (
            <span>
              {message.model && (
                <span className="text-accent">{message.model.split('/').pop()} · </span>
              )}
              {formatTime(message.timestamp)}
            </span>
          )}
        </div>
      )}

      {message.role === 'user' ? (
        <div className="flex justify-end">
          <div className="max-w-[75%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-user-bubble px-3 py-2 text-[15px] text-primary">
            {message.raw ? plainText(message.raw) : ''}
          </div>
        </div>
      ) : (
        <div className="flex w-full items-start gap-2">
          <div
            className="mt-2 flex h-9 w-9 shrink-0 items-center justify-center rounded bg-accent text-xs font-bold text-white"
            aria-hidden
          >
            AI
          </div>
          <div className="max-w-[82%] min-w-0 flex-1">
            {message.isLoading ? (
              <div className="rounded-2xl rounded-tl-sm bg-surface px-3 py-2.5">
                <div className="flex items-center gap-1.5 text-[13px] text-secondary">
                  <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-line border-t-accent" />
                  思考中…
                </div>
                <p className="mt-1.5 text-[10px] text-muted">
                  如果长时间没有回复，请检查目标模型是否欠费或速率限制…
                </p>
              </div>
            ) : message.error ? (
              <div className="rounded-2xl rounded-tl-sm border border-unread/30 bg-surface px-3 py-2 text-sm text-unread">
                {message.error}
              </div>
            ) : message.streamText !== undefined || message.streamReasoning !== undefined ? (
              <div className="rounded-2xl rounded-tl-sm bg-surface px-3 py-2">
                {message.streamReasoning && (
                  <div className="mb-1.5 w-full">
                    <div className="rounded bg-line-light px-2 py-1 text-[11px] text-secondary">
                      思考中…（实时）
                    </div>
                    <pre className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap rounded bg-code-bg px-2.5 py-2 text-left text-xs text-secondary">
                      {message.streamReasoning}
                    </pre>
                  </div>
                )}
                {message.streamText && (
                  <MarkdownView content={message.streamText} enabled={enableMarkdown} />
                )}
                <span className="mt-0.5 inline-block h-4 w-0.5 animate-pulse bg-accent" />
              </div>
            ) : (
              <div className="rounded-2xl rounded-tl-sm bg-surface px-3 py-2">
                {message.raw && buildBlocks(message.raw).map((block, i) => {
                  if (block.kind === 'text') {
                    return block.content.trim() ? (
                      <MarkdownView key={i} content={block.content} enabled={enableMarkdown} />
                    ) : null;
                  }
                  if (block.kind === 'thought') {
                    return <Collapsible key={i} label="思考" content={block.content} />;
                  }
                  return <Collapsible key={i} label="执行过程" content={block.content} />;
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
