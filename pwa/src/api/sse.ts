// OpenCode SSE 事件流：协议归一化
// 原生 EventSource 无法携带 Authorization 头，必须用 fetch 流（fetch-event-source）。
// v1（/event，{type, properties}）与 v2（/api/event，{type, data} 信封，事件改名）
// 在此统一为应用层 AppSseEvent，页面不感知协议差异。

import { fetchEventSource } from '@microsoft/fetch-event-source';
import { cachedProtocol, detectProtocol, type ProtocolVersion } from './protocol';
import type { BackendRef } from './types';
import { authHeaders, backendUrl } from './util';
import { proxyBaseFor } from './transport';

export type AppSseEvent =
  | { kind: 'connected' }
  /** 断线重连完成：服务端流为易失流，断线期间的事件会丢失，需用权威消息补齐 */
  | { kind: 'resync' }
  /** 增量文本：channel=text 为正文，reasoning 为思考过程 */
  | { kind: 'delta'; messageId: string; delta: string; channel: 'text' | 'reasoning' }
  /** 流开始/结束（v2 的 text.started / reasoning.started 等） */
  | { kind: 'stream-start'; messageId: string; channel: 'text' | 'reasoning' }
  | { kind: 'stream-end'; messageId: string; channel: 'text' | 'reasoning' }
  | { kind: 'status'; working: boolean }
  | { kind: 'idle' }
  /**
   * 权限审批请求。
   * requestId 缺省时页面需拉取待审批列表获取 ID（v1 事件带 id，v2 实测也带 id，
   * 但保留缺省分支以兼容旧版本）。
   */
  | { kind: 'permission'; requestId?: string; permission?: string; patterns?: string[] }
  /** 审批已被回复（可能是其它设备回复的）→ 关闭本地审批面板 */
  | { kind: 'permission-replied'; requestId?: string };

export interface SseHandlers {
  onEvent: (event: AppSseEvent) => void;
  onStatusChange?: (connected: boolean) => void;
}

export interface SseConnection {
  close: () => void;
}

const RECONNECT_DELAY_MS = 3000;

/**
 * v2 事件流按类型订阅：只接收客户端真正消费的事件。
 * 服务端不支持按会话过滤（其它会话的事件也会下发），但类型噪声可以省掉——
 * 例如 session.instructions.updated（携带大 blob）、project.updated、session.step.* 等。
 */
const SUBSCRIBED_TYPES = [
  'session.status',
  'session.idle',
  'session.execution.started',
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted',
  'session.retry.scheduled',
  'session.text.started',
  'session.text.delta',
  'session.text.ended',
  'session.reasoning.started',
  'session.reasoning.delta',
  'session.reasoning.ended',
  'permission.asked',
  'permission.replied',
];

// ---- v1 归一化 ----

function normalizeV1(raw: { type?: string; properties?: Record<string, unknown> }, expected: string | undefined): AppSseEvent | null {
  const p = raw.properties ?? {};
  const sid = p['sessionID'] as string | undefined;
  if (expected && sid && sid !== expected) return null;
  switch (raw.type) {
    case 'server.connected':
      return { kind: 'connected' };
    case 'session.status': {
      const status = p['status'] as { type?: string } | undefined;
      const t = status?.type;
      if (t === 'idle') return { kind: 'status', working: false };
      return { kind: 'status', working: t === 'busy' || t === 'retry' };
    }
    case 'session.idle':
      return { kind: 'idle' };
    case 'text.delta':
      return { kind: 'delta', messageId: (p['messageID'] as string) || '', delta: (p['delta'] as string) || '', channel: 'text' };
    case 'message.part.delta': {
      const part = p['part'] as { text?: string } | undefined;
      return { kind: 'delta', messageId: (p['messageID'] as string) || '', delta: part?.text || '', channel: 'text' };
    }
    case 'permission.updated':
      return {
        kind: 'permission',
        requestId: (p['id'] as string) || '',
        permission: (p['type'] as string) || '',
        patterns: Array.isArray(p['pattern']) ? (p['pattern'] as string[]) : [],
      };
    case 'permission.replied':
      return { kind: 'permission-replied', requestId: (p['requestID'] as string) || '' };
    default:
      return null;
  }
}

// ---- v2 归一化 ----

