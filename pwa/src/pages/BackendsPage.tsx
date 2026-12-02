// 后端管理：列表
import { Link, useNavigate } from 'react-router';
import { useBackends } from '../stores/backends';
import PageHeader from '../components/PageHeader';

export default function BackendsPage() {
  const backends = useBackends((s) => s.backends);
  const navigate = useNavigate();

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
            <li
              key={b.id}
              className="rounded-xl border border-line-light bg-surface p-3.5"
              role="button"
              tabIndex={0}
              onClick={() => window.open(b.url, '_blank', 'noopener')}
              onKeyDown={(e) => e.key === 'Enter' && window.open(b.url, '_blank', 'noopener')}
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
                <button
                  className="text-xs text-accent"
                  onClick={(e) => {
                    e.stopPropagation();
                    navigate(`/backends/${b.id}/edit`);
                  }}
                >
                  配置
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="px-5 pb-4 text-center text-[11px] text-muted">
        点击卡片在新窗口打开该后端的 OpenCode Web UI
      </p>
    </div>
  );
}
