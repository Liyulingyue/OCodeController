// 传输层：把「后端服务器」地址（即账户服务器，见 stores/auth.ts 的 serverUrl）
// 作为 opencode 流量的出口。两种模式：
//
// ① 别名式（已登录 + 后端有别名 + 已同步到服务端）
//    <后端服务器>/oc/<别名>/...
//    凭据由服务端从 backend_configs 取出并注入；浏览器只带账户令牌（Bearer）。
//    好处：URL 可读（/oc/nuc1）、凭据以服务端为准。
//
// ② 地址式（默认）
//    <后端服务器>/oc/<base64url(真实后端地址)>/...
//    浏览器自带 opencode 凭据（Basic），原样透传；反代只做传输。
//    何时走反代由 proxyMode 决定：
//      auto   仅当页面是 https、而后端是 http（浏览器会按 Mixed Content 直接拦截）时
//      always 所有 opencode 流量都走（后端是 https 但缺 CORS 时也用得上）
//
// 例外：后端地址本身就是反代路径（/oc/<名> 形式，来自上游选择或云端同步）时原样使用。
import type { BackendRef, ProxyMode } from './types';
import { isDesktop } from '../stores/settings';

export type { ProxyMode };

let proxyRoot = '';
let proxyMode: ProxyMode = 'auto';
let accountToken = '';
let proxyToken = '';

/** 由 main.tsx 在启动与 store 变更时注入（值 = 后端服务器地址） */
export function setProxyRoot(url: string): void {
  proxyRoot = (url || '').trim().replace(/\/+$/, '');
}

export function setProxyMode(mode: ProxyMode): void {
  proxyMode = mode;
}

/** 账户令牌（别名式用：Authorization: Bearer …） */
export function setAccountToken(token: string): void {
  accountToken = (token || '').trim();
}

/** 反代访问密钥（可选）：X-Proxy-Token 头 */
export function setProxyToken(token: string): void {
  proxyToken = (token || '').trim();
}

export function currentProxyRoot(): string {
  return proxyRoot;
}

/** dev 调试：查看传输层当前状态 */
if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__ocTransport = () => ({
    proxyRoot,
    proxyMode,
    hasAccountToken: Boolean(accountToken),
    proxyToken,
  });
}

/** UTF-8 安全的 base64 */
export function toBase64Utf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin);
}

/** UTF-8 安全的 base64url（无填充） */
export function toBase64Url(input: string): string {
  return toBase64Utf8(input).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 是否走别名式（需要：已登录 + 有别名 + 有反代地址） */
export function usesAliasMode(backend: BackendRef): boolean {
  return Boolean(backend.viaAlias && backend.alias && accountToken && proxyRoot);
}

/** 真实后端地址 → 实际请求地址（地址式） */
export function transportUrl(rawUrl: string): string {
  const raw = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!raw || !proxyRoot) return raw;
  try {
    const target = new URL(raw);
    // 已经是反代路径 → 原样使用（避免二次包装）
    if (target.pathname.startsWith('/oc/')) return raw;
    // 桌面壳（exe）：必须经本机 Rust 转发——直连内网 opencode 会被 CORS 拦
    // （opencode 默认只放行 localhost/127.0.0.1），而本机 Rust 是同源且不受限
    if (isDesktop()) return `${proxyRoot}/oc/${toBase64Url(raw)}`;
    // 与后端服务器同源 → 本来就同源可达，不必再包
    if (target.origin === new URL(proxyRoot).origin) return raw;
    // off：永不走反代
    if (proxyMode === 'off') return raw;
    // auto：只有 https 页面调 http 后端才会被混合内容拦截，其余直连即可
    if (proxyMode === 'auto' && !(window.location.protocol === 'https:' && target.protocol === 'http:')) {
      return raw;
    }
  } catch {
    return raw;
  }
  return `${proxyRoot}/oc/${toBase64Url(raw)}`;
}

/** 后端 → 实际请求基址（别名式优先，其次地址式） */
export function backendUrl(backend: BackendRef): string {
  if (usesAliasMode(backend)) {
    return `${proxyRoot}/oc/${encodeURIComponent(backend.alias as string)}`;
  }
  return transportUrl(backend.url);
}

/** 强制走反代的基址（无反代地址时返回 null） */
export function proxyBaseFor(backend: BackendRef): string | null {
  if (!proxyRoot) return null;
  if (usesAliasMode(backend)) return `${proxyRoot}/oc/${encodeURIComponent(backend.alias as string)}`;
  const raw = (backend.url || '').trim().replace(/\/+$/, '');
  if (!raw) return null;
  try {
    if (new URL(raw).pathname.startsWith('/oc/')) return null; // 已经是反代路径
  } catch {
    return null;
  }
  return `${proxyRoot}/oc/${toBase64Url(raw)}`;
}

/**
 * 请求后端：**先直连，失败（多为 CORS 预检被拒）自动改走反代重试一次**。
 * 直连快（少一跳），但跨源且后端不放行我们的来源时会失败；反代会回显来源，必成。
 * 仅在 auto 模式下回退：always 已经走反代，off 明确禁用反代。
 */
export async function backendFetch(
  backend: BackendRef,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = {
    ...transportHeaders(backend, Boolean(init.body)),
    ...((init.headers as Record<string, string>) ?? {}),
  };
  const direct = backendUrl(backend) + path;
  try {
    return await fetch(direct, { ...init, headers });
  } catch (e) {
    if (proxyMode !== 'auto') throw e;
    const viaProxy = proxyBaseFor(backend);
    if (!viaProxy || viaProxy + path === direct) throw e;
    try {
      return await fetch(viaProxy + path, { ...init, headers });
    } catch (e2) {
      // 反代也失败：抛出原始错误（更贴近真实原因），并附上反代的错误
      throw new Error(`${describeError(e)}；经服务器转发也失败：${describeError(e2)}`);
    }
  }
}

function describeError(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

/** 请求头（模式感知）：
 *  - 别名式：账户令牌（Bearer），不带上游凭据
 *  - 地址式：opencode 凭据（Basic）
 *  - 可选：反代访问密钥（X-Proxy-Token）
 */
export function transportHeaders(
  backend: BackendRef,
  hasBody = false,
): Record<string, string> {
  const headers: Record<string, string> = {};
  // 仅在有请求体时携带 Content-Type：GET 保持"简单请求"，避免无谓的 CORS 预检
  if (hasBody) headers['Content-Type'] = 'application/json';
  if (usesAliasMode(backend)) {
    headers['Authorization'] = 'Bearer ' + accountToken;
  } else if (backend.authToken) {
    const username = backend.username || 'opencode';
    headers['Authorization'] = 'Basic ' + toBase64Utf8(`${username}:${backend.authToken}`);
  }
  if (proxyToken) headers['X-Proxy-Token'] = proxyToken;
  return headers;
}
