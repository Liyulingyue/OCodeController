// 我的：后端服务器（账户 + 反代）+ 登录/注册/兑换 + 云同步 + 外观设置
// 说明：反代地址就是这里的「后端服务器」地址——同一个 ocode-server 既做账户 API，
// 又负责把 opencode 流量转发到 http 后端，因此不再单独配置反代 URL。
import { useEffect, useState } from 'react';
import { useAuth } from '../stores/auth';
import { useBackends } from '../stores/backends';
import { useSessions } from '../stores/sessions';
import {
  useSettings,
  type DarkMode,
  type HistoryLoadMode,
  type ProxyMode,
  type PullStrategy,
  type SyncMode,
} from '../stores/settings';
import { THEME_NAMES } from '../theme/themes';
import { previewSync, pullSync as doPull, pushSync as doPush, type SyncPreview } from '../api/sync';

type Panel = 'login' | 'register';

const THEME_SWATCH: Record<string, string> = {
  极光绿: '#07C160',
  樱花粉: '#FF69B4',
  天空蓝: '#1E90FF',
  日落橙: '#FF8C00',
  薰衣草: '#9B59B6',
};

const DARK_OPTIONS: Array<{ value: DarkMode; label: string }> = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
];

const LOAD_OPTIONS: Array<{ value: HistoryLoadMode; label: string; hint: string }> = [
  { value: 'all', label: '全部消息', hint: '一次拉取完整历史' },
  { value: 'latest', label: '仅最新 20 条', hint: '仅拉取最近 20 条，上滑加载更早' },
];

const SYNC_MODES: Array<{ value: SyncMode; label: string }> = [
  { value: 'off', label: '关闭' },
  { value: 'manual', label: '手动' },
  { value: 'auto', label: '自动' },
];

const PULL_STRATEGIES: Array<{ value: PullStrategy; label: string; hint: string }> = [
  { value: 'merge', label: '合并', hint: '只补充本机缺失的项' },
  { value: 'overwrite', label: '覆盖', hint: '服务端覆盖本机同 id 的项' },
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

const PROXY_OPTIONS: Array<{ value: ProxyMode; label: string; hint: string }> = [
  { value: 'off', label: '关闭', hint: '永不经过服务器，直接连后端' },
  { value: 'auto', label: '自动', hint: 'https 页面访问 http 后端时自动经服务器转发' },
  { value: 'always', label: '始终', hint: '所有 opencode 流量都经服务器转发（后端是 https 但缺 CORS 时用）' },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mx-3 mt-3 rounded-xl border border-line-light bg-surface p-4">
      <h2 className="mb-3 text-xs font-medium text-secondary">{title}</h2>
      {children}
    </section>
  );
}

function PlanBadge({ plan }: { plan: string }) {
  const color = plan === 'vip' ? 'bg-unread' : plan === 'member' ? 'bg-accent' : 'bg-line';
  return <span className={`rounded px-1.5 py-0.5 text-[10px] text-white ${color}`}>{plan}</span>;
}

