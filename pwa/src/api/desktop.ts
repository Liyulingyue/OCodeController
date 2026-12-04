// 桌面壳（exe）信息与配置
//
// 桌面模式下，窗口加载的就是本机服务（http://127.0.0.1:<port>），因此：
//   - 引导脚本注入 window.__OC_DESKTOP_INFO__（**不含密钥**）
//   - 密钥只能通过「仅回环可访问」的 GET /__desktop 取得
//     → 桌面自己的窗口看得到，局域网其他设备拿不到（密钥即邀请码）
export interface DesktopInfo {
  /** loopback = 仅本机可达；lan = 局域网可达 */
  bind: 'loopback' | 'lan';
  /** 实际监听端口 */
  port: number;
  /** 配置里的端口（0 = 随机） */
  configuredPort: number;
  allowRegister: boolean;
  localUrl: string;
  lanUrls: string[];
}

export interface DesktopSecret extends DesktopInfo {
  proxyToken: string;
}

/** 引导脚本注入的桌面信息（非桌面模式返回 null） */
export function desktopInfo(): DesktopInfo | null {
  if (typeof window === 'undefined') return null;
  const info = (window as unknown as { __OC_DESKTOP_INFO__?: DesktopInfo }).__OC_DESKTOP_INFO__;
  return info ?? null;
}

/**
 * 取桌面配置（含反代密钥）。
 * 非本机（局域网其它设备打开页面时）服务端会回 403 → 返回 null。
 */
export async function fetchDesktopSecret(): Promise<DesktopSecret | null> {
  try {
    const res = await fetch('/__desktop');
    if (!res.ok) return null;
    return (await res.json()) as DesktopSecret;
  } catch {
    return null;
  }
}

/** 修改桌面配置：绑定方式 / 端口 / 是否允许注册 / 重新生成密钥 */
export async function updateDesktopConfig(patch: {
  bind?: 'loopback' | 'lan';
  port?: number;
  allowRegister?: boolean;
  regenerateToken?: boolean;
}): Promise<DesktopSecret> {
  const res = await fetch('/__desktop', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(body?.detail || `请求失败 (HTTP ${res.status})`);
  }
  return (await res.json()) as DesktopSecret;
}
