// 侧栏宽度：可拖拽（260–520），持久化到 localStorage；折叠状态单独存
import { useCallback, useEffect, useRef, useState } from 'react';

const WIDTH_KEY = 'ocode-sidebar-width';
const COLLAPSED_KEY = 'ocode-sidebar-collapsed';

export const SIDEBAR_MIN = 260;
export const SIDEBAR_MAX = 520;
export const SIDEBAR_DEFAULT = 320;

function clamp(n: number): number {
  return Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, n));
}

export function useSidebarResize() {
  const [width, setWidth] = useState(() => {
    const raw = Number(localStorage.getItem(WIDTH_KEY));
    return Number.isFinite(raw) && raw > 0 ? clamp(raw) : SIDEBAR_DEFAULT;
  });
  const draggingRef = useRef(false);
  /** onUp 里要写最终宽度，用 ref 跟踪最新值 */
  const widthRef = useRef(width);
  widthRef.current = width;

  useEffect(() => {
    if (!draggingRef.current) localStorage.setItem(WIDTH_KEY, String(width));
  }, [width]);

  const onResizeStart = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    draggingRef.current = true;
    const startX = e.clientX;
    const startW = widthRef.current;
    const onMove = (ev: PointerEvent) => setWidth(clamp(startW + ev.clientX - startX));
    const onUp = () => {
      draggingRef.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      localStorage.setItem(WIDTH_KEY, String(widthRef.current));
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, []);

  return { width, onResizeStart };
}

/** 侧栏折叠状态（持久化）：折叠后主区左侧出现展开按钮 */
export function useSidebarCollapsed() {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) === '1');
  const toggle = useCallback(() => {
    setCollapsed((prev) => {
      localStorage.setItem(COLLAPSED_KEY, prev ? '0' : '1');
      return !prev;
    });
  }, []);
  return { collapsed, toggle };
}
