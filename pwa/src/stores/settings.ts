// 全局设置 store（persist 到 localStorage）
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { applyThemeToDocument } from '../theme/themes';

export type DarkMode = 'system' | 'light' | 'dark';
export type HistoryLoadMode = 'all' | 'latest';

interface SettingsState {
  theme: string;
  darkMode: DarkMode;
  enableMarkdown: boolean;
  immersive: boolean;          // 沉浸模式：隐藏消息头部的用户名/时间/模型
  historyLoadMode: HistoryLoadMode;
  displayUsername: string;
  recentPaths: string[];
  /** 反代服务地址（如 https://ocode.example.com）：所有 opencode 流量经此转发，解决 http/https 问题 */
  proxyUrl: string;
  setTheme: (theme: string) => void;
  setDarkMode: (mode: DarkMode) => void;
  setEnableMarkdown: (v: boolean) => void;
  setImmersive: (v: boolean) => void;
  setHistoryLoadMode: (mode: HistoryLoadMode) => void;
  setDisplayUsername: (name: string) => void;
  addRecentPath: (path: string) => void;
  setProxyUrl: (url: string) => void;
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
      proxyUrl: '',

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
      setProxyUrl: (proxyUrl) => set({ proxyUrl: proxyUrl.trim() }),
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
