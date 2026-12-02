// 主题系统：深浅色（浅 / 深）× 强调色（自由调色板）→ CSS 变量
// - 浅色：中性灰阶浅色（白底）
// - 深色：中性灰阶深色（近黑底）
// - 强调色：用户自选的任意颜色，用于按钮/链接/状态点。
//   选到与背景对比不足的颜色时自动微调（深色下提亮、浅色下压暗），
//   保证按钮上的文字始终可读。
//
// 组件内统一通过 Tailwind 语义类（bg-surface、text-primary 等）消费，不写死颜色。

export interface Palette {
  accent: string;
  bgPrimary: string;   // 页面背景（外壳/侧栏）
  bgSecondary: string; // 次级背景（聊天区）
  surface: string;     // 卡片/输入框
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  border: string;
  borderLight: string;
  /** 悬停/浅填充底色 */
  subtleBg: string;
  chatUserBg: string;  // 用户气泡
  chatUserFg: string;  // 用户气泡文字
  statusWorking: string;
  statusUnread: string;
  codeBg: string;        // 代码块底
  codeHeaderBg: string;  // 代码块头部
  codeHeaderFg: string;
  inlineCodeBg: string;  // 行内代码底
  reasoningBg: string;   // 思考块底
  toolBg: string;        // 工具卡底
  toolHoverBg: string;
  mdQuoteBg: string;
  mdQuoteBorder: string;
  mdTableBg: string;
  mdTableHeadBg: string;
}

/** 默认强调色：黑（浅色模式下 → 白底黑字） */
export const DEFAULT_ACCENT = '#111111';

/** 调色板预设 */
export const ACCENT_PRESETS: Array<{ name: string; color: string }> = [
  { name: '黑', color: '#111111' },
  { name: '石墨', color: '#4A5568' },
  { name: '极光绿', color: '#07C160' },
  { name: '青', color: '#00B8D9' },
  { name: '天空蓝', color: '#1E90FF' },
  { name: '薰衣草', color: '#9B59B6' },
  { name: '樱花粉', color: '#FF69B4' },
  { name: '日落橙', color: '#FF8C00' },
  { name: '砖红', color: '#C2410C' },
];

/** 旧版固定主题名 → 强调色（用于旧配置迁移） */
export const LEGACY_THEME_COLORS: Record<string, string> = {
  极光绿: '#07C160',
  樱花粉: '#FF69B4',
  天空蓝: '#1E90FF',
  日落橙: '#FF8C00',
  薰衣草: '#9B59B6',
};

/** 白色（中性浅色，对齐 HAPI：白底 + 中性灰组件面） */
const WHITE: Omit<Palette, 'accent'> = {
  bgPrimary: '#FFFFFF', bgSecondary: '#F7F7F8', surface: '#FFFFFF',
  textPrimary: '#111827', textSecondary: '#6B7280', textMuted: '#9CA3AF',
  border: 'rgba(15,23,42,0.10)', borderLight: 'rgba(15,23,42,0.06)',
  subtleBg: 'rgba(15,23,42,0.04)',
  chatUserBg: '#F2F4F6', chatUserFg: '#24292F',
  statusWorking: '#2196F3', statusUnread: '#FF3B30',
  codeBg: '#F5F6F7', codeHeaderBg: '#ECEFF2', codeHeaderFg: '#717784',
  inlineCodeBg: '#EBECEF',
  reasoningBg: '#F2F4F6', toolBg: '#F2F4F6', toolHoverBg: '#E9EDF2',
  mdQuoteBg: '#F1F3F5', mdQuoteBorder: '#C9D0D8',
  mdTableBg: '#F5F6F7', mdTableHeadBg: '#ECEFF2',
};

