// 会话列表：工作状态蓝点 / 未读红点+计数 / 草稿标记 / 可展开的子会话（agent 派生的子代理）
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import PageHeader from '../components/PageHeader';
import { useSessions } from '../stores/sessions';
import { useBackends } from '../stores/backends';
import { opencodeApi } from '../api/opencodeClient';
import type { OpenCodeSession } from '../api/types';

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface SubState {
  loading?: boolean;
  items?: OpenCodeSession[];
}

/** 子会话缓存：按"本地会话 id"缓存，避免重复请求 */
const subCache = new Map<string, OpenCodeSession[]>();

export default function SessionsPage() {
  const sessions = useSessions((s) => s.sessions);
  const backends = useBackends((s) => s.backends);
  const enter = useSessions((s) => s.enter);
  const addSession = useSessions((s) => s.add);
  const navigate = useNavigate();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [subs, setSubs] = useState<Record<string, SubState>>({});

  function openSession(id: string) {
    enter(id);
    navigate(`/chat/${id}`);
  }

  async function toggleSubs(localId: string, remoteId: string, backendId: string) {
    if (expanded[localId]) {
      setExpanded((prev) => ({ ...prev, [localId]: false }));
      return;
    }
    setExpanded((prev) => ({ ...prev, [localId]: true }));
    const cached = subCache.get(localId);
    if (cached) {
      setSubs((prev) => ({ ...prev, [localId]: { items: cached } }));
      return;
    }
    setSubs((prev) => ({ ...prev, [localId]: { loading: true } }));
    const backend = backends.find((b) => b.id === backendId);
    if (!backend) {
      setSubs((prev) => ({ ...prev, [localId]: { items: [] } }));
      return;
    }
    try {
      const items = await opencodeApi.listSessions(backend, { parentID: remoteId, limit: 50 });
      subCache.set(localId, items);
      setSubs((prev) => ({ ...prev, [localId]: { items } }));
    } catch (e) {
      console.warn('[sessions] 加载子会话失败:', e);
      setSubs((prev) => ({ ...prev, [localId]: { items: [] } }));
    }
  }

  /** 打开子会话：创建一条绑定该远程 id 的本地会话记录 */
  function openSubSession(parentLocalId: string, sub: OpenCodeSession) {
    const parent = sessions.find((s) => s.id === parentLocalId);
    if (!parent) return;
    const existing = sessions.find((s) => s.remoteSessionId === sub.id);
    if (existing) {
      openSession(existing.id);
      return;
    }
    const created = addSession({
      title: sub.title,
      backendId: parent.backendId,
      directory: sub.directory || parent.directory,
      remoteSessionId: sub.id,
    });
    navigate(`/chat/${created.id}`);
  }

  return (
    <div className="min-h-full">
      <PageHeader
        hideTitleOnDesktop
        title="会话"
        right={
          <Link
            to="/sessions/new"
            className="flex h-8 w-8 items-center justify-center rounded-full text-xl text-accent transition-colors hover:bg-page"
            aria-label="新建会话"
          >
            ＋
          </Link>
        }
      />

      {backends.length === 0 ? (
        <div className="flex flex-col items-center gap-3 px-8 py-16 text-center">
          <p className="text-sm text-secondary">请先在「后端」页签添加一个 OpenCode 后端</p>
          <Link
            to="/backends/new"
            className="rounded-full bg-accent px-5 py-2 text-sm font-medium text-white"
          >
            去添加
          </Link>
        </div>
      ) : sessions.length === 0 ? (
        <div className="flex flex-col items-center gap-3 px-8 py-16 text-center">
          <p className="text-sm text-secondary">还没有会话，创建一个开始使用</p>
          <Link
            to="/sessions/new"
            className="rounded-full bg-accent px-5 py-2 text-sm font-medium text-white"
          >
            新建会话
          </Link>
        </div>
      ) : (
        <ul className="space-y-2 p-3">
          {sessions.map((s) => {
            const backend = backends.find((b) => b.id === s.backendId);
            const isOpen = !!expanded[s.id];
            const subState = subs[s.id];
            const subItems = subState?.items;
            const hasSubs = subItems && subItems.length > 0;
            return (
              <li key={s.id}>
                <div
                  className="rounded-xl border border-line-light bg-surface p-3"
                >
                  <div
                    className="flex items-center gap-2"
                    role="button"
                    tabIndex={0}
                    onClick={() => openSession(s.id)}
                    onKeyDown={(e) => e.key === 'Enter' && openSession(s.id)}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        {(s.isWorking || s.unreadCount > 0) && (
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              s.isWorking ? 'bg-working' : 'bg-unread'
                            }`}
                          />
                        )}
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

                  {/* 子会话（agent 派生的子代理） */}
                  {s.remoteSessionId && (
                    <button
                      className="mt-1.5 flex w-full items-center gap-1 text-[11px] text-muted"
                      onClick={() => toggleSubs(s.id, s.remoteSessionId!, s.backendId)}
                    >
                      <span className={`transition-transform ${isOpen ? 'rotate-90' : ''}`}>›</span>
                      {subState?.loading
                        ? '加载子会话…'
                        : hasSubs
                          ? `${subItems!.length} 个子会话`
                          : isOpen
                            ? '无子会话'
                            : '子会话'}
                    </button>
                  )}

                  {isOpen && subItems && (
                    <ul className="mt-1 space-y-1 border-l border-line pl-3">
                      {subItems.length === 0 && (
                        <li className="py-1 text-[11px] text-muted">该会话没有子会话</li>
                      )}
                      {subItems.map((sub) => (
                        <li key={sub.id}>
                          <button
                            className="w-full rounded-lg bg-page px-2.5 py-1.5 text-left"
                            onClick={() => openSubSession(s.id, sub)}
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-[12px]">{sub.title}</span>
                              {sub.agent && (
                                <span className="shrink-0 rounded bg-line-light px-1 py-0.5 text-[9px] text-secondary">
                                  {sub.agent}
                                </span>
                              )}
                              {sub.outcome === 'failed' && (
                                <span className="shrink-0 rounded bg-unread/15 px-1 py-0.5 text-[9px] text-unread">
                                  失败
                                </span>
                              )}
                            </div>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
