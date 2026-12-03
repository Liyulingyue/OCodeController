// 后端管理：列表（点卡片展开详情，网页入口用独立按钮）
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useBackends, type Backend } from '../stores/backends';
import PageHeader from '../components/PageHeader';

function BackendCard({ b }: { b: Backend }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();

  return (
    <li className="overflow-hidden rounded-xl border border-line-light bg-surface">
      {/* 整卡可点：展开 / 收起详情 */}
      <button
        className="w-full p-3.5 text-left transition-colors hover:bg-page"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <div className="flex items-center gap-2">
          <span className="truncate text-[15px] font-medium">{b.notes || b.url}</span>
          {b.source === 'container' && (
            <span className="shrink-0 rounded bg-accent/10 px-1.5 py-0.5 text-[10px] text-accent">
              远
            </span>
          )}
          <span
            className={`ml-auto shrink-0 text-secondary transition-transform duration-200 ${
              open ? 'rotate-90' : ''
            }`}
            aria-hidden
          >
            ›
          </span>
        </div>
        <p className="mt-1 truncate text-xs text-secondary">{b.url}</p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {b.alias && (
            <span className="rounded bg-accent/10 px-1.5 py-0.5 text-[10px] text-accent">
              /oc/{b.alias}
            </span>
          )}
          <span className="rounded bg-line-light px-1.5 py-0.5 text-[10px] text-secondary">
            {b.authToken ? '已配置鉴权' : '无鉴权'}
          </span>
          {b.syncEnabled === false && (
            <span className="rounded bg-line-light px-1.5 py-0.5 text-[10px] text-muted">
              不同步
            </span>
          )}
        </div>
      </button>

      {/* 展开的详情 */}
      {open && (
        <div className="border-t border-line-light px-3.5 pb-3 pt-2.5">
          <dl className="space-y-1.5 text-[12px]">
            <div className="flex gap-2">
              <dt className="w-16 shrink-0 text-muted">地址</dt>
              <dd className="min-w-0 flex-1 break-all">{b.url}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="w-16 shrink-0 text-muted">鉴权</dt>
              <dd className="min-w-0 flex-1 break-all">
                {b.authToken ? `${b.username || 'opencode'} / ••••••••` : '无'}
              </dd>
            </div>
            <div className="flex gap-2">
              <dt className="w-16 shrink-0 text-muted">别名</dt>
              <dd className="min-w-0 flex-1 break-all">
                {b.alias ? (
                  <>
                    /oc/{b.alias}
                    {b.viaAlias ? '（经别名访问）' : '（未启用别名访问）'}
                  </>
                ) : (
                  '未设置'
                )}
              </dd>
            </div>
            <div className="flex gap-2">
              <dt className="w-16 shrink-0 text-muted">云同步</dt>
              <dd className="min-w-0 flex-1">{b.syncEnabled === false ? '不参与同步' : '参与同步'}</dd>
            </div>
          </dl>

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <a
              href={b.url}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg border border-line px-2.5 py-1.5 text-xs text-secondary transition-colors hover:bg-page"
            >
              打开 Web UI ↗
            </a>
            <button
              className="rounded-lg border border-line px-2.5 py-1.5 text-xs text-secondary transition-colors hover:bg-page"
              onClick={() => navigate(`/backends/${b.id}/edit`)}
            >
              配置
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

export default function BackendsPage() {
  const backends = useBackends((s) => s.backends);

  return (
    <div className="min-h-full">
      <PageHeader
        hideTitleOnDesktop
        title="后端"
        right={
          <Link
            to="/backends/new"
            className="flex h-8 w-8 items-center justify-center rounded-full text-xl text-accent transition-colors hover:bg-page"
            aria-label="新增后端"
          >
            ＋
          </Link>
        }
      />

      {backends.length === 0 ? (
        <div className="flex flex-col items-center gap-3 px-8 py-16 text-center">
          <p className="text-sm text-secondary">还没有配置任何 OpenCode 后端</p>
          <Link
            to="/backends/new"
            className="rounded-full bg-accent px-5 py-2 text-sm font-medium text-white"
          >
            添加后端
          </Link>
        </div>
      ) : (
        <ul className="space-y-2 p-3">
          {backends.map((b) => (
            <BackendCard key={b.id} b={b} />
          ))}
        </ul>
      )}
      <p className="px-5 pb-4 text-center text-[11px] text-muted">
        点击卡片展开详情；「打开 Web UI」会在新窗口打开该后端
      </p>
    </div>
  );
}
