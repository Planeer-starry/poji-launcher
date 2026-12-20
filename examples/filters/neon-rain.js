// Poji filter example · JS filter (upload this file in 滤镜 → 上传自定义滤镜)
// A .js filter file is a function body that must return a filter definition.
return {
  id: 'neon-rain',
  name: '霓虹雨',
  tag: '现代',
  description: '青紫雨丝 + 轻微色散',
  author: 'Poji examples',
  version: '1.0.0',
  filter: (i) => `contrast(${(1 + 0.1 * i).toFixed(3)}) saturate(${(1 + 0.2 * i).toFixed(3)})`,
  css: `
    .stage.pf-neon-rain .neon-rain-canvas {
      position: absolute; inset: 0; width: 100%; height: 100%;
      opacity: calc(var(--pf-i, .8) * .85);
      mix-blend-mode: screen;
    }
    .stage.pf-neon-rain .fx-vignette { opacity: calc(var(--pf-i, .8) * .55); }
  `,
  mount(ctx) {
    const canvas = ctx.createElement('canvas', 'neon-rain-canvas');
    const g = canvas.getContext('2d');
    const resize = () => {
      canvas.width = Math.max(2, ctx.stage.clientWidth);
      canvas.height = Math.max(2, ctx.stage.clientHeight);
    };
    resize();
    let intensity = ctx.intensity;
    ctx.onIntensity((value) => { intensity = value; });
    const drops = Array.from({ length: 64 }, () => ({
      x: Math.random(), y: Math.random(), len: 0.06 + Math.random() * 0.14,
      speed: 0.006 + Math.random() * 0.014, hue: Math.random() < 0.5 ? 185 : 295,
      width: 1 + Math.random() * 1.6, alpha: 0.24 + Math.random() * 0.5,
    }));
    let raf = 0;
    let last = performance.now();
    const draw = (now) => {
      const dt = Math.min(48, now - last) / 16.67;
      last = now;
      const w = canvas.width;
      const h = canvas.height;
      g.clearRect(0, 0, w, h);
      for (const drop of drops) {
        drop.y += drop.speed * dt;
        if (drop.y > 1.12) { drop.y = -0.12; drop.x = Math.random(); }
        const x = drop.x * w;
        const y = drop.y * h;
        const len = drop.len * h;
        const grad = g.createLinearGradient(x, y, x - len * 0.16, y + len);
        grad.addColorStop(0, `hsla(${drop.hue}, 100%, 72%, 0)`);
        grad.addColorStop(0.35, `hsla(${drop.hue}, 100%, 70%, ${drop.alpha * intensity})`);
        grad.addColorStop(1, `hsla(${drop.hue}, 100%, 62%, 0)`);
        g.strokeStyle = grad;
        g.lineWidth = drop.width;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x - len * 0.16, y + len);
        g.stroke();
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  },
};
