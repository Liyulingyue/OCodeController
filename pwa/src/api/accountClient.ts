// 账户服务器 REST 客户端（Bearer JWT）
// 契约依据：pwa/docs/opencode-api.md「账户服务器 API」一节

import type { AccountUser, SyncPayload } from './types';

export const DEFAULT_ACCOUNT_SERVER = 'https://ocodecontroller.liyulingyue.com';

export class AccountApiError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

/**
 * Token 失效（401）的全局回调。
 * 仅在"请求携带了 token 且返回 401"时触发——登录接口的 401（密码错误）不触发，
 * 否则用户输错密码会被误踢出登录态。
 */
let unauthorizedHandler: (() => void) | null = null;

export function onUnauthorized(handler: () => void): void {
  unauthorizedHandler = handler;
}

async function accountFetch(
  baseUrl: string,
  path: string,
  token: string | null,
  init: RequestInit = {},
): Promise<Response> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (token) headers['Authorization'] = 'Bearer ' + token;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(baseUrl.replace(/\/+$/, '') + path, {
      ...init,
      headers,
      signal: controller.signal,
    });
    if (res.status === 401 && token) {
      // token 无效或已过期 → 通知上层清除登录态
      unauthorizedHandler?.();
    }
    return res;
  } finally {
    clearTimeout(timer);
  }
}

async function parseMaybeError(res: Response): Promise<unknown> {
  if (!res.ok) {
    let msg = `请求失败 (HTTP ${res.status})`;
    try {
      const body = (await res.json()) as { detail?: string; message?: string };
      msg = body?.detail || body?.message || msg;
    } catch { /* 保留默认 */ }
    throw new AccountApiError(msg, res.status);
  }
  return res.json();
}

export const accountApi = {
  async login(serverUrl: string, username: string, password: string): Promise<string> {
    // OAuth2 表单格式（FastAPI OAuth2PasswordRequestForm）
    const form = new URLSearchParams({ username, password });
    const res = await accountFetch(serverUrl, '/api/auth/login', null, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    if (res.status === 401) throw new AccountApiError('用户名或密码错误', 401);
    const data = (await parseMaybeError(res)) as { access_token: string };
    return data.access_token;
  },

  async register(serverUrl: string, username: string, password: string): Promise<void> {
    const res = await accountFetch(serverUrl, '/api/auth/register', null, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    await parseMaybeError(res);
  },

  async me(serverUrl: string, token: string): Promise<AccountUser> {
    const res = await accountFetch(serverUrl, '/api/auth/me', token);
    return (await parseMaybeError(res)) as AccountUser;
  },

  async redeem(serverUrl: string, token: string, code: string): Promise<string> {
    const res = await accountFetch(serverUrl, '/api/auth/redeem', token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    if (res.status === 401) throw new AccountApiError('未授权，请重新登录', 401);
    await parseMaybeError(res);
    return '升级成功';
  },

  async pullSync(serverUrl: string, token: string): Promise<SyncPayload> {
    const res = await accountFetch(serverUrl, '/api/sync', token);
    return (await parseMaybeError(res)) as SyncPayload;
  },

  async pushSync(serverUrl: string, token: string, payload: SyncPayload): Promise<void> {
    const res = await accountFetch(serverUrl, '/api/sync', token, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    await parseMaybeError(res);
  },
};
