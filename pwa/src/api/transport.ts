// 反代传输层：把「后端服务器」地址（即账户服务器，见 stores/auth.ts 的 serverUrl）
// 作为 opencode 流量的可选出口：
//   <后端服务器>/oc/<base64url(真实后端地址)>/...
// 服务器只做传输（解决 https 页面 ↔ http opencode 的混合内容、以及跨域 CORS），
// 凭据仍由浏览器以 Authorization: Basic 携带、原样透传（服务端不需要登录、不查表）。
//
// 何时走反代由 proxyMode 决定：
//   auto   仅当页面是 https、而后端是 http（浏览器会按 Mixed Content 直接拦截）时
//   always 所有 opencode 流量都走（后端是 https 但缺 CORS 时也用得上）
//
// 例外：后端地址本身就是反代路径（/oc/<名> 形式，来自上游选择或云端同步）时原样使用。

export type ProxyMode = 'auto' | 'always';

let proxyRoot = '';
let proxyMode: ProxyMode = 'auto';

/** 由 main.tsx 在启动与 store 变更时注入（值 = 后端服务器地址） */
export function setProxyRoot(url: string): void {
  proxyRoot = (url || '').trim().replace(/\/+$/, '');
}

export function setProxyMode(mode: ProxyMode): void {
  proxyMode = mode;
}

export function currentProxyRoot(): string {
  return proxyRoot;
}

/** UTF-8 安全的 base64url（无填充） */
export function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 真实后端地址 → 实际请求地址 */
export function transportUrl(rawUrl: string): string {
  const raw = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!raw || !proxyRoot) return raw;
  try {
    const target = new URL(raw);
    // 已经是反代路径 → 原样使用（避免二次包装）
    if (target.pathname.startsWith('/oc/')) return raw;
    // 与后端服务器同源 → 本来就同源可达，不必再包
    if (target.origin === new URL(proxyRoot).origin) return raw;
    // auto：只有 https 页面调 http 后端才会被混合内容拦截，其余直连即可
    if (proxyMode === 'auto' && !(window.location.protocol === 'https:' && target.protocol === 'http:')) {
      return raw;
    }
  } catch {
    return raw;
  }
  return `${proxyRoot}/oc/${toBase64Url(raw)}`;
}
