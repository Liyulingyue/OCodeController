// 统一页面标题栏：列表页与详情页共用一套字号/高度/动作位
// - 非 sticky：作为 flex 首项，滚动发生在内容区内部
// - 桌面端（主从双栏）默认不显示返回键，导航由左栏承担
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { useMediaQuery, DESKTOP_QUERY } from './useMediaQuery';

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  /** 需要返回键（详情页） */
  back?: boolean;
  /** 强制显示返回键（桌面端默认隐藏） */
  alwaysBack?: boolean;
  /** 桌面端隐藏标题：侧栏里分区已由顶部 Tab 标明，避免重复 */
  hideTitleOnDesktop?: boolean;
}

export default function PageHeader({
  title,
  subtitle,
  right,
  back,
  alwaysBack,
  hideTitleOnDesktop,
}: PageHeaderProps) {
  const navigate = useNavigate();
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const showBack = Boolean(back) && (alwaysBack || !isDesktop);

  return (
    <header className="pt-safe flex shrink-0 items-center gap-1 border-b border-line bg-surface px-3 py-2">
      {showBack && (
        <button
          onClick={() => navigate(-1)}
          className="h-8 w-8 shrink-0 rounded-full text-lg leading-none text-secondary transition-colors hover:bg-page hover:text-primary"
          aria-label="返回"
        >
          ‹
        </button>
      )}
      <div
        className={`min-w-0 flex-1 ${hideTitleOnDesktop ? 'min-[920px]:hidden' : ''}`}
      >
        <h1 className="truncate text-[15px] font-semibold leading-tight">{title}</h1>
        {subtitle && <p className="mt-0.5 truncate text-[11px] text-secondary">{subtitle}</p>}
      </div>
      {right && (
        <div className={`flex shrink-0 items-center gap-1 ${hideTitleOnDesktop ? 'ml-auto' : ''}`}>
          {right}
        </div>
      )}
    </header>
  );
}
