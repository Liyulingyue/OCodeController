// 云同步载荷构造（后端配置 + 会话），供「我的」页推送与后端表单别名注册共用
import type { Backend } from '../stores/backends';
import type { SessionMeta } from '../stores/sessions';
import type { SyncPayload } from './types';

export function buildSyncPayload(
  backends: Backend[],
  sessions: SessionMeta[],
): SyncPayload {
  return {
    backends: backends.map((b) => ({
      id: b.id,
      backend_url: b.url,
      username: b.username || null,
      auth_token: b.authToken || null,
      remark: b.notes || null,
      alias: b.alias || null,
    })),
    sessions: sessions.map((s) => {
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
    }),
  };
}