/** 黑色（中性深色，对齐 HAPI 深色档） */
const BLACK: Omit<Palette, 'accent'> = {
  bgPrimary: '#1C1C1E', bgSecondary: '#141416', surface: '#2C2C2E',
  textPrimary: '#F5F5F7', textSecondary: '#A1A1AA', textMuted: '#71717A',
  border: 'rgba(255,255,255,0.10)', borderLight: 'rgba(255,255,255,0.06)',
  subtleBg: 'rgba(255,255,255,0.06)',
  chatUserBg: '#2C2C2E', chatUserFg: '#F5F7FA',
  statusWorking: '#60A5FA', statusUnread: '#F87171',
  codeBg: '#232326', codeHeaderBg: '#2E2E33', codeHeaderFg: '#C4CBD6',
  inlineCodeBg: '#2A2A2E',
  reasoningBg: '#232326', toolBg: '#232326', toolHoverBg: '#2E2E33',
  mdQuoteBg: '#232326', mdQuoteBorder: '#3A3A40',
  mdTableBg: '#232326', mdTableHeadBg: '#2E2E33',
};

// ---- 颜色工具 ----

function hexToRgb(hex: string): [number, number, number] | null {
  let h = hex.trim().replace(/^#/, '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const c = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** 相对亮度（0~1） */
export function luminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * 保证强调色在当前背景下可读。
 * 只在**真的看不见**时才调整（阈值放宽），避免把用户精心选的颜色改得面目全非：
 *  - 深色背景下：极暗的颜色（接近黑）提亮
 *  - 浅色背景下：极亮的颜色（接近白）压暗
 */
export function ensureContrast(hex: string, dark: boolean): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const target = dark ? 0.65 : 0.30;
  // 可读性阈值：只有超出这个范围才动手
  const limit = dark ? 0.10 : 0.70;
  const lum = luminance(hex);
  if (dark ? lum >= limit : lum <= limit) return hex;

  // 与白（深色模式）或黑（浅色模式）线性混合，直到达到目标亮度
  const mixTarget = dark ? [255, 255, 255] : [0, 0, 0];
  let best = hex;
  let bestDiff = Infinity;
  for (let t = 0; t <= 1.0001; t += 0.02) {
    const mixed = rgbToHex(
      rgb[0] + (mixTarget[0] - rgb[0]) * t,
      rgb[1] + (mixTarget[1] - rgb[1]) * t,
      rgb[2] + (mixTarget[2] - rgb[2]) * t,
    );
    const diff = Math.abs(luminance(mixed) - target);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = mixed;
    }
    if (luminance(mixed) >= target && dark) break;
    if (luminance(mixed) <= target && !dark) break;
  }
  return best;
}

/**
 * 取配色。
 * @param dark  是否深色
 * @param accent 用户选的强调色（hex）
 */
export function paletteOf(dark: boolean, accent: string): Palette {
  const base = dark ? BLACK : WHITE;
  return { ...base, accent: ensureContrast(accent, dark) };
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
  ['subtleBg', '--oc-subtle-bg'],
  ['chatUserBg', '--oc-chat-user-bg'],
  ['chatUserFg', '--oc-chat-user-fg'],
  ['statusWorking', '--oc-status-working'],
  ['statusUnread', '--oc-status-unread'],
  ['codeBg', '--oc-code-bg'],
  ['codeHeaderBg', '--oc-code-header-bg'],
  ['codeHeaderFg', '--oc-code-header-fg'],
  ['inlineCodeBg', '--oc-inline-code-bg'],
  ['reasoningBg', '--oc-reasoning-bg'],
  ['toolBg', '--oc-tool-bg'],
  ['toolHoverBg', '--oc-tool-hover-bg'],
  ['mdQuoteBg', '--oc-md-quote-bg'],
  ['mdQuoteBorder', '--oc-md-quote-border'],
  ['mdTableBg', '--oc-md-table-bg'],
  ['mdTableHeadBg', '--oc-md-table-head-bg'],
];

export function applyThemeToDocument(dark: boolean, accent: string): void {
  const palette = paletteOf(dark, accent);
  const root = document.documentElement;
  for (const [key, cssVar] of CSS_VAR_MAP) {
    root.style.setProperty(cssVar, palette[key]);
  }
  root.dataset.dark = dark ? 'true' : 'false';
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute('content', palette.bgPrimary);
}
