// 聊天页：SSE 渐进渲染 + 发送收尾 + 权限审批 + 分页历史 + 草稿 + 停止
// 协议差异（v1 阻塞 POST / v2 prompt+wait）由 api 层适配，本页面向归一化事件。
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import PageHeader from '../components/PageHeader';
import Sheet from '../components/Sheet';
import MessageView from '../components/MessageView';
import { opencodeApi } from '../api/opencodeClient';
import { connectEventStream } from '../api/sse';
import type { AppSseEvent, SseConnection, SseHandlers } from '../api/sse';
import type { OpenCodeMessage, OpenCodeMessagePart } from '../api/types';
import type { DisplayMessage } from '../chat/display';
import { toDisplay } from '../chat/display';
import { plainText } from '../chat/messageBlocks';
import { useBackends } from '../stores/backends';
import { useSessions } from '../stores/sessions';
import { useSettings } from '../stores/settings';
import { appendMessages, loadDraft, loadMessages, saveDraft } from '../db/store';
import { newId } from '../id';
import { playChime } from '../notify';
import { ModelPicker } from './SessionFormPage';

interface PendingPermission {
  requestId: string;
  permission: string;
  patterns: string[];
}

function localId(prefix: string): string {
  return `${prefix}-${newId()}`;
}

function userRawMessage(text: string): OpenCodeMessage {
  return {
    info: { id: localId('user'), sessionID: '', role: 'user', time: { created: Date.now() } },
    parts: [{ id: '', type: 'text', text }],
  };
}

