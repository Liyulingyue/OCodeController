import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './index.css';
import App from './App';
import { setAccountToken, setProxyMode, setProxyRoot, setProxyToken } from './api/transport';
import { startAutoSync } from './api/sync';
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

// 自动同步：变更后防抖上传（仅当设置为「自动」且已登录）
startAutoSync();

// 同源部署（PWA 由 ocode-server 托管）→ 自动填后端服务器地址，省一步配置
void useAuth.getState().detectSameOriginServer();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
