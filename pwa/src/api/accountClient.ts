// 账户服务器 REST 客户端（Bearer JWT）
// 契约依据：pwa/docs/opencode-api.md「账户服务器 API」一节

import type { AccountUser, SyncPayload } from './types';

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
  /** 服务器能力位（公开）：部署方可用 ALLOW_LOGIN / ALLOW_REGISTER 关闭对应入口 */
  async meta(serverUrl: string): Promise<{ allow_login: boolean; allow_register: boolean } | null> {
    try {
      const res = await accountFetch(serverUrl, '/api/meta', null);
      if (!res.ok) return null;
      return (await res.json()) as { allow_login: boolean; allow_register: boolean };
    } catch {
      return null;
    }
  },

  /** 探测后端服务器：可达性 + 上游清单（带反代密钥时一并校验门禁） */
  async probeServer(
    serverUrl: string,
    proxyToken: string,
  ): Promise<{ ok: boolean; message: string; upstreams: Array<{ name: string; path: string; url: string }> }> {
    const base = serverUrl.trim().replace(/\/+$/, '');
    const empty = { ok: false, message: '请先填写后端服务器地址', upstreams: [] };
    if (!base) return empty;
    const headers: Record<string, string> = {};
    const key = proxyToken.trim();
    if (key) headers['X-Proxy-Token'] = key;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(`${base}/health`, { headers, signal: controller.signal });
      if (!res.ok) {
        return { ok: false, message: `健康检查返回 HTTP ${res.status}`, upstreams: [] };
      }
      let upstreams: Array<{ name: string; path: string; url: string }> = [];
      try {
        const r2 = await fetch(`${base}/__upstreams`, { headers, signal: controller.signal });
        if (r2.ok) upstreams = (await r2.json()) ?? [];
      } catch {
        /* 上游清单可选，失败不影响可达性判定 */
      }
      const extra = upstreams.length ? ` · ${upstreams.length} 个上游` : '';
      return { ok: true, message: `✓ 服务可达${extra}`, upstreams };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { ok: false, message: `✗ 连接失败：${msg}`, upstreams: [] };
    } finally {
      clearTimeout(timer);
    }
  },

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
