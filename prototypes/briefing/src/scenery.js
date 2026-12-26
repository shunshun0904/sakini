import { random } from "./figure.js";

/*
 * 姿の後ろと手前に描く、2D の線と灯り。
 * 灯りは640人：ふだんは遠くでまたたき、お相手探しのときに姿のまわりへ集まって、合わない人から消えていく。
 */
const BONE = "230,225,213";
export const EMBER = "255,138,31";
export const ICE = "143,199,232";
const TAU = Math.PI * 2;
const ROUND = 1.1; // 走査が一周する秒
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (x) => x * x * (3 - 2 * x);

/** ぼんやりした光を、先に1枚の絵にしておく（毎回グラデーションを作らない） */
function halo(color) {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d");
  const fade = g.createRadialGradient(128, 128, 6, 128, 128, 128);
  fade.addColorStop(0, `rgba(${color},.2)`);
  fade.addColorStop(0.45, `rgba(${color},.07)`);
  fade.addColorStop(1, `rgba(${color},0)`);
  g.fillStyle = fade;
  g.fillRect(0, 0, 256, 256);
  return c;
}

export function createScenery(back, front, total) {
  const rnd = random(23);
  const lights = Array.from({ length: total }, () => {
    const a = rnd() * TAU;
    return { a, v: rnd() * 2 - 1, r: rnd(), p: rnd() * TAU, on: 1, off: 0, x: 0, y: 0 };
  });
  const B = back.getContext("2d");
  const F = front.getContext("2d");
  const glows = [EMBER, ICE].map(halo);
  let warm = 1;
  // gather 0 遠く → 1 姿のまわり、dial 輪の濃さ、level 声の大きさ
  const state = { gather: 0, dial: 0, turn: 0, step: 0 };
  let goal = { gather: 0, dial: 0, step: 0 };
  let sweep = null;
  let chosen = [];
  let pair = 0;
  let pairGoal = 0;
  let w = 1;
  let h = 1;

  const dot = (g, x, y, r, color, alpha) => {
    g.fillStyle = `rgba(${color},${alpha})`;
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.fill();
  };

  return {
    state,
    aim(next) {
      goal = { ...goal, ...next };
    },
    /** 残る人のほかの灯りを、端から順に消す */
    keep(left) {
      const stay = new Set(left.map((p) => p.id));
      sweep = { t: 0 };
      lights.forEach((l, i) => {
        if (l.on && !stay.has(i)) {
          l.on = 0;
          l.wait = (((l.a + state.turn) % TAU) + TAU) % TAU;
        }
      });
    },
    /** 候補の人の灯りに印をつける */
    call(people) {
      chosen = people.map((p, i) => ({
        id: p.id,
        name: p.name,
        x: null,
        y: null,
        to: null,
        seat: 0,
        aim: -i * 0.22,
      }));
    },
    /** 候補の灯りを、それぞれの選択肢（画面の場所）へ飛ばす */
    send(places) {
      chosen.forEach((c, i) => (c.to = places[i]));
    },
    /** 選ばれた1人の灯りを、執事のそばに置く */
    bring(p) {
      const was = chosen.find((c) => c.id === p.id);
      chosen = [
        {
          id: p.id,
          name: p.name,
          x: was?.x ?? null,
          y: was?.y ?? null,
          to: "beside",
          seat: 0,
          aim: 0,
        },
      ];
    },
    /** すべての灯りを戻す */
    relight() {
      chosen = [];
      sweep = null;
      for (const l of lights) {
        l.on = 1;
        l.off = 0;
      }
    },
    /** 結び：橙と氷色の2つの灯りが、並んで回る */
    couple(on) {
      pairGoal = on ? 1 : 0;
    },
    settle() {
      Object.assign(state, goal);
      pair = pairGoal;
      for (const l of lights) l.off = l.on ? 0 : 1;
    },
    resize(width, height, ratio) {
      w = width;
      h = height;
      for (const c of [back, front]) {
        c.width = Math.round(w * ratio);
        c.height = Math.round(h * ratio);
        c.getContext("2d").setTransform(ratio, 0, 0, ratio, 0, 0);
      }
    },
    /** view：頭の中心 (x,y)・頭の大きさ r・舞台の下端 floor・声 level・進み具合 stage（0〜4） */
    draw(t, dt, view) {
      const k = 1 - Math.exp(-dt * 2.2);
      state.gather += (goal.gather - state.gather) * k;
      state.dial += (goal.dial - state.dial) * k;
      state.step += (goal.step - state.step) * k;
      pair += (pairGoal - pair) * (1 - Math.exp(-dt * 1.4));
      state.turn += dt * lerp(0.018, 0.09, state.gather);
      if (sweep) sweep.t += dt;
      const g = smooth(clamp(state.gather));
      B.clearRect(0, 0, w, h);
      F.clearRect(0, 0, w, h);

      // 後ろのあかり：暗闇に浮かんで見えないように、姿の後ろをほのかに照らす
      const R = view.r * 1.72;
      const lit = clamp(state.dial);
      if (lit > 0.01) {
        warm += ((view.tint === ICE ? 0 : 1) - warm) * (dt === 0 ? 1 : 1 - Math.exp(-dt * 4));
        for (const [glow, share] of [
          [glows[0], warm],
          [glows[1], 1 - warm],
        ]) {
          B.globalAlpha = lit * share;
          if (share > 0.01) B.drawImage(glow, view.x - R * 2.1, view.y - R * 2.1, R * 4.2, R * 4.2);
        }
        B.globalAlpha = 1;
        dial(t, view, R, lit);
      }

      // 灯り
      const half = w / 2;
      const spread = Math.min(half * 0.93, view.r * 3.3);
      const top = view.top ?? 60;
      const tall = view.floor - top;
      for (const [i, l] of lights.entries()) {
        if (!l.on && l.off < 1) {
          const due = sweep ? sweep.t - (l.wait / TAU) * ROUND : 1;
          if (due > 0) l.off = Math.min(1, l.off + dt * 2.6);
        }
        const a = l.a + state.turn;
        const depth = Math.cos(a);
        const near = smooth((depth + 1) / 2);
        const twinkle = 0.72 + 0.28 * Math.sin(t * (0.7 + l.r) + l.p);
        // 遠くの灯り：舞台いっぱいに、うすく。集まった灯り：姿のまわりの筒の上に
        const farX = half + Math.sin(a) * w * lerp(0.52, 0.9, l.r);
        const farY = h * lerp(0.04, 0.96, (l.v + 1) / 2);
        const nearX = half + Math.sin(a) * spread * lerp(0.8, 1.02, l.r);
        const nearY = top + tall * lerp(0.05, 0.97, (l.v + 1) / 2) + depth * tall * 0.035;
        l.x = lerp(farX, nearX, g);
        l.y = lerp(farY, nearY, g);
        const mine = chosen.find((c) => c.id === i);
        if (mine) continue;
        // 顔の上を通る灯りは、うすくする
        const face =
          depth > 0
            ? smooth(
                clamp(Math.hypot(l.x - view.x, (l.y - view.y) * 0.82) / (view.r * 1.05) - 0.35),
              )
            : 1;
        const alpha =
          lerp(0.08 + 0.3 * l.r * l.r, lerp(0.22, 0.95, near) * lerp(0.12, 1, face), g) *
          twinkle *
          (1 - l.off);
        if (alpha < 0.012) continue;
        // 消えていく灯りは、橙にひらめいて落ちる
        const flash = !l.on && l.off > 0 ? 1 - l.off : 0;
        const layer = depth > 0 && g > 0.3 ? F : B;
        const r = lerp(0.9, lerp(1, 2.1, near), g) + flash;
        layer.globalAlpha = Math.min(1, alpha);
        layer.fillStyle = flash ? `rgb(${EMBER})` : `rgb(${BONE})`;
        if (r < 1.25) layer.fillRect(l.x - r, l.y - r, r * 2, r * 2);
        else {
          layer.beginPath();
          layer.arc(l.x, l.y + l.off * 9, r, 0, TAU);
          layer.fill();
        }
      }
      B.globalAlpha = F.globalAlpha = 1;

      // 候補の人の灯り
      F.textAlign = "center";
      F.textBaseline = "top";
      F.font = "700 15px 'Zen Kaku Gothic New','Hiragino Sans','Noto Sans JP',sans-serif";
      for (const c of chosen) {
        const l = lights[c.id];
        const beside = c.to === "beside";
        const goal = beside ? { x: view.x + view.r * 1.36, y: view.y + view.r * 0.1 } : (c.to ?? l);
        const e = c.x === null || dt === 0 ? 1 : 1 - Math.exp(-dt * (c.to ? 5 : 30));
        c.x = lerp(c.x ?? goal.x, goal.x, e);
        c.y = lerp(c.y ?? goal.y, goal.y, e);
        // 選択肢に着いたら、灯りは画面の部品のほうに移る
        const seated = c.to && !beside && (dt === 0 || Math.hypot(goal.x - c.x, goal.y - c.y) < 5);
        if (seated) c.seat = dt === 0 ? 1 : Math.min(1, c.seat + dt * 4);
        if (c.seat >= 1) continue;
        const pulse = 1 + 0.12 * Math.sin(t * 2.4 + c.id);
        c.aim = dt === 0 ? 1 : Math.min(1, c.aim + dt * 2.2);
        const lock = smooth(clamp(c.aim));
        dot(F, c.x, c.y, lerp(2.2, 4.6 * pulse, lock), ICE, 1 - c.seat);
        corners(
          c.x,
          c.y,
          lerp(64, 11, lock),
          lerp(12, 5, lock),
          `rgba(${ICE},${clamp(c.aim * 3) * (1 - c.seat)})`,
        );
        if (beside) {
          F.fillStyle = `rgb(${BONE})`;
          F.fillText(c.name, c.x, c.y + 18);
        }
      }

      if (sweep) scan(top, view.floor, half, spread);
      if (view.link) link(t, view.link);

      if (pair > 0.01) {
        const e = smooth(clamp(pair));
        for (const [i, color] of [EMBER, ICE].entries()) {
          const a = t * 0.55 + i * Math.PI;
          const r = lerp(w * 0.5, Math.min(34, view.r * 0.36), e);
          const x = view.x + Math.cos(a) * r;
          const y = view.y + Math.sin(a) * r * 0.42;
          F.globalAlpha = e;
          for (let n = 0; n < 3; n++) F.drawImage(glows[i], x - 52, y - 52, 104, 104);
          F.globalAlpha = 1;
          dot(F, x, y, 5.5, color, e);
        }
      }
      frame(view);
    },
  };

  /** 頭の後ろの輪：目盛りはゆっくり回り、内側の線は声でふるえる */
  function dial(t, view, R, lit) {
    const { x, y } = view;
    B.lineWidth = 1;
    B.strokeStyle = `rgba(${BONE},${0.2 * lit})`;
    B.beginPath();
    B.arc(x, y, R, 0, TAU);
    B.stroke();
    B.strokeStyle = `rgba(${BONE},${0.34 * lit})`;
    B.beginPath();
    for (let i = 0; i < 120; i++) {
      const a = (i / 120) * TAU + t * 0.03;
      const long = i % 10 === 0 ? 10 : 4;
      B.moveTo(x + Math.cos(a) * (R + 5), y + Math.sin(a) * (R + 5));
      B.lineTo(x + Math.cos(a) * (R + 5 + long), y + Math.sin(a) * (R + 5 + long));
    }
    B.stroke();
    for (const [r, from, len, speed, alpha] of [
      [1.2, 0.2, 1.1, -0.11, 0.5],
      [1.2, 3.4, 0.5, -0.11, 0.5],
      [1.31, 1.4, 1.9, 0.06, 0.24],
    ]) {
      B.strokeStyle = `rgba(${BONE},${alpha * lit})`;
      B.beginPath();
      B.arc(x, y, R * r, from + t * speed, from + len + t * speed);
      B.stroke();
    }
    const v = view.level ?? 0;
    B.strokeStyle = `rgba(${view.tint ?? EMBER},${(0.28 + 0.6 * v) * lit})`;
    B.lineWidth = 1.5;
    B.beginPath();
    for (let i = 0; i <= 360; i++) {
      const a = (i / 360) * TAU;
      const swell = 0.35 + 0.65 * Math.abs(Math.sin(a * 3 + t * 1.7));
      const r =
        R * 0.94 +
        v * R * 0.05 * swell * (Math.sin(a * 58 + t * 13) * 0.6 + Math.sin(a * 91 - t * 19) * 0.4);
      B[i ? "lineTo" : "moveTo"](x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    B.stroke();
  }

  /** 走査：光の面が姿のまわりを一周し、通ったあとの、合わない灯りが消える */
  function scan(top, floor, half, spread) {
    if (sweep.t > ROUND) return;
    const u = sweep.t / ROUND;
    const strength = Math.sin(u * Math.PI) ** 0.4;
    for (let i = 0; i < 16; i++) {
      const a = u * TAU - i * 0.022;
      const depth = Math.cos(a);
      const g = depth > 0 ? F : B;
      // 端では線が重なるので薄くし、上と下は、すっと消す
      const lit =
        strength *
        (i ? 0.12 * (1 - i / 16) * Math.abs(depth) : 0.3 + 0.45 * Math.abs(depth)) *
        (depth > 0 ? 1 : 0.6);
      const beam = g.createLinearGradient(0, top, 0, floor);
      beam.addColorStop(0, `rgba(${EMBER},0)`);
      beam.addColorStop(0.22, `rgba(${EMBER},${lit})`);
      beam.addColorStop(0.78, `rgba(${EMBER},${lit})`);
      beam.addColorStop(1, `rgba(${EMBER},0)`);
      g.fillStyle = beam;
      g.fillRect(half + Math.sin(a) * spread * 1.02, top, i ? 2.5 : 1.25, floor - top);
    }
  }

  /** 照準の印（四隅の鉤） */
  function corners(x, y, r, len, color) {
    F.strokeStyle = color;
    F.lineWidth = 1.25;
    F.beginPath();
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      F.moveTo(x + sx * (r - len), y + sy * r);
      F.lineTo(x + sx * r, y + sy * r);
      F.lineTo(x + sx * r, y + sy * (r - len));
    }
    F.stroke();
  }

  /** AIどうしの会話：話し手から相手へ、声の波が届く */
  function link(t, { from, to, color, level, lit }) {
    const n = 64;
    const dx = to.x - from.x;
    F.lineWidth = 1.5;
    F.strokeStyle = `rgba(${color},${(0.22 + 0.6 * level) * lit})`;
    F.beginPath();
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const swell = Math.sin(u * Math.PI);
      const y =
        lerp(from.y, to.y, u) +
        swell *
          (Math.sin(u * 34 - t * 15) * 0.6 + Math.sin(u * 53 - t * 23) * 0.4) *
          (1.5 + level * 11);
      F[i ? "lineTo" : "moveTo"](from.x + dx * u, y);
    }
    F.stroke();
    if (level > 0.04) {
      const u = (t * 0.9) % 1;
      dot(F, from.x + dx * u, lerp(from.y, to.y, u), 2.6, color, Math.sin(u * Math.PI) * lit);
    }
  }

  /** 右端の目盛り（いまどこまで進んだか） */
  function frame(view) {
    const y0 = (view.top ?? 60) + 14;
    const y1 = view.floor - 24;
    if (y1 - y0 < 90 || state.dial < 0.05) return;
    const x = w - 15;
    F.lineWidth = 1;
    F.globalAlpha = clamp(state.dial);
    F.beginPath();
    for (let i = 0; i <= 40; i++) {
      const y = Math.round(lerp(y0, y1, i / 40)) + 0.5;
      F.moveTo(x, y);
      F.lineTo(x - (i % 10 ? 4 : 10), y);
    }
    F.strokeStyle = `rgba(${BONE},.3)`;
    F.stroke();
    F.fillStyle = `rgb(${EMBER})`;
    F.fillRect(x - 13, lerp(y0, y1, clamp(state.step / 4)) - 1, 13, 2);
    F.globalAlpha = 1;
  }
}
