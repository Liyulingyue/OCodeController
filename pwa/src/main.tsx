import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './index.css';
import App from './App';
import { setAccountToken, setProxyMode, setProxyRoot, setProxyToken } from './api/transport';
import { useAuth } from './stores/auth';
import { applyTheme, useSettings } from './stores/settings';

// 传输层注入：后端服务器地址（= 账户服务器）与反代模式，随 store 变更实时生效
function syncTransport() {
  const auth = useAuth.getState();
  setProxyRoot(auth.serverUrl);
  setAccountToken(auth.token);
  setProxyToken(auth.proxyToken);
  setProxyMode(useSettings.getState().proxyMode);
}
syncTransport();
useAuth.subscribe(syncTransport);
useSettings.subscribe(syncTransport);

registerSW({ immediate: true });
applyTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
