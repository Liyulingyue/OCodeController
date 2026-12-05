// 桌面版：把 localStorage 的 ocode-* 镜像到 exe 同级的 data/pwa-state.json
//
// 为什么需要：浏览器存储按 origin（含端口）隔离。桌面版端口一变，origin 就变，
// 后端/会话/设置看起来就"全丢了"。服务端保存一份权威副本后，换端口只是换个 origin，
// 启动时由注入脚本把副本灌回 localStorage，端口就不再是数据的一部分。
//
// 数据流：
//   启动：GET /__state → localStorage（同步 XHR，早于 app 代码，见 lib.rs 的 bootstrap_script）
//   运行：拦截 localStorage.setItem/removeItem → 防抖 PUT /__state
//   首次：本地已有、服务端没有的键全量上行（迁移老数据）
import { isDesktop } from './stores/settings';

const PREFIX = 'ocode-';

export function installDesktopStateSync(): void {
  if (!isDesktop()) return;

  const pending = new Map<string, string | null>();
  let timer: number | undefined;

  async function flush(): Promise<void> {
    if (pending.size === 0) return;
    const batch = [...pending.entries()];
    pending.clear();
    for (const [key, value] of batch) {
      try {
        await fetch('/__state', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key, value }),
        });
      } catch {
        /* 网络抖动：下次写入会重试 */
      }
    }
  }

  function schedule(delay: number) {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void flush(), delay);
  }

  const rawSet = Storage.prototype.setItem;
  const rawRemove = Storage.prototype.removeItem;

  Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
    rawSet.call(this, key, value);
    if (this === localStorage && key.startsWith(PREFIX)) {
      pending.set(key, String(value));
      schedule(250);
    }
  };
  Storage.prototype.removeItem = function (this: Storage, key: string) {
    rawRemove.call(this, key);
    if (this === localStorage && key.startsWith(PREFIX)) {
      pending.set(key, null);
      schedule(250);
    }
  };

  // 首次迁移：把本地已有的键全量上行（服务端按键合并，不会覆盖已有差异）
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith(PREFIX)) pending.set(key, localStorage.getItem(key));
  }
  schedule(0);

  // 关页/切后台前把尾巴刷出去
  const flushNow = () => void flush();
  window.addEventListener('pagehide', flushNow);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushNow();
  });
}
