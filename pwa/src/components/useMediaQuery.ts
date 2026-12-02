import { useEffect, useState } from 'react';

/** 响应式断点钩子：用于按设备形态切换渲染结构（而非仅靠 CSS 隐藏，避免重复挂载） */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);

  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setMatches(mq.matches);
    setMatches(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);

  return matches;
}

/** 主从双栏断点：920px 让紧凑平板横屏也能进双栏（对齐 HAPI 的 split 断点） */
export const DESKTOP_QUERY = '(min-width: 920px)';
