// 应用外壳：
// - 手机(<lg)：全宽 + 底部 Tab
// - 宽屏(≥lg)：左侧导航栏 + 内容列，整体作为一个"应用窗口"居中（无空隙）
import type { ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router';

const tabs = [
  { to: '/', label: '会话' },
  { to: '/backends', label: '后端' },
  { to: '/account', label: '我的' },
];

interface AppShellProps {
  children: ReactNode;
  /** 应用窗口宽度（响应式）：列表页 "md:max-w-[560px] lg:max-w-[760px]"，聊天页更宽 */
  desktopWidth?: string;
  /** 手机端是否显示底部 Tab（详情页如聊天页不显示） */
  showBottomNav?: boolean;
}

function isActive(pathname: string, to: string): boolean {
  if (to === '/') return pathname === '/' || pathname.startsWith('/chat') || pathname.startsWith('/sessions');
  return pathname.startsWith(to);
}

export default function AppShell({
  children,
  desktopWidth = 'md:max-w-[560px] lg:max-w-[760px]',
  showBottomNav = true,
}: AppShellProps) {
  const { pathname } = useLocation();

  return (
    <div className="flex h-full justify-center bg-page text-primary">
      {/* 应用窗口：宽屏上整体居中 */}
      <div className={`flex h-full w-full ${desktopWidth}`}>
        {/* 宽屏：左侧导航栏 */}
        <aside className="hidden w-[200px] shrink-0 flex-col border-r border-line bg-surface lg:flex">
          <div className="px-4 pb-3 pt-4 text-base font-semibold">OCode</div>
          <nav className="flex flex-col gap-0.5 px-2">
            {tabs.map((tab) => (
              <NavLink
                key={tab.to}
                to={tab.to}
                end={tab.to === '/'}
                className={() =>
                  `rounded-lg px-3 py-2 text-sm ${
                    isActive(pathname, tab.to)
                      ? 'bg-accent/10 font-medium text-accent'
                      : 'text-secondary hover:bg-page'
                  }`
                }
              >
                {tab.label}
              </NavLink>
            ))}
          </nav>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col lg:border-r lg:border-line">
          <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div className="h-full w-full">{children}</div>
          </main>

          {/* 手机：底部 Tab */}
          <nav
            className={`pb-safe flex shrink-0 border-t border-line bg-surface lg:hidden ${
              showBottomNav ? '' : 'hidden'
            }`}
          >
            {tabs.map((tab) => (
              <NavLink
                key={tab.to}
                to={tab.to}
                end={tab.to === '/'}
                className={() =>
                  `flex-1 py-2.5 text-center text-sm ${
                    isActive(pathname, tab.to) ? 'font-semibold text-accent' : 'text-secondary'
                  }`
                }
              >
                {tab.label}
              </NavLink>
            ))}
          </nav>
        </div>
      </div>
    </div>
  );
}
