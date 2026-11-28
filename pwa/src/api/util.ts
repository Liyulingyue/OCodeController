// API 层共享工具：UTF-8 安全的 base64、鉴权头、错误类型
import type { BackendRef } from './types';

export class OpenCodeApiError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

export function toBase64Utf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin);
}

export function authHeaders(backend: BackendRef, hasBody = false): Record<string, string> {
  const headers: Record<string, string> = {};
  // 仅在有请求体时携带 Content-Type：GET 保持"简单请求"，避免无谓的 CORS 预检
  if (hasBody) headers['Content-Type'] = 'application/json';
  if (backend.authToken) {
    const username = backend.username || 'opencode';
    headers['Authorization'] = 'Basic ' + toBase64Utf8(`${username}:${backend.authToken}`);
  }
  return headers;
}

export function baseUrl(url: string): string {
  return url.replace(/\/+$/, '');
}

/** 把 "provider/model" 字符串拆开；不符合格式返回 undefined */
export function parseModelRef(model?: string): { providerID: string; modelID: string } | undefined {
  if (model && model.includes('/')) {
    const [providerID, modelID] = model.split('/');
    return { providerID, modelID };
  }
  return undefined;
}
