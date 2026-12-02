// 主题系统：深浅色（浅 / 深）× 主题强调色 → CSS 变量
// - 浅色：中性灰阶浅色（白底）
// - 深色：中性灰阶深色（近黑底）
// 主题强调色（按钮/链接/状态点）在两种深浅下都生效。
//
// 组件内统一通过 Tailwind 语义类（bg-surface、text-primary 等）消费，不写死颜色。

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

/** 每个主题的强调色：浅色背景用深一档的，深色背景用亮一档的 */
const ACCENTS: Record<ThemeName, { light: string; dark: string }> = {
  极光绿: { light: '#07C160', dark: '#4ADE80' },
  樱花粉: { light: '#FF69B4', dark: '#FF8AC4' },
  天空蓝: { light: '#1E90FF', dark: '#60A5FA' },
  日落橙: { light: '#FF8C00', dark: '#FFB347' },
  薰衣草: { light: '#9B59B6', dark: '#C084FC' },
};

/** 白色（中性浅色，不带色相） */
const WHITE: Omit<Palette, 'accent'> = {
  bgPrimary: '#F5F5F5', bgSecondary: '#EBEBEB', surface: '#FFFFFF',
  textPrimary: '#1F1F1F', textSecondary: '#6B6B6B', textMuted: '#A3A3A3',
  border: '#E3E3E3', borderLight: '#EFEFEF', chatUserBg: '#95EC69',
  statusWorking: '#2196F3', statusUnread: '#FF3B30', codeBg: '#F2F2F2',
};

/** 黑色（中性深色，近黑，不带色相） */
const BLACK: Omit<Palette, 'accent'> = {
  bgPrimary: '#0E0E0E', bgSecondary: '#161616', surface: '#1C1C1C',
  textPrimary: '#EDEDED', textSecondary: '#9E9E9E', textMuted: '#6A6A6A',
  border: '#2A2A2A', borderLight: '#202020', chatUserBg: '#2A2A2A',
  statusWorking: '#60A5FA', statusUnread: '#F87171', codeBg: '#171717',
};

function themeName(theme: string): ThemeName {
  return (THEME_NAMES as readonly string[]).includes(theme)
    ? (theme as ThemeName)
    : '极光绿';
}

/**
 * 取配色。
 * @param theme 主题强调色
 * @param dark  是否深色
 */
export function paletteOf(theme: string, dark: boolean): Palette {
  const name = themeName(theme);
  const base = dark ? BLACK : WHITE;
  return { ...base, accent: dark ? ACCENTS[name].dark : ACCENTS[name].light };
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
