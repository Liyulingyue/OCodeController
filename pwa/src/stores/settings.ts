// 全局设置 store（persist 到 localStorage）
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { applyThemeToDocument, DEFAULT_ACCENT, LEGACY_THEME_COLORS } from '../theme/themes';
import type { ProxyMode } from '../api/types';

export type DarkMode = 'system' | 'light' | 'dark';
export type HistoryLoadMode = 'all' | 'latest';
/** 反代模式：off=永不走反代；auto=仅 https 页面访问 http 后端时走；always=所有流量都走 */
export type { ProxyMode } from '../api/types';
/** 同步模式：off=不同步；manual=手动触发；auto=变更后自动上传 */
export type SyncMode = 'off' | 'manual' | 'auto';
/** 拉取策略：merge=只补本地缺的；overwrite=服务端覆盖本地同 id 项 */
export type PullStrategy = 'merge' | 'overwrite';

interface SettingsState {
  /** 强调色（hex）：按钮/链接/状态点 */
  accent: string;
  /** 深浅色：system=跟随系统（默认）；light/dark=用户显式选择 */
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
  /** 同步模式 */
  syncMode: SyncMode;
  /** 同步范围：后端配置 */
  syncBackends: boolean;
  /** 同步范围：会话元数据 */
  syncSessions: boolean;
  /** 同步范围：消息内容（体积大、含隐私，默认关闭） */
  syncMessages: boolean;
  /** 是否把 opencode 凭据一并上云（关掉则服务端无法注入凭据 → 别名式不可用） */
  syncCredentials: boolean;
  /** 拉取策略 */
  pullStrategy: PullStrategy;
  setAccent: (accent: string) => void;
  setDarkMode: (mode: DarkMode) => void;
  setEnableMarkdown: (v: boolean) => void;
  setImmersive: (v: boolean) => void;
  setHistoryLoadMode: (mode: HistoryLoadMode) => void;
  setDisplayUsername: (name: string) => void;
  addRecentPath: (path: string) => void;
  setProxyMode: (mode: ProxyMode) => void;
  setSyncMode: (mode: SyncMode) => void;
  setSyncBackends: (v: boolean) => void;
  setSyncSessions: (v: boolean) => void;
  setSyncMessages: (v: boolean) => void;
  setSyncCredentials: (v: boolean) => void;
  setPullStrategy: (s: PullStrategy) => void;
}

function systemPrefersDark(): boolean {
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/**
 * 是否运行在桌面壳（exe）里。
 * 桌面壳启动时会往 index.html 注入 window.__OC_DESKTOP__ = true。
 */
export function isDesktop(): boolean {
  return typeof window !== 'undefined' && (window as unknown as { __OC_DESKTOP__?: boolean }).__OC_DESKTOP__ === true;
}

/** 当前是否应呈现深色：system 跟随系统，否则用用户显式选择 */
export function resolveDark(mode: DarkMode): boolean {
  if (mode === 'system') return systemPrefersDark();
  return mode === 'dark';
}

export const useSettings = create<SettingsState>()(
  persist(
    (set, get) => ({
      accent: DEFAULT_ACCENT,
      darkMode: 'light',
      enableMarkdown: true,
      immersive: true,
      historyLoadMode: 'all',
      displayUsername: 'User',
      recentPaths: [],
      proxyMode: 'auto',
      syncMode: 'manual',
      syncBackends: true,
      syncSessions: true,
      syncMessages: false,
      syncCredentials: true,
      pullStrategy: 'merge',

      setAccent: (accent) => { set({ accent }); applyTheme(); },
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
      setSyncMode: (syncMode) => set({ syncMode }),
      setSyncBackends: (syncBackends) => set({ syncBackends }),
      setSyncSessions: (syncSessions) => set({ syncSessions }),
      setSyncMessages: (syncMessages) => set({ syncMessages }),
      setSyncCredentials: (syncCredentials) => set({ syncCredentials }),
      setPullStrategy: (pullStrategy) => set({ pullStrategy }),
    }),
    {
      name: 'ocode-settings',
      version: 2,
      // 旧版用 theme: '极光绿' 等固定主题名 → 映射为强调色 hex
      migrate: (state: unknown, fromVersion: number) => {
        if (fromVersion >= 2) return state as SettingsState;
        const old = (state ?? {}) as Partial<SettingsState> & { theme?: string };
        const { theme, ...rest } = old;
        return {
          ...rest,
          accent: LEGACY_THEME_COLORS[theme ?? ''] ?? DEFAULT_ACCENT,
        } as SettingsState;
      },
    },
  ),
);

/** 把当前主题写入 CSS 变量（切强调色/切深浅/系统深色变化时调用） */
export function applyTheme(): void {
  const { accent, darkMode } = useSettings.getState();
  applyThemeToDocument(resolveDark(darkMode), accent);
}

// 跟随系统深色：仅在「跟随系统」模式下实时生效
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (useSettings.getState().darkMode === 'system') applyTheme();
});
