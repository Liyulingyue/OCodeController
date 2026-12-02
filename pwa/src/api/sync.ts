// 云同步中枢：按「设置」里的可配置项决定同步什么、怎么同步。
// 所有同步动作都走这里，页面只负责触发与展示结果。
import { accountApi } from './accountClient';
import { useAuth } from '../stores/auth';
import { useBackends, type Backend } from '../stores/backends';
import { useSessions, type SessionMeta } from '../stores/sessions';
import { useSettings } from '../stores/settings';
import { appendMessages, loadMessages } from '../db/store';
import type { OpenCodeMessage, SyncMessagePayload, SyncPayload } from './types';

export interface SyncPreview {
  backends: number;
  sessions: number;
  messageSessions: number;
  messageCount: number;
}

export interface SyncResult {
  ok: boolean;
  message: string;
  /** 拉取时新增的条目数 */
  addedBackends?: number;
  addedSessions?: number;
  importedMessages?: number;
}

/** 参与同步的后端（syncEnabled 未关掉的） */
function syncableBackends() {
  const settings = useSettings.getState();
  if (!settings.syncBackends) return [];
  return useBackends.getState().backends.filter((b) => b.syncEnabled !== false);
}

/** 参与同步的会话 */
function syncableSessions() {
  const settings = useSettings.getState();
  if (!settings.syncSessions) return [];
  return useSessions.getState().sessions;
}

/** 导出本地消息内容（按 sessionId 一份） */
export async function exportMessages(): Promise<SyncMessagePayload[]> {
  const sessions = syncableSessions();
  const out: SyncMessagePayload[] = [];
  for (const s of sessions) {
    const messages = await loadMessages(s.id);
    if (messages.length > 0) out.push({ session_id: s.id, messages: messages as unknown as OpenCodeMessage[] });
  }
  return out;
}

/**
 * 组装上传载荷（按设置裁剪范围与凭据）。
 * overrideBackends/overrideSessions：用于"这条改动还没进 store"的场景（如后端表单保存时登记别名）。
 */
export async function buildSyncPayload(
  overrideBackends?: Backend[],
  overrideSessions?: SessionMeta[],
): Promise<SyncPayload> {
  const settings = useSettings.getState();
  const backends = overrideBackends ?? syncableBackends();
  const sessions = overrideSessions ?? syncableSessions();
  const messages = settings.syncMessages ? await exportMessages() : [];

  return {
    backends: backends.map((b) => ({
      id: b.id,
      backend_url: b.url,
      username: b.username || null,
      // 关掉「同步凭据」时不上传密码 → 服务端无从注入凭据（别名式将不可用）
      auth_token: settings.syncCredentials ? b.authToken || null : null,
      remark: b.notes || null,
      alias: b.alias || null,
    })),
    sessions: settings.syncSessions
      ? sessions.map((s) => {
          const backend = backends.find((b) => b.id === s.backendId);
          return {
            id: s.id,
            title: s.title || null,
            backend_url: backend?.url ?? null,
            backend_id: s.backendId || null,
            directory: s.directory || null,
            remote_session_id: s.remoteSessionId ?? null,
            preferred_model: s.preferredModel ?? null,
            last_access: new Date(s.lastAccess).toISOString(),
          };
        })
      : [],
    messages: settings.syncMessages ? (messages as unknown as SyncMessagePayload[]) : undefined,
  } as SyncPayload;
}

/** 同步预览：告诉用户"将要上传什么" */
export async function previewSync(): Promise<SyncPreview> {
  const settings = useSettings.getState();
  const backends = syncableBackends();
  const sessions = syncableSessions();
  let messageSessions = 0;
  let messageCount = 0;
  if (settings.syncMessages) {
    const msgs = await exportMessages();
    messageSessions = msgs.length;
    messageCount = msgs.reduce((n, m) => n + m.messages.length, 0);
  }
  return {
    backends: backends.length,
    sessions: sessions.length,
    messageSessions,
    messageCount,
  };
}

function requireLogin(): { token: string; serverUrl: string } | null {
  const { token, serverUrl } = useAuth.getState();
  if (!token) {
    throw new Error('请先登录');
  }
  if (!serverUrl) {
    throw new Error('请先在「我的」页填写后端服务器地址');
  }
  return { token, serverUrl };
}

/** 上传（服务端全量替换） */
export async function pushSync(): Promise<SyncResult> {
  const { token, serverUrl } = requireLogin()!;
  const payload = await buildSyncPayload();
  await accountApi.pushSync(serverUrl, token, payload);
  const p = await previewSync();
  return {
    ok: true,
    message: `已上传：${p.backends} 个后端、${p.sessions} 个会话${p.messageCount ? `、${p.messageCount} 条消息` : ''}`,
  };
}

