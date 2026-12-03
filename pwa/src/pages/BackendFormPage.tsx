// 后端新增/编辑表单（含连通测试 + 反代上游快捷选择）
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import PageHeader from '../components/PageHeader';
import { opencodeApi } from '../api/opencodeClient';
import { accountApi } from '../api/accountClient';
import { buildSyncPayload } from '../api/sync';
import { discoverUpstreams, type Upstream } from '../api/upstreams';
import { useAuth } from '../stores/auth';
import { useBackends } from '../stores/backends';
import { useSessions } from '../stores/sessions';
import { useSettings } from '../stores/settings';

/** 地址是否看起来是公网地址（用于提示"private 策略下需走别名"） */
function looksPublic(url: string): boolean {
  try {
    const u = new URL(url.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local')) return false;
    if (/^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return false;
    if (/^f[cd][0-9a-f]{2}:/i.test(h)) return false; // fc00::/7 唯一本地
    return true;
  } catch {
    return false;
  }
}

export default function BackendFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const { add, update, remove, backends } = useBackends();
  const sessions = useSessions((s) => s.sessions);
  const token = useAuth((s) => s.token);
  const detachBackend = useSessions((s) => s.detachBackend);
  const existing = useBackends((s) => s.backends.find((b) => b.id === id));
  const accountServerUrl = useAuth((s) => s.serverUrl);
  const proxyMode = useSettings((s) => s.proxyMode);
  const syncBackends = useSettings((s) => s.syncBackends);
  const syncCredentials = useSettings((s) => s.syncCredentials);

  const [url, setUrl] = useState(existing?.url ?? '');
  const [username, setUsername] = useState(existing?.username ?? 'opencode');
  const [authToken, setAuthToken] = useState(existing?.authToken ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [alias, setAlias] = useState(existing?.alias ?? '');
  const [syncEnabled, setSyncEnabled] = useState(existing?.syncEnabled !== false);
  const [viaAlias, setViaAlias] = useState(existing?.viaAlias ?? false);
  const [busy, setBusy] = useState(false);
  const [testState, setTestState] = useState<'idle' | 'testing' | 'ok' | 'fail'>('idle');
  const [testMsg, setTestMsg] = useState('');
  const [error, setError] = useState('');
  const [upstreams, setUpstreams] = useState<Array<{ upstream: Upstream; base: string }>>([]);

  // 发现反代上游：当前页面 origin（同源部署时命中）+ 已配置的账户服务器
  useEffect(() => {
    let alive = true;
    void discoverUpstreams([window.location.origin, accountServerUrl]).then((list) => {
      if (alive) setUpstreams(list);
    });
    return () => {
      alive = false;
    };
  }, [accountServerUrl]);

  /** 选中一个上游：后端地址填「提供该上游的服务根 + path」，备注填上游名 */
  function pickUpstream(u: Upstream, base: string) {
    const root = base.replace(/\/+$/, '');
    setUrl(`${root}${u.path}`);
    if (!notes) setNotes(u.name);
    // 上游凭据由反代服务持有并注入，浏览器无需（也不应）持有密码
    setAuthToken('');
    setTestState('idle');
    setTestMsg('');
  }

  // 连通测试也要按当前模式走（别名式 → /oc/<别名> + 账户令牌）
  const buildRef = () => ({
    url: url.trim(),
    username: username.trim(),
    authToken: authToken.trim(),
    alias: alias.trim() || undefined,
    viaAlias: viaAlias && Boolean(alias.trim()),
  });

  async function testConnection() {
    setTestState('testing');
    setTestMsg('');
    try {
      const result = await opencodeApi.health(buildRef());
      setTestState('ok');
      const suffix = result.booting ? '（启动中）' : result.version ? ` · opencode ${result.version}` : '';
      setTestMsg(`✓ 连接成功 · ${result.protocol.toUpperCase()} 协议${suffix}`);
    } catch (e) {
      setTestState('fail');
      setTestMsg(`✗ 连接失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function save() {
    const trimmed = url.trim();
    if (trimmed.length <= 10) {
      setError('请输入有效的后端地址');
      return;
    }
    const aliasTrim = alias.trim();
    if (aliasTrim && !/^[A-Za-z0-9_-]{1,32}$/.test(aliasTrim)) {
      setError('别名仅允许字母/数字/-/_，长度 ≤ 32');
      return;
    }
    const useAlias = viaAlias && Boolean(aliasTrim);
    const payload = {
      url: trimmed,
      username: username.trim(),
      authToken: authToken.trim(),
      notes: notes.trim(),
      alias: aliasTrim || undefined,
      viaAlias: useAlias,
      syncEnabled,
      source: existing?.source,
    };
    // 别名式：服务端要先登记这个别名（连同凭据），否则 /oc/<别名> 查不到
    if (useAlias) {
      if (!token) {
        setError('别名访问需要先登录（「我的」页登录后再保存）');
        return;
      }
      if (!syncBackends) {
        setError('别名访问需要开启「后端配置」同步（我的 → 云同步）');
        return;
      }
      if (!syncCredentials) {
        setError('别名访问需要开启「opencode 凭据」同步（服务端要拿到密码才能注入）');
        return;
      }
      setBusy(true);
      try {
        const next = editing && id
          ? backends.map((b) => (b.id === id ? { ...b, ...payload } : b))
          : [...backends, { id: `tmp-${Date.now()}`, ...payload }];
        await accountApi.pushSync(accountServerUrl, token, await buildSyncPayload(next, sessions));
      } catch (e) {
        setError(`注册别名到服务器失败：${e instanceof Error ? e.message : String(e)}`);
        setBusy(false);
        return;
      }
      setBusy(false);
    }
    if (editing && id) {
      update(id, payload);
    } else {
      add(payload);
    }
    navigate(-1);
  }

  function deleteBackend() {
    if (!id) return;
    if (!window.confirm('确定删除此后端？关联的会话将失去绑定（不会删除远程数据）。')) return;
    remove(id);
    detachBackend(id);
    navigate('/backends');
  }

  return (
    <div className="flex h-full flex-col bg-page">
      <PageHeader back title={editing ? '编辑后端' : '新增后端'} />
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {upstreams.length > 0 && (
          <div className="rounded-lg border border-line-light bg-surface p-3">
            <p className="mb-2 text-xs text-secondary">
              从服务器上游选择（经反代连接，同源，无需 CORS）
            </p>
            <div className="flex flex-wrap gap-1.5">
              {upstreams.map(({ upstream: u, base }) => {
                const target = `${base.replace(/\/+$/, '')}${u.path}`;
                const active = url.trim() === target;
                return (
                  <button
                    key={u.name}
                    onClick={() => pickUpstream(u, base)}
                    className={`rounded-full border px-3 py-1 text-xs ${
                      active ? 'border-accent bg-accent/10 text-accent' : 'border-line text-secondary'
                    }`}
                  >
                    {u.name}
                    <span className="ml-1 opacity-60">{u.url.replace(/^https?:\/\//, '')}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <p className="mb-2 text-xs font-medium text-secondary">连接</p>
        <label className="block">
          <span className="mb-1 block text-[11px] text-muted">后端地址（opencode 的真实地址）</span>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="http://192.168.x.x:4096 或 https://opencode.example.com"
            className="w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm outline-none focus:border-accent"
            inputMode="url"
          />
          {/* 打开该后端的 OpenCode Web UI */}
          {url.trim() && (
            <a
              href={url.trim()}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-xs text-secondary transition-colors hover:bg-page"
            >
              打开 Web UI ↗
            </a>
          )}
          {accountServerUrl && (
            <p className="mt-1 text-[11px] leading-relaxed text-muted">
              后端服务器 <span className="text-secondary">{accountServerUrl}</span>
              {proxyMode === 'always'
                ? '：所有请求都经它转发。'
                : '：https 页面访问 http 后端时会自动经它转发（http 后端也能用）。'}
              填真实地址即可，无需手写 /oc/…
            </p>
          )}
          {looksPublic(url) && (
            <p className="mt-1.5 rounded-lg bg-page px-2.5 py-1.5 text-[11px] leading-snug text-secondary">
              这是公网地址。若反代启用了 <code className="text-secondary">OC_TARGET_POLICY=private</code>
              （只允许转发内网目标），直接转发会被拒——此时请勾选「用别名访问」，
              由服务端按登记的别名转发；或把服务端策略改为 any。
            </p>
          )}
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-secondary">鉴权用户名（默认 opencode）</span>
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="opencode"
            className="w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm outline-none focus:border-accent"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-secondary">鉴权 Token</span>
          <input
            type="password"
            value={authToken}
            onChange={(e) => setAuthToken(e.target.value)}
            placeholder="未设置鉴权可留空"
            className="w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm outline-none focus:border-accent"
          />
        </label>
        <p className="mb-2 mt-5 text-xs font-medium text-secondary">别名与同步</p>
        <label className="block">
          <span className="mb-1 block text-[11px] text-muted">
            别名（字母/数字/-/_，≤32 字符）：登录后可用 <code className="text-secondary">/oc/别名</code> 访问
          </span>
          <input
            value={alias}
            onChange={(e) => setAlias(e.target.value)}
            placeholder="如 nuc1"
            className="w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm outline-none focus:border-accent"
          />
        </label>
        <button
          type="button"
          onClick={() => setViaAlias((v) => !v)}
          disabled={!alias.trim()}
          className={`mt-2 w-full rounded-lg border px-3 py-2 text-xs disabled:opacity-40 ${
            viaAlias ? 'border-accent/60 bg-accent/5 text-accent' : 'border-line text-secondary'
          }`}
        >
          {viaAlias ? '✓ 用别名访问（凭据由服务器持有）' : '用别名访问（需登录并同步到服务器）'}
        </button>

        <button
          type="button"
          onClick={() => setSyncEnabled((v) => !v)}
          className={`mt-2 w-full rounded-lg border px-3 py-2 text-xs ${
            syncEnabled ? 'border-accent/60 bg-accent/5 text-accent' : 'border-line text-secondary'
          }`}
        >
          {syncEnabled ? '✓ 参与云同步' : '不参与云同步（只留在本机）'}
        </button>

        <label className="block">
          <span className="mb-1 block text-xs text-secondary">备注</span>
          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="如：家里电脑"
            className="w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm outline-none focus:border-accent"
          />
        </label>

        <div className="flex items-center gap-3">
          <button
            onClick={testConnection}
            disabled={testState === 'testing' || !url.trim()}
            className="rounded-full border border-accent px-4 py-1.5 text-sm text-accent disabled:opacity-50"
          >
            {testState === 'testing' ? '测试中…' : '测试连通'}
          </button>
          {testMsg && (
            <span className={`text-xs ${testState === 'ok' ? 'text-accent' : 'text-unread'}`}>
              {testMsg}
            </span>
          )}
        </div>

        {error && <p className="text-xs text-unread">{error}</p>}
        <p className="text-[11px] leading-snug text-muted">
          https 页面不能直连 http 后端（浏览器拦截）。填了「我的 → 后端服务器」后会自动经它转发。
        </p>
      </div>

      <div className="pb-safe space-y-2 border-t border-line bg-surface p-4">
        {editing && (
          <button
            onClick={deleteBackend}
            className="w-full rounded-lg py-2.5 text-sm text-unread"
          >
            删除此后端
          </button>
        )}
        <div className="flex gap-2">
          <button onClick={() => navigate(-1)} className="flex-1 rounded-lg border border-line py-2.5 text-sm">
            取消
          </button>
          <button
            onClick={() => void save()}
            disabled={busy}
            className="flex-1 rounded-lg bg-accent py-2.5 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? '注册中…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
}