export default function ChatPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const meta = useSessions((s) => s.sessions.find((x) => x.id === id));
  // 顶栏副标题用后端名（比目录更有辨识度）；未绑定时回退目录
  const backendLabel = (() => {
    const b = useBackends.getState().backends.find((x) => x.id === meta?.backendId);
    return b ? b.notes || b.url : meta?.directory || '';
  })();
  const backend = useBackends((s) => s.backends.find((b) => b.id === meta?.backendId));

  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  /** 生成中排队的消息：有 serverId = 已进服务端 inbox；没有 = v1 本地排队 */
  const [queued, setQueued] = useState<{ text: string; serverId?: string } | null>(null);
  const queuedRef = useRef<{ text: string; serverId?: string } | null>(null);
  /** sending 的同步镜像：避免 setState 延迟导致重复发送 */
  const sendingRef = useRef(false);
  const [streaming, setStreaming] = useState<{ messageId: string; content: string; reasoning: string } | null>(null);
  const [historyCursor, setHistoryCursor] = useState('');
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [permission, setPermission] = useState<PendingPermission | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const sseConnectedRef = useRef(false);
  /** 是否显示「回到底部」按钮（用户上滑离开底部时出现） */
  const [showScrollDown, setShowScrollDown] = useState(false);
  /** 正在重新拉取历史消息 */
  const [refreshing, setRefreshing] = useState(false);
  /** 输入框下方的模型切换面板 */
  const [modelPickerOpen, setModelPickerOpen] = useState(false);

  const sseRef = useRef<SseConnection | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const nearBottomRef = useRef(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const historyCursorRef = useRef('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  /** 流式状态镜像：SSE 事件回调高频触发，业务判断走 ref，state 只负责渲染 */
  const streamingRef = useRef<{ messageId: string; content: string; reasoning: string } | null>(null);
  /** 流式渲染节流：每个 token 都会来，合并成 ~120ms 一次 setState */
  const streamFlushTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clearStreamFlush = useCallback(() => {
    if (streamFlushTimerRef.current) {
      clearTimeout(streamFlushTimerRef.current);
      streamFlushTimerRef.current = undefined;
    }
  }, []);
  const scheduleStreamFlush = useCallback(() => {
    if (streamFlushTimerRef.current) return;
    streamFlushTimerRef.current = setTimeout(() => {
      streamFlushTimerRef.current = undefined;
      const next = streamingRef.current;
      if (next) setStreaming({ ...next });
    }, 120);
  }, []);
  /** 当前发送批次的占位气泡 id：收到首个流式增量时据此移除占位（不依赖流状态残留） */
  const pendingLoadingIdRef = useRef<string | null>(null);
  /** 进入页面时创建远程会话的 promise：发送时复用，避免重复建会话 */
  const creatingRef = useRef<Promise<string> | null>(null);
  const messagesRef = useRef<DisplayMessage[]>([]);
  /** 已同步到会话的模型（v2 会话级模型；变化时发 sendPrompt 前先 syncSessionModel） */
  const appliedModelRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const remoteId = meta?.remoteSessionId ?? '';
  const directory = meta?.directory ?? '/';

  const scrollToBottom = useCallback((smooth = false) => {
    requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: smooth ? 'smooth' : 'auto',
      });
    });
  }, []);

  // 新内容到达：只有用户仍贴底时才自动跟随（上滑阅读时不打扰）
  useEffect(() => {
    if (nearBottomRef.current) scrollToBottom(false);
  }, [messages, streaming, scrollToBottom]);

  const appendDisplay = useCallback((...items: DisplayMessage[]) => {
    setMessages((prev) => [...prev, ...items]);
  }, []);

  // ---- SSE ----

  /** 把当前流式内容固化为一条正式消息（按 messageId 定位，后续权威消息可按 id 覆盖） */
  const finalizeStreaming = useCallback(() => {
    clearStreamFlush();
    const cur = streamingRef.current;
    streamingRef.current = null;
    setStreaming(null);
    if (!cur || (!cur.content && !cur.reasoning)) return;
    const messageId = cur.messageId || `stream-${Date.now()}`;
    // 把流式内容还原成标准消息结构，渲染层无需特殊处理
    const parts: OpenCodeMessagePart[] = [];
    if (cur.reasoning) parts.push({ id: '', type: 'reasoning', text: cur.reasoning });
    if (cur.content) parts.push({ id: '', type: 'text', text: cur.content });
    const raw: OpenCodeMessage = {
      info: { id: messageId, sessionID: '', role: 'assistant', time: { created: Date.now() } },
      parts,
    };
    setMessages((prev) => {
      // 同一 id 已固化过 → 就地更新，避免重复气泡
      if (prev.some((m) => m.id === messageId)) {
        return prev.map((m) =>
          m.id === messageId
            ? { ...m, isLoading: false, streamText: undefined, streamReasoning: undefined, raw }
            : m,
        );
      }
      // 优先替换「思考中…」占位气泡，否则追加（切走再切回的场景）
      const idx = prev.findIndex((m) => m.isLoading);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], id: messageId, isLoading: false, raw };
        return next;
      }
      return [...prev, { id: messageId, role: 'assistant', timestamp: Date.now(), raw }];
    });
  }, [clearStreamFlush]);

  /** 权限审批请求到达：事件自带 ID 时直接用；缺 ID 时拉待审批列表获取 */
  const receivePermission = useCallback(
    (event: Extract<AppSseEvent, { kind: 'permission' }>) => {
      if (event.requestId) {
        setPermission({
          requestId: event.requestId,
          permission: event.permission || '',
          patterns: event.patterns || [],
        });
        return;
      }
      const session = useSessions.getState().sessions.find((x) => x.id === id);
      const be = useBackends.getState().backends.find((b) => b.id === session?.backendId);
      if (!session?.remoteSessionId || !be) return;
      opencodeApi
        .listPendingPermissions(be, session.directory, session.remoteSessionId)
        .then((list) => {
          const first = list[0];
          if (first) setPermission(first);
        })
        .catch(() => {});
    },
    [id],
  );

  /** 流式开始时移除"思考中…"占位气泡，改由实时气泡接管 */
  const dropPendingPlaceholder = useCallback(() => {
    const id = pendingLoadingIdRef.current;
    if (!id) return;
    pendingLoadingIdRef.current = null;
    setMessages((prev) => prev.filter((m) => m.id !== id));
  }, []);

  /** SSE 断线重连后，用服务端权威消息补齐断线期间丢失的增量 */
  const resyncMessages = useCallback(async () => {
    const session = useSessions.getState().sessions.find((x) => x.id === id);
    const be = useBackends.getState().backends.find((b) => b.id === session?.backendId);
    if (!be || !session?.remoteSessionId) return;
    try {
      const page = await opencodeApi.getMessages(be, session.directory, session.remoteSessionId, {
        limit: 20,
        order: 'desc',
      });
      setMessages((prev) => {
        const byId = new Map(prev.map((m) => [m.id, m]));
        for (const m of page.messages) {
          const d = toDisplay(m);
          const existing = byId.get(d.id);
          byId.set(d.id, existing ? { ...existing, ...d } : d);
        }
        // 稳定排序：时间戳相同（同毫秒）时按 id 兜底，避免顺序抖动
        return [...byId.values()].sort(
          (a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id),
        );
      });
    } catch (e) {
      console.warn('[chat] 重连补齐失败:', e);
    }
  }, [id]);

  // 后端把失败写在消息里（info.error）→ 同步到会话状态（列表可见），
  // 且只在"最后一条就是这条错误"时生效：用户发了新消息后自然解除
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (!last || last.role !== 'assistant' || !last.error) return;
    const session = useSessions.getState().byId(id);
    if (session?.lastError === last.error) return;
    useSessions.getState().update(id, { lastError: last.error });
    if (document.hidden) {
      useSessions.getState().addUnread(id, true);
      playChime();
    }
  }, [messages, id]);

  // 回复结束时用户没在看（页面在后台）→ 记未读 + 响一声
  // status/idle 两个事件可能连着来，2s 内只处理一次，避免未读 +2
  const lastNotifyRef = useRef(0);
  const notifyIfAway = useCallback(() => {
    if (!document.hidden) return;
    const now = Date.now();
    if (now - lastNotifyRef.current < 2000) return;
    lastNotifyRef.current = now;
    useSessions.getState().addUnread(id, true);
    playChime();
  }, [id]);

  const handleSseEvent = useCallback(
    (event: AppSseEvent) => {
      const session = useSessions.getState().sessions.find((x) => x.id === id);
      if (!session?.remoteSessionId) return;

      switch (event.kind) {
        case 'resync':
          void resyncMessages();
          break;
        case 'status':
          useSessions.getState().setWorking(id, event.working);
          if (!event.working) {
            finalizeStreaming();
            notifyIfAway();
          }
          break;
        case 'idle':
          useSessions.getState().setWorking(id, false);
          finalizeStreaming();
          notifyIfAway();
          break;
        case 'permission':
          receivePermission(event);
          break;
        case 'permission-replied':
          // 审批已回复（可能是其它设备回复的）→ 关闭本地审批面板
          setPermission((cur) => {
            if (!cur) return cur;
            if (event.requestId && cur.requestId && event.requestId !== cur.requestId) return cur;
            return null;
          });
          break;
        case 'stream-start': {
          // 正文/思考流开始：若属于新消息，先固化旧流
          dropPendingPlaceholder();
          const cur = streamingRef.current;
          if (!cur) {
            streamingRef.current = { messageId: event.messageId, content: '', reasoning: '' };
          } else if (cur.messageId && event.messageId && cur.messageId !== event.messageId) {
            finalizeStreaming();
            streamingRef.current = { messageId: event.messageId, content: '', reasoning: '' };
          }
          break;
        }
        case 'stream-end':
          break;
        case 'delta': {
          if (!event.delta) break;
          dropPendingPlaceholder();
          const cur = streamingRef.current;
          if (!cur) {
            streamingRef.current = {
              messageId: event.messageId,
              content: event.channel === 'text' ? event.delta : '',
              reasoning: event.channel === 'reasoning' ? event.delta : '',
            };
          } else if (cur.messageId && event.messageId && cur.messageId !== event.messageId) {
            // 新的一条消息开始流式：先固化旧流，再开新流
            finalizeStreaming();
            streamingRef.current = {
              messageId: event.messageId,
              content: event.channel === 'text' ? event.delta : '',
              reasoning: event.channel === 'reasoning' ? event.delta : '',
            };
          } else {
            streamingRef.current = {
              messageId: event.messageId || cur.messageId,
              content: cur.content + (event.channel === 'text' ? event.delta : ''),
              reasoning: cur.reasoning + (event.channel === 'reasoning' ? event.delta : ''),
            };
          }
          if (streamingRef.current) scheduleStreamFlush();
          break;
        }
        default:
          break;
      }
    },
    [id, finalizeStreaming, receivePermission, resyncMessages, notifyIfAway],
  );

  useEffect(() => {
    if (!remoteId || !backend) return;
    const handlers: SseHandlers = {
      onEvent: handleSseEvent,
      onStatusChange: (v: boolean) => {
        sseConnectedRef.current = v;
        setSseConnected(v);
      },
    };
    // connectEventStream 需要先探测协议（异步）；卸载时若尚未建立则直接关闭
    let stale = false;
    let conn: SseConnection | null = null;
    void connectEventStream(backend, directory, remoteId ?? undefined, handlers).then((c) => {
      if (stale) {
        c.close();
        return;
      }
      conn = c;
      sseRef.current = c;
    });
    return () => {
      stale = true;
      conn?.close();
      sseRef.current = null;
    };
  }, [remoteId, backend, directory, handleSseEvent]);

  /**
   * 重新拉取当前会话的历史（挂载时、点「刷新」时都用它）。
   * 展示条数按「历史消息加载」设置：最近 20 条 → 只显示最新 20 条；全部 → 一次拉 200 条。
   */
  const reloadHistory = useCallback(async () => {
    if (!meta || !backend) return;
    // 远程会话可能仍在创建中：等它落定再拉历史，
    // 否则会发出 /api/session//message 这类空 id 请求
    const rid = meta.remoteSessionId || (creatingRef.current ? await creatingRef.current : '');
    if (!rid) return;
    try {
      // v2 的 cursor 恒返回（哪怕已到末尾），所以用「本页是否拉满」判断还有没有更早的
      const latest = useSettings.getState().historyLoadMode === 'latest';
      const LIMIT = latest ? 20 : 200; // 200 = v2 上限
      const page = await opencodeApi.getMessages(
        backend,
        directory,
        rid,
        latest ? { limit: LIMIT, order: 'desc' } : { limit: LIMIT },
      );
      if (!mountedRef.current) return;
      // getMessages 契约：已按时间升序返回
      setMessages(page.messages.map(toDisplay));
      const count = page.rawCount ?? page.messages.length;
      const cursor = count >= LIMIT ? page.olderCursor : '';
      setHistoryCursor(cursor);
      historyCursorRef.current = cursor;
    } catch {
      // 网络失败：保留现有内容
    }
  }, [meta, backend, directory]);

  // ---- 初始加载 ----

  useEffect(() => {
    mountedRef.current = true;
    if (!meta || !backend) return;
    useSessions.getState().enter(id);
    useSessions.getState().setActive(id);
    appliedModelRef.current = meta.preferredModel || undefined;

    // 从后台切回来且还停在这个会话 → 未读清零（离开期间记的那条）
    const onVisible = () => {
      if (!document.hidden) useSessions.getState().clearUnread(id);
    };
    document.addEventListener('visibilitychange', onVisible);

    // 尚无远程会话时立即创建：SSE 只能在会话存在后订阅，
    // 若等到首次发送才创建，会错过生成过程的流式增量（只剩阻塞等待）。
    if (!meta.remoteSessionId) {
      creatingRef.current = opencodeApi
        .createSession(backend, meta.directory, meta.title, meta.preferredModel)
        .then((created) => {
          useSessions.getState().update(id, { remoteSessionId: created.id });
          appliedModelRef.current = meta.preferredModel || undefined;
          return created.id;
        })
        .catch((e) => {
          console.warn('[chat] 创建远程会话失败:', e);
          return '';
        });
    }

    (async () => {
      // 1) 草稿
      const draft = await loadDraft(id);
      if (draft) setInput(draft);
      // 2) 本地缓存秒显
      const cached = await loadMessages(sessionKey());
      if (cached.length > 0) {
        setMessages(cached.map(toDisplay));
        scrollToBottom();
      }
      // 3) 网络历史
      await reloadHistory();
      scrollToBottom();
    })();

    return () => {
      mountedRef.current = false;
      document.removeEventListener('visibilitychange', onVisible);
      useSessions.getState().clearActive(id);
      // 注意：这里不中止发送请求。服务端会继续生成，完成后由 sendPrompt 拉取权威消息，
      // 并给会话累加未读数（切页不再丢回复）。只有用户点"停止"才真正 abort。
      clearTimeout(draftTimerRef.current);
      clearStreamFlush();
      // 卸载时把未保存的草稿落盘
      const text = inputRef.current?.value ?? '';
      void saveDraft(id, text).then(() => {
        useSessions.getState().update(id, { hasDraft: text.length > 0 });
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  function sessionKey(): string {
    return meta?.remoteSessionId ?? '';
  }

  // ---- 加载更早消息 ----

  const loadOlder = useCallback(async () => {
    const cursor = historyCursorRef.current;
    if (!cursor || loadingOlder || !backend || !meta?.remoteSessionId) return;
    setLoadingOlder(true);
    try {
      const page = await opencodeApi.getMessages(backend, directory, meta.remoteSessionId, {
        limit: 20,
        order: 'desc',
        cursor,
      });
      const el = scrollRef.current;
      const prevHeight = el?.scrollHeight ?? 0;
      const prevTop = el?.scrollTop ?? 0;
      // getMessages 契约：已按时间升序返回，直接前置
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        return [...page.messages.map(toDisplay).filter((m) => !seen.has(m.id)), ...prev];
      });
      // 服务端在末尾仍会返回 cursor，因此以"本页为空"作为到底判据
      if (page.messages.length === 0) {
        historyCursorRef.current = '';
        setHistoryCursor('');
      } else {
        historyCursorRef.current = page.olderCursor;
        setHistoryCursor(page.olderCursor);
      }
      // 保持视口位置：顶部插入了新内容，把 scrollTop 向下补偿高度差
      requestAnimationFrame(() => {
        if (el) el.scrollTop = el.scrollHeight - prevHeight + prevTop;
      });
      // 一页还没撑满视口 → 继续翻（延后一点，等 loadingOlder 复位）
      const el2 = scrollRef.current;
      if (el2 && el2.scrollHeight <= el2.clientHeight + 80) {
        setTimeout(() => {
          void loadOlder();
        }, 0);
      }
    } catch (e) {
      console.warn('[chat] 加载更早消息失败:', e);
    } finally {
      setLoadingOlder(false);
    }
  }, [backend, directory, loadingOlder, meta?.remoteSessionId]);

  // 顶部哨兵
  const topSentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = topSentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => entries[0]?.isIntersecting && void loadOlder(),
      { root: scrollRef.current, rootMargin: '80px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [loadOlder]);

  // ---- 草稿 ----

  /** 刷新：重新拉取当前会话的消息（条数按「历史消息加载」设置） */
  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await reloadHistory();
      scrollToBottom(true);
    } finally {
      setRefreshing(false);
    }
  }, [reloadHistory, scrollToBottom]);

  /** 「再问」：把这条用户消息填回输入框（用户可改后再发） */
  const handleResend = useCallback((text: string) => {
    setInput(text);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  const onInputChange = (text: string) => {
    setInput(text);
    clearTimeout(draftTimerRef.current);
    draftTimerRef.current = setTimeout(async () => {
      await saveDraft(id, text);
      useSessions.getState().update(id, { hasDraft: text.length > 0 });
    }, 500);
  };

  // ---- 发送 ----

  const sendText = useCallback(async (text: string) => {
    const session = useSessions.getState().sessions.find((x) => x.id === id);
    const be = useBackends.getState().backends.find((b) => b.id === session?.backendId);
    if (!text || !session || !be) return;
    sendingRef.current = true;

    let rid = session.remoteSessionId ?? '';
    if (!rid && creatingRef.current) {
      // 复用进入页面时已在进行的创建流程，避免重复建会话
      rid = await creatingRef.current;
      creatingRef.current = null;
    }
    if (!rid) {
      // 惰性创建远程会话（创建时携带偏好模型）
      try {
        const created = await opencodeApi.createSession(be, session.directory, session.title, session.preferredModel);
        rid = created.id;
        useSessions.getState().update(id, { remoteSessionId: rid });
        appliedModelRef.current = session.preferredModel || undefined;
      } catch (e) {
        appendDisplay({
          id: localId('err'),
          role: 'assistant',
          timestamp: Date.now(),
          error: `创建后端会话失败：${e instanceof Error ? e.message : String(e)}`,
        });
        sendingRef.current = false;
        return;
      }
    }

    const userMsg: DisplayMessage = {
      id: localId('user'),
      role: 'user',
      timestamp: Date.now(),
      raw: userRawMessage(text),
    };
    const loadingId = localId('loading');
    const raw = userRawMessage(text);
    // 重置上一轮流式状态，避免残留内容串入本次
    streamingRef.current = null;
    setStreaming(null);
    pendingLoadingIdRef.current = loadingId;
    setMessages((prev) => [...prev, userMsg, { id: loadingId, role: 'assistant', timestamp: Date.now(), isLoading: true }]);
    setInput('');
    void saveDraft(id, '');
    useSessions.getState().update(id, { hasDraft: false });
    setSending(true);
    useSessions.getState().setWorking(id, true);
    // 用户发言 → 更新列表排序键（lastUserMessageAt），并清掉上一次的错误标记
    useSessions.getState().markUserMessage(id);
    useSessions.getState().update(id, { lastError: undefined });
    requestAnimationFrame(() => scrollToBottom(true));

    const controller = new AbortController();
    abortRef.current = controller;
    const isMounted = () => mountedRef.current;
    let failed = false;

    try {
      // v2 会话级模型：变更时先同步（v1 空操作，模型随消息发送）
      const wantModel = session.preferredModel || undefined;
      if (wantModel !== appliedModelRef.current) {
        await opencodeApi.syncSessionModel(be, rid, wantModel).catch(() => {});
        appliedModelRef.current = wantModel;
      }

      const knownIds = new Set(messagesRef.current.map((m) => m.id));
      const newMessages = await opencodeApi.sendPrompt(
        be, session.directory, rid, text, wantModel, knownIds, controller.signal,
      );
      // v1 不回传用户消息，补本地乐观副本；v2 回传则直接用服务端记录
      const hasUserEcho = newMessages.some((m) => m.info.role === 'user');
      await appendMessages(rid, hasUserEcho ? newMessages : [raw, ...newMessages]);

      if (!isMounted()) {
        useSessions.getState().addUnread(id);
        useSessions.getState().touch(id);
        playChime();
        return;
      }

      // 展示合并：去掉与本次发送文本相同的用户回声（保留乐观气泡）；
      // 其余按 id 覆盖（流式固化消息 → 权威消息），新消息追加到末尾。
      const displayNew = newMessages.filter(
        (m) => !(m.info.role === 'user' && plainText(m).trim() === text),
      );
      setMessages((prev) => {
        const byId = new Map(
          prev.filter((m) => m.id !== loadingId).map((m) => [m.id, m] as const),
        );
        for (const m of displayNew) {
          const d = toDisplay(m);
          byId.set(d.id, d);
        }
        // 丢弃仍在流式中的气泡（内容已被权威消息接管）
        return [...byId.values()].filter(
          (m) => !(m.isLoading || m.streamText !== undefined || m.streamReasoning !== undefined),
        );
      });
      streamingRef.current = null;
      setStreaming(null);
    } catch (e) {
      await appendMessages(rid, [raw]).catch(() => {});
      if (!isMounted()) return;
      // AbortError 的类型在不同浏览器下可能是 DOMException 或普通 Error，按 name 判定更稳
      const aborted = Boolean(e && typeof e === 'object' && (e as { name?: string }).name === 'AbortError');
      const errText = e instanceof Error ? e.message : String(e);
      if (!aborted) {
        failed = true;
        // 失败要留痕：会话列表也标记出来，后台时顺便响一声
        useSessions.getState().update(id, { lastError: errText });
        if (document.hidden) {
          useSessions.getState().addUnread(id, true);
          playChime();
        }
      }
      setMessages((prev) => {
        const cleaned = prev.filter((m) => m.id !== loadingId);
        if (aborted) return cleaned;
        return [...cleaned, {
          id: localId('err'),
          role: 'assistant',
          timestamp: Date.now(),
          error: errText,
        }];
      });
      if (aborted) {
        streamingRef.current = null;
        setStreaming(null);
      } else {
        // 出错时同样收起流式气泡，避免残留半截内容
        streamingRef.current = null;
        setStreaming(null);
      }
    } finally {
      abortRef.current = null;
      sendingRef.current = false;
      if (isMounted()) {
        setSending(false);
        scrollToBottom(true);
      }
      // 请求失败但 SSE 还在线时，服务端可能仍在跑（后台 shell 等）→ 交给 SSE 的 status 事件
      if (!failed || !sseConnectedRef.current) {
        useSessions.getState().setWorking(id, false);
      }
      // 服务端队列由服务端驱动；只有 v1 的本地排队需要客户端续发
      const next = queuedRef.current;
      if (next && !next.serverId) {
        queuedRef.current = null;
        setQueued(null);
        setTimeout(() => void sendRef.current(next.text), 0);
      }
    }
  }, [id, appendDisplay, scrollToBottom]);

  // 自引用（队列排空时调用），避免 useCallback 依赖环
  const sendRef = useRef(sendText);
  useEffect(() => {
    sendRef.current = sendText;
  }, [sendText]);

  // 服务端队列：轮询 inbox，条目被投递/取消后清掉提示并刷新消息
  useEffect(() => {
    const item = queued;
    if (!item?.serverId) return;
    const session = useSessions.getState().sessions.find((x) => x.id === id);
    const be = useBackends.getState().backends.find((b) => b.id === session?.backendId);
    const rid = session?.remoteSessionId;
    if (!be || !rid) return;
    let alive = true;
    const timer = setInterval(() => {
      void opencodeApi
        .listInbox(be, session.directory, rid)
        .then((items) => {
          if (!alive) return;
          if (!items.some((i) => i.id === item.serverId)) {
            queuedRef.current = null;
            setQueued(null);
            void reloadHistory();
          }
        })
        .catch(() => {});
    }, 2000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [queued, id, reloadHistory]);

  /** 会话是否在跑：本地发送中，或服务端 SSE 报的 working（后台 shell 等也算） */
  const sessionWorking = Boolean(meta?.isWorking);
  const busy = sending || sessionWorking;

  /** 发送入口：空闲直接发；生成中优先排到服务端 inbox（v1 退化为本地排队） */
  const handleSend = useCallback(
    (override?: string) => {
      const text = (override ?? input).trim();
      if (!text) return;
      const working =
        sendingRef.current || Boolean(useSessions.getState().byId(id)?.isWorking);
      if (!working) {
        void sendText(text);
        return;
      }
      setInput('');
      void saveDraft(id, '');
      useSessions.getState().update(id, { hasDraft: false });

      const session = useSessions.getState().sessions.find((x) => x.id === id);
      const be = useBackends.getState().backends.find((b) => b.id === session?.backendId);
      const rid = session?.remoteSessionId;
      if (!be || !rid) return;
      void opencodeApi
        .enqueuePrompt(be, session.directory, rid, text)
        .then(({ id: inboxId }) => {
          const item = { text, serverId: inboxId };
          queuedRef.current = item;
          setQueued(item);
        })
        .catch(() => {
          // v1 / 接口不支持：本地排队，本轮结束由客户端续发
          const item = { text };
          queuedRef.current = item;
          setQueued(item);
        });
    },
    [id, input, sendText],
  );

  // ---- 停止 ----

  const handleStop = useCallback(async () => {
    abortRef.current?.abort();
    clearStreamFlush();
    const session = useSessions.getState().sessions.find((x) => x.id === id);
    const be = useBackends.getState().backends.find((b) => b.id === session?.backendId);
    if (be && session?.remoteSessionId) {
      opencodeApi.abort(be, session.directory, session.remoteSessionId).catch(() => {});
    }
    setMessages((prev) => prev.filter((m) => !m.isLoading));
    streamingRef.current = null;
    setStreaming(null);
    setSending(false);
    useSessions.getState().setWorking(id, false);
  }, [id]);

  // ---- 权限审批 ----

  async function replyPermission(response: 'once' | 'always' | 'reject') {
    const session = useSessions.getState().sessions.find((x) => x.id === id);
    const be = useBackends.getState().backends.find((b) => b.id === session?.backendId);
    if (!permission || !be || !session?.remoteSessionId) return;
    const req = permission;
    setPermission(null);
    try {
      await opencodeApi.replyPermission(be, session.directory, session.remoteSessionId, req.requestId, response);
    } catch {
      window.alert('审批回复失败');
    }
  }

  // ---- 渲染 ----

  if (!meta || !backend) {
    return (
      <div className="flex h-full flex-col bg-page">
        <PageHeader title="会话不存在" back />
        <div className="flex flex-1 items-center justify-center text-sm text-secondary">
          该会话已被删除，<button className="text-accent" onClick={() => navigate('/')}>返回列表</button>
        </div>
      </div>
    );
  }

  const streamingDisplay: DisplayMessage | null = streaming
    ? {
        id: streaming.messageId || 'streaming',
        role: 'assistant',
        timestamp: Date.now(),
        isLoading: streaming.content.length === 0 && streaming.reasoning.length === 0,
        streamText: streaming.content.length > 0 ? streaming.content : undefined,
        streamReasoning: streaming.reasoning.length > 0 ? streaming.reasoning : undefined,
      }
    : null;

  const shown = streamingDisplay ? [...messages, streamingDisplay] : messages;

  return (
    <div className="relative flex h-full flex-col bg-subtle">
      <PageHeader
        back
        title={meta.title}
        subtitle={`${backendLabel}${sseConnected ? '' : ' · 未连接事件流'}`}
        right={
          <>
            <button
              onClick={() => void handleRefresh()}
              disabled={refreshing}
              className="px-1 text-lg leading-none text-secondary transition-colors hover:text-accent disabled:opacity-50"
              aria-label="刷新会话消息"
              title="重新拉取消息"
            >
              <span className={refreshing ? 'inline-block animate-spin' : 'inline-block'}>⟳</span>
            </button>
            <button onClick={() => navigate(`/sessions/${id}/edit`)} className="px-1 text-lg text-secondary" aria-label="会话设置">
              ⋯
            </button>
          </>
        }
      />

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        onScroll={(e) => {
          const el = e.currentTarget;
          // 只有真正贴底（≤2px）才算"跟随中"，避免向下阅读时被强行吸底
          const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 2;
          nearBottomRef.current = atBottom;
          setShowScrollDown(!atBottom);
          // 滚到接近顶部 → 加载更早的消息。
          // 不只依赖 IntersectionObserver（个别环境不派发交叉观察事件），
          // 滚动兜底更稳：哨兵可见但事件没来时也能翻页。
          if (el.scrollTop < 240) void loadOlder();
        }}
      >
        <div ref={topSentinelRef} className="flex h-8 items-center justify-center text-[11px] text-muted">
          {historyCursor
            ? loadingOlder
              ? '加载更早消息…'
              : '上滑加载更早消息'
            : shown.length > 0
              ? '没有更多消息'
              : ''}
        </div>
        <div className="content-col flex flex-col gap-1 px-3 pb-3 pt-1">
          {shown.map((m) => (
            <MessageView key={m.id} message={m} onResend={handleResend} />
          ))}
        </div>
        {shown.length === 0 && (
          <div className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 px-8 text-center">
            <p className="text-sm text-muted">还没有消息</p>
            <p className="mt-1 text-[12px] text-muted/80">在下方输入指令开始对话</p>
          </div>
        )}
      </div>

      {/* 回到底部（用户上滑离开底部时出现） */}
      {showScrollDown && (
        <button
          onClick={() => scrollToBottom(true)}
          className="absolute bottom-24 right-4 z-20 flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-secondary shadow-sm transition-colors hover:text-accent"
          aria-label="回到底部"
          title="回到底部"
        >
          ↓
        </button>
      )}

      {/* 权限审批弹层 */}
      <Sheet open={!!permission} title="权限请求" onClose={() => setPermission(null)}>
        <div className="px-5 pb-5">
          <p className="text-sm">权限类型：<span className="font-medium">{permission?.permission}</span></p>
          <p className="mt-1.5 text-[13px] text-secondary">
            操作：{permission?.patterns.join(', ') || '—'}
          </p>
          <div className="mt-4 flex gap-2">
            <button onClick={() => void replyPermission('once')} className="flex-1 rounded-lg border border-line py-2.5 text-sm">
              仅本次
            </button>
            <button onClick={() => void replyPermission('always')} className="flex-1 rounded-lg bg-accent py-2.5 text-sm font-medium text-white">
              始终允许
            </button>
            <button onClick={() => void replyPermission('reject')} className="flex-1 rounded-lg bg-unread py-2.5 text-sm font-medium text-white">
              拒绝
            </button>
          </div>
        </div>
      </Sheet>

      {/* 上次请求失败（刷新后错误气泡没了，这条留痕兜底；发新消息自动清） */}
      {meta?.lastError && !messages.some((m) => m.error) && (
        <div className="pb-safe bg-subtle px-3 pt-2">
          <div className="content-col flex items-start gap-2 rounded-xl border border-unread/30 bg-unread/5 px-3 py-2">
            <span aria-hidden className="text-[13px] text-unread">⚠</span>
            <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-[12px] leading-relaxed text-secondary">
              <span className="text-unread">上次请求失败：</span>
              {meta.lastError}
            </p>
            <button
              onClick={() => useSessions.getState().update(id, { lastError: undefined })}
              className="shrink-0 text-[11px] text-muted transition-colors hover:text-accent"
            >
              知道了
            </button>
          </div>
        </div>
      )}

      {/* 输入区：整块卡片，聚焦时描边强调色 */}
      <div className="pb-safe bg-subtle px-3 pb-3 pt-2">
        {queued && (
          <div className="content-col mb-1.5 flex items-center gap-2 rounded-lg bg-accent/5 px-2.5 py-1.5 text-[11px]">
            <span className="shrink-0 font-medium text-accent">排队中</span>
            <span className="min-w-0 flex-1 truncate text-secondary">{queued.text}</span>
            <button
              onClick={() => {
                const item = queued;
                queuedRef.current = null;
                setQueued(null);
                const session = useSessions.getState().sessions.find((x) => x.id === id);
                const be = useBackends.getState().backends.find((b) => b.id === session?.backendId);
                if (item.serverId && be && session?.remoteSessionId) {
                  void opencodeApi
                    .cancelQueued(be, session.directory, session.remoteSessionId, item.serverId)
                    .catch(() => {});
                }
              }}
              className="shrink-0 text-muted transition-colors hover:text-accent"
            >
              取消
            </button>
          </div>
        )}
        <div className="content-col flex items-end gap-2 rounded-[22px] border border-line bg-surface p-1.5 pl-3 transition-colors focus-within:border-accent/60">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void handleSend();
              }
            }}
            rows={1}
            placeholder="发送指令…"
            className="max-h-32 min-h-[28px] flex-1 resize-none bg-transparent py-1.5 text-[15px] leading-7 outline-none placeholder:text-muted"
          />
          {busy ? (
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                onClick={() => void handleStop()}
                className="h-9 rounded-full border border-line px-3 text-sm text-secondary transition-colors hover:text-primary"
              >
                停止
              </button>
              <button
                onClick={() => handleSend()}
                disabled={!input.trim()}
                title="排队，本轮结束后自动发送"
                className="h-9 rounded-full bg-accent px-4 text-sm font-medium text-white transition-opacity disabled:opacity-40"
              >
                发送
              </button>
            </div>
          ) : (
            <button
              onClick={() => handleSend()}
              disabled={!input.trim()}
              className="h-9 shrink-0 rounded-full bg-accent px-4 text-sm font-medium text-white transition-opacity disabled:opacity-40"
            >
              发送
            </button>
          )}
        </div>

        {/* 模型切换 + 当前模型：放在输入区左下角，点开即换（下次发送生效） */}
        <div className="content-col mt-1.5 flex items-center">
          <button
            onClick={() => setModelPickerOpen(true)}
            className="flex max-w-[70%] items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] text-secondary transition-colors hover:border-accent/40 hover:text-accent"
            title="切换模型"
          >
            <span className="truncate">{meta.preferredModel?.split('/').pop() || '默认模型'}</span>
            <span aria-hidden className="text-[10px]">▾</span>
          </button>
        </div>
      </div>

      <ModelPicker
        backendUrl={backend.url}
        username={backend.username}
        authToken={backend.authToken}
        directory={meta.directory}
        open={modelPickerOpen}
        onClose={() => setModelPickerOpen(false)}
        value={meta.preferredModel || ''}
        onSelect={(m) => useSessions.getState().update(id, { preferredModel: m || undefined })}
      />
    </div>
  );
}
