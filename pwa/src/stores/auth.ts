// 账户 store：登录态 + 用户信息（persist）
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { accountApi, onUnauthorized } from '../api/accountClient';
import { isDesktop } from './settings';
import type { AccountUser } from '../api/types';

const NO_SERVER = '请先在「我的」页填写反代服务 / 后端 URL';

interface AuthState {
  token: string;
  serverUrl: string;
  /** 反代访问密钥（可选）：随请求带 X-Proxy-Token 头（服务端配置了 --proxy-token 时必填） */
  proxyToken: string;
  user: AccountUser | null;
  /** 上次因 token 失效被强制登出（用于界面提示） */
  expired: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string) => Promise<void>;
  refreshMe: () => Promise<void>;
  redeem: (code: string) => Promise<string>;
  logout: () => void;
  setServerUrl: (url: string) => void;
  setProxyToken: (token: string) => void;
  clearExpired: () => void;
}

export const useAuth = create<AuthState>()(
  persist(
    (set, get) => ({
      token: '',
      // 默认留空：用户自己填（同一个地址既是账户服务器，也是 opencode 反代）。
      // 桌面壳（exe）下则默认为本机服务地址 —— 用户无需配置。
      serverUrl: isDesktop() && window.location.protocol.startsWith('http')
        ? window.location.origin
        : '',
      proxyToken: '',
      user: null,
      expired: false,

      login: async (username, password) => {
        const { serverUrl } = get();
        if (!serverUrl) throw new Error(NO_SERVER);
        const token = await accountApi.login(serverUrl, username, password);
        set({ token, expired: false });
        const user = await accountApi.me(serverUrl, token);
        set({ user });
      },

      register: async (username, password) => {
        const { serverUrl } = get();
        if (!serverUrl) throw new Error(NO_SERVER);
        await accountApi.register(serverUrl, username, password);
      },

      refreshMe: async () => {
        const { serverUrl, token } = get();
        if (!token) return;
        try {
          const user = await accountApi.me(serverUrl, token);
          set({ user });
        } catch (e) {
          // 401 已由 accountClient 的全局回调处理（清除登录态）
          if (e instanceof Error && 'status' in e && (e as { status?: number }).status === 401) {
            set({ token: '', user: null, expired: true });
          }
        }
      },

      redeem: async (code) => {
        const { serverUrl, token, refreshMe } = get();
        if (!token) throw new Error('请先登录');
        const message = await accountApi.redeem(serverUrl, token, code.trim().toUpperCase());
        await refreshMe();
        return message;
      },

      logout: () => set({ token: '', user: null, expired: false }),

      setServerUrl: (url) => set({ serverUrl: url, token: '', user: null, expired: false }),

      setProxyToken: (proxyToken) => set({ proxyToken: proxyToken.trim() }),

      clearExpired: () => set({ expired: false }),
    }),
    { name: 'ocode-auth' },
  ),
);

// token 失效（401）→ 清除登录态并标记 expired，供界面提示"登录已过期"
onUnauthorized(() => {
  useAuth.setState({ token: '', user: null, expired: true });
});
