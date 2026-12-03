/*
 * ヒーローの背景のシミュレーション。
 * エージェント（点）が分裂して指数関数的に増え、近いものどうしがつながり、つながりの上を「会話」の光が流れる。
 * 上限に達したら少数を残して消え、世代を進めてまた増える。世代が進むほど分裂の間隔が短くなる（加速）。
 * 端末で「動きを減らす」がオンなら、増えきった状態の1枚だけを描く。
 */
(() => {
  const canvas = document.getElementById("sim");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const hud = {
    agents: document.getElementById("hud-agents"),
    links: document.getElementById("hud-links"),
    msgs: document.getElementById("hud-msgs"),
    gen: document.getElementById("hud-gen"),
    rate: document.getElementById("hud-rate"),
  };
  const plot = document.getElementById("hud-plot");
  const pctx = plot ? plot.getContext("2d") : null;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let W = 0, H = 0, DPR = 1, CAP = 200, LINK = 120;
  let agents = [], pulses = [], history = [];
  let gen = 1, t0 = 0, phase = "grow", phaseAt = 0, msgCount = 0;
  const mouse = { x: -1e4, y: -1e4 };

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    const r = canvas.getBoundingClientRect();
    W = r.width; H = r.height;
    canvas.width = W * DPR; canvas.height = H * DPR;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    const area = W * H;
    CAP = Math.round(Math.min(220, Math.max(80, area / 4800)));
    LINK = Math.max(80, Math.min(130, Math.sqrt(area / CAP) * 1.5));
    if (plot) {
      const pr = plot.getBoundingClientRect();
      plot.width = pr.width * DPR; plot.height = pr.height * DPR;
      pctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    }
  }

  // 分裂の間隔（秒）。世代が進むと短くなる
  const period = () => Math.max(0.45, 1.25 * Math.pow(0.88, gen - 1));

  function makeAgent(x, y, vx = 0, vy = 0) {
    return { x, y, vx, vy, born: performance.now(), next: performance.now() + (0.6 + Math.random() * 0.8) * period() * 1000, alpha: 0, dying: false, hue: Math.random() };
  }

  function seed(now) {
    agents = agents.filter(a => !a.dying);
    if (agents.length === 0) {
      for (let i = 0; i < 2; i++) agents.push(makeAgent(W * (0.55 + Math.random() * 0.3), H * (0.3 + Math.random() * 0.4)));
    }
    t0 = now; phase = "grow"; history = [];
  }

  function step(now, dt) {
    // 世代の進み方：増える → 上限で少し保つ → 少数を残して消える
    if (phase === "grow" && agents.length >= CAP) { phase = "hold"; phaseAt = now; }
    if (phase === "hold" && now - phaseAt > 3800) {
      phase = "fade"; phaseAt = now;
      const keep = new Set([agents[(Math.random() * agents.length) | 0], agents[(Math.random() * agents.length) | 0]]);
      agents.forEach(a => { if (!keep.has(a)) a.dying = true; });
      gen++;
    }
    if (phase === "fade" && now - phaseAt > 1400) seed(now);

    // 分裂（指数関数的な増加）
    if (phase === "grow") {
      const born = [];
      for (const a of agents) {
        if (now >= a.next && agents.length + born.length < CAP) {
          const ang = Math.random() * Math.PI * 2, sp = 70 + Math.random() * 60;
          const c = makeAgent(a.x, a.y, Math.cos(ang) * sp, Math.sin(ang) * sp);
          born.push(c);
          pulses.push({ a, b: c, t: 0, speed: 2.4, birth: true });
          a.next = now + (0.7 + Math.random() * 0.6) * period() * 1000;
        }
      }
      agents.push(...born);
    }

    // 近すぎるものどうしは離れる（画面全体に広がる）
    const R = LINK * 0.55, R2 = R * R;
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      for (let j = i + 1; j < agents.length; j++) {
        const b = agents[j];
        const dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy;
        if (d2 < R2 && d2 > 0.01) {
          const d = Math.sqrt(d2), f = (1 - d / R) * 260 * dt / d;
          a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
        }
      }
    }

    // 動き：ゆるやかな揺らぎ、カーソルへの引力、端での跳ね返り
    for (const a of agents) {
      a.vx += (Math.random() - 0.5) * 30 * dt;
      a.vy += (Math.random() - 0.5) * 30 * dt;
      const dx = mouse.x - a.x, dy = mouse.y - a.y, d2 = dx * dx + dy * dy;
      if (d2 < 220 * 220 && d2 > 1) { const f = 90 / Math.sqrt(d2); a.vx += dx * f * dt * 0.02; a.vy += dy * f * dt * 0.02; }
      a.vx *= 0.97; a.vy *= 0.97;
      const sp = Math.hypot(a.vx, a.vy), max = 60 + gen * 5;
      if (sp > max) { a.vx *= max / sp; a.vy *= max / sp; }
      a.x += a.vx * dt; a.y += a.vy * dt;
      if (a.x < 0) { a.x = 0; a.vx = Math.abs(a.vx); }
      if (a.x > W) { a.x = W; a.vx = -Math.abs(a.vx); }
      if (a.y < 0) { a.y = 0; a.vy = Math.abs(a.vy); }
      if (a.y > H) { a.y = H; a.vy = -Math.abs(a.vy); }
      a.alpha += ((a.dying ? 0 : 1) - a.alpha) * Math.min(1, dt * (a.dying ? 3 : 5));
    }
    if (phase === "fade") agents = agents.filter(a => !(a.dying && a.alpha < 0.03));

    // 会話の光：つながりの上を流れる
    pulses.forEach(p => (p.t += dt * p.speed));
    pulses = pulses.filter(p => p.t < 1 && p.a.alpha > 0.05 && p.b.alpha > 0.05);

    if (phase === "grow" || history.length === 0 || now - (history.at(-1)?.at ?? 0) > 120) {
      history.push({ at: now, n: agents.length });
      if (history.length > 400) history.shift();
    }
  }

  function draw(now) {
    ctx.clearRect(0, 0, W, H);
    let links = 0;
    const L2 = LINK * LINK;
    ctx.lineWidth = 1;
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      for (let j = i + 1; j < agents.length; j++) {
        const b = agents[j];
        const dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy;
        if (d2 < L2) {
          links++;
          const k = (1 - d2 / L2) * Math.min(a.alpha, b.alpha);
          ctx.strokeStyle = `rgba(63, 214, 143, ${0.32 * k})`;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
          // ときどき会話を始める
          if (!reduce && Math.random() < 0.0009 * (1 + gen * 0.15) && pulses.length < 160) {
            pulses.push(Math.random() < 0.5 ? { a, b, t: 0, speed: 0.9 + Math.random() } : { a: b, b: a, t: 0, speed: 0.9 + Math.random() });
            msgCount++;
          }
        }
      }
    }
    // 光
    for (const p of pulses) {
      const x = p.a.x + (p.b.x - p.a.x) * p.t, y = p.a.y + (p.b.y - p.a.y) * p.t;
      const r = p.birth ? 3.2 : 2.2;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r * 5);
      g.addColorStop(0, p.birth ? "rgba(220,255,240,0.95)" : "rgba(160,255,210,0.9)");
      g.addColorStop(1, "rgba(63,214,143,0)");
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r * 5, 0, Math.PI * 2); ctx.fill();
    }
    // エージェント
    for (const a of agents) {
      const age = Math.min(1, (now - a.born) / 600);
      const r = 1.6 + age * 1.4;
      ctx.fillStyle = a.hue < 0.18 ? `rgba(94, 211, 201, ${a.alpha})` : `rgba(122, 240, 180, ${a.alpha})`;
      ctx.beginPath(); ctx.arc(a.x, a.y, r, 0, Math.PI * 2); ctx.fill();
      if (age < 1) {
        ctx.strokeStyle = `rgba(160,255,210,${(1 - age) * 0.8 * a.alpha})`;
        ctx.beginPath(); ctx.arc(a.x, a.y, r + (1 - age) * 14, 0, Math.PI * 2); ctx.stroke();
      }
    }
    // 数字
    if (hud.agents) {
      hud.agents.textContent = String(agents.filter(a => !a.dying).length).padStart(3, "0");
      hud.links.textContent = String(links).padStart(4, "0");
      hud.msgs.textContent = msgCount.toLocaleString("en-US");
      hud.gen.textContent = String(gen).padStart(2, "0");
      hud.rate.textContent = (1 / period()).toFixed(2);
    }
    drawPlot();
  }

  // 右下の小さなグラフ：エージェントの数の推移（指数関数の曲線になる）
  function drawPlot() {
    if (!pctx || history.length < 2) return;
    const w = plot.width / DPR, h = plot.height / DPR;
    pctx.clearRect(0, 0, w, h);
    pctx.strokeStyle = "rgba(63,214,143,0.18)"; pctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) { pctx.beginPath(); pctx.moveTo(0, (h * i) / 4); pctx.lineTo(w, (h * i) / 4); pctx.stroke(); }
    const t0h = history[0].at, span = Math.max(1, history.at(-1).at - t0h);
    pctx.beginPath();
    history.forEach((p, i) => {
      const x = ((p.at - t0h) / span) * (w - 4) + 2, y = h - 3 - (p.n / CAP) * (h - 8);
      i ? pctx.lineTo(x, y) : pctx.moveTo(x, y);
    });
    pctx.strokeStyle = "#3fd68f"; pctx.lineWidth = 1.6; pctx.stroke();
    pctx.lineTo(w - 2, h); pctx.lineTo(2, h); pctx.closePath();
    const g = pctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, "rgba(63,214,143,0.28)"); g.addColorStop(1, "rgba(63,214,143,0)");
    pctx.fillStyle = g; pctx.fill();
  }

  let last = 0, running = true;
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    if (running) { step(now, dt); draw(now); }
    requestAnimationFrame(frame);
  }

  resize();
  window.addEventListener("resize", resize);
  canvas.parentElement.addEventListener("pointermove", e => { const r = canvas.getBoundingClientRect(); mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; });
  canvas.parentElement.addEventListener("pointerleave", () => { mouse.x = mouse.y = -1e4; });
  // 画面の外にあるときは止める
  new IntersectionObserver(([e]) => { running = e.isIntersecting; }).observe(canvas);

  seed(performance.now());
  if (reduce) {
    // 増えきった状態を1枚だけ描く
    const now = performance.now();
    while (agents.length < CAP) agents.push(makeAgent(Math.random() * W, Math.random() * H));
    agents.forEach(a => { a.alpha = 1; a.born = now - 1000; });
    for (let i = 0; i < 60; i++) history.push({ at: i, n: Math.min(CAP, 2 * Math.pow(2, i / 8)) });
    draw(now);
  } else {
    requestAnimationFrame(frame);
  }

  // スクロールで現れる
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { threshold: 0.15 });
  document.querySelectorAll(".reveal, .reveal-plain").forEach(el => io.observe(el));

  // 数字が増えていく
  document.querySelectorAll("[data-count]").forEach(el => {
    const target = +el.dataset.count;
    new IntersectionObserver(([e], o) => {
      if (!e.isIntersecting) return; o.disconnect();
      if (reduce) { el.textContent = target; return; }
      const s = performance.now();
      const tick = n => { const k = Math.min(1, (n - s) / 1400); el.textContent = Math.round(target * Math.pow(k, 3)); if (k < 1) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    }).observe(el);
  });
})();
