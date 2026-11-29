import { BrowserRouter, Route, Routes } from 'react-router';
import AppShell from './components/AppShell';
import SessionsPage from './pages/SessionsPage';
import SessionFormPage from './pages/SessionFormPage';
import ChatPage from './pages/ChatPage';
import BackendsPage from './pages/BackendsPage';
import BackendFormPage from './pages/BackendFormPage';
import AccountPage from './pages/AccountPage';
import SettingsPage from './pages/SettingsPage';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<AppShell><SessionsPage /></AppShell>} />
        <Route path="/backends" element={<AppShell><BackendsPage /></AppShell>} />
        <Route path="/account" element={<AppShell><AccountPage /></AppShell>} />

        {/* 详情页：手机端不显示底部 Tab，宽屏仍显示左侧导航 */}
        <Route path="/sessions/new" element={<AppShell showBottomNav={false}><SessionFormPage /></AppShell>} />
        <Route path="/sessions/:id/edit" element={<AppShell showBottomNav={false}><SessionFormPage /></AppShell>} />
        <Route path="/chat/:id" element={<AppShell showBottomNav={false} desktopWidth="md:max-w-[760px] lg:max-w-[960px]"><ChatPage /></AppShell>} />
        <Route path="/backends/new" element={<AppShell showBottomNav={false}><BackendFormPage /></AppShell>} />
        <Route path="/backends/:id/edit" element={<AppShell showBottomNav={false}><BackendFormPage /></AppShell>} />
        <Route path="/settings" element={<AppShell showBottomNav={false}><SettingsPage /></AppShell>} />
      </Routes>
    </BrowserRouter>
  );
}
