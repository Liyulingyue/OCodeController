// OpenCode SSE 事件流：协议归一化
// 原生 EventSource 无法携带 Authorization 头，必须用 fetch 流（fetch-event-source）。
// v1（/event，{type, properties}）与 v2（/api/event，{type, data} 信封，事件改名）
// 在此统一为应用层 AppSseEvent，页面不感知协议差异。

import { fetchEventSource } from '@microsoft/fetch-event-source';
import { cachedProtocol, detectProtocol, type ProtocolVersion } from './protocol';
import type { BackendRef } from './types';
import { authHeaders, baseUrl } from './util';

export type AppSseEvent =
  | { kind: 'connected' }
  | { kind: 'delta'; messageId: string; delta: string }
  | { kind: 'status'; working: boolean }
  | { kind: 'idle' }
  /** 权限审批请求；requestId 缺省（v2）时页面需拉取待审批列表获取 ID */
  | { kind: 'permission'; requestId?: string; permission?: string; patterns?: string[] };

export interface SseHandlers {
  onEvent: (event: AppSseEvent) => void;
  onStatusChange?: (connected: boolean) => void;
}

export interface SseConnection {
  close: () => void;
}

const RECONNECT_DELAY_MS = 3000;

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
      return { kind: 'delta', messageId: (p['messageID'] as string) || '', delta: (p['delta'] as string) || '' };
    case 'message.part.delta': {
      const part = p['part'] as { text?: string } | undefined;
      return { kind: 'delta', messageId: (p['messageID'] as string) || '', delta: part?.text || '' };
    }
    case 'permission.updated':
      return {
        kind: 'permission',
        requestId: (p['id'] as string) || '',
        permission: (p['type'] as string) || '',
        patterns: Array.isArray(p['pattern']) ? (p['pattern'] as string[]) : [],
      };
    default:
      return null;
  }
}

// ---- v2 归一化 ----

function normalizeV2(raw: { type?: string; data?: Record<string, unknown> }, expected: string | undefined): AppSseEvent | null {
  const d = raw.data ?? {};
  const sid = d['sessionID'] as string | undefined;
  if (expected && sid && sid !== expected) return null;
  switch (raw.type) {
    case 'server.connected':
      return { kind: 'connected' };
    case 'session.status': {
      const status = d['status'] as { type?: string } | undefined;
      const t = status?.type;
      if (t === 'idle') return { kind: 'idle' };
      return { kind: 'status', working: t === 'busy' || t === 'retry' };
    }
    case 'session.idle': // deprecated 但仍在发
      return { kind: 'idle' };
    case 'session.text.delta':
      return {
        kind: 'delta',
        messageId: (d['assistantMessageID'] as string) || '',
        delta: (d['delta'] as string) || '',
      };
    case 'permission.asked':
      return { kind: 'permission' }; // v2 事件不带请求 ID，页面拉待审批列表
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
  const url =
    protocol === 'v2'
      ? `${baseUrl(backend.url)}/api/event`
      : `${baseUrl(backend.url)}/event?directory=${encodeURIComponent(directory)}`;

  (async () => {
    while (!disposed) {
      try {
        handlers.onStatusChange?.(false);
        await fetchEventSource(url, {
          signal: controller.signal,
          headers: authHeaders(backend),
          openWhenHidden: true, // 切后台不断流：状态/未读依赖事件
          async onopen(res) {
            if (!res.ok) throw new Error(`SSE 连接失败 (HTTP ${res.status})`);
            handlers.onStatusChange?.(true);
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
        await new Promise((r) => setTimeout(r, RECONNECT_DELAY_MS));
      }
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
