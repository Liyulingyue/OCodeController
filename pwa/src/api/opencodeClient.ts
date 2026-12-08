// OpenCode 客户端门面：按后端运行时探测协议（v1/v2），委托给对应适配器。
// 页面只依赖本模块；契约见 pwa/docs/opencode-api.md。

import type {
  BackendRef, OpenCodeMessage, OpenCodeProviderModel, OpenCodeSession,
} from './types';
import type {
  HealthResult, MessagePage, PermissionRequest,
} from './protocol';
import { cachedProtocol, detectProtocol } from './protocol';
import { clientV1 } from './clientV1';
import { clientV2 } from './clientV2';

export { toBase64Utf8, OpenCodeApiError } from './util';
export { buildAfterCursor } from './clientV1';
export type { HealthResult, ProtocolVersion, PermissionRequest } from './protocol';

async function client(backend: BackendRef) {
  const protocol = await detectProtocol(backend);
  return protocol === 'v2' ? clientV2 : clientV1;
}

export const opencodeApi = {
  /** 连通测试并返回探测到的协议（用于后端表单展示） */
  async health(backend: BackendRef): Promise<HealthResult> {
    const c = await client(backend);
    return c.health(backend);
  },

  /** 列出远程会话；传 parentID 则只返回该会话的子会话（agent 派生的子代理） */
  listSessions(
    backend: BackendRef,
    opts?: { parentID?: string; limit?: number },
  ): Promise<OpenCodeSession[]> {
    return client(backend).then((c) => c.listSessions(backend, opts));
  },

  listModels(backend: BackendRef, directory: string): Promise<OpenCodeProviderModel[]> {
    return client(backend).then((c) => c.listModels(backend, directory));
  },

  createSession(backend: BackendRef, directory: string, title?: string, model?: string): Promise<{ id: string }> {
    return client(backend).then((c) => c.createSession(backend, directory, title, model));
  },

  /** v2：把应用层保存的 preferredModel 同步到会话；v1：空操作 */
  syncSessionModel(backend: BackendRef, sessionId: string, model?: string): Promise<void> {
    return client(backend).then((c) => c.syncSessionModel(backend, sessionId, model));
  },

  deleteSession(backend: BackendRef, directory: string, sessionId: string): Promise<void> {
    return client(backend).then((c) => c.deleteSession(backend, directory, sessionId));
  },

  getMessages(
    backend: BackendRef,
    directory: string,
    sessionId: string,
    opts: { limit?: number; order?: string; cursor?: string } = {},
  ): Promise<MessagePage> {
    return client(backend).then((c) => c.getMessages(backend, directory, sessionId, opts));
  },

  /** 发送并等待本轮生成结束，返回服务端新建的消息（已归一化，需按 id 去重后合并） */
  sendPrompt(
    backend: BackendRef,
    directory: string,
    sessionId: string,
    text: string,
    model: string | undefined,
    knownIds: Set<string>,
    signal?: AbortSignal,
  ): Promise<OpenCodeMessage[]> {
    return client(backend).then((c) => c.sendPrompt(backend, directory, sessionId, text, model, knownIds, signal));
  },

  abort(backend: BackendRef, directory: string, sessionId: string): Promise<void> {
    return client(backend).then((c) => c.abort(backend, directory, sessionId));
  },

  /** 会话忙时排队发送（服务端 inbox）；v1 会抛错，调用方需兜底 */
  enqueuePrompt(
    backend: BackendRef,
    directory: string,
    sessionId: string,
    text: string,
  ): Promise<{ id: string }> {
    return client(backend).then((c) => c.enqueuePrompt(backend, directory, sessionId, text));
  },

  cancelQueued(backend: BackendRef, directory: string, sessionId: string, inboxId: string): Promise<void> {
    return client(backend).then((c) => c.cancelQueued(backend, directory, sessionId, inboxId));
  },

  listInbox(
    backend: BackendRef,
    directory: string,
    sessionId: string,
  ): Promise<Array<{ id: string; text: string }>> {
    return client(backend).then((c) => c.listInbox(backend, directory, sessionId));
  },

  listPendingPermissions(backend: BackendRef, directory: string, sessionId: string): Promise<PermissionRequest[]> {
    return client(backend).then((c) => c.listPendingPermissions(backend, directory, sessionId));
  },

  replyPermission(
    backend: BackendRef,
    directory: string,
    sessionId: string,
    requestId: string,
    decision: 'once' | 'always' | 'reject',
  ): Promise<void> {
    return client(backend).then((c) => c.replyPermission(backend, directory, sessionId, requestId, decision));
  },

  findDirectories(backend: BackendRef, directory: string, query: string): Promise<string[]> {
    return client(backend).then((c) => c.findDirectories(backend, directory, query));
  },

  listDir(backend: BackendRef, directory: string, path: string): Promise<string[]> {
    return client(backend).then((c) => c.listDir(backend, directory, path));
  },
};

// 供 ChatPage 加载历史时构造 v1 after-cursor（v2 用服务端 cursor，不需要）
export { cachedProtocol as peekProtocol };
