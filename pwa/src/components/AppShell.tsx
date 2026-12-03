// 应用外壳
// - 手机/平板(<920px)：单栏 + 底部 Tab
// - 桌面(≥920px)：主从双栏 —— 左侧常驻列表（可拖拽调宽 / 可折叠），右侧为详情
import type { ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router';
import { useMediaQuery, DESKTOP_QUERY } from './useMediaQuery';
import { useSidebarResize, useSidebarCollapsed } from './useSidebarResize';
import SessionsPage from '../pages/SessionsPage';
import BackendsPage from '../pages/BackendsPage';
import { useAuth } from '../stores/auth';

export type Section = 'sessions' | 'backends' | 'account';

const sections: Array<{ key: Section; label: string; to: string }> = [
  { key: 'sessions', label: '会话', to: '/' },
  { key: 'backends', label: '后端', to: '/backends' },
  { key: 'account', label: '我的', to: '/account' },
];

interface AppShellProps {
  section: Section;
  /** 详情内容；省略时手机端显示该栏列表、桌面端显示空状态 */
  detail?: ReactNode;
  /** 桌面端右栏空状态文案 */
  emptyHint?: string;
}

function SectionSwitcher({ current }: { current: Section }) {
  return (
    <div className="flex shrink-0 items-center gap-1 border-b border-line bg-surface p-2">
      {sections.map((s) => (
        <NavLink
          key={s.key}
          to={s.to}
          className={`flex-1 rounded-lg py-1.5 text-center text-[13px] transition-colors ${
            current === s.key ? 'bg-accent/10 font-medium text-accent' : 'text-secondary hover:bg-page'
          }`}
        >
          {s.label}
        </NavLink>
      ))}
    </div>
  );
}

/** 侧栏折叠开关：始终贴在「侧栏 / 主区」的分界线上、垂直居中 —— 收起与展开同一位置 */
function SidebarToggle({
  collapsed,
  onClick,
}: {
  collapsed: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`absolute top-1/2 z-30 flex h-16 w-5 -translate-y-1/2 items-center justify-center rounded-r-lg border border-l-0 text-base shadow-sm transition-colors ${
        collapsed
          ? 'border-accent/50 bg-accent/10 text-accent shadow-md hover:bg-accent hover:text-white'
          : 'border-line bg-surface text-secondary hover:border-accent/40 hover:bg-accent/5 hover:text-accent'
      }`}
      aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
      title={collapsed ? '展开侧栏' : '收起侧栏'}
    >
      <span aria-hidden className="leading-none">{collapsed ? '»' : '«'}</span>
    </button>
  );
}

/** 桌面端左栏：当前分区的列表（账号分区内是账户/服务器概览） */
function MasterPane({ section }: { section: Section }) {
  if (section === 'sessions') return <SessionsPage />;
  if (section === 'backends') return <BackendsPage />;
  return <AccountSummary />;
}

/** 账号分区的左栏概览：设置与登录已合并到右栏，这里只做状态提示 */
function AccountSummary() {
  const serverUrl = useAuth((s) => s.serverUrl);
  const user = useAuth((s) => s.user);
  const token = useAuth((s) => s.token);
  return (
    <div className="space-y-2 p-3">
      <div className="rounded-lg border border-line-light bg-surface px-3 py-2.5">
        <p className="text-[11px] text-muted">后端服务器</p>
        <p className="mt-0.5 truncate text-xs text-secondary">{serverUrl || '未配置'}</p>
      </div>
      <div className="rounded-lg border border-line-light bg-surface px-3 py-2.5">
        <p className="text-[11px] text-muted">登录状态</p>
        <p className="mt-0.5 text-xs text-secondary">
          {token ? user?.username || '已登录' : '未登录'}
        </p>
      </div>
      <p className="px-1 text-[11px] leading-relaxed text-muted">
        在右侧进行登录、云同步与外观设置。
      </p>
    </div>
  );
}

export default function AppShell({ section, detail, emptyHint }: AppShellProps) {
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const { width, onResizeStart } = useSidebarResize();
  const { collapsed, toggle } = useSidebarCollapsed();
  const navigate = useNavigate();

  const content = detail ?? (isDesktop ? null : <MasterPane section={section} />);
  const showSidebar = isDesktop && !collapsed;

  return (
    <div className="flex h-full bg-page text-primary">
      {showSidebar && (
        <>
          <aside
            style={{ width }}
            className="relative flex shrink-0 flex-col border-r border-line bg-page"
          >
            <SectionSwitcher current={section} />
            <div className="min-h-0 flex-1 overflow-y-auto">
              <MasterPane section={section} />
            </div>
            {isDesktop && (
              <span className="absolute right-0 top-1/2 z-30 -translate-y-1/2">
                <SidebarToggle collapsed={false} onClick={toggle} />
              </span>
            )}
          </aside>
          {/* 拖拽条：4px 命中区，视觉上 1px */}
          <div
            onPointerDown={onResizeStart}
            className="group relative z-10 -ml-px w-1 shrink-0 cursor-col-resize"
            aria-hidden
          >
            <span className="absolute inset-y-0 left-0 w-px bg-line transition-colors group-hover:bg-accent/50" />
          </div>
        </>
      )}

      <div className="relative flex min-w-0 flex-1 flex-col">
        {isDesktop && collapsed && <SidebarToggle collapsed onClick={toggle} />}

        <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {content ?? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-8 text-center">
              <p className="text-sm text-secondary">{emptyHint ?? '从左侧选择一个会话开始'}</p>
              <button
                onClick={() => navigate('/')}
                className="mt-1 rounded-full border border-line px-4 py-1.5 text-xs text-secondary transition-colors hover:bg-surface"
              >
                返回列表
              </button>
            </div>
          )}
        </main>

        {/* 手机：底部 Tab */}
        <nav className="pb-safe flex shrink-0 border-t border-line bg-surface min-[920px]:hidden">
          {sections.map((tab) => (
            <NavLink
              key={tab.key}
              to={tab.to}
              end={tab.to === '/'}
              className={() =>
                `flex-1 py-2.5 text-center text-sm ${
                  tab.key === section ? 'font-semibold text-accent' : 'text-secondary'
                }`
              }
            >
              {tab.label}
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  );
}
