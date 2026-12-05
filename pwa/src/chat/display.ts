// 聊天页展示用消息模型（含流式占位与错误态）
import type { OpenCodeMessage } from '../api/types';

export interface DisplayMessage {
  /** 本地稳定 id（远程消息用 info.id；乐观/占位消息用本地生成） */
  id: string;
  role: 'user' | 'assistant';
  timestamp: number;
  /** isLoading：占位气泡；error：错误气泡；二者互斥，都空表示正常消息 */
  isLoading?: boolean;
  error?: string;
  /** 流式累积文本（SSE 渐进渲染；与 isLoading/error 互斥使用） */
  streamText?: string;
  /** 流式累积的思考过程（v2 session.reasoning.delta），实时呈现以消除静默等待 */
  streamReasoning?: string;
  /** 模型标识 provider/model（完整消息才有） */
  model?: string;
  /** 正常消息携带原始数据用于渲染 */
  raw?: OpenCodeMessage;
}

/** 从后端消息里取出错误文案（provider/配额/网络等） */
export function messageError(message: OpenCodeMessage): string | undefined {
  const err = message.info.error;
  if (!err) return undefined;
  const data = err.data as { message?: string; statusCode?: number } | undefined;
  return data?.message || err.name || '未知错误';
}

export function toDisplay(message: OpenCodeMessage): DisplayMessage {
  const error = message.info.role === 'assistant' ? messageError(message) : undefined;
  return {
    id: message.info.id,
    role: message.info.role,
    timestamp: message.info.time?.created ?? Date.now(),
    raw: message,
    // 后端把失败写在 info.error 里：必须带出来，否则刷新后错误就"消失"了
    ...(error ? { error } : {}),
  };
}
