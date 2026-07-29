/**
 * Play a short ringing sound loop using WebAudio (no external files needed).
 * Returns a `stop()` function.
 */
export function playRingtone() {
  let ctx;
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
  } catch {
    return () => {};
  }
  let isStopped = false;
  const oscillators = [];

  const beep = () => {
    if (isStopped) return;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.35, ctx.currentTime + 0.05);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.7);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.75);
    oscillators.push(o);
  };

  beep();
  const interval = setInterval(beep, 1500);

  return () => {
    isStopped = true;
    clearInterval(interval);
    oscillators.forEach((o) => { try { o.stop(); } catch {} });
    try { ctx.close(); } catch {}
  };
}
