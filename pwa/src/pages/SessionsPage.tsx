// 会话列表：置顶区 / 进行中区 / 按目录分组
// - 排序键 = 用户最后一次发言（agent 输出不顶位）
// - 工作状态蓝点 / 未读红点+计数 / 草稿标记 / 可展开的子会话（agent 派生的子代理）
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import PageHeader from '../components/PageHeader';
import { useSessions } from '../stores/sessions';
import { useBackends } from '../stores/backends';
import { opencodeApi } from '../api/opencodeClient';
import type { OpenCodeSession } from '../api/types';

interface SubState {
  loading?: boolean;
  items?: OpenCodeSession[];
}

/** 子会话缓存：按"本地会话 id"缓存，避免重复请求 */
const subCache = new Map<string, OpenCodeSession[]>();

/** 相对时间（列表用，比绝对时间省地方） */
function relativeTime(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86400_000) return `${Math.floor(diff / 3600_000)} 小时前`;
  const d = new Date(ts);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const yesterday = new Date(now.getTime() - 86400_000);
  if (d.toDateString() === yesterday.toDateString()) return '昨天';
  if (d.getFullYear() === now.getFullYear()) return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 分组小节：标题（sticky）+ 计数 */
function GroupHeader({ title, count }: { title: string; count: number }) {
  return (
    <div className="sticky top-0 z-10 flex items-center gap-1.5 bg-page/95 px-3 py-1.5 text-[11px] font-medium text-secondary backdrop-blur">
      <span className="truncate">{title}</span>
      <span className="text-muted">{count}</span>
    </div>
  );
}

export default function SessionsPage() {
  const sessions = useSessions((s) => s.sessions);
  const backends = useBackends((s) => s.backends);
  const enter = useSessions((s) => s.enter);
  const addSession = useSessions((s) => s.add);
  const togglePin = useSessions((s) => s.togglePin);
  const navigate = useNavigate();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [subs, setSubs] = useState<Record<string, SubState>>({});

  /** 置顶 / 进行中 / 按目录分组（保持 store 已排好的顺序） */
  const { pinned, working, groups } = useMemo(() => {
    const p = sessions.filter((s) => s.pinned);
    const w = sessions.filter((s) => !s.pinned && s.isWorking);
    const rest = sessions.filter((s) => !s.pinned && !s.isWorking);
    const map = new Map<string, typeof rest>();
    for (const s of rest) {
      const key = s.directory || '/';
      const arr = map.get(key);
      if (arr) arr.push(s);
      else map.set(key, [s]);
    }
    return { pinned: p, working: w, groups: [...map.entries()] };
  }, [sessions]);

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

  /** 单条会话 */
  function renderSession(s: (typeof sessions)[number]) {
    const backend = backends.find((b) => b.id === s.backendId);
    const isOpen = !!expanded[s.id];
    const subState = subs[s.id];
    const subItems = subState?.items;
    const hasSubs = subItems && subItems.length > 0;
    return (
      <li key={s.id}>
        <div className="rounded-xl px-3 py-2 transition-colors hover:bg-surface">
          <div
            className="flex items-center gap-2"
            role="button"
            tabIndex={0}
            onClick={() => openSession(s.id)}
            onKeyDown={(e) => e.key === 'Enter' && openSession(s.id)}
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                {(s.isWorking || s.unreadCount > 0 || s.lastError) && (
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      s.isWorking ? 'bg-working' : 'bg-unread'
                    }`}
                  />
                )}
                <span className="truncate text-[14px] font-medium">{s.title || '未命名会话'}</span>
                {s.lastError && (
                  <span className="shrink-0 rounded bg-unread/15 px-1.5 py-0.5 text-[10px] text-unread">
                    出错
                  </span>
                )}
                {s.hasDraft && (
                  <span className="shrink-0 rounded bg-line-light px-1.5 py-0.5 text-[10px] text-secondary">
                    草稿
                  </span>
                )}
              </div>
              <p
                className={`mt-0.5 truncate text-[11px] ${s.lastError ? 'text-unread' : 'text-secondary'}`}
                title={s.lastError}
              >
                {s.lastError || backend?.notes || backend?.url || '（未绑定后端）'}
              </p>
            </div>
            {s.unreadCount > 0 && (
              <span className="shrink-0 rounded-full bg-unread px-2 py-0.5 text-[11px] font-medium text-white">
                {s.unreadCount > 99 ? '99+' : s.unreadCount}
              </span>
            )}
            <span className="shrink-0 text-[11px] tabular-nums text-muted">
              {relativeTime(s.lastUserMessageAt ?? s.lastAccess)}
            </span>
          </div>

          {/* 操作行：置顶 / 配置 / 子会话 */}
          <div className="mt-1 flex items-center gap-3 text-[11px]">
            <button
              className="text-muted transition-colors hover:text-accent"
              onClick={(e) => {
                e.stopPropagation();
                togglePin(s.id);
              }}
              title={s.pinned ? '取消置顶' : '置顶'}
              aria-label={s.pinned ? '取消置顶' : '置顶'}
            >
              {s.pinned ? '★ 已置顶' : '☆ 置顶'}
            </button>
            <button
              className="text-muted transition-colors hover:text-accent"
              onClick={(e) => {
                e.stopPropagation();
                navigate(`/sessions/${s.id}/edit`);
              }}
            >
              配置
            </button>
            {s.remoteSessionId && (
              <button
                className="text-muted transition-colors hover:text-accent"
                onClick={(e) => {
                  e.stopPropagation();
                  void toggleSubs(s.id, s.remoteSessionId!, s.backendId);
                }}
              >
                {subState?.loading
                  ? '加载子会话…'
                  : hasSubs
                    ? `${subItems!.length} 个子会话`
                    : isOpen
                      ? '无子会话'
                      : '子会话'}
              </button>
            )}
          </div>

          {/* 子会话（agent 派生的子代理） */}
          {isOpen && subItems && (
            <ul className="mt-1 space-y-1 border-l border-line pl-3">
              {subItems.length === 0 && (
                <li className="py-1 text-[11px] text-muted">该会话没有子会话</li>
              )}
              {subItems.map((sub) => (
                <li key={sub.id}>
                  <button
                    className="w-full rounded-lg bg-surface px-2.5 py-1.5 text-left"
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
        <div className="pb-6">
          {pinned.length > 0 && (
            <>
              <GroupHeader title="置顶" count={pinned.length} />
              <ul className="px-1 pb-1">{pinned.map(renderSession)}</ul>
            </>
          )}

          {working.length > 0 && (
            <>
              <GroupHeader title="进行中" count={working.length} />
              <ul className="px-1 pb-1">{working.map(renderSession)}</ul>
            </>
          )}

          {groups.map(([dir, items]) => (
            <div key={dir}>
              <GroupHeader title={dir} count={items.length} />
              <ul className="px-1 pb-1">{items.map(renderSession)}</ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
