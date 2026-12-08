// v2 协议适配器（当前上游：`opencode serve` 启动，/api/ 前缀，{data[,cursor]} 信封）
// 契约依据：pwa/docs/opencode-api.md + packages/protocol/src/groups/*（上游源码）
//
// 关键归一化：v2 消息是类型化联合（user/assistant/shell/...），在此统一转换为
// 应用层的 {info, parts} 模型，渲染层不感知协议。

import type {
  BackendRef, OpenCodeMessage, OpenCodeMessagePart, OpenCodeProviderModel, OpenCodeSession,
} from './types';
import type {
  HealthResult, MessagePage, PermissionRequest, ProtocolClient,
} from './protocol';
import { cachedVersion } from './protocol';
import { backendFetch, OpenCodeApiError, parseModelRef } from './util';

// ---- v2 原始类型（只声明用到的字段） ----

interface V2Envelope<T> { data: T }
interface V2LocationEnvelope<T> { location: { directory?: string }; data: T }
interface V2Page<T> { data: T; cursor: { previous?: string; next?: string } }

interface V2SessionInfo {
  id: string;
  title?: string;
  parentID?: string;
  agent?: string;
  outcome?: string;
  time: { created: number; updated: number };
  location?: { directory?: string };
}

interface V2ModelInfo {
  id: string;
  modelID?: string;
  providerID: string;
  name: string;
  status?: string;
}

type V2ToolState =
  | { status: 'streaming'; input: string }
  | { status: 'running'; input: Record<string, unknown>; metadata?: Record<string, unknown> }
  | { status: 'completed'; input: Record<string, unknown>; content: unknown[]; metadata?: Record<string, unknown> }
  | { status: 'error'; input: Record<string, unknown>; error: { message?: string }; content?: unknown[] };

interface V2MessageBase {
  id: string;
  time: { created: number };
}

type V2Message =
  | (V2MessageBase & { type: 'user'; text: string })
  | (V2MessageBase & {
      type: 'assistant';
      agent?: string;
      model?: { id: string; providerID: string };
      content: Array<
        | { type: 'text'; text: string }
        | { type: 'reasoning'; text: string }
        | { type: 'tool'; id: string; name: string; state: V2ToolState }
      >;
      error?: { message?: string; name?: string } & Record<string, unknown>;
      time: V2MessageBase['time'] & { completed?: number };
    })
  | (V2MessageBase & { type: 'synthetic'; text: string; description?: string })
  | (V2MessageBase & { type: 'system'; text: string; description?: string })
  | (V2MessageBase & { type: 'skill'; name: string; text: string })
  | (V2MessageBase & {
      type: 'shell';
      command: string;
      status: string;
      output?: string;
      time: V2MessageBase['time'] & { completed?: number };
    })
  | (V2MessageBase & { type: 'compaction' | 'idle' | 'agent-switched' | 'model-switched' | 'location-switched' });

interface V2PermissionRequest {
  id: string;
  action: string;
  resources: string[];
  message?: string;
}

// ---- HTTP 基础 ----

async function v2Fetch(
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
        // Effect 错误体：{_tag, message, ...}
        const body = (await res.json()) as { message?: string; _tag?: string; detail?: string };
        msg = body?.message || body?.detail || (body?._tag ? `${body._tag}` : msg);
      } catch { /* 保留默认 */ }
      throw new OpenCodeApiError(msg, res.status);
    }
    return res;
  } finally {
    clearTimeout(timer);
  }
}

/** location[directory]= deepObject 查询序列化 */
function locQuery(directory: string, extra: Record<string, string> = {}): string {
  const qs = new URLSearchParams({ 'location[directory]': directory, ...extra });
  return qs.toString();
}

function joinPath(directory: string, relative: string): string {
  if (relative.startsWith('/')) return relative;
  const dir = directory === '/' || directory === '' ? '' : directory.replace(/\/+$/, '');
  return `${dir}/${relative}`;
}

/** v2 Content[] → 展示文本（尽力而为：取 text 字段，否则 JSON 序列化） */
function flattenContent(content: unknown[]): string {
  return content
    .map((c) => {
      if (typeof c === 'string') return c;
      if (c && typeof c === 'object' && 'text' in c && typeof (c as { text?: unknown }).text === 'string') {
        return (c as { text: string }).text;
      }
      return JSON.stringify(c);
    })
    .filter(Boolean)
    .join('\n');
}