export default function AccountPage() {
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
  const [preview, setPreview] = useState<SyncPreview | null>(null);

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
      <header className="pt-safe sticky top-0 z-20 flex items-center justify-between border-b border-line bg-surface px-4 pb-2 pt-3">
        <h1 className="text-lg font-semibold">我的</h1>
      </header>

      {/* 后端服务器：账户 API 与 opencode 反代是同一个地址 */}
      <Section title="反代服务 / 后端 URL">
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
            className="shrink-0 rounded-lg bg-accent px-3 text-sm text-white disabled:opacity-50"
            onClick={saveServer}
            disabled={serverDraft.trim().replace(/\/+$/, '') === serverUrl}
          >
            保存
          </button>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-muted">
          这个地址就是账户服务器：注册登录 / 云同步走它，聊天流量也可经它转发到 http 后端。
          改地址会清除登录态。
        </p>

        <div className="mt-4">
          <p className="mb-1.5 text-xs text-secondary">
            反代密钥
            <span className="ml-1 text-[10px] font-normal text-muted">（可选，服务端配了才填）</span>
          </p>
          <input
            value={proxyToken}
            onChange={(e) => setProxyToken(e.target.value)}
            placeholder="反代密钥（服务端配了就填）"
            className="w-full rounded-lg border border-line bg-page px-3 py-2 text-sm outline-none focus:border-accent"
            autoComplete="off"
          />
          <p className="mt-1 text-[11px] leading-relaxed text-muted">
            这台反代的钥匙：服务端用 <code className="text-secondary">--proxy-token</code> /
            <code className="text-secondary">--proxy-token-file</code> 配置后，在这里填同一个值。
            填了请求就带 <code className="text-secondary">X-Proxy-Token</code> 头；
            服务端没配密钥则留空即可。
          </p>
        </div>

        <div className="mt-3 flex gap-2">
          {PROXY_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => settings.setProxyMode(opt.value)}
              className={`flex-1 rounded-lg border p-2 text-left text-xs ${
                settings.proxyMode === opt.value
                  ? 'border-accent bg-accent/10 font-medium text-accent'
                  : 'border-line text-secondary'
              }`}
            >
              <span className="block">{opt.label}</span>
              <span className="mt-0.5 block text-[10px] font-normal opacity-70">{opt.hint}</span>
            </button>
          ))}
        </div>
      </Section>

      {!token ? (
        <Section title="登录 / 注册">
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
              <div className="flex gap-2">
                {SYNC_MODES.map((opt) => (
                  <button
                    key={opt.value}
                    onClick={() => settings.setSyncMode(opt.value)}
                    className={`flex-1 rounded-lg border py-2 text-xs ${
                      settings.syncMode === opt.value
                        ? 'border-accent bg-accent/10 font-medium text-accent'
                        : 'border-line text-secondary'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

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
              <div className="flex gap-2">
                {PULL_STRATEGIES.map((opt) => (
                  <button
                    key={opt.value}
                    onClick={() => settings.setPullStrategy(opt.value)}
                    className={`flex-1 rounded-lg border py-2 text-xs ${
                      settings.pullStrategy === opt.value
                        ? 'border-accent bg-accent/10 font-medium text-accent'
                        : 'border-line text-secondary'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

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

      <Section title="颜色主题">
        <div className="flex flex-wrap gap-2.5">
          {THEME_NAMES.map((name) => (
            <button
              key={name}
              onClick={() => settings.setTheme(name)}
              className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs ${
                settings.theme === name ? 'border-accent text-accent' : 'border-line text-secondary'
              }`}
            >
              <span className="h-3 w-3 rounded-full" style={{ backgroundColor: THEME_SWATCH[name] }} />
              {name}
            </button>
          ))}
        </div>
      </Section>

      <Section title="颜色深浅">
        <div className="flex gap-2">
          {DARK_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => settings.setDarkMode(opt.value)}
              className={`flex-1 rounded-lg border py-2 text-xs ${
                settings.darkMode === opt.value
                  ? 'border-accent bg-accent/10 font-medium text-accent'
                  : 'border-line text-secondary'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </Section>

      <Section title="聊天展示模式">
        <div className="flex gap-2">
          {[
            { value: true, label: '沉浸模式', hint: '只显示内容' },
            { value: false, label: '完整模式', hint: '显示用户名/时间/模型' },
          ].map((opt) => (
            <button
              key={opt.label}
              onClick={() => settings.setImmersive(opt.value)}
              className={`flex-1 rounded-lg border p-2 text-xs ${
                settings.immersive === opt.value
                  ? 'border-accent bg-accent/10 font-medium text-accent'
                  : 'border-line text-secondary'
              }`}
            >
              <span className="block">{opt.label}</span>
              <span className="mt-0.5 block text-[10px] font-normal opacity-70">{opt.hint}</span>
            </button>
          ))}
        </div>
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
        <div className="space-y-1.5">
          {LOAD_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => settings.setHistoryLoadMode(opt.value)}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-page"
            >
              <span className={`h-4 w-4 rounded-full border ${settings.historyLoadMode === opt.value ? 'border-accent bg-accent' : 'border-line'}`} />
              <span className="min-w-0">
                <span className="block">{opt.label}</span>
                <span className="block text-[11px] text-muted">{opt.hint}</span>
              </span>
            </button>
          ))}
        </div>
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
