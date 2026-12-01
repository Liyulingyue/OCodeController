// 后端新增/编辑表单（含连通测试 + 反代上游快捷选择）
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import TopBar from '../components/TopBar';
import { opencodeApi } from '../api/opencodeClient';
import { discoverUpstreams, type Upstream } from '../api/upstreams';
import { useAuth } from '../stores/auth';
import { useBackends } from '../stores/backends';
import { useSessions } from '../stores/sessions';
import { useSettings } from '../stores/settings';

export default function BackendFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const { add, update, remove } = useBackends();
  const detachBackend = useSessions((s) => s.detachBackend);
  const existing = useBackends((s) => s.backends.find((b) => b.id === id));
  const accountServerUrl = useAuth((s) => s.serverUrl);
  const proxyUrl = useSettings((s) => s.proxyUrl);

  const [url, setUrl] = useState(existing?.url ?? '');
  const [username, setUsername] = useState(existing?.username ?? 'opencode');
  const [authToken, setAuthToken] = useState(existing?.authToken ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');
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

  const buildRef = () => ({ url: url.trim(), username: username.trim(), authToken: authToken.trim() });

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

  function save() {
    const trimmed = url.trim();
    if (trimmed.length <= 10) {
      setError('请输入有效的后端地址');
      return;
    }
    if (editing && id) {
      update(id, { url: trimmed, username: username.trim(), authToken: authToken.trim(), notes: notes.trim(), source: existing?.source });
    } else {
      add({ url: trimmed, username: username.trim(), authToken: authToken.trim(), notes: notes.trim() });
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
      <TopBar title={editing ? '编辑后端' : '新增后端'} />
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
        <label className="block">
          <span className="mb-1 block text-xs text-secondary">后端地址</span>
          <div className="flex gap-2">
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://opencode.example.com 或 http://192.168.x.x:4096"
              className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-2.5 text-sm outline-none focus:border-accent"
              inputMode="url"
            />
            {proxyUrl && (
              <button
                type="button"
                onClick={() => {
                  // 反代前缀 /oc/ 与账户 API 的 /api/ 严格分离，职责不混淆
                  setUrl(`${proxyUrl.replace(/\/+$/, '')}/oc/default`);
                  if (!notes) setNotes('经反代');
                  setTestState('idle');
                  setTestMsg('');
                }}
                className="shrink-0 rounded-lg border border-accent px-3 text-xs text-accent"
              >
                使用反代地址
              </button>
            )}
          </div>
          {proxyUrl && (
            <p className="mt-1 text-[11px] text-muted">
              反代地址：{proxyUrl}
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
        <p className="text-[11px] leading-relaxed text-muted">
          提示：HTTPS 部署的 PWA 无法直连 http:// 地址（浏览器 Mixed Content 拦截）。
          若后端为 HTTP，请为其配置 TLS（如 Caddy 反代一行配置），或在纯 http 环境下访问本应用。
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
          <button onClick={save} className="flex-1 rounded-lg bg-accent py-2.5 text-sm font-medium text-white">
            保存
          </button>
        </div>
      </div>
    </div>
  );
}
