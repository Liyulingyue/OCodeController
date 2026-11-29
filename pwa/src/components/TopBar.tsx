// 页面顶部栏：返回 + 标题 + 右侧动作
// 桌面端（主从双栏）不需要返回键，导航由左栏承担
import { useNavigate } from 'react-router';
import type { ReactNode } from 'react';
import { useMediaQuery, DESKTOP_QUERY } from './useMediaQuery';

interface TopBarProps {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  /** 强制显示返回键（桌面端默认隐藏） */
  alwaysBack?: boolean;
}

export default function TopBar({ title, subtitle, right, alwaysBack }: TopBarProps) {
  const navigate = useNavigate();
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const showBack = alwaysBack || !isDesktop;

  return (
    <header className="pt-safe sticky top-0 z-20 flex items-center gap-1 border-b border-line bg-surface">
      {showBack && (
        <button
          onClick={() => navigate(-1)}
          className="px-3 py-3 text-xl leading-none text-accent"
          aria-label="返回"
        >
          ‹
        </button>
      )}
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-base font-medium">{title}</h1>
        {subtitle && <p className="truncate text-xs text-secondary">{subtitle}</p>}
      </div>
      {right && <div className="flex shrink-0 items-center gap-1 pr-2">{right}</div>}
    </header>
  );
}
