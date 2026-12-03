// 我的：后端服务器（账户 + 反代）+ 登录/注册/兑换 + 云同步 + 外观设置
// 说明：反代地址就是这里的「后端服务器」地址——同一个 ocode-server 既做账户 API，
// 又负责把 opencode 流量转发到 http 后端，因此不再单独配置反代 URL。
import { useEffect, useState } from 'react';
import { useAuth } from '../stores/auth';
import { useBackends } from '../stores/backends';
import { useSessions } from '../stores/sessions';
import {
  isDesktop,
  useSettings,
  type DarkMode,
  type HistoryLoadMode,
  type ProxyMode,
  type PullStrategy,
  type SyncMode,
} from '../stores/settings';
import { ACCENT_PRESETS } from '../theme/themes';
import { previewSync, pullSync as doPull, pushSync as doPush, type SyncPreview } from '../api/sync';
import { accountApi } from '../api/accountClient';
import SegmentedControl from '../components/SegmentedControl';
import PageHeader from '../components/PageHeader';
import { useMediaQuery } from '../components/useMediaQuery';

type Panel = 'login' | 'register';

const LOAD_OPTIONS: Array<{ value: HistoryLoadMode; label: string; hint: string }> = [
  { value: 'all', label: '全部', hint: '一次拉取完整历史' },
  { value: 'latest', label: '最近 20 条', hint: '只拉最近的，上滑再加载更早的' },
];

const SYNC_MODES: Array<{ value: SyncMode; label: string; hint: string }> = [
  { value: 'off', label: '关闭', hint: '不与服务器同步任何内容' },
  { value: 'manual', label: '手动', hint: '点按钮才上传/拉取' },
  { value: 'auto', label: '自动', hint: '本机配置变更后自动上传' },
];

const PULL_STRATEGIES: Array<{ value: PullStrategy; label: string; hint: string }> = [
  { value: 'merge', label: '合并', hint: '只补充本机缺失的项，不动已有内容' },
  { value: 'overwrite', label: '覆盖', hint: '服务端的内容会覆盖本机同 id 的项' },
];

/** 一行开关（带说明） */
function ToggleRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <div className="min-w-0">
        <p className="text-sm">{label}</p>
        {hint && <p className="mt-0.5 text-[10px] leading-snug text-muted">{hint}</p>}
      </div>
      <button
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
          checked ? 'bg-accent' : 'bg-line'
        }`}
      >
        <span
          className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${
            checked ? 'left-[22px]' : 'left-0.5'
          }`}
        />
      </button>
    </div>
  );
}

const DARK_OPTIONS: Array<{ value: 'light' | 'dark'; label: string }> = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
];

const PROXY_OPTIONS: Array<{ value: ProxyMode; label: string; hint: string }> = [
  { value: 'off', label: '关闭', hint: '永不经过服务器，直接连后端' },
  { value: 'auto', label: '自动', hint: '仅 https 页面访问 http 后端时经服务器转发（混合内容会被浏览器拦）' },
  { value: 'always', label: '始终', hint: '所有 opencode 流量都经服务器转发（后端是 https 但缺 CORS 时用）' },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mx-3 mt-3 rounded-xl border border-line-light bg-surface p-4">
      <h2 className="mb-3 text-xs font-medium text-secondary">{title}</h2>
      {/* 宽屏下不让表单无限拉长，保持可读的行宽 */}
      <div className="max-w-xl">{children}</div>
    </section>
  );
}

