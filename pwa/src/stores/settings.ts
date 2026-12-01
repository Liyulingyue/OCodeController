// 全局设置 store（persist 到 localStorage）
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { applyThemeToDocument } from '../theme/themes';

export type DarkMode = 'system' | 'light' | 'dark';
export type HistoryLoadMode = 'all' | 'latest';
/** 反代模式：auto=仅 https 页面访问 http 后端时自动走反代；always=所有 opencode 流量都走反代 */
export type ProxyMode = 'auto' | 'always';

interface SettingsState {
  theme: string;
  darkMode: DarkMode;
  enableMarkdown: boolean;
  immersive: boolean;          // 沉浸模式：隐藏消息头部的用户名/时间/模型
  historyLoadMode: HistoryLoadMode;
  displayUsername: string;
  recentPaths: string[];
  /**
   * 反代模式。反代地址不单独配置——它就是「后端服务器」地址（stores/auth.ts 的 serverUrl）：
   * 同一个 ocode-server 既做账户 API，又做 opencode 转发。
   */
  proxyMode: ProxyMode;
  setTheme: (theme: string) => void;
  setDarkMode: (mode: DarkMode) => void;
  setEnableMarkdown: (v: boolean) => void;
  setImmersive: (v: boolean) => void;
  setHistoryLoadMode: (mode: HistoryLoadMode) => void;
  setDisplayUsername: (name: string) => void;
  addRecentPath: (path: string) => void;
  setProxyMode: (mode: ProxyMode) => void;
}

function systemPrefersDark(): boolean {
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/** 当前是否应呈现深色（供 effect 调用） */
export function resolveDark(mode: DarkMode): boolean {
  return mode === 'system' ? systemPrefersDark() : mode === 'dark';
}

export const useSettings = create<SettingsState>()(
  persist(
    (set, get) => ({
      theme: '极光绿',
      darkMode: 'system',
      enableMarkdown: true,
      immersive: true,
      historyLoadMode: 'all',
      displayUsername: 'User',
      recentPaths: [],
      proxyMode: 'auto',

      setTheme: (theme) => { set({ theme }); applyTheme(); },
      setDarkMode: (darkMode) => { set({ darkMode }); applyTheme(); },
      setEnableMarkdown: (enableMarkdown) => set({ enableMarkdown }),
      setImmersive: (immersive) => set({ immersive }),
      setHistoryLoadMode: (historyLoadMode) => set({ historyLoadMode }),
      setDisplayUsername: (displayUsername) => set({ displayUsername }),
      addRecentPath: (path) => {
        if (!path) return;
        const rest = get().recentPaths.filter((p) => p !== path);
        set({ recentPaths: [path, ...rest].slice(0, 10) });
      },
      setProxyMode: (proxyMode) => set({ proxyMode }),
    }),
    { name: 'ocode-settings' },
  ),
);

/** 把当前主题写入 CSS 变量（切主题/切深浅/系统深色变化时调用） */
export function applyTheme(): void {
  const { theme, darkMode } = useSettings.getState();
  applyThemeToDocument(theme, resolveDark(darkMode));
}

// 跟随系统深色：系统切换时实时生效
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (useSettings.getState().darkMode === 'system') applyTheme();
});
