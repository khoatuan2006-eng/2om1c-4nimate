// Cost meter shared by every direction: CPU (user+system), wall time, peak RSS sampled every 50 ms, plus the capture
// counters of the owner. Images are counted by shared/capture.mjs.
import { captureStats } from './capture.mjs';

export function startMeter(owner) {
  const cpu0 = process.cpuUsage(), t0 = performance.now(), cap0 = { ...(captureStats[owner] ?? { newImages: 0, cacheHits: 0, ms: 0 }) };
  let peak = process.memoryUsage().rss;
  const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 50);
  timer.unref?.();
  return {
    stop() {
      clearInterval(timer);
      peak = Math.max(peak, process.memoryUsage().rss);
      const cpu = process.cpuUsage(cpu0), cap = captureStats[owner] ?? { newImages: 0, cacheHits: 0, ms: 0 };
      return {
        wallMs: Math.round(performance.now() - t0), cpuMs: Math.round((cpu.user + cpu.system) / 1000), peakRssMB: Math.round(peak / 1e6),
        newImages: cap.newImages - cap0.newImages, cacheHits: cap.cacheHits - cap0.cacheHits, captureMs: cap.ms - cap0.ms,
        note: 'cpuMs là CPU của tiến trình Node; Chromium của Remotion chạy tiến trình riêng, thời gian của nó nằm trong wallMs và captureMs',
      };
    },
  };
}
