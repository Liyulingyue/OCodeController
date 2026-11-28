// 主题系统：5 主题 × 深浅色 → CSS 变量
// 对齐 legacy 的配色（极光绿/樱花粉/天空蓝/日落橙/薰衣草），但用 data 属性 + CSS 变量驱动，
// 组件内统一通过 Tailwind 语义类（bg-surface、text-primary 等）消费。

export const THEME_NAMES = ['极光绿', '樱花粉', '天空蓝', '日落橙', '薰衣草'] as const;
export type ThemeName = (typeof THEME_NAMES)[number];

export interface Palette {
  accent: string;
  bgPrimary: string;   // 页面背景
  bgSecondary: string; // 次级背景（聊天区）
  surface: string;     // 卡片/输入框
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  border: string;
  borderLight: string;
  chatUserBg: string;  // 用户气泡
  statusWorking: string;
  statusUnread: string;
  codeBg: string;      // 行内代码/代码块背景
}

const palettes: Record<`${ThemeName}-${'light' | 'dark'}`, Palette> = {
  '极光绿-light': {
    accent: '#07C160', bgPrimary: '#F5F5F5', bgSecondary: '#EDEDED', surface: '#FFFFFF',
    textPrimary: '#333333', textSecondary: '#888888', textMuted: '#BBBBBB',
    border: '#E0E0E0', borderLight: '#F0F0F0', chatUserBg: '#95EC69',
    statusWorking: '#2196F3', statusUnread: '#FF3B30', codeBg: '#F0F0F0',
  },
  '极光绿-dark': {
    accent: '#4ADE80', bgPrimary: '#0F1F15', bgSecondary: '#162B20', surface: '#1E3A2A',
    textPrimary: '#E8F5EC', textSecondary: '#A8D5B8', textMuted: '#5AAD7E',
    border: '#2A4A35', borderLight: '#1E3525', chatUserBg: '#2A5A3A',
    statusWorking: '#60A5FA', statusUnread: '#F87171', codeBg: '#16281D',
  },
  '樱花粉-light': {
    accent: '#FF69B4', bgPrimary: '#FFF0F5', bgSecondary: '#FFE4EC', surface: '#FFFFFF',
    textPrimary: '#333333', textSecondary: '#888888', textMuted: '#BBBBBB',
    border: '#E8C8D8', borderLight: '#F5E0EB', chatUserBg: '#FFB6C1',
    statusWorking: '#2196F3', statusUnread: '#FF69B4', codeBg: '#F9E8EF',
  },
  '樱花粉-dark': {
    accent: '#FF69B4', bgPrimary: '#1F1018', bgSecondary: '#2B1520', surface: '#3A1E2A',
    textPrimary: '#F5E8EE', textSecondary: '#D8A8C0', textMuted: '#A86888',
    border: '#4A2535', borderLight: '#351825', chatUserBg: '#4A2535',
    statusWorking: '#60A5FA', statusUnread: '#F87171', codeBg: '#331B26',
  },
  '天空蓝-light': {
    accent: '#1E90FF', bgPrimary: '#F0F8FF', bgSecondary: '#E6F3FF', surface: '#FFFFFF',
    textPrimary: '#333333', textSecondary: '#888888', textMuted: '#BBBBBB',
    border: '#CCE4FF', borderLight: '#E0EDFF', chatUserBg: '#87CEEB',
    statusWorking: '#2196F3', statusUnread: '#FF6B6B', codeBg: '#E8F1FB',
  },
  '天空蓝-dark': {
    accent: '#60A5FA', bgPrimary: '#0F1825', bgSecondary: '#152035', surface: '#1E2A40',
    textPrimary: '#E8F0FA', textSecondary: '#A8C4E8', textMuted: '#5A94C8',
    border: '#2A3850', borderLight: '#1E2835', chatUserBg: '#2A3850',
    statusWorking: '#93C5FD', statusUnread: '#F87171', codeBg: '#19233A',
  },
  '日落橙-light': {
    accent: '#FF8C00', bgPrimary: '#FFF8F0', bgSecondary: '#FFF0E0', surface: '#FFFFFF',
    textPrimary: '#333333', textSecondary: '#888888', textMuted: '#BBBBBB',
    border: '#FFE0B0', borderLight: '#FFF0D0', chatUserBg: '#FFDAB9',
    statusWorking: '#2196F3', statusUnread: '#FF6B6B', codeBg: '#FBF0E2',
  },
  '日落橙-dark': {
    accent: '#FFB347', bgPrimary: '#1F1510', bgSecondary: '#2B1E15', surface: '#3A2A1E',
    textPrimary: '#FAF0E8', textSecondary: '#E8C8A8', textMuted: '#C89060',
    border: '#4A3525', borderLight: '#352015', chatUserBg: '#4A3525',
    statusWorking: '#60A5FA', statusUnread: '#F87171', codeBg: '#33241A',
  },
  '薰衣草-light': {
    accent: '#9B59B6', bgPrimary: '#F8F4FF', bgSecondary: '#EDE4F7', surface: '#FFFFFF',
    textPrimary: '#333333', textSecondary: '#888888', textMuted: '#BBBBBB',
    border: '#D8C4E8', borderLight: '#E8DCF4', chatUserBg: '#C9A0DC',
    statusWorking: '#2196F3', statusUnread: '#FF6B6B', codeBg: '#F1EAF8',
  },
  '薰衣草-dark': {
    accent: '#C084FC', bgPrimary: '#1A1520', bgSecondary: '#251B2B', surface: '#30253A',
    textPrimary: '#F0E8F8', textSecondary: '#C8A8E0', textMuted: '#9068B8',
    border: '#3E2E4A', borderLight: '#2B1E35', chatUserBg: '#3E2E4A',
    statusWorking: '#60A5FA', statusUnread: '#F87171', codeBg: '#2B2133',
  },
};

export function paletteOf(theme: string, dark: boolean): Palette {
  return palettes[`${theme}-${dark ? 'dark' : 'light'}` as keyof typeof palettes]
    ?? palettes['极光绿-light'];
}

const CSS_VAR_MAP: Array<[keyof Palette, string]> = [
  ['accent', '--oc-accent'],
  ['bgPrimary', '--oc-bg-primary'],
  ['bgSecondary', '--oc-bg-secondary'],
  ['surface', '--oc-surface'],
  ['textPrimary', '--oc-text-primary'],
  ['textSecondary', '--oc-text-secondary'],
  ['textMuted', '--oc-text-muted'],
  ['border', '--oc-border'],
  ['borderLight', '--oc-border-light'],
  ['chatUserBg', '--oc-chat-user-bg'],
  ['statusWorking', '--oc-status-working'],
  ['statusUnread', '--oc-status-unread'],
  ['codeBg', '--oc-code-bg'],
];

export function applyThemeToDocument(theme: string, dark: boolean): void {
  const palette = paletteOf(theme, dark);
  const root = document.documentElement;
  for (const [key, cssVar] of CSS_VAR_MAP) {
    root.style.setProperty(cssVar, palette[key]);
  }
  root.dataset.dark = dark ? 'true' : 'false';
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute('content', palette.bgPrimary);
}
