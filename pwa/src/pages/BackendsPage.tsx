// 后端管理：列表（点卡片进配置；打开 Web UI 的入口在配置页里）
import { Link, useNavigate } from 'react-router';
import { useBackends, type Backend } from '../stores/backends';
import PageHeader from '../components/PageHeader';

function BackendCard({ b }: { b: Backend }) {
  const navigate = useNavigate();
  return (
    <li>
      <button
        className="w-full rounded-xl border border-line-light bg-surface p-3.5 text-left transition-colors hover:bg-page"
        onClick={() => navigate(`/backends/${b.id}/edit`)}
      >
        <div className="flex items-center gap-2">
          <span className="truncate text-[15px] font-medium">{b.notes || b.url}</span>
          {b.source === 'container' && (
            <span className="shrink-0 rounded bg-accent/10 px-1.5 py-0.5 text-[10px] text-accent">
              远
            </span>
          )}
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
          <span className="ml-auto shrink-0 text-[11px] text-accent">配置 →</span>
        </div>
      </button>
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
        点击后端进入配置；配置页里可打开该后端的 Web UI
      </p>
    </div>
  );
}
