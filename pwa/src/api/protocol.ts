// 协议适配层：OpenCode 服务端存在两代不兼容的 HTTP 协议
// - v2（当前上游，`opencode serve` 启动，全部端点在 /api/ 前缀下，响应 {data[,cursor]} 信封）
// - v1（旧版，`opencode web --port` 启动，裸路径，裸数组或 {items,cursor}）
// 适配层把两代协议归一化为应用层模型（OpenCodeMessage 的 {info, parts} 等），
// 渲染层与页面不感知协议差异。契约依据：pwa/docs/opencode-api.md

import type { BackendRef, OpenCodeMessage, OpenCodeProviderModel, OpenCodeSession } from './types';
import { toBase64Utf8, baseUrl } from './util';

export type ProtocolVersion = 'v1' | 'v2';

export interface HealthResult {
  protocol: ProtocolVersion;
  version?: string;
  /** v2 启动期（503 + retry-after）也算可达 */
  booting?: boolean;
}

export interface MessagePage {
  messages: OpenCodeMessage[];
  cursor: { previous?: string; next?: string };
  /** 加载"更早历史"应使用的 cursor（已按协议差异归一化，页面直接用即可） */
  olderCursor: string;
}

/**
 * 取"加载更早历史"用的 cursor。
 * 两代协议方向相反：v1 服务端用 previous 指向更旧；v2 的 direction 相对 order 定义
 * （order=desc 时 previous 指向更新方向、next 才指向更旧）。
 */
export type OlderCursorPicker = (cursor: { previous?: string; next?: string }) => string;

export interface DirectoryEntry {
  /** 展示用完整路径（适配器负责拼接 location 前缀） */
  name: string;
  type: string;
}

export interface ProtocolClient {
  readonly protocol: ProtocolVersion;
  /** 该协议下"更早历史"对应的 cursor 取法 */
  readonly olderCursor: OlderCursorPicker;
  health(backend: BackendRef): Promise<HealthResult>;
  listSessions(
    backend: BackendRef,
    opts?: { parentID?: string; limit?: number },
  ): Promise<OpenCodeSession[]>;
  listModels(backend: BackendRef, directory: string): Promise<OpenCodeProviderModel[]>;
  createSession(
    backend: BackendRef,
    directory: string,
    title?: string,
    model?: string,
  ): Promise<{ id: string }>;
  /** v2：修改会话级模型；v1：无此概念（模型随每条消息发送），空操作 */
  syncSessionModel(backend: BackendRef, sessionId: string, model?: string): Promise<void>;
  deleteSession(backend: BackendRef, directory: string, sessionId: string): Promise<void>;
  getMessages(
    backend: BackendRef,
    directory: string,
    sessionId: string,
    opts: { limit?: number; order?: string; cursor?: string },
  ): Promise<MessagePage>;
  /**
   * 发送并等待本轮生成结束，返回服务端新建的消息（归一化后）。
   * v1：阻塞 POST message，返回 [assistant 响应]；
   * v2：prompt 入队 → wait 阻塞至空闲 → 重拉消息差量。
   */
  sendPrompt(
    backend: BackendRef,
    directory: string,
    sessionId: string,
    text: string,
    model: string | undefined,
    knownIds: Set<string>,
    signal?: AbortSignal,
  ): Promise<OpenCodeMessage[]>;
  abort(backend: BackendRef, directory: string, sessionId: string): Promise<void>;
  /** 会话待审批列表（归一化）；v1 无对应端点时返回 [] */
  listPendingPermissions(
    backend: BackendRef,
    directory: string,
    sessionId: string,
  ): Promise<PermissionRequest[]>;
  replyPermission(
    backend: BackendRef,
    directory: string,
    sessionId: string,
    requestId: string,
    decision: 'once' | 'always' | 'reject',
  ): Promise<void>;
  findDirectories(backend: BackendRef, directory: string, query: string): Promise<string[]>;
  /** 返回目录绝对路径列表（已含 location 前缀） */
  listDir(backend: BackendRef, directory: string, path: string): Promise<string[]>;
}

export interface PermissionRequest {
  requestId: string;
  permission: string;
  patterns: string[];
  message?: string;
}

// ---- 协议探测 ----
// /api/info → 200/401/403/503 任意响应 = v2（401 说明协议对但缺凭据）
// 否则探 /global/health → 200/401 = v1

const detectionCache = new Map<string, ProtocolVersion>();

export function cachedProtocol(backendUrl: string): ProtocolVersion | undefined {
  return detectionCache.get(backendUrl.replace(/\/+$/, ''));
}

async function probe(
  backend: BackendRef,
  path: string,
  signal: AbortSignal,
): Promise<number> {
  const headers: Record<string, string> = {};
  if (backend.authToken) {
    headers['Authorization'] = 'Basic ' + toBase64Utf8(`${backend.username || 'opencode'}:${backend.authToken}`);
  }
  const res = await fetch(baseUrl(backend.url) + path, { headers, signal });
  return res.status;
}

export async function detectProtocol(backend: BackendRef): Promise<ProtocolVersion> {
  const key = backend.url.replace(/\/+$/, '');
  const cached = detectionCache.get(key);
  if (cached) return cached;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    let v2Status: number | undefined;
    try {
      v2Status = await probe(backend, '/api/info', controller.signal);
    } catch {
      v2Status = undefined; // 网络错误 / 超时
    }
    if (v2Status !== undefined) {
      const version: ProtocolVersion = v2Status === 404 ? 'v1' : 'v2';
      detectionCache.set(key, version);
      return version;
    }
    // /api/info 无响应：退而探 v1 端点
    try {
      const v1Status = await probe(backend, '/global/health', controller.signal);
      detectionCache.set(key, 'v1');
      return v1Status === 404 ? 'v2' : 'v1'; // 404 说明不是 v1 服务，按最新协议尝试
    } catch {
      throw new Error(
        '无法连接后端（网络不通、CORS 拦截或地址错误。' +
        '若为新版 opencode serve 且 PWA 部署在其它源，需以 --cors <PWA源> 启动）',
      );
    }
  } finally {
    clearTimeout(timer);
  }
}

export function rememberProtocol(backendUrl: string, protocol: ProtocolVersion): void {
  detectionCache.set(backendUrl.replace(/\/+$/, ''), protocol);
}