function toolStateToV1(state: V2ToolState | undefined, toolName: string): OpenCodeMessagePart['state'] {
  if (!state) return { status: 'pending', title: toolName };
  switch (state.status) {
    case 'streaming':
      return { status: 'pending', title: toolName };
    case 'running':
      return { status: 'running', title: toolName };
    case 'completed':
      return { status: 'completed', title: toolName, output: flattenContent(state.content) };
    case 'error':
      return { status: 'error', title: toolName, error: state.error?.message || '未知错误' };
  }
}

/** v2 消息 → 应用层 {info, parts}；不可渲染的类型返回 null */
export function normalizeV2Message(m: V2Message): OpenCodeMessage | null {
  const base = {
    id: m.id,
    sessionID: '',
    role: 'assistant' as const,
    time: { created: m.time?.created ?? Date.now() },
  };

  switch (m.type) {
    case 'user':
      return {
        info: { ...base, role: 'user' },
        parts: [{ id: '', type: 'text', text: m.text }],
      };
    case 'assistant': {
      const parts: OpenCodeMessagePart[] = (m.content ?? []).map((c, i) => {
        if (c.type === 'text') return { id: `${m.id}-${i}`, type: 'text' as const, text: c.text };
        if (c.type === 'reasoning') return { id: `${m.id}-${i}`, type: 'reasoning' as const, text: c.text };
        return {
          id: c.id || `${m.id}-${i}`,
          type: 'tool' as const,
          tool: c.name,
          state: toolStateToV1(c.state, c.name),
        };
      });
      // 无任何内容（空回复/空工具）→ 不渲染，避免空气泡
      if (parts.length === 0) return null;
      const hasRenderable = parts.some((p) => p.type !== 'text' || (p.text ?? '').trim().length > 0);
      if (!hasRenderable && !m.error) return null;
      return {
        info: {
          ...base,
          providerID: m.model?.providerID,
          modelID: m.model?.id,
          time: { created: m.time?.created ?? Date.now(), completed: m.time?.completed },
          error: m.error ? { name: (m.error as { name?: string }).name || (m.error as { message?: string }).message || 'Error' } : undefined,
        },
        parts,
      };
    }
    case 'synthetic':
    case 'system':
      return { info: base, parts: [{ id: '', type: 'text', text: m.text }] };
    case 'skill':
      return { info: base, parts: [{ id: '', type: 'text', text: m.text }] };
    case 'shell':
      return {
        info: base,
        parts: [{
          id: '',
          type: 'tool',
          tool: 'shell',
          state: {
            status: m.status === 'running' || m.status === 'pending' ? 'running' : m.status === 'error' ? 'error' : 'completed',
            title: m.command,
            output: m.output,
          },
        }],
      };
    default:
      return null; // compaction / idle / *-switched 不渲染
  }
}

// ---- 适配器 ----

