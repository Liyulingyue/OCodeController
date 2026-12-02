// OpenCode 后端与账户服务器的类型定义
// 契约依据：pwa/docs/opencode-api.md

/** 反代模式：off=永不走反代；auto=仅 https 页面访问 http 后端时走；always=所有流量都走 */
export type ProxyMode = 'off' | 'auto' | 'always';

export interface BackendRef {
  url: string;
  username?: string;
  authToken?: string;
  /** 别名：已登录且已同步到服务端时，可走 /oc/<alias>（凭据由服务端注入） */
  alias?: string;
  /** 是否启用别名式访问 */
  viaAlias?: boolean;
  /** 是否参与云同步 */
  syncEnabled?: boolean;
}

export interface OpenCodeSession {
  id: string;
  slug?: string;
  projectID?: string;
  directory: string;
  parentID?: string;
  title: string;
  version?: string;
  /** v2：执行该会话的 agent（如 explore / build） */
  agent?: string;
  /** v2：本轮执行结果：succeeded / failed / interrupted */
  outcome?: string;
  time: { created: number; updated: number };
}

export type MessagePartType =
  | 'text' | 'tool' | 'file' | 'reasoning' | 'agent'
  | 'step-start' | 'step-finish' | 'snapshot' | 'patch'
  | 'retry' | 'compaction' | 'subtask';

export interface ToolPartState {
  status?: 'pending' | 'running' | 'completed' | 'error';
  title?: string;
  output?: string;
  error?: string;
}

export interface OpenCodeMessagePart {
  id: string;
  sessionID?: string;
  messageID?: string;
  type: MessagePartType;
  text?: string;
  tool?: string;
  callID?: string;
  state?: ToolPartState;
  metadata?: Record<string, unknown>;
  time?: { start: number; end?: number };
}

export interface OpenCodeMessage {
  info: {
    id: string;
    sessionID: string;
    role: 'user' | 'assistant';
    agent?: string;
    providerID?: string;
    modelID?: string;
    time: { created: number; completed?: number };
    error?: { name: string; data?: Record<string, unknown> };
  };
  parts: OpenCodeMessagePart[];
}

export interface ModelRef {
  providerID: string;
  modelID: string;
}

export interface OpenCodeProviderModel {
  id: string;
  modelID?: string;
  name: string;
  family?: string;
  status?: string;
  providerID?: string;
  providerName?: string;
}

export interface OpenCodeProvidersResponse {
  all: Array<{ id: string; name: string; models: Record<string, OpenCodeProviderModel> }>;
  default?: Record<string, string>;
  connected?: string[];
}

export interface MessagePage {
  messages: OpenCodeMessage[];
  cursor: { previous?: string; next?: string };
}

// ---- SSE 事件 ----

export interface SseEvent {
  type: string;
  properties: Record<string, unknown>;
  directory?: string;
}

export interface PermissionUpdatedProps {
  id: string;
  type: string;
  pattern?: string | string[];
  sessionID: string;
  messageID: string;
  title: string;
}

// ---- 账户服务器 ----

export interface AccountUser {
  id: string;
  username: string;
  plan: string;
}

export interface SyncBackendPayload {
  id: string;
  backend_url: string;
  username: string | null;
  auth_token: string | null;
  remark: string | null;
  /** 别名（用户内唯一）：服务端用它做 /oc/<alias> 转发；老服务端忽略此字段 */
  alias?: string | null;
}

export interface SyncSessionPayload {
  id: string;
  title: string | null;
  backend_url: string | null;
  backend_id: string | null;
  directory: string | null;
  remote_session_id: string | null;
  preferred_model: string | null;
  last_access: string | null;
}

export interface SyncMessagePayload {
  session_id: string;
  messages: unknown[];
}

export interface SyncPayload {
  backends: SyncBackendPayload[];
  sessions: SyncSessionPayload[];
  /** 消息内容（可选；服务端未启用/老服务端会缺省） */
  messages?: SyncMessagePayload[];
}
