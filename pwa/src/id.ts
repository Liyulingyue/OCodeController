// 唯一 id 生成
//
// 注意：`crypto.randomUUID()` 只在**安全上下文**（https 或 localhost）可用。
// 通过局域网 http 访问（例如 http://192.168.2.147:16082）时它是 undefined，
// 直接调用会抛错并让「发送消息」静默失败。
// `crypto.getRandomValues()` 在任何上下文都可用，用它做降级实现。

export function newId(): string {
  const c: Crypto | undefined = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();

  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  // v4：版本位与变体位
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
