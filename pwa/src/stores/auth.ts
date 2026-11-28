// 账户 store：登录态 + 用户信息（persist）
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { accountApi, DEFAULT_ACCOUNT_SERVER } from '../api/accountClient';
import type { AccountUser } from '../api/types';

interface AuthState {
  token: string;
  serverUrl: string;
  user: AccountUser | null;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string) => Promise<void>;
  refreshMe: () => Promise<void>;
  redeem: (code: string) => Promise<string>;
  logout: () => void;
  setServerUrl: (url: string) => void;
}

export const useAuth = create<AuthState>()(
  persist(
    (set, get) => ({
      token: '',
      serverUrl: DEFAULT_ACCOUNT_SERVER,
      user: null,

      login: async (username, password) => {
        const { serverUrl } = get();
        const token = await accountApi.login(serverUrl, username, password);
        set({ token });
        const user = await accountApi.me(serverUrl, token);
        set({ user });
      },

      register: async (username, password) => {
        await accountApi.register(get().serverUrl, username, password);
      },

      refreshMe: async () => {
        const { serverUrl, token } = get();
        if (!token) return;
        try {
          const user = await accountApi.me(serverUrl, token);
          set({ user });
        } catch (e) {
          if (e instanceof Error && 'status' in e && (e as { status?: number }).status === 401) {
            set({ token: '', user: null });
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

      logout: () => set({ token: '', user: null }),

      setServerUrl: (url) => set({ serverUrl: url, token: '', user: null }),
    }),
    { name: 'ocode-auth' },
  ),
);