/** 拉取（按策略合并或覆盖） */
export async function pullSync(): Promise<SyncResult> {
  const { token, serverUrl } = requireLogin()!;
  const settings = useSettings.getState();
  const remote = await accountApi.pullSync(serverUrl, token);

  let addedBackends = 0;
  let addedSessions = 0;
  let importedMessages = 0;

  if (settings.syncBackends) {
    const beStore = useBackends.getState();
    for (const rb of remote.backends ?? []) {
      if (!rb.backend_url) continue;
      const exists = beStore.backends.find((b) => b.id === rb.id);
      if (exists) {
        if (settings.pullStrategy === 'overwrite') {
          beStore.update(rb.id, {
            url: rb.backend_url,
            username: rb.username || '',
            authToken: rb.auth_token || '',
            notes: rb.remark || '',
            alias: rb.alias || undefined,
            viaAlias: Boolean(rb.alias),
          });
        }
        continue;
      }
      beStore.add({
        id: rb.id,
        url: rb.backend_url,
        username: rb.username || '',
        authToken: rb.auth_token || '',
        notes: rb.remark || '',
        alias: rb.alias || undefined,
        viaAlias: Boolean(rb.alias),
      });
      addedBackends++;
    }
  }

  if (settings.syncSessions) {
    const seStore = useSessions.getState();
    const latestBackends = useBackends.getState().backends;
    for (const rs of remote.sessions ?? []) {
      const exists = seStore.sessions.find((s) => s.id === rs.id);
      if (exists) {
        if (settings.pullStrategy === 'overwrite') {
          const backend = latestBackends.find((b) => b.url === rs.backend_url || b.id === rs.backend_id);
          useSessions.getState().update(rs.id, {
            title: rs.title || '未命名会话',
            backendId: backend?.id || rs.backend_id || '',
            directory: rs.directory || '/',
            remoteSessionId: rs.remote_session_id || undefined,
            preferredModel: rs.preferred_model || undefined,
          });
        }
        continue;
      }
      const backend = latestBackends.find((b) => b.url === rs.backend_url || b.id === rs.backend_id);
      useSessions.setState((state) => ({
        sessions: [
          {
            id: rs.id,
            title: rs.title || '未命名会话',
            backendId: backend?.id || rs.backend_id || '',
            directory: rs.directory || '/',
            remoteSessionId: rs.remote_session_id || undefined,
            preferredModel: rs.preferred_model || undefined,
            lastAccess: rs.last_access ? new Date(rs.last_access).getTime() : Date.now(),
            isWorking: false,
            unreadCount: 0,
          },
          ...state.sessions,
        ],
      }));
      addedSessions++;
    }
  }

  // 消息内容：写回本地缓存（按 id 去重合并）
  if (settings.syncMessages) {
    for (const mc of remote.messages ?? []) {
      if (!mc.messages?.length) continue;
      await appendMessages(mc.session_id, mc.messages as unknown as OpenCodeMessage[]);
      importedMessages += mc.messages.length;
    }
  }

  const parts: string[] = [];
  if (settings.syncBackends) parts.push(`新增 ${addedBackends} 个后端`);
  if (settings.syncSessions) parts.push(`新增 ${addedSessions} 个会话`);
  if (settings.syncMessages && importedMessages) parts.push(`导入 ${importedMessages} 条消息`);
  return {
    ok: true,
    message: parts.length ? `已拉取：${parts.join('、')}` : '已拉取：没有新内容',
    addedBackends,
    addedSessions,
    importedMessages,
  };
}

// ---- 自动同步 ----

let autoTimer: ReturnType<typeof setTimeout> | null = null;
let suppress = false;

/** 拉取导致的本地变更不再触发自动上传（避免回环） */
export function withSuppressedAuto<T>(fn: () => T): T {
  suppress = true;
  try {
    return fn();
  } finally {
    setTimeout(() => {
      suppress = false;
    }, 1500);
  }
}

function scheduleAutoPush() {
  if (autoTimer) clearTimeout(autoTimer);
  autoTimer = setTimeout(() => {
    autoTimer = null;
    void runAutoPush();
  }, 3000);
}

async function runAutoPush() {
  const settings = useSettings.getState();
  if (settings.syncMode !== 'auto' || suppress) return;
  const { token, serverUrl } = useAuth.getState();
  if (!token || !serverUrl) return;
  try {
    await pushSync();
  } catch (e) {
    console.warn('[sync] 自动上传失败:', e);
  }
}

/** 启动自动同步（变更后防抖上传）；在应用启动时调用一次 */
export function startAutoSync(): () => void {
  const unsubBackends = useBackends.subscribe(() => scheduleAutoPush());
  const unsubSessions = useSessions.subscribe(() => scheduleAutoPush());
  return () => {
    unsubBackends();
    unsubSessions();
    if (autoTimer) clearTimeout(autoTimer);
  };
}
