// v1 协议适配器（旧版 opencode：`opencode web --port` 启动，裸路径）
// 契约见 pwa/docs/opencode-api.md 附录 A。

import type { BackendRef, OpenCodeMessage, OpenCodeProvidersResponse, OpenCodeSession } from './types';
import type {
  DirectoryEntry, HealthResult, MessagePage,
  PermissionRequest, ProtocolClient,
} from './protocol';
import { backendFetch, OpenCodeApiError, parseModelRef } from './util';

export function buildAfterCursor(msgId: string, time: number): string {
  // v1 历史分页 cursor：base64url({id,time,order,direction})
  const payload = JSON.stringify({ id: msgId, time, order: 'asc', direction: 'next' });
  return toBase64Url(payload);
}

function toBase64Url(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function v1Fetch(
  backend: BackendRef,
  path: string,
  init: RequestInit = {},
  timeoutMs = 10000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (init.signal) {
    init.signal.addEventListener('abort', () => controller.abort(), { once: true });
  }
  try {
    const res = await backendFetch(backend, path, {
      ...init,
      signal: controller.signal,
    });
    if (!res.ok) {
      let msg = `请求失败 (HTTP ${res.status})`;
      try {
        const body = (await res.json()) as { error?: { message?: string }; message?: string; detail?: string };
        msg = body?.error?.message || body?.message || body?.detail || msg;
      } catch { /* 保留默认 */ }
      throw new OpenCodeApiError(msg, res.status);
    }
    return res;
  } finally {
    clearTimeout(timer);
  }
}

function withDir(path: string, directory: string, params: Record<string, string> = {}): string {
  const qs = new URLSearchParams({ directory: encodeURIComponent(directory), ...params });
  return `${path}?${qs.toString()}`;
}

export const clientV1: ProtocolClient = {
  protocol: 'v1',
  /** v1 服务端：previous 指向更早的消息 */
  olderCursor: (cursor) => cursor.previous ?? '',

  async health(backend: BackendRef): Promise<HealthResult> {
    await v1Fetch(backend, '/global/health', {}, 5000);
    return { protocol: 'v1' };
  },

  async listSessions(backend: BackendRef, _opts?: { parentID?: string; limit?: number }): Promise<OpenCodeSession[]> {
    // v1 是平铺列表，没有父子层级（parentID 不受支持）
    const res = await v1Fetch(backend, '/experimental/session');
    const list = (await res.json()) as OpenCodeSession[];
    return list.map((s) => ({
      ...s,
      title: `[${s.slug || s.id}] ${s.title || s.slug || '未命名会话'}`,
    }));
  },

  async listModels(backend, directory) {
    const res = await v1Fetch(backend, withDir('/provider', directory));
    const data = (await res.json()) as OpenCodeProvidersResponse;
    const connected = data.connected || [];
    const all = [];
    for (const p of data.all || []) {
      if (connected.length === 0 || connected.includes(p.id)) {
        for (const [modelKey, m] of Object.entries(p.models || {})) {
          all.push({ ...m, providerID: p.id, modelID: modelKey, providerName: p.name });
        }
      }
    }
    return all;
  },

  async createSession(backend, directory, title, model) {
    const ref = parseModelRef(model);
    const body = { ...(title ? { title } : {}), ...(ref ? { model: ref } : {}) };
    const res = await v1Fetch(backend, withDir('/session', directory), {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return (await res.json()) as { id: string };
  },

  async syncSessionModel(): Promise<void> {
    // v1 模型随每条消息发送，无需同步
  },

  async deleteSession(backend, directory, sessionId) {
    await v1Fetch(backend, withDir(`/session/${encodeURIComponent(sessionId)}`, directory), { method: 'DELETE' });
  },

  async getMessages(backend, directory, sessionId, opts): Promise<MessagePage> {
    const params: Record<string, string> = {};
    if (opts.limit) params['limit'] = String(opts.limit);
    if (opts.order) params['order'] = opts.order;
    if (opts.cursor) params['cursor'] = encodeURIComponent(opts.cursor);
    const res = await v1Fetch(backend, withDir(`/session/${encodeURIComponent(sessionId)}/message`, directory, params));
    const raw: unknown = await res.json();
    if (Array.isArray(raw)) return { messages: raw, cursor: {}, olderCursor: '', rawCount: raw.length };
    const page = raw as { items?: OpenCodeMessage[]; cursor?: MessagePage['cursor'] };
    const cursor = page.cursor ?? {};
    // v1：previous 指向更早
    return {
      messages: page.items ?? [],
      cursor,
      olderCursor: cursor.previous ?? '',
      rawCount: (page.items ?? []).length,
    };
  },

  async sendPrompt(backend, directory, sessionId, text, model, _knownIds, signal): Promise<OpenCodeMessage[]> {
    const ref = parseModelRef(model);
    const res = await v1Fetch(
      backend,
      withDir(`/session/${encodeURIComponent(sessionId)}/message`, directory),
      {
        method: 'POST',
        body: JSON.stringify({ parts: [{ type: 'text', text }], ...(ref ? { model: ref } : {}) }),
        signal,
      },
      600000,
    );
    const message = (await res.json()) as OpenCodeMessage;
    return [message];
  },

  async abort(backend, directory, sessionId) {
    await v1Fetch(backend, withDir(`/session/${encodeURIComponent(sessionId)}/abort`, directory), { method: 'POST' });
  },

  async enqueuePrompt(): Promise<{ id: string }> {
    throw new Error('该后端（v1 协议）不支持服务端排队');
  },

  async cancelQueued(): Promise<void> {
    /* v1 无 inbox */
  },

  async listInbox(): Promise<Array<{ id: string; text: string }>> {
    return [];
  },

  async listPendingPermissions(): Promise<PermissionRequest[]> {
    return []; // v1 无待审批列表端点，审批请求 ID 由 SSE 事件直接携带
  },

  async replyPermission(backend, directory, sessionId, requestId, decision) {
    await v1Fetch(
      backend,
      withDir(
        `/session/${encodeURIComponent(sessionId)}/permissions/${encodeURIComponent(requestId)}`,
        directory,
      ),
      { method: 'POST', body: JSON.stringify({ response: decision }) },
    );
  },

  async findDirectories(backend, directory, query): Promise<string[]> {
    const qs = new URLSearchParams({
      directory: encodeURIComponent(directory),
      query,
      type: 'directory',
      limit: '8',
    });
    const res = await v1Fetch(backend, `/find/file?${qs.toString()}`);
    return (await res.json()) as string[];
  },

  async listDir(backend, directory, path): Promise<string[]> {
    const res = await v1Fetch(backend, `/file?directory=${encodeURIComponent(directory)}&path=${encodeURIComponent(path)}`);
    const entries = (await res.json()) as DirectoryEntry[];
    const base = path === '/' || path === '' ? '' : path.replace(/\/+$/, '');
    return entries
      .filter((e) => e.type === 'directory')
      .map((e) => (e.name.startsWith('/') ? e.name : `${base}/${e.name}`));
  },
};