function normalizeV2(raw: { type?: string; data?: Record<string, unknown> }, expected: string | undefined): AppSseEvent | null {
  const d = raw.data ?? {};
  const sid = d['sessionID'] as string | undefined;
  if (expected && sid && sid !== expected) return null;
  const messageId = (d['assistantMessageID'] as string) || (d['messageID'] as string) || '';
  switch (raw.type) {
    case 'server.connected':
      return { kind: 'connected' };
    case 'session.status': {
      const status = d['status'] as { type?: string } | undefined;
      const t = status?.type;
      if (t === 'idle') return { kind: 'idle' };
      return { kind: 'status', working: t === 'busy' || t === 'retry' };
    }
    case 'session.idle': // 已废弃，仍可能下发
      return { kind: 'idle' };
    // 执行状态：v2 更可靠的"工作中"信号（session.status 未必触发）
    case 'session.execution.started':
      return { kind: 'status', working: true };
    case 'session.execution.succeeded':
    case 'session.execution.failed':
    case 'session.execution.interrupted':
      return { kind: 'status', working: false };
    case 'session.retry.scheduled':
      return { kind: 'status', working: true };
    // 正文流
    case 'session.text.started':
      return { kind: 'stream-start', messageId, channel: 'text' };
    case 'session.text.delta':
      return { kind: 'delta', messageId, delta: (d['delta'] as string) || '', channel: 'text' };
    case 'session.text.ended':
      return { kind: 'stream-end', messageId, channel: 'text' };
    // 思考流：耗时主要在这里，实时呈现可消除"长时间无反馈"的静默感
    case 'session.reasoning.started':
      return { kind: 'stream-start', messageId, channel: 'reasoning' };
    case 'session.reasoning.delta':
      return { kind: 'delta', messageId, delta: (d['delta'] as string) || '', channel: 'reasoning' };
    case 'session.reasoning.ended':
      return { kind: 'stream-end', messageId, channel: 'reasoning' };
    case 'permission.asked':
      // 实测 v2 事件携带 id/action/resources，可直接使用；缺 id 时页面回退到拉取列表
      return {
        kind: 'permission',
        requestId: (d['id'] as string) || undefined,
        permission: (d['action'] as string) || undefined,
        patterns: Array.isArray(d['resources']) ? (d['resources'] as string[]) : [],
      };
    case 'permission.replied':
      return { kind: 'permission-replied', requestId: (d['requestID'] as string) || undefined };
    default:
      return null;
  }
}

export async function connectEventStream(
  backend: BackendRef,
  directory: string,
  expectedSessionId: string | undefined,
  handlers: SseHandlers,
): Promise<SseConnection> {
  const controller = new AbortController();
  let disposed = false;

  let protocol: ProtocolVersion = cachedProtocol(backend.url) ?? 'v2';
  if (!cachedProtocol(backend.url)) {
    try {
      protocol = await detectProtocol(backend);
    } catch {
      // 探测失败按最新协议尝试
    }
  }
  const normalize = protocol === 'v2' ? normalizeV2 : normalizeV1;
  // 数组型 query 参数需重复传（types=a&types=b），逗号分隔服务端无法解析
  const typesParam = SUBSCRIBED_TYPES.map((t) => `types=${encodeURIComponent(t)}`).join('&');
  const buildUrl = (base: string) =>
    protocol === 'v2'
      ? `${base}/api/event?${typesParam}`
      : `${base}/event?directory=${encodeURIComponent(directory)}`;
  const directBase = backendUrl(backend);
  const url = buildUrl(directBase);
  // 直连失败（多为 CORS 预检被拒）→ 改走反代：反代会回显来源，必成
  const proxyBase = proxyBaseFor(backend);
  const viaProxyUrl = proxyBase ? buildUrl(proxyBase) : null;

  (async () => {
    let connectedBefore = false;
    // 当前使用的地址：直连失败后自动切到反代
    let currentUrl = url;
    let triedProxy = false;
    while (!disposed) {
      try {
        handlers.onStatusChange?.(false);
        await fetchEventSource(currentUrl, {
          signal: controller.signal,
          headers: authHeaders(backend),
          openWhenHidden: true, // 切后台不断流：状态/未读依赖事件
          async onopen(res) {
            if (!res.ok) {
              throw new Error(
                res.status === 401
                  ? 'SSE 连接失败 (HTTP 401)：若经过反代，请检查「我的 → 反代密钥」是否与服务端一致'
                  : `SSE 连接失败 (HTTP ${res.status})`,
              );
            }
            handlers.onStatusChange?.(true);
            // 重连成功：断线期间的事件已丢失，通知调用方用权威消息补齐
            if (connectedBefore) handlers.onEvent({ kind: 'resync' });
            connectedBefore = true;
          },
          onmessage(msg) {
            if (!msg.data) return;
            try {
              const event = normalize(JSON.parse(msg.data), expectedSessionId);
              if (event) handlers.onEvent(event);
            } catch (e) {
              console.warn('[sse] 事件解析失败:', e);
            }
          },
          onerror(err) {
            handlers.onStatusChange?.(false);
            throw err; // 触发内部停止，由外层循环延时重连
          },
        });
      } catch {
        if (disposed) break;
        // 直连失败 → 若有反代且还没试过，改走反代重试
        if (!triedProxy && viaProxyUrl && currentUrl === url) {
          triedProxy = true;
          currentUrl = viaProxyUrl;
          continue;
        }
      }
      // 无论异常结束还是服务端主动关闭，都延迟后再连，避免热循环
      if (disposed) break;
      await new Promise((r) => setTimeout(r, RECONNECT_DELAY_MS));
    }
  })();

  return {
    close() {
      disposed = true;
      controller.abort();
      handlers.onStatusChange?.(false);
    },
  };
}
