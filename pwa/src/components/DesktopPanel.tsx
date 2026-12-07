// 桌面壳配置面板（只在桌面版 exe 里出现）
// - 绑定方式：本机（仅 127.0.0.1）/ 局域网（0.0.0.0，手机等可访问）
// - 监听端口：默认固定（16801）；状态已存到 exe 同级 data/，换端口不会丢配置
// - 反代密钥：局域网下是"邀请码"，只有本机能读到（服务端仅回环放行 /__desktop）
// - 是否允许注册：仅局域网模式有意义（账户库在本机时，外人根本访问不到）
import { useEffect, useState } from 'react';
import SegmentedControl from './SegmentedControl';
import {
  fetchDesktopSecret,
  updateDesktopConfig,
  type DesktopSecret,
} from '../api/desktop';

const BIND_OPTIONS: Array<{ value: 'loopback' | 'lan'; label: string; hint: string }> = [
  { value: 'loopback', label: '仅本机', hint: '只监听 127.0.0.1，局域网里的其它设备访问不到。' },
  { value: 'lan', label: '局域网', hint: '监听 0.0.0.0，同网段的手机/电脑可以用下面的地址打开。' },
];

function Toggle({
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

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export default function DesktopPanel() {
  const [info, setInfo] = useState<DesktopSecret | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [port, setPort] = useState('');
  const [showToken, setShowToken] = useState(false);

  useEffect(() => {
    let alive = true;
    void fetchDesktopSecret().then((s) => {
      if (!alive) return;
      setInfo(s);
      if (s) setPort(s.configuredPort ? String(s.configuredPort) : "");
    });
    return () => {
      alive = false;
    };
  }, []);

  async function apply(patch: Parameters<typeof updateDesktopConfig>[0]) {
    setBusy(true);
    setMsg(null);
    try {
      const s = await updateDesktopConfig(patch);
      setInfo(s);
      setPort(s.configuredPort ? String(s.configuredPort) : "");
      setMsg({ kind: 'ok', text: '已应用' });
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  if (!info) {
    return (
      <p className="rounded-lg bg-page px-3 py-2 text-xs text-secondary">
        正在读取桌面服务配置…（若长时间无反应，说明当前页面不是桌面版窗口，或不是从本机打开的）
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {/* 服务地址 */}
      <div>
        <p className="mb-1.5 text-xs text-secondary">本机服务地址</p>
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-lg border border-line bg-page px-3 py-2 text-sm">
            {info.localUrl}
          </code>
          <button
            className="shrink-0 rounded-lg border border-line px-3 py-2 text-xs text-secondary transition-colors hover:bg-page"
            onClick={() => void copyText(info.localUrl)}
          >
            复制
          </button>
        </div>
      </div>

      {/* 局域网地址 */}
      <div>
        <p className="mb-1.5 text-xs text-secondary">局域网访问地址</p>
        {info.lanUrls.length === 0 ? (
          <p className="rounded-lg bg-page px-3 py-2 text-xs text-muted">
            未开启局域网访问（绑定方式切到「局域网」后这里会显示地址）
          </p>
        ) : (
          <div className="space-y-2">
            {info.lanUrls.map((u) => (
              <div key={u} className="flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-lg border border-line bg-page px-3 py-2 text-sm">
                  {u}
                </code>
                <button
                  className="shrink-0 rounded-lg border border-line px-3 py-2 text-xs text-secondary transition-colors hover:bg-page"
                  onClick={() => void copyText(u)}
                >
                  复制
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 反代密钥 */}
      <div>
        <p className="mb-1.5 text-xs text-secondary">
          反代密钥
          <span className="ml-1 text-[10px] font-normal text-muted">
            （局域网下转发必须带它，等于邀请码）
          </span>
        </p>
        <div className="flex gap-2">
          <input
            readOnly
            type={showToken ? 'text' : 'password'}
            value={info.proxyToken}
            className="min-w-0 flex-1 rounded-lg border border-line bg-page px-3 py-2 font-mono text-sm"
          />
          <button
            onClick={() => setShowToken((v) => !v)}
            className="shrink-0 rounded-lg border border-line px-3 text-xs text-secondary"
          >
            {showToken ? '隐藏' : '显示'}
          </button>
          <button
            onClick={() => void copyText(info.proxyToken)}
            className="shrink-0 rounded-lg border border-line px-3 text-xs text-secondary transition-colors hover:bg-page"
          >
            复制
          </button>
        </div>
        <button
          disabled={busy}
          onClick={() => void apply({ regenerateToken: true })}
          className="mt-1.5 text-[11px] text-muted transition-colors hover:text-accent disabled:opacity-50"
        >
          重新生成密钥（旧密钥立即失效）
        </button>
      </div>

      {/* 绑定方式 */}
      <div>
        <p className="mb-1.5 text-xs text-secondary">绑定方式</p>
        <SegmentedControl
          options={BIND_OPTIONS}
          value={info.bind}
          // 切到局域网时端口不能是随机（别人找不到），自动补默认端口
          onChange={(v) => void apply(v === 'lan' && Number(port) === 0 ? { bind: v, port: 16801 } : { bind: v })}
        />
      </div>

      {/* 端口 */}
      <div>
        <p className="mb-1.5 text-xs text-secondary">监听端口</p>
        <div className="flex gap-2">
          <input
            value={port}
            onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))}
            inputMode="numeric"
            placeholder="留空 = 随机端口"
            className="min-w-0 flex-1 rounded-lg border border-line bg-page px-3 py-2 text-sm outline-none focus:border-accent"
          />
          <button
            disabled={busy}
            onClick={() => void apply({ port: Number(port) || 0 })}
            className="shrink-0 rounded-lg bg-accent px-3 text-sm text-white disabled:opacity-50"
          >
            应用
          </button>
        </div>
        <p className="mt-1.5 text-[11px] leading-snug text-muted">
          仅本机默认随机端口（每次启动不同，避开端口占用）；切到局域网会自动填 16801 ——
          别人得找得到你。会话 / 后端 / 设置都存在 exe 同级
          <code className="mx-0.5 rounded bg-line-light px-1">data/</code>
          里，换端口不会丢；只有消息缓存按地址隔离，重开后自动重新拉取。
        </p>
      </div>

      {/* 允许注册：仅本机时账户库就在本机，没有"别人"；局域网模式才有意义 */}
      <Toggle
        label="允许注册"
        hint={
          info.bind === 'lan'
            ? '关掉后局域网里的其他人不能自助注册（已注册的账号照常登录）；PWA 的注册入口会自动隐藏。'
            : '仅本机模式：账户库就在这台机器的 data/ocode.db，注册只影响本机，局域网设备访问不到。切到局域网模式后这一项才有意义。'
        }
        checked={info.allowRegister}
        onChange={(v) => void apply({ allowRegister: v })}
      />

      {msg && (
        <p className={`text-[11px] ${msg.kind === 'ok' ? 'text-accent' : 'text-unread'}`}>{msg.text}</p>
      )}
    </div>
  );
}
