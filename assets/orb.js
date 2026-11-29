// Orbe vocale : nuage de points 3D déformé par le spectre audio en direct.
export function createOrb(canvas) {
  const g = canvas.getContext("2d");
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const N = 1500, GOLD = Math.PI * (3 - Math.sqrt(5));
  const pts = Array.from({ length: N }, (_, i) => {
    const y = 1 - (i / (N - 1)) * 2, r = Math.sqrt(1 - y * y), a = i * GOLD;
    return { x: Math.cos(a) * r, y, z: Math.sin(a) * r, band: Math.floor(Math.abs(y) * 47), seed: (i * 7919) % 628 / 100 };
  });
  const bands = new Float32Array(48);
  let mode = "idle", analyser = null, bins = null, yaw = 0, mix = 0, level = 0, last = 0;

  function resize() {
    const s = Math.round(canvas.clientWidth * Math.min(2, devicePixelRatio || 1));
    if (s && canvas.width !== s) canvas.width = canvas.height = s;
  }

  function frame(ms) {
    requestAnimationFrame(frame);
    const t = ms / 1000, dt = Math.min(0.05, t - last); last = t;
    resize();
    const S = canvas.width, c = S / 2;
    if (analyser) analyser.getByteFrequencyData(bins);
    let sum = 0;
    for (let b = 0; b < 48; b++) {
      let target = 0.05 + (calm ? 0 : 0.05 * Math.sin(t * 1.6 + b * 0.4));
      if (analyser) target = (bins[Math.floor(2 + b * 2.4)] / 255) ** 1.6;
      if (mode === "working") target = 0.25 + 0.25 * Math.sin(t * 9 - b * 0.5);
      bands[b] += (target - bands[b]) * Math.min(1, dt * 14);
      sum += bands[b];
    }
    level += (sum / 48 - level) * Math.min(1, dt * 8);
    mix += ((mode === "working" ? 1 : 0) - mix) * Math.min(1, dt * 3);
    if (!calm) yaw += dt * (0.16 + mix * 2.2 + level * 0.5);

    g.globalCompositeOperation = "source-over";
    g.clearRect(0, 0, S, S);
    const glow = g.createRadialGradient(c, c, 0, c, c, c);
    glow.addColorStop(0, `rgba(255,61,87,${0.1 + level * 0.35})`);
    glow.addColorStop(0.65, "rgba(255,61,87,0.03)");
    glow.addColorStop(1, "rgba(255,61,87,0)");
    g.fillStyle = glow; g.fillRect(0, 0, S, S);

    // anneaux et graduations
    g.strokeStyle = "rgba(255,150,160,.16)"; g.lineWidth = S / 900;
    for (const r of [0.455, 0.49]) { g.beginPath(); g.arc(c, c, S * r, 0, Math.PI * 2); g.stroke(); }
    for (let i = 0; i < 96; i++) {
      const a = (i / 96) * Math.PI * 2 - Math.PI / 2, v = bands[i < 48 ? i : 95 - i];
      g.strokeStyle = v > 0.45 ? "rgba(255,190,70,.95)" : "rgba(255,90,110,.55)";
      g.lineWidth = S / 260;
      g.beginPath();
      g.moveTo(c + Math.cos(a) * S * 0.455, c + Math.sin(a) * S * 0.455);
      g.lineTo(c + Math.cos(a) * S * (0.462 + v * 0.026), c + Math.sin(a) * S * (0.462 + v * 0.026));
      g.stroke();
    }

    g.globalCompositeOperation = "lighter";
    const cy = Math.cos(yaw), sy = Math.sin(yaw), tilt = 0.38, ct = Math.cos(tilt), st = Math.sin(tilt);
    for (const p of pts) {
      const twist = mix * Math.sin(p.y * 5 + t * 4) * 1.4;
      const px = p.x * Math.cos(twist) - p.z * Math.sin(twist);
      const pz = p.x * Math.sin(twist) + p.z * Math.cos(twist);
      const v = bands[p.band];
      const R = S * 0.27 * (1 + v * 0.55 + (calm ? 0 : 0.025 * Math.sin(t * 3 + p.seed)));
      const x1 = px * cy - pz * sy, z1 = px * sy + pz * cy;
      const y2 = p.y * ct - z1 * st, z2 = p.y * st + z1 * ct;
      const k = 3 / (3 - z2);
      const depth = (z2 + 1) / 2;
      const hot = Math.min(1, v * 1.5);
      g.fillStyle = `rgba(255,${Math.round(55 + hot * 150)},${Math.round(80 - hot * 20)},${0.18 + depth * 0.75})`;
      const size = (S / 520) * (0.6 + depth * 1.3 + hot);
      g.fillRect(c + x1 * R * k - size / 2, c + y2 * R * k - size / 2, size, size);
    }
  }
  requestAnimationFrame(frame);

  return {
    set(next, node = null) {
      mode = next; analyser = node;
      if (node) bins = new Uint8Array(node.frequencyBinCount);
    },
  };
}
