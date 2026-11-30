// 我的：账户（登录/注册/兑换）+ 配置云同步 + 设置入口
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { accountApi } from '../api/accountClient';
import { useAuth } from '../stores/auth';
import { useBackends } from '../stores/backends';
import { useSessions } from '../stores/sessions';
import type { SyncPayload } from '../api/types';

type Panel = 'login' | 'register';

function PlanBadge({ plan }: { plan: string }) {
  const color = plan === 'vip' ? 'bg-unread' : plan === 'member' ? 'bg-accent' : 'bg-line';
  return <span className={`rounded px-1.5 py-0.5 text-[10px] text-white ${color}`}>{plan}</span>;
}

export default function AccountPage() {
  const { token, user, serverUrl, expired, login, register, refreshMe, redeem, logout, setServerUrl, clearExpired } = useAuth();
  const backends = useBackends((s) => s.backends);
  const sessions = useSessions((s) => s.sessions);

  const [panel, setPanel] = useState<Panel>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [redeemCode, setRedeemCode] = useState('');
  const [customServer, setCustomServer] = useState('');
  const [showServerConfig, setShowServerConfig] = useState(false);

  useEffect(() => {
    if (token) void refreshMe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  /** 统一错误文案：401（token 失效）给出可读提示，其余用服务端消息 */
  function errorText(e: unknown): string {
    const status = (e as { status?: number } | null)?.status;
    if (status === 401) return '登录已过期，请重新登录';
    return e instanceof Error ? e.message : String(e);
  }

  async function submitAuth() {
    setNotice(null);
    clearExpired();
    if (!username.trim() || !password) {
      setNotice({ kind: 'err', text: '请填写用户名和密码' });
      return;
    }
    if (panel === 'register') {
      if (password.length < 6) {
        setNotice({ kind: 'err', text: '密码至少 6 位' });
        return;
      }
      if (password !== confirm) {
        setNotice({ kind: 'err', text: '两次输入的密码不一致' });
        return;
      }
    }
    setBusy(true);
    try {
      if (panel === 'login') {
        await login(username.trim(), password);
        setNotice({ kind: 'ok', text: '登录成功' });
      } else {
        await register(username.trim(), password);
        setPanel('login');
        setNotice({ kind: 'ok', text: '注册成功，请登录' });
      }
    } catch (e) {
      setNotice({ kind: 'err', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  async function doRedeem() {
    setNotice(null);
    setBusy(true);
    try {
      const msg = await redeem(redeemCode);
      setNotice({ kind: 'ok', text: msg });
      setRedeemCode('');
    } catch (e) {
      setNotice({ kind: 'err', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  function buildSyncPayload(): SyncPayload {
    return {
      backends: backends.map((b) => ({
        id: b.id,
        backend_url: b.url,
        username: b.username || null,
        auth_token: b.authToken || null,
        remark: b.notes || null,
      })),
      sessions: sessions.map((s) => {
        const backend = backends.find((b) => b.id === s.backendId);
        return {
          id: s.id,
          title: s.title || null,
          backend_url: backend?.url ?? null,
          backend_id: s.backendId || null,
          directory: s.directory || null,
          remote_session_id: s.remoteSessionId ?? null,
          preferred_model: s.preferredModel ?? null,
          last_access: new Date(s.lastAccess).toISOString(),
        };
      }),
    };
  }

  async function pushSync() {
    setNotice(null);
    if (!token) {
      setNotice({ kind: 'err', text: '请先登录' });
      return;
    }
    setBusy(true);
    try {
      await accountApi.pushSync(serverUrl, token, buildSyncPayload());
      setNotice({ kind: 'ok', text: `已保存 ${backends.length} 个后端，${sessions.length} 个会话` });
    } catch (e) {
      setNotice({ kind: 'err', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  async function pullSync() {
    setNotice(null);
    if (!token) {
      setNotice({ kind: 'err', text: '请先登录' });
      return;
    }
    setBusy(true);
    try {
      const remote = await accountApi.pullSync(serverUrl, token);
      // merge-add-only：按 url / id 去重，不覆盖本地（对齐 legacy 行为）
      const beStore = useBackends.getState();
      const seStore = useSessions.getState();
      let addedBackends = 0;
      for (const rb of remote.backends ?? []) {
        if (rb.backend_url && !beStore.backends.some((b) => b.url === rb.backend_url)) {
          beStore.add({
            url: rb.backend_url,
            username: rb.username || '',
            authToken: rb.auth_token || '',
            notes: rb.remark || '',
          });
          addedBackends++;
        }
      }
      let addedSessions = 0;
      const latestBackends = useBackends.getState().backends;
      for (const rs of remote.sessions ?? []) {
        if (seStore.sessions.some((s) => s.id === rs.id)) continue;
        const targetBackend = rs.backend_url
          ? latestBackends.find((b) => b.url === rs.backend_url)
          : undefined;
        useSessions.setState((state) => ({
          sessions: [
            {
              id: rs.id,
              title: rs.title || '未命名会话',
              backendId: targetBackend?.id || rs.backend_id || '',
              directory: rs.directory || '/',
              remoteSessionId: rs.remote_session_id || undefined,
              preferredModel: rs.preferred_model || undefined,
              lastAccess: rs.last_access ? new Date(rs.last_access).getTime() : Date.now(),
              isWorking: false,
              unreadCount: 0,
            },
            ...state.sessions,
          ],
        }));
        addedSessions++;
      }
      setNotice({ kind: 'ok', text: `已拉取：新增 ${addedBackends} 个后端，${addedSessions} 个会话` });
    } catch (e) {
      setNotice({ kind: 'err', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-full pb-6">
      <header className="pt-safe sticky top-0 z-20 flex items-center justify-between border-b border-line bg-surface px-4 pb-2 pt-3">
        <h1 className="text-lg font-semibold">我的</h1>
        <button className="text-xs text-secondary" onClick={() => setShowServerConfig((v) => !v)}>
          {showServerConfig ? '收起' : '账户服务器'}
        </button>
      </header>

      {showServerConfig && (
        <div className="mx-3 mt-3 rounded-xl border border-line-light bg-surface p-3.5">
          <p className="mb-2 text-xs text-secondary">账户服务器地址（切换会退出登录）</p>
          <div className="flex gap-2">
            <input
              value={customServer || serverUrl}
              onChange={(e) => setCustomServer(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-line bg-page px-3 py-2 text-sm outline-none focus:border-accent"
              inputMode="url"
            />
            <button
              className="shrink-0 rounded-lg bg-accent px-3 text-sm text-white"
              onClick={() => {
                const url = (customServer || serverUrl).trim();
                if (url && !url.startsWith('https://')) {
                  setNotice({ kind: 'err', text: 'HTTPS 页面只能使用 https:// 账户服务器（Mixed Content 限制）' });
                  return;
                }
                setServerUrl(url);
                setShowServerConfig(false);
              }}
            >
              保存
            </button>
          </div>
        </div>
      )}

      {!token ? (
        <div className="mx-3 mt-3 rounded-xl border border-line-light bg-surface p-4">
          {expired && (
            <p className="mb-3 rounded-lg bg-unread/10 px-3 py-2 text-xs text-unread">
              登录已过期，请重新登录
            </p>
          )}
          <div className="mb-3 flex gap-4 text-sm">
            <button
              className={panel === 'login' ? 'font-semibold text-accent' : 'text-secondary'}
              onClick={() => setPanel('login')}
            >
              登录
            </button>
            <button
              className={panel === 'register' ? 'font-semibold text-accent' : 'text-secondary'}
              onClick={() => setPanel('register')}
            >
              注册
            </button>
          </div>
          <div className="space-y-2.5">
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="用户名"
              className="w-full rounded-lg border border-line bg-page px-3 py-2.5 text-sm outline-none focus:border-accent"
              autoComplete="username"
            />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="密码"
              className="w-full rounded-lg border border-line bg-page px-3 py-2.5 text-sm outline-none focus:border-accent"
              autoComplete={panel === 'login' ? 'current-password' : 'new-password'}
            />
            {panel === 'register' && (
              <input
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="确认密码"
                className="w-full rounded-lg border border-line bg-page px-3 py-2.5 text-sm outline-none focus:border-accent"
                autoComplete="new-password"
              />
            )}
            <button
              onClick={() => void submitAuth()}
              disabled={busy}
              className="w-full rounded-lg bg-accent py-2.5 text-sm font-medium text-white disabled:opacity-50"
            >
              {busy ? '请稍候…' : panel === 'login' ? '登录' : '注册'}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="mx-3 mt-3 flex items-center gap-3 rounded-xl border border-line-light bg-surface p-4">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-accent/15 text-base font-semibold text-accent">
              {(user?.username || '?').charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-[15px] font-medium">{user?.username || '…'}</span>
                {user && <PlanBadge plan={user.plan} />}
              </div>
              <p className="mt-0.5 truncate text-[11px] text-muted">ID: {user?.id || '—'}</p>
            </div>
            <button onClick={logout} className="shrink-0 text-xs text-unread">
              退出登录
            </button>
          </div>

          <div className="mx-3 mt-3 rounded-xl border border-line-light bg-surface p-4">
            <p className="mb-2 text-xs font-medium text-secondary">升级用户组（兑换码）</p>
            <div className="flex gap-2">
              <input
                value={redeemCode}
                onChange={(e) => setRedeemCode(e.target.value)}
                placeholder="输入兑换码"
                className="min-w-0 flex-1 rounded-lg border border-line bg-page px-3 py-2 text-sm uppercase outline-none focus:border-accent"
              />
              <button
                onClick={() => void doRedeem()}
                disabled={busy || !redeemCode.trim()}
                className="shrink-0 rounded-lg bg-accent px-4 text-sm text-white disabled:opacity-50"
              >
                兑换
              </button>
            </div>
          </div>

          <div className="mx-3 mt-3 rounded-xl border border-line-light bg-surface p-4">
            <p className="mb-2 text-xs font-medium text-secondary">配置云同步</p>
            <div className="flex gap-2">
              <button
                onClick={() => void pushSync()}
                disabled={busy}
                className="flex-1 rounded-lg border border-accent py-2 text-sm text-accent disabled:opacity-50"
              >
                保存当前配置到服务器
              </button>
              <button
                onClick={() => void pullSync()}
                disabled={busy}
                className="flex-1 rounded-lg border border-line py-2 text-sm disabled:opacity-50"
              >
                获取服务器配置到本机
              </button>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-muted">
              推送为全量覆盖服务器数据；拉取仅新增本地缺失项，不覆盖本机修改。
            </p>
          </div>
        </>
      )}

      {notice && (
        <p className={`mx-4 mt-3 text-xs ${notice.kind === 'ok' ? 'text-accent' : 'text-unread'}`}>
          {notice.text}
        </p>
      )}

      <div className="mx-3 mt-3 rounded-xl border border-line-light bg-surface">
        <Link to="/settings" className="flex items-center justify-between px-4 py-3.5 text-sm">
          <span>设置</span>
          <span className="text-muted">›</span>
        </Link>
      </div>

      <p className="mt-6 text-center text-[11px] text-muted">OCode Controller PWA v0.1.0</p>
    </div>
  );
}
