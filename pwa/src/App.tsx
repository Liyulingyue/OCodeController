import { BrowserRouter, Route, Routes } from 'react-router';
import AppShell from './components/AppShell';
import SessionFormPage from './pages/SessionFormPage';
import ChatPage from './pages/ChatPage';
import BackendFormPage from './pages/BackendFormPage';
import AccountPage from './pages/AccountPage';
import SettingsPage from './pages/SettingsPage';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* 会话分区：列表页 detail 省略（手机显示列表，桌面显示左栏 + 右栏空状态） */}
        <Route path="/" element={<AppShell section="sessions" />} />
        <Route path="/chat/:id" element={<AppShell section="sessions" detail={<ChatPage />} />} />
        <Route path="/sessions/new" element={<AppShell section="sessions" detail={<SessionFormPage />} />} />
        <Route path="/sessions/:id/edit" element={<AppShell section="sessions" detail={<SessionFormPage />} />} />

        {/* 后端分区 */}
        <Route path="/backends" element={<AppShell section="backends" />} />
        <Route path="/backends/new" element={<AppShell section="backends" detail={<BackendFormPage />} />} />
        <Route path="/backends/:id/edit" element={<AppShell section="backends" detail={<BackendFormPage />} />} />

        {/* 我的分区 */}
        <Route path="/account" element={<AppShell section="account" detail={<AccountPage />} />} />
        <Route path="/settings" element={<AppShell section="account" detail={<SettingsPage />} />} />
      </Routes>
    </BrowserRouter>
  );
}
