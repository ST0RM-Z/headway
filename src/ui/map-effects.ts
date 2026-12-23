import type { Sky } from './weather.ts';

type P = { x: number; y: number; v: number; l: number; a: number };

/**
 * Draws the weather over a map: rain, thunderstorm flashes, snow, drifting fog and cloud shadow, a faint sun
 * glow by day and stars on a clear night. It never blocks touches. Returns a function that stops it.
 * With "reduce motion" on, it paints one still frame (a tint) and nothing moves.
 */
export function startEffects(host: HTMLElement, sky: Sky, night: boolean): () => void {
  const canvas = document.createElement('canvas');
  canvas.className = 'wx';
  canvas.setAttribute('aria-hidden', 'true');
  host.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) { canvas.remove(); return () => undefined; }
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let w = 0, h = 0, dpr = 1;
  const size = (): void => {
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    w = host.clientWidth; h = host.clientHeight;
    canvas.width = Math.max(1, Math.round(w * dpr)); canvas.height = Math.max(1, Math.round(h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  size();
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(size) : null;
  ro?.observe(host);

  const rnd = (a: number, b: number): number => a + Math.random() * (b - a);
  const count = sky === 'storm' ? 150 : sky === 'rain' ? 100 : sky === 'drizzle' ? 45 : sky === 'snow' ? 70 : 0;
  const drops: P[] = Array.from({ length: count }, () => ({ x: rnd(0, 1), y: rnd(0, 1), v: rnd(0.55, 1), l: rnd(0.6, 1), a: rnd(0.4, 1) }));
  const blobs = Array.from({ length: sky === 'fog' ? 6 : sky === 'cloudy' ? 4 : 0 }, () => ({ x: rnd(-0.2, 1.2), y: rnd(0.05, 0.95), r: rnd(0.35, 0.7), v: rnd(0.004, 0.012) * (Math.random() < 0.5 ? -1 : 1) }));
  const stars = Array.from({ length: sky === 'clear' && night ? 28 : 0 }, () => ({ x: rnd(0, 1), y: rnd(0, 0.5), p: rnd(0, 6.28), s: rnd(0.8, 1.8) }));
  let flash = 0, nextFlash = performance.now() + rnd(3000, 7000);

  const draw = (t: number): void => {
    ctx.clearRect(0, 0, w, h);
    if (sky === 'rain' || sky === 'storm' || sky === 'drizzle') { ctx.fillStyle = night ? 'rgba(5,10,25,.22)' : 'rgba(30,45,65,.14)'; ctx.fillRect(0, 0, w, h); }
    if (sky === 'cloudy') { ctx.fillStyle = night ? 'rgba(5,10,25,.12)' : 'rgba(60,70,80,.08)'; ctx.fillRect(0, 0, w, h); }
    for (const b of blobs) {
      const x = ((b.x + t * b.v * 0.001 + 2) % 1.6 - 0.3) * w, y = b.y * h, r = b.r * Math.max(w, h) * 0.6;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      const c = sky === 'fog' ? (night ? '170,180,195' : '235,240,240') : (night ? '10,15,30' : '70,80,90');
      g.addColorStop(0, `rgba(${c},${sky === 'fog' ? 0.5 : 0.16})`); g.addColorStop(1, `rgba(${c},0)`);
      ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    if (sky === 'clear' && !night) {
      const g = ctx.createRadialGradient(w * 0.9, 0, 0, w * 0.9, 0, w * 0.8);
      const pulse = 0.2 + 0.04 * Math.sin(t / 2500);
      g.addColorStop(0, `rgba(255,214,102,${pulse})`); g.addColorStop(1, 'rgba(255,214,102,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    }
    for (const s of stars) {
      ctx.globalAlpha = 0.35 + 0.6 * Math.abs(Math.sin(t / 900 + s.p));
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(s.x * w, s.y * h, s.s, 0, 6.283); ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (sky === 'snow') {
      ctx.fillStyle = 'rgba(255,255,255,.9)';
      for (const d of drops) { ctx.beginPath(); ctx.arc(d.x * w + Math.sin(t / 700 + d.a * 9) * 8, d.y * h, 1.4 + d.l * 1.6, 0, 6.283); ctx.fill(); }
    } else if (count > 0) {
      ctx.strokeStyle = night ? 'rgba(190,205,235,.55)' : 'rgba(70,95,140,.55)';
      ctx.lineWidth = sky === 'drizzle' ? 0.8 : 1.3;
      ctx.beginPath();
      const len = sky === 'drizzle' ? 8 : 16;
      for (const d of drops) { const x = d.x * w, y = d.y * h, l = len * d.l; ctx.moveTo(x, y); ctx.lineTo(x - l * 0.28, y + l); }
      ctx.stroke();
    }
    if (sky === 'storm' && flash > 0) { ctx.fillStyle = `rgba(255,255,255,${Math.min(0.4, flash)})`; ctx.fillRect(0, 0, w, h); }
  };

  let raf = 0, last = 0;
  const frame = (t: number): void => {
    raf = requestAnimationFrame(frame);
    if (document.hidden || t - last < 33) return; // about 30 frames a second
    const dt = Math.min(0.1, (t - last) / 1000); last = t;
    const fall = sky === 'snow' ? 0.12 : sky === 'drizzle' ? 0.9 : 1.7;
    for (const d of drops) {
      d.y += d.v * fall * dt;
      if (sky !== 'snow') d.x -= d.v * 0.25 * fall * dt;
      if (d.y > 1.05) { d.y = -0.05; d.x = rnd(0, 1.2); }
      if (d.x < -0.1) d.x = 1.1;
    }
    if (sky === 'storm') {
      flash = Math.max(0, flash - dt * 2.2);
      if (t > nextFlash) { flash = rnd(0.3, 0.6); nextFlash = t + rnd(4000, 9000); }
    }
    draw(t);
  };
  if (reduce) draw(0);
  else raf = requestAnimationFrame(frame);
  return () => { cancelAnimationFrame(raf); ro?.disconnect(); canvas.remove(); };
}
