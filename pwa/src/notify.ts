// 完成提示音：WebAudio 现场合成两声短音，不依赖任何音频文件
// - 浏览器要求先有用户手势才能出声，这里在首次调用时 resume，失败就静默跳过
// - 1.5s 内只响一次（status/idle 事件可能连着来）

let ctx: AudioContext | null = null;
let lastPlayed = 0;

export function playChime(): void {
  const now = Date.now();
  if (now - lastPlayed < 1500) return;
  lastPlayed = now;
  try {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    ctx ??= new Ctor();
    if (ctx.state === 'suspended') void ctx.resume();
    const t0 = ctx.currentTime;
    // A5 → D6 两声上行，音量压得很低
    [880, 1174.66].forEach((freq, i) => {
      const osc = ctx!.createOscillator();
      const gain = ctx!.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = t0 + i * 0.11;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.09, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.2);
      osc.connect(gain).connect(ctx!.destination);
      osc.start(start);
      osc.stop(start + 0.22);
    });
  } catch {
    /* 音频不可用（未解锁 / 无权限）→ 忽略 */
  }
}
