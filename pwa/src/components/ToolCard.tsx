// 工具调用卡片：一条工具 = 一行；连续的工具归到一张卡里；点行展开输出/错误
import { useState } from 'react';
import { summarizeTools, type ToolEntry, type ToolStatus } from '../chat/messageBlocks';

const STATUS_META: Record<ToolStatus, { label: string; cls: string; glyph: string }> = {
  completed: { label: '完成', cls: 'text-emerald-600', glyph: '✓' },
  error: { label: '失败', cls: 'text-unread', glyph: '✗' },
  running: { label: '执行中', cls: 'text-secondary', glyph: '⟳' },
  pending: { label: '等待', cls: 'text-amber-600', glyph: '○' },
};

function formatDuration(ms?: number): string {
  if (ms === undefined) return '';
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms / 60_000)}m`;
}

export default function ToolCard({ items }: { items: ToolEntry[] }) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const single = items.length === 1 ? items[0] : null;
  // 整组的状态取最"坏"的
  const groupStatus: ToolStatus = items.some((i) => i.status === 'error')
    ? 'error'
    : items.some((i) => i.status === 'running')
      ? 'running'
      : items.some((i) => i.status === 'pending')
        ? 'pending'
        : 'completed';
  const meta = STATUS_META[groupStatus];
  const totalDuration = items.reduce((sum, i) => sum + (i.duration ?? 0), 0);

  return (
    <div className="my-2 overflow-hidden rounded-[20px] bg-tool">
      {/* 头部：单条工具显示标题，多条显示分组摘要 */}
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-tool-hover"
      >
        <span
          className={`inline-block shrink-0 text-[11px] transition-transform duration-200 ${
            open ? 'rotate-90' : ''
          }`}
          aria-hidden
        >
          ›
        </span>
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
          {single ? single.title : summarizeTools(items)}
        </span>
        {totalDuration > 0 && (
          <span className="shrink-0 text-[11px] tabular-nums text-muted">{formatDuration(totalDuration)}</span>
        )}
        <span className={`shrink-0 text-[11px] ${meta.cls}`} title={meta.label}>
          {groupStatus === 'running' ? <span className="inline-block animate-spin">⟳</span> : meta.glyph}
        </span>
      </button>

      {open && (
        <div className="border-t border-line-light">
          {items.map((item) => {
            const m = STATUS_META[item.status];
            const isOpen = expanded === item.id;
            const detail = item.error || item.output;
            return (
              <div key={item.id} className="border-b border-line-light last:border-b-0">
                <button
                  onClick={() => setExpanded(isOpen ? null : item.id)}
                  className="flex w-full items-center gap-2 px-3.5 py-2 text-left transition-colors hover:bg-tool-hover"
                >
                  <span className={`shrink-0 text-[11px] ${m.cls}`} title={m.label}>
                    {item.status === 'running' ? (
                      <span className="inline-block animate-spin">⟳</span>
                    ) : (
                      m.glyph
                    )}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[12px]">{item.title}</span>
                  <span className="shrink-0 font-mono text-[10px] text-muted">{item.name}</span>
                  {item.duration !== undefined && (
                    <span className="shrink-0 text-[10px] tabular-nums text-muted">
                      {formatDuration(item.duration)}
                    </span>
                  )}
                </button>
                {isOpen && detail && (
                  <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words px-3.5 pb-2.5 text-[11px] leading-relaxed text-secondary">
                    {detail}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