/** 颜色是否相同（忽略大小写与 # 前缀） */
function isSameColor(a: string, b: string): boolean {
  return a.trim().replace(/^#/, '').toLowerCase() === b.trim().replace(/^#/, '').toLowerCase();
}

/** 归一成 #rrggbb（<input type="color"> 需要） */
function normalizeHex(color: string): string {
  let h = color.trim().replace(/^#/, '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return /^[0-9a-fA-F]{6}$/.test(h) ? `#${h}` : '#111111';
}

function PlanBadge({ plan }: { plan: string }) {
  const color = plan === 'vip' ? 'bg-unread' : plan === 'member' ? 'bg-accent' : 'bg-line';
  return <span className={`rounded px-1.5 py-0.5 text-[10px] text-white ${color}`}>{plan}</span>;
}

export default function AccountPage() {
  // 系统深浅（用于「跟随系统」时高亮对应档位，系统切换时实时更新）
  const isSystemDark = useMediaQuery('(prefers-color-scheme: dark)');
  // 桌面壳（exe）：反代地址/密钥/模式都无意义，界面简化
  const desktop = isDesktop();
  const {
    token, user, serverUrl, proxyToken, expired, login, register, refreshMe, redeem, logout,
    setServerUrl, setProxyToken, clearExpired,
  } = useAuth();
  const backends = useBackends((s) => s.backends);
  const sessions = useSessions((s) => s.sessions);
  const settings = useSettings();

  const [panel, setPanel] = useState<Panel>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [redeemCode, setRedeemCode] = useState('');
  const [serverDraft, setServerDraft] = useState(serverUrl);
  /** 「测试连通」结果 */
  const [probe, setProbe] = useState<{ state: 'idle' | 'testing' | 'ok' | 'fail'; msg: string }>({
    state: 'idle',
    msg: '',
  });
  /** 服务器能力位（/api/meta）：决定是否展示登录/注册入口 */
  const [caps, setCaps] = useState<{ login: boolean; register: boolean } | null>(null);
  const [preview, setPreview] = useState<SyncPreview | null>(null);
  const [showToken, setShowToken] = useState(false);

  useEffect(() => {
    setServerDraft(serverUrl);
  }, [serverUrl]);

  // 同步预览：登录后显示"将要上传什么"
  useEffect(() => {
    if (!token) {
      setPreview(null);
      return;
    }
    let alive = true;
    void previewSync().then((p) => {
      if (alive) setPreview(p);
    });
    return () => {
      alive = false;
    };
  }, [token, settings.syncBackends, settings.syncSessions, settings.syncMessages, backends.length, sessions.length]);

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

  /** 测试后端服务器地址：可达性 + 上游清单 */
  async function testServer() {
    setProbe({ state: 'testing', msg: '' });
    const r = await accountApi.probeServer(serverDraft, proxyToken);
    setProbe({ state: r.ok ? 'ok' : 'fail', msg: r.message });
  }

  /** 当前面板被服务端关闭时，切到另一个可用入口 */
  useEffect(() => {
    if (!caps) return;
    if (panel === 'login' && !caps.login && caps.register) setPanel('register');
    else if (panel === 'register' && !caps.register && caps.login) setPanel('login');
  }, [caps, panel]);

  /** 拉取服务器能力位：关闭登录/注册时隐藏相应入口 */
  useEffect(() => {
    let stale = false;
    if (!serverUrl) {
      setCaps(null);
      return;
    }
    void accountApi.meta(serverUrl).then((m) => {
      if (stale) return;
      setCaps(m ? { login: m.allow_login, register: m.allow_register } : null);
    });
    return () => {
      stale = true;
    };
  }, [serverUrl]);

  function saveServer() {
    const url = serverDraft.trim().replace(/\/+$/, '');
    // 允许清空：清空后不登录、不经服务器转发，纯直连 opencode
    if (url && window.location.protocol === 'https:' && !url.startsWith('https://')) {
      setNotice({ kind: 'err', text: 'HTTPS 页面只能使用 https:// 的后端服务器（Mixed Content 限制）' });
      return;
    }
    setServerUrl(url);
    setNotice({
      kind: 'ok',
      text: url ? '已保存后端服务器（登录态已清除）' : '已清空后端服务器地址（纯直连模式）',
    });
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

  async function runPush() {
    setNotice(null);
    setBusy(true);
    try {
      const r = await doPush();
      setNotice({ kind: 'ok', text: r.message });
    } catch (e) {
      setNotice({ kind: 'err', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  async function runPull() {
    setNotice(null);
    setBusy(true);
    try {
      const r = await doPull();
      setNotice({ kind: 'ok', text: r.message });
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



  return (
    <div className="min-h-full pb-6">
      <PageHeader hideTitleOnDesktop title="我的" />

      {/* 后端服务器：账户 API 与 opencode 反代是同一个地址 */}
      <Section title={desktop ? '本机服务' : '反代服务 / 后端 URL'}>
        {desktop ? (
          <>
            <p className="mb-1.5 text-xs text-secondary">服务地址</p>
            <div className="rounded-lg border border-line bg-page px-3 py-2 text-sm text-secondary">
              {serverUrl || window.location.origin}
            </div>
            <p className="mt-1.5 text-[11px] leading-snug text-muted">
              桌面模式：请求自动经本机转发到各 opencode（不受 CORS / 混合内容限制），无需配置反代地址与密钥。
            </p>
          </>
        ) : (
          <>
            <p className="mb-1.5 text-xs text-secondary">后端服务器地址</p>
            <div className="flex gap-2">
              <input
                value={serverDraft}
                onChange={(e) => setServerDraft(e.target.value)}
                placeholder="https://ocode.example.com"
                className="min-w-0 flex-1 rounded-lg border border-line bg-page px-3 py-2 text-sm outline-none focus:border-accent"
                inputMode="url"
              />
              <button
                type="button"
                className="shrink-0 rounded-lg border border-line px-3 text-sm text-secondary transition-colors hover:bg-page disabled:opacity-50"
                onClick={() => void testServer()}
                disabled={probe.state === 'testing' || !serverDraft.trim()}
              >
                {probe.state === 'testing' ? '测试中…' : '测试'}
              </button>
              <button
                className="shrink-0 rounded-lg bg-accent px-3 text-sm text-white disabled:bg-line disabled:text-muted"
                onClick={saveServer}
                disabled={serverDraft.trim().replace(/\/+$/, '') === serverUrl}
              >
                保存
              </button>
            </div>
            {probe.msg && (
              <p className={`mt-1.5 text-[11px] ${probe.state === 'ok' ? 'text-accent' : 'text-unread'}`}>
                {probe.msg}
              </p>
            )}
            <p className="mt-1.5 text-[11px] leading-snug text-muted">
              账户服务器与反代是同一个地址。改地址会清除登录态。
            </p>

            <div className="mt-4">
              <p className="mb-1.5 text-xs text-secondary">
                反代密钥
                <span className="ml-1 text-[10px] font-normal text-muted">（可选，服务端配了才填）</span>
              </p>
              <div className="flex gap-2">
                <input
                  type={showToken ? 'text' : 'password'}
                  value={proxyToken}
                  onChange={(e) => setProxyToken(e.target.value)}
                  placeholder="留空 = 不启用门禁"
                  className="min-w-0 flex-1 rounded-lg border border-line bg-page px-3 py-2 text-sm outline-none focus:border-accent"
                  autoComplete="off"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  className="shrink-0 rounded-lg border border-line px-3 text-xs text-secondary"
                >
                  {showToken ? '隐藏' : '显示'}
                </button>
              </div>
              <p className="mt-1 text-[11px] leading-snug text-muted">
                这台反代的钥匙。服务端用 <code className="text-secondary">--proxy-token</code> /
                <code className="text-secondary">PROXY_TOKEN</code> 配置后，这里必须填<b>同一个值</b>；
                填错或漏填，所有转发都会被拒（提示"反代密钥错误或未提供"）。服务端没配就留空。
              </p>
            </div>

            <p className="mb-1.5 mt-4 text-xs text-secondary">反代模式</p>
            <SegmentedControl
              options={PROXY_OPTIONS}
              value={settings.proxyMode}
              onChange={settings.setProxyMode}
            />
          </>
        )}
      </Section>

      {!token && (caps === null || caps.login || caps.register) ? (
        <Section title={caps?.register === false ? '登录' : '登录 / 注册'}>
          {!serverUrl && (
            <p className="mb-3 rounded-lg bg-page px-3 py-2 text-xs text-secondary">
              请先填写上方的「反代服务 / 后端 URL」，再登录或注册。
            </p>
          )}
          {expired && (
            <p className="mb-3 rounded-lg bg-unread/10 px-3 py-2 text-xs text-unread">
              登录已过期，请重新登录
            </p>
          )}
          <div className="mb-3 flex gap-4 text-sm">
            {(caps === null || caps.login) && (
              <button
                className={panel === 'login' ? 'font-semibold text-accent' : 'text-secondary'}
                onClick={() => setPanel('login')}
              >
                登录
              </button>
            )}
            {(caps === null || caps.register) && (
              <button
                className={panel === 'register' ? 'font-semibold text-accent' : 'text-secondary'}
                onClick={() => setPanel('register')}
              >
                注册
              </button>
            )}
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
              disabled={busy || !serverUrl}
              className="w-full rounded-lg bg-accent py-2.5 text-sm font-medium text-white disabled:opacity-50"
            >
              {busy ? '请稍候…' : panel === 'login' ? '登录' : '注册'}
            </button>
          </div>
        </Section>
      ) : (
        <>
          <Section title="账户">
            <div className="flex items-center gap-3">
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

            <div className="mt-4">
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

            <div className="mt-4">
              <p className="mb-2 text-xs font-medium text-secondary">云同步</p>

              <p className="mb-1.5 text-[11px] text-muted">同步方式</p>
              <SegmentedControl
                options={SYNC_MODES}
                value={settings.syncMode}
                onChange={settings.setSyncMode}
              />

              <p className="mb-1.5 mt-3 text-[11px] text-muted">同步内容</p>
              <div className="space-y-1">
                <ToggleRow
                  label="后端配置"
                  hint="地址、用户名、备注、别名"
                  checked={settings.syncBackends}
                  onChange={settings.setSyncBackends}
                />
                <ToggleRow
                  label="会话列表"
                  hint="标题、目录、绑定的后端"
                  checked={settings.syncSessions}
                  onChange={settings.setSyncSessions}
                />
                <ToggleRow
                  label="消息内容"
                  hint="历史消息正文（体积大、含隐私，默认关闭）"
                  checked={settings.syncMessages}
                  onChange={settings.setSyncMessages}
                />
                <ToggleRow
                  label="opencode 凭据"
                  hint="关闭则服务端不保存密码，别名式访问将无法注入凭据"
                  checked={settings.syncCredentials}
                  onChange={settings.setSyncCredentials}
                />
              </div>

              <p className="mb-1.5 mt-3 text-[11px] text-muted">拉取策略</p>
              <SegmentedControl
                options={PULL_STRATEGIES}
                value={settings.pullStrategy}
                onChange={settings.setPullStrategy}
              />

              {preview && (
                <p className="mt-3 rounded-lg bg-page px-3 py-2 text-[11px] text-secondary">
                  将上传：{preview.backends} 个后端 · {preview.sessions} 个会话
                  {settings.syncMessages ? ` · ${preview.messageCount} 条消息` : ''}
                </p>
              )}

              <div className="mt-3 flex gap-2">
                <button
                  onClick={() => void runPush()}
                  disabled={busy || settings.syncMode === 'off'}
                  className="flex-1 rounded-lg border border-accent py-2 text-sm text-accent disabled:opacity-50"
                >
                  上传到服务器
                </button>
                <button
                  onClick={() => void runPull()}
                  disabled={busy || settings.syncMode === 'off'}
                  className="flex-1 rounded-lg border border-line py-2 text-sm disabled:opacity-50"
                >
                  从服务器拉取
                </button>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                上传为全量覆盖服务器数据；拉取按上面的策略合并或覆盖本机。
              </p>
            </div>
          </Section>
        </>
      )}

      {notice && (
        <p className={`mx-4 mt-3 text-xs ${notice.kind === 'ok' ? 'text-accent' : 'text-unread'}`}>
          {notice.text}
        </p>
      )}

      <Section title="强调色">
        <p className="mb-2 text-[11px] text-muted">
          按钮、链接、状态点都用它。深色下会自动提亮、浅色下自动压暗，保证可读。
        </p>
        {/* 调色板 */}
        <div className="flex flex-wrap gap-2">
          {ACCENT_PRESETS.map((p) => {
            const active = isSameColor(settings.accent, p.color);
            return (
              <button
                key={p.color}
                onClick={() => settings.setAccent(p.color)}
                title={p.name}
                aria-label={p.name}
                aria-pressed={active}
                className={`h-7 w-7 rounded-full border-2 transition-transform ${
                  active ? 'border-accent scale-110' : 'border-line hover:scale-105'
                }`}
                style={{ backgroundColor: p.color }}
              />
            );
          })}
          {/* 自由选色 */}
          <label className="relative flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-2 border-dashed border-line text-[13px] text-secondary hover:border-accent hover:text-accent">
            +
            <input
              type="color"
              value={normalizeHex(settings.accent)}
              onChange={(e) => settings.setAccent(e.target.value)}
              className="absolute inset-0 cursor-pointer opacity-0"
              aria-label="自定义颜色"
            />
          </label>
        </div>
        <p className="mt-2 text-[11px] text-muted">
          当前：<span className="text-secondary">{settings.accent}</span>
        </p>
      </Section>

      <Section title="深浅色">
        <div className="flex items-center gap-3">
          <div className="flex-1">
            <SegmentedControl
              options={DARK_OPTIONS}
              value={settings.darkMode === 'system' ? (isSystemDark ? 'dark' : 'light') : settings.darkMode}
              onChange={(v) => settings.setDarkMode(v as DarkMode)}
            />
          </div>
          {settings.darkMode === 'system' ? (
            <span className="shrink-0 text-[11px] text-muted">跟随系统</span>
          ) : (
            <button
              onClick={() => settings.setDarkMode('system')}
              className="shrink-0 text-[11px] text-accent"
            >
              跟随系统
            </button>
          )}
        </div>
      </Section>

      <Section title="聊天展示模式">
        <SegmentedControl
          options={[
            { value: 'immersive' as const, label: '沉浸', hint: '只显示消息内容' },
            { value: 'full' as const, label: '完整', hint: '额外显示用户名、时间与模型' },
          ]}
          value={settings.immersive ? 'immersive' : 'full'}
          onChange={(v: 'immersive' | 'full') => settings.setImmersive(v === 'immersive')}
        />
      </Section>

      <Section title="输出框渲染">
        <label className="flex items-center justify-between py-1 text-sm">
          <span>Markdown 渲染</span>
          <button
            role="switch"
            aria-checked={settings.enableMarkdown}
            onClick={() => settings.setEnableMarkdown(!settings.enableMarkdown)}
            className={`relative h-6 w-11 rounded-full transition-colors ${
              settings.enableMarkdown ? 'bg-accent' : 'bg-line'
            }`}
          >
            <span
              className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${
                settings.enableMarkdown ? 'left-[22px]' : 'left-0.5'
              }`}
            />
          </button>
        </label>
      </Section>

      <Section title="历史消息加载">
        <SegmentedControl
          options={LOAD_OPTIONS}
          value={settings.historyLoadMode}
          onChange={settings.setHistoryLoadMode}
        />
      </Section>

      <Section title="用户名显示">
        <input
          value={settings.displayUsername}
          onChange={(e) => settings.setDisplayUsername(e.target.value)}
          placeholder="User"
          className="w-full rounded-lg border border-line bg-page px-3 py-2.5 text-sm outline-none focus:border-accent"
        />
      </Section>

      <p className="mt-6 text-center text-[11px] text-muted">OCode Controller PWA v0.1.0</p>
    </div>
  );
}
