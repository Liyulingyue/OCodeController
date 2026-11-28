// 会话列表：工作状态蓝点 / 未读红点+计数 / 草稿标记
import { Link, useNavigate } from 'react-router';
import { useSessions } from '../stores/sessions';
import { useBackends } from '../stores/backends';

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function SessionsPage() {
  const sessions = useSessions((s) => s.sessions);
  const backends = useBackends((s) => s.backends);
  const enter = useSessions((s) => s.enter);
  const navigate = useNavigate();

  function openSession(id: string) {
    enter(id);
    navigate(`/chat/${id}`);
  }

  return (
    <div className="min-h-full">
      <header className="pt-safe sticky top-0 z-20 flex items-center justify-between border-b border-line bg-surface px-4 pb-2 pt-3">
        <h1 className="text-lg font-semibold">会话</h1>
        <Link to="/sessions/new" className="text-xl text-accent" aria-label="新建会话">
          ＋
        </Link>
      </header>

      {backends.length === 0 ? (
        <div className="flex flex-col items-center gap-3 px-8 py-16 text-center">
          <p className="text-sm text-secondary">请先在「后端」页签添加一个 OpenCode 后端</p>
          <Link to="/backends/new" className="rounded-full bg-accent px-5 py-2 text-sm font-medium text-white">
            去添加
          </Link>
        </div>
      ) : sessions.length === 0 ? (
        <div className="flex flex-col items-center gap-3 px-8 py-16 text-center">
          <p className="text-sm text-secondary">还没有会话，创建一个开始使用</p>
          <Link to="/sessions/new" className="rounded-full bg-accent px-5 py-2 text-sm font-medium text-white">
            新建会话
          </Link>
        </div>
      ) : (
        <ul className="space-y-2 p-3">
          {sessions.map((s) => {
            const backend = backends.find((b) => b.id === s.backendId);
            const initial = (s.title || '?').trim().charAt(0).toUpperCase();
            return (
              <li key={s.id}>
                <div
                  className="flex items-center gap-3 rounded-xl border border-line-light bg-surface p-3"
                  role="button"
                  tabIndex={0}
                  onClick={() => openSession(s.id)}
                  onKeyDown={(e) => e.key === 'Enter' && openSession(s.id)}
                >
                  <div className="relative shrink-0">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-accent/15 text-sm font-semibold text-accent">
                      {initial}
                    </div>
                    {s.isWorking && (
                      <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-surface bg-working" />
                    )}
                    {!s.isWorking && s.unreadCount > 0 && (
                      <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-surface bg-unread" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[15px] font-medium">{s.title || '未命名会话'}</span>
                      {s.hasDraft && (
                        <span className="shrink-0 rounded bg-line-light px-1.5 py-0.5 text-[10px] text-secondary">
                          草稿
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-secondary">
                      {backend?.notes || backend?.url || '（未绑定后端）'} · {s.directory || '/'}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted">{formatTime(s.lastAccess)}</p>
                  </div>
                  {s.unreadCount > 0 && (
                    <span className="shrink-0 rounded-full bg-unread px-2 py-0.5 text-[11px] font-medium text-white">
                      {s.unreadCount > 99 ? '99+' : s.unreadCount}
                    </span>
                  )}
                  <button
                    className="shrink-0 text-xs text-accent"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate(`/sessions/${s.id}/edit`);
                    }}
                  >
                    配置
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
