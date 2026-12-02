// API 层共享工具：UTF-8 安全的 base64、鉴权头、错误类型
import type { BackendRef } from './types';
import { backendFetch, backendUrl, toBase64Utf8, transportHeaders } from './transport';

export { toBase64Utf8, backendFetch };

export class OpenCodeApiError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

/**
 * 请求头（模式感知）：
 *  - 别名式（已登录 + 有别名）：账户令牌 Bearer，凭据由服务端注入
 *  - 地址式：opencode 凭据 Basic
 *  - 可选：反代访问密钥 X-Proxy-Token
 */
export function authHeaders(backend: BackendRef, hasBody = false): Record<string, string> {
  return transportHeaders(backend, hasBody);
}

/** 去尾斜杠 */
export function baseUrl(url: string): string {
  return url.replace(/\/+$/, '');
}

/**
 * 后端 → 实际请求基址。
 * 所有 opencode 调用都经过这里，因此页面/适配层无需感知反代与别名。
 */
export { backendUrl };

/** 把 "provider/model" 字符串拆开；不符合格式返回 undefined */
export function parseModelRef(model?: string): { providerID: string; modelID: string } | undefined {
  if (model && model.includes('/')) {
    const [providerID, modelID] = model.split('/');
    return { providerID, modelID };
  }
  return undefined;
}
