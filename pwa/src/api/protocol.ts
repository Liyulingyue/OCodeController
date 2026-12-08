// 协议适配层：OpenCode 服务端存在两代不兼容的 HTTP 协议
// - v2（当前上游，`opencode serve` 启动，全部端点在 /api/ 前缀下，响应 {data[,cursor]} 信封）
// - v1（旧版，`opencode web --port` 启动，裸路径，裸数组或 {items,cursor}）
// 适配层把两代协议归一化为应用层模型（OpenCodeMessage 的 {info, parts} 等），
// 渲染层与页面不感知协议差异。契约依据：pwa/docs/opencode-api.md

import type { BackendRef, OpenCodeMessage, OpenCodeProviderModel, OpenCodeSession } from './types';
import { backendFetch } from './util';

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
  /**
   * 服务端返回的**原始条数**（含被过滤掉的非消息条目，如 v2 的 idle）。
   * 判断「这一页是否拉满、还有没有更早的」必须用它：过滤后的条数会偏小，
   * 用 messages.length 判断会在刚好到底时误判成还有更多。
   */
  rawCount?: number;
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
  /**
   * 会话正在生成时，把消息排到服务端 inbox（delivery=queue），
   * 本轮结束后由服务端自动开始下一轮。v1 无此能力 → 抛错。
   */
  enqueuePrompt(
    backend: BackendRef,
    directory: string,
    sessionId: string,
    text: string,
  ): Promise<{ id: string }>;
  /** 取消还没投递的排队项。v1 空操作 */
  cancelQueued(backend: BackendRef, directory: string, sessionId: string, inboxId: string): Promise<void>;
  /** 当前未投递的排队项（v1 返回空数组） */
  listInbox(
    backend: BackendRef,
    directory: string,
    sessionId: string,
  ): Promise<Array<{ id: string; text: string }>>;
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

interface Detection {
  protocol: ProtocolVersion;
  /** 探测时顺手读到的 opencode 版本（省掉 health 再请求一次） */
  version?: string;
  at: number;
}

const detectionCache = new Map<string, Detection>();
/** 探测结果的缓存有效期：只用于省掉一次重复往返 */
const DETECTION_TTL_MS = 30_000;

export function cachedProtocol(url: string): ProtocolVersion | undefined {
  return detectionCache.get(url.replace(/\/+$/, ''))?.protocol;
}

/** 探测时拿到的版本号（若新鲜） */
export function cachedVersion(url: string): string | undefined {
  const hit = detectionCache.get(url.replace(/\/+$/, ''));
  if (!hit?.version) return undefined;
  if (Date.now() - hit.at > DETECTION_TTL_MS) return undefined;
  return hit.version;
}

/** 单次探测的超时（毫秒）——公网后端（尤其经 CDN）首包可能较慢，给足余量 */
const PROBE_TIMEOUT_MS = 12000;

async function probe(
  backend: BackendRef,
  path: string,
): Promise<{ status: number; version?: string }> {
  // 探测也要带正确的头：别名式带账户令牌，地址式带 opencode 凭据
  // 每个探测独立超时：早前共用一个 5s 预算，第一个慢就把后面全拖死
  const res = await backendFetch(backend, path, {
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  });
  let version: string | undefined;
  if (res.ok) {
    // 顺手把版本号读下来：health() 就无需再发一次同样的请求
    try {
      version = ((await res.json()) as { version?: string }).version;
    } catch {
      /* 非 JSON 响应忽略 */
    }
  }
  return { status: res.status, version };
}

export async function detectProtocol(backend: BackendRef): Promise<ProtocolVersion> {
  const key = backend.url.replace(/\/+$/, '');
  const cached = detectionCache.get(key);
  if (cached) return cached.protocol;

  let timedOut = false;
  try {
    let v2: { status: number; version?: string } | undefined;
    try {
      v2 = await probe(backend, '/api/info');
    } catch (e) {
      timedOut = isTimeout(e);
      v2 = undefined; // 网络错误 / 超时
    }
    if (v2 !== undefined) {
      const version: ProtocolVersion = v2.status === 404 ? 'v1' : 'v2';
      detectionCache.set(key, { protocol: version, version: v2.version, at: Date.now() });
      return version;
    }
    // /api/info 无响应：退而探 v1 端点
    try {
      const v1 = await probe(backend, '/global/health');
      detectionCache.set(key, { protocol: 'v1', at: Date.now() });
      return v1.status === 404 ? 'v2' : 'v1'; // 404 说明不是 v1 服务，按最新协议尝试
    } catch (e) {
      timedOut = timedOut || isTimeout(e);
      if (timedOut) {
        throw new Error(
          `连接超时（${PROBE_TIMEOUT_MS / 1000} 秒无响应）：后端可能太慢、被墙，或经 CDN/隧道绕行太远`
            + '（改走「我的 → 后端服务器」的反代通常更快）',
        );
      }
      // 探测失败原因不可见（fetch 抛的是无信息的 TypeError）→ 自己诊断
      throw new Error(await diagnoseUnreachable(backend));
    }
  } finally {
    // noop
  }
}

/**
 * 诊断"连不上"的原因。fetch 抛出的 TypeError 不带任何信息，这里用一次
 * no-cors 探测区分：能拿到响应（哪怕是 opaque）= 服务器可达、问题在 CORS；
 * 仍抛错 = 网络不可达或被混合内容拦截。
 */
async function diagnoseUnreachable(backend: BackendRef): Promise<string> {
  const raw = backend.url.trim();
  try {
    const u = new URL(raw);
    // 混合内容：https 页面 → http 接口，浏览器直接拦（no-cors 也会被拦）
    if (window.location.protocol === 'https:' && u.protocol === 'http:') {
      return '混合内容：https 页面无法访问 http 接口（浏览器直接拦截）。'
        + '请改用 https 地址，或在「我的 → 后端服务器」填服务器地址后经它转发。';
    }
    // 同源或已放行 → 直接重试一次带凭据的请求，多半能拿到 401/200
    if (u.origin === window.location.origin) {
      return '无法连接后端（同一源也连不上）：请检查地址、端口与后端是否在运行。';
    }
    try {
      // no-cors 不会触发预检：能到达服务器就返回 opaque 响应
      await fetch(`${u.origin}/api/info`, {
        mode: 'no-cors',
        signal: AbortSignal.timeout(6000),
      });
      return 'CORS 拦截：后端可达，但不允许当前来源访问。'
        + 'opencode 默认只放行 localhost/127.0.0.1；'
        + '请在「我的 → 后端服务器」填服务器地址，让请求经它转发（反代会回显来源）。';
    } catch {
      return '网络不可达：请检查后端地址、端口与防火墙；'
        + '若地址是 https 而当前页面是 http，也可能是证书不受信任。';
    }
  } catch {
    return '地址格式错误：请填写完整的 http(s) 地址。';
  }
}

/** 是否为超时（fetch 因 AbortSignal.timeout 中止） */
function isTimeout(e: unknown): boolean {
  if (e instanceof DOMException && e.name === 'TimeoutError') return true;
  if (e instanceof DOMException && e.name === 'AbortError') return true;
  const name = (e as { name?: string } | null)?.name;
  return name === 'TimeoutError' || name === 'AbortError';
}

export function rememberProtocol(url: string, protocol: ProtocolVersion): void {
  detectionCache.set(url.replace(/\/+$/, ''), { protocol, at: Date.now() });
}
