import { BrowserRouter, Route, Routes } from 'react-router';
import { NavLink } from 'react-router';
import type { ReactNode } from 'react';
import SessionsPage from './pages/SessionsPage';
import SessionFormPage from './pages/SessionFormPage';
import ChatPage from './pages/ChatPage';
import BackendsPage from './pages/BackendsPage';
import BackendFormPage from './pages/BackendFormPage';
import AccountPage from './pages/AccountPage';
import SettingsPage from './pages/SettingsPage';

const tabs = [
  { to: '/', label: '会话' },
  { to: '/backends', label: '后端' },
  { to: '/account', label: '我的' },
];

/** 底部 Tab 布局（三个主页面共用） */
function TabLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full flex-col bg-page text-primary">
      <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</main>
      <nav className="pb-safe flex shrink-0 border-t border-line bg-surface">
        {tabs.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.to === '/'}
            className={({ isActive }) =>
              `flex-1 py-2.5 text-center text-sm ${isActive ? 'font-semibold text-accent' : 'text-secondary'}`
            }
          >
            {tab.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<TabLayout><SessionsPage /></TabLayout>} />
        <Route path="/backends" element={<TabLayout><BackendsPage /></TabLayout>} />
        <Route path="/account" element={<TabLayout><AccountPage /></TabLayout>} />

        <Route path="/sessions/new" element={<SessionFormPage />} />
        <Route path="/sessions/:id/edit" element={<SessionFormPage />} />
        <Route path="/chat/:id" element={<ChatPage />} />
        <Route path="/backends/new" element={<BackendFormPage />} />
        <Route path="/backends/:id/edit" element={<BackendFormPage />} />
        <Route path="/settings" element={<SettingsPage />} />
      </Routes>
    </BrowserRouter>
  );
}
