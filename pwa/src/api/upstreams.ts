// 反代上游发现：ocode-server 暴露 GET /__upstreams 列出可用 opencode 上游。
// PWA 用它把"选择上游"变成一次点击，而不是让用户手敲 /oc/<name> 这样的魔法路径。

export interface Upstream {
  name: string;
  url: string;
  /** 相对于服务根的路径，如 /oc/nuc1；默认上游为空串 */
  path: string;
}

const PROBE_TIMEOUT_MS = 3000;

export async function fetchUpstreams(baseUrl: string): Promise<Upstream[]> {
  if (!baseUrl) return [];
  try {
    const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/__upstreams`, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as Upstream[];
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

/** 探测多个来源并合并去重；保留每个上游的来源地址（清单只能用在提供它的那台服务上） */
export async function discoverUpstreams(
  sources: string[],
): Promise<Array<{ upstream: Upstream; base: string }>> {
  const results = await Promise.all(
    sources.filter(Boolean).map(async (base) => ({
      base: base.replace(/\/+$/, ''),
      list: await fetchUpstreams(base),
    })),
  );
  const seen = new Set<string>();
  const merged: Array<{ upstream: Upstream; base: string }> = [];
  for (const { base, list } of results) {
    for (const u of list) {
      if (seen.has(u.name)) continue;
      seen.add(u.name);
      merged.push({ upstream: u, base });
    }
  }
  return merged;
}