export const clientV2: ProtocolClient = {
  protocol: 'v2',
  /** v2：direction 相对 order 定义，order=desc 时 next 才指向更旧 */
  olderCursor: (cursor) => cursor.next ?? '',

  async health(backend): Promise<HealthResult> {
    // 协议探测时若已读到版本号，直接复用（省一次往返，对慢后端体感明显）
    const known = cachedVersion(backend.url);
    if (known) return { protocol: 'v2', version: known };
    let res: Response;
    try {
      res = await backendFetch(backend, '/api/info', {
        signal: AbortSignal.timeout(5000),
      });
    } catch (e) {
      throw new OpenCodeApiError(
        `无法访问 /api/info（${e instanceof Error ? e.message : '网络错误'}）。` +
        '新版 opencode serve 从其它源访问需加 --cors <PWA源>；' +
        '或在「我的 → 后端服务器」填服务器地址，让请求经它转发',
        undefined,
      );
    }
    if (res.status === 503) return { protocol: 'v2', booting: true };
    if (res.status === 401 || res.status === 403) {
      // 先用服务端给的说明（我们的反代会说明"反代密钥错误"，opencode 会给 UnauthorizedError），
      // 没有才退回通用提示——否则会把"反代密钥错"说成"opencode 密码错"
      let detail = '';
      try {
        const body = (await res.json()) as { message?: string; _tag?: string; detail?: string };
        detail = body?.detail || body?.message || body?._tag || '';
      } catch { /* 保留默认 */ }
      throw new OpenCodeApiError(
        detail
          ? `鉴权失败（HTTP ${res.status}）：${detail}`
          : '鉴权失败（HTTP ' + res.status + '）：请检查后端的用户名与鉴权 Token',
        res.status,
      );
    }
    if (!res.ok) throw new OpenCodeApiError(`请求失败 (HTTP ${res.status})`, res.status);
    const info = (await res.json()) as { version?: string };
    return { protocol: 'v2', version: info.version };
  },

  async listSessions(backend, opts?: { parentID?: string; limit?: number }): Promise<OpenCodeSession[]> {
    const params = new URLSearchParams();
    params.set('limit', String(opts?.limit ?? 100));
    // 子会话（agent 派生的子代理）用 parentID 过滤
    if (opts?.parentID) params.set('parentID', opts.parentID);
    const res = await v2Fetch(backend, `/api/session?${params.toString()}`);
    const page = (await res.json()) as V2Page<V2SessionInfo[]>;
    return (page.data ?? []).map((s) => ({
      id: s.id,
      title: s.title || '未命名会话',
      directory: s.location?.directory ?? '',
      agent: s.agent,
      outcome: s.outcome,
      time: { created: s.time?.created ?? 0, updated: s.time?.updated ?? 0 },
    }));
  },

  async listModels(backend, directory): Promise<OpenCodeProviderModel[]> {
    const res = await v2Fetch(backend, `/api/model?${locQuery(directory)}`);
    const env = (await res.json()) as V2LocationEnvelope<V2ModelInfo[]>;
    return (env.data ?? []).map((m) => ({
      id: m.id,
      modelID: m.id || m.modelID,
      providerID: m.providerID,
      providerName: m.providerID, // v2 Model.Info 无 provider 显示名，用 ID 分组
      name: m.name,
      status: m.status,
    }));
  },

  async createSession(backend, directory, title, model) {
    const ref = parseModelRef(model);
    const body = {
      ...(title ? { title } : {}),
      ...(ref ? { model: { providerID: ref.providerID, id: ref.modelID } } : {}),
      location: { directory },
    };
    const res = await v2Fetch(backend, '/api/session', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    const env = (await res.json()) as V2Envelope<V2SessionInfo>;
    return { id: env.data.id };
  },

  async syncSessionModel(backend, sessionId, model) {
    const ref = parseModelRef(model);
    if (!ref) return; // 无模型 = 使用服务器默认，创建时已处理
    await v2Fetch(backend, `/api/session/${encodeURIComponent(sessionId)}/model`, {
      method: 'POST',
      body: JSON.stringify({ model: { providerID: ref.providerID, id: ref.modelID } }),
    });
  },

  async deleteSession(backend, _directory, sessionId) {
    await v2Fetch(backend, `/api/session/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
  },

  async getMessages(backend, _directory, sessionId, opts): Promise<MessagePage> {
    const params: Record<string, string> = {};
    if (opts.limit) params['limit'] = String(opts.limit);
    // v2 约束：cursor 与 order 不能同传
    if (opts.cursor) params['cursor'] = encodeURIComponent(opts.cursor);
    else if (opts.order) params['order'] = opts.order;
    const qs = new URLSearchParams(params).toString();
    const res = await v2Fetch(backend, `/api/session/${encodeURIComponent(sessionId)}/message${qs ? '?' + qs : ''}`);
    const page = (await res.json()) as V2Page<V2Message[]>;
    const cursor = page.cursor ?? {};
    const messages = (page.data ?? [])
      .map(normalizeV2Message)
      .filter((m): m is OpenCodeMessage => m !== null);
    // 契约：返回**按时间升序**（旧 → 新），调用方直接顺序渲染。
    // v2 在不传 order（默认 desc）或 order=desc 时返回「新 → 旧」，这里统一翻转；
    // 只有显式要求 order=asc 时服务端已是升序，不再翻转。
    const ascending = opts.order === 'asc' ? messages : [...messages].reverse();
    return {
      messages: ascending,
      rawCount: (page.data ?? []).length,
      cursor,
      // v2：direction 相对 order 定义，order=desc 时 next 才指向更旧
      olderCursor: cursor.next ?? '',
    };
  },

  async sendPrompt(backend, _directory, sessionId, text, _model, knownIds, signal): Promise<OpenCodeMessage[]> {
    // 1) 入队（非阻塞）
    await v2Fetch(
      backend,
      `/api/session/${encodeURIComponent(sessionId)}/prompt`,
      { method: 'POST', body: JSON.stringify({ text }), signal },
      30000,
    );
    // 2) 等待本轮执行结束（空闲时立即返回）
    await v2Fetch(
      backend,
      `/api/experimental/session/${encodeURIComponent(sessionId)}/wait`,
      { method: 'POST', signal },
      600000,
    );
    if (signal?.aborted) return [];
    // 3) 重拉消息，返回差量（getMessages 已归一化为升序）
    const page = await this.getMessages(backend, '/', sessionId, { limit: 200, order: 'desc' });
    return page.messages.filter((m) => !knownIds.has(m.info.id));
  },

  async abort(backend, _directory, sessionId) {
    const res = await v2Fetch(backend, `/api/session/${encodeURIComponent(sessionId)}/interrupt`, { method: 'POST' });
    await res.json().catch(() => undefined); // {interrupted: boolean}
  },

  async enqueuePrompt(backend, _directory, sessionId, text): Promise<{ id: string }> {
    // 服务端 inbox：delivery=queue → 本轮结束后自动开始下一轮（不阻塞）
    const res = await v2Fetch(
      backend,
      `/api/session/${encodeURIComponent(sessionId)}/prompt`,
      { method: 'POST', body: JSON.stringify({ text, delivery: 'queue' }) },
      30000,
    );
    const env = (await res.json()) as { data?: { id?: string } };
    return { id: env.data?.id ?? '' };
  },

  async cancelQueued(backend, _directory, sessionId, inboxId): Promise<void> {
    await v2Fetch(
      backend,
      `/api/session/${encodeURIComponent(sessionId)}/inbox/${encodeURIComponent(inboxId)}`,
      { method: 'DELETE' },
      15000,
    );
  },

  async listInbox(backend, _directory, sessionId): Promise<Array<{ id: string; text: string }>> {
    const res = await v2Fetch(
      backend,
      `/api/session/${encodeURIComponent(sessionId)}/inbox`,
      {},
      15000,
    );
    const env = (await res.json()) as {
      data?: Array<{ id?: string; type?: string; payload?: { text?: string } }>;
    };
    return (env.data ?? [])
      .filter((i) => i.type === 'user')
      .map((i) => ({ id: i.id ?? '', text: i.payload?.text ?? '' }));
  },

  async listPendingPermissions(backend, _directory, sessionId): Promise<PermissionRequest[]> {
    const res = await v2Fetch(backend, `/api/session/${encodeURIComponent(sessionId)}/permission`);
    const env = (await res.json()) as V2Envelope<V2PermissionRequest[]>;
    return (env.data ?? []).map((p) => ({
      requestId: p.id,
      permission: p.action,
      patterns: p.resources ?? [],
      message: p.message,
    }));
  },

  async replyPermission(backend, _directory, sessionId, requestId, decision) {
    await v2Fetch(
      backend,
      `/api/session/${encodeURIComponent(sessionId)}/permission/${encodeURIComponent(requestId)}/reply`,
      { method: 'POST', body: JSON.stringify({ decision }) },
    );
  },

  async findDirectories(backend, directory, query): Promise<string[]> {
    const res = await v2Fetch(
      backend,
      `/api/fs/find?${locQuery(directory, { query, type: 'directory', limit: '8' })}`,
    );
    const env = (await res.json()) as V2LocationEnvelope<Array<{ path: string; type: string }>>;
    const dir = env.location?.directory || directory;
    return (env.data ?? []).map((e) => joinPath(dir, e.path));
  },

  async listDir(backend, directory, path): Promise<string[]> {
    const res = await v2Fetch(backend, `/api/fs/list?${locQuery(directory, { path })}`);
    const env = (await res.json()) as V2LocationEnvelope<Array<{ path: string; type: string }>>;
    const dir = env.location?.directory || directory;
    return (env.data ?? [])
      .filter((e) => e.type === 'directory')
      .map((e) => joinPath(dir, e.path));
  },
};
