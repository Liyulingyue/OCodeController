// 设置：主题、深浅色、markdown、沉浸模式、显示用户名、历史加载模式
// （legacy 的旋转锁与键盘避免是原生平台问题，浏览器天然处理，不再提供）
import TopBar from '../components/TopBar';
import { THEME_NAMES } from '../theme/themes';
import { useSettings, type DarkMode, type HistoryLoadMode } from '../stores/settings';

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
  { value: 'latest', hint: '仅拉取最近 20 条，上滑加载更早', label: '仅最新 20 条' },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-line-light bg-surface p-4">
      <h2 className="mb-3 text-xs font-medium text-secondary">{title}</h2>
      {children}
    </section>
  );
}

export default function SettingsPage() {
  const settings = useSettings();

  return (
    <div className="flex h-full flex-col bg-page">
      <TopBar title="设置" />
      <div className="flex-1 space-y-3 overflow-y-auto p-3 pb-6">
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

        <Section title="反代服务">
          <input
            value={settings.proxyUrl}
            onChange={(e) => settings.setProxyUrl(e.target.value)}
            placeholder="https://ocode.example.com"
            className="w-full rounded-lg border border-line bg-page px-3 py-2.5 text-sm outline-none focus:border-accent"
            inputMode="url"
          />
          <p className="mt-2 text-[11px] leading-relaxed text-muted">
            反代服务只负责流量转发与解决 http/https 问题。在「后端管理」新增后端时
            点「使用反代地址」即可把后端指向它（地址形如{' '}
            <code className="text-secondary">{`${settings.proxyUrl || 'https://…'}/oc/default`}</code>
            ），浏览器只与反代同源通信。
            {settings.proxyUrl && (
              <>
                <br />
                当前：<span className="text-secondary">{settings.proxyUrl}</span>
              </>
            )}
          </p>
        </Section>
      </div>
    </div>
  );
}
