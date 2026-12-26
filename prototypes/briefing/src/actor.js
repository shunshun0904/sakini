import { REST } from "./stage.js";

/*
 * 役者：息・まばたき・視線・うなずき・お辞儀・話す口。描き方は stage.js、ここは動きだけを持つ。
 * 1つの舞台に何人でも置ける（あなたのAIと、お相手のAI）。
 */

// 口の形：[あごの開き, すぼめ]。大きく開けすぎると怖く見えるので、控えめにする
const SHAPES = {
  a: [0.24, -0.05],
  i: [0.07, -0.18],
  u: [0.06, 0.62],
  e: [0.14, -0.1],
  o: [0.17, 0.5],
  n: [0, 0.03],
};
const ROWS = {
  a: "あかさたなはまやらわがざだばぱゃぁアカサタナハマヤラワガザダバパャァ",
  i: "いきしちにひみりぎじぢびぴぃイキシチニヒミリギジヂビピィ",
  u: "うくすつぬふむゆるぐずづぶぷゅぅウクスツヌフムユルグズヅブプュゥ",
  e: "えけせてねへめれげぜでべぺぇエケセテネヘメレゲゼデベペェ",
  o: "おこそとのほもよろをごぞどぼぽょぉオコソトノホモヨロヲゴゾドボポョォ",
  n: "んっンッ",
};
const KANA = new Map(Object.entries(ROWS).flatMap(([v, s]) => [...s].map((c) => [c, v])));
const LIPS = new Set("まみむめもばびぶべぼぱぴぷぺぽマミムメモバビブベボパピプペポ");
const SMALL = new Set("ゃゅょぁぃぅぇぉャュョァィゥェォ");

/** 文を、口の形の並び（時刻・形・唇を閉じるか・区切りか）にする。漢字は読みが分からないので、2拍ぶんをそれらしく動かす */
export function visemes(text) {
  const list = [];
  let t = 0;
  let seed = 7;
  for (const c of text) {
    if (/[、,]/.test(c)) {
      list.push([t, "n", false, "comma"]);
      t += 0.24;
    } else if (/[。．.!?！？…]/.test(c)) {
      list.push([t, "n", false, "end"]);
      t += 0.3;
    } else if (c === "ー") {
      t += 0.12;
    } else if (KANA.has(c)) {
      const v = KANA.get(c);
      if (SMALL.has(c) && list.length) {
        list[list.length - 1][1] = v;
        continue;
      }
      list.push([t, v, LIPS.has(c)]);
      t += v === "n" ? 0.1 : 0.125;
    } else if (/[\u4e00-\u9fff々0-9A-Za-z]/.test(c)) {
      const latin = /[A-Za-z]/.test(c);
      for (let i = 0; i < (latin ? 1 : 2); i++) {
        seed = (seed * 13 + c.charCodeAt(0)) % 101;
        list.push([t, "aiueo"[seed % 5], false]);
        t += latin ? 0.09 : 0.12;
      }
    }
  }
  list.push([t, "n", false]);
  return { list, dur: t };
}

const POSES = {
  idle: {
    smile: 0.4,
    brow: 0.08,
    worry: 0,
    lid: -0.03,
    pitch: 0,
    yaw: -0.05,
    roll: 0.02,
    sway: 1,
    noise: 0.2,
  },
  listen: {
    smile: 0.36,
    brow: 0.26,
    worry: 0,
    lid: -0.08,
    pitch: 0.045,
    yaw: -0.03,
    roll: 0.06,
    sway: 0.6,
    noise: 0.14,
  },
  think: {
    smile: 0.24,
    brow: 0.18,
    worry: 0.1,
    lid: 0.06,
    pitch: -0.04,
    yaw: 0.09,
    roll: 0.03,
    sway: 0.5,
    noise: 0.5,
  },
  speak: {
    smile: 0.34,
    brow: 0.12,
    worry: 0,
    lid: -0.04,
    pitch: 0.01,
    yaw: -0.04,
    roll: 0.015,
    sway: 1.5,
    noise: 0.2,
  },
};
const MOODS = {
  plain: {},
  glad: { smile: 0.12, brow: 0.1, lid: 0.08 },
  kind: { smile: -0.06, worry: 0.45, brow: 0.12, roll: 0.035 },
  grave: { smile: -0.16, brow: -0.04 },
};

const wave = (t, a) =>
  Math.sin(t * 0.73 + a) * 0.5 +
  Math.sin(t * 1.31 + a * 2.1) * 0.3 +
  Math.sin(t * 2.17 + a * 3.7) * 0.2;
const ease = (dt, rate) => 1 - Math.exp(-dt * rate);

export function createActor(look = {}) {
  const s = { ...REST, gone: 1.25, blink: 0, gaze: [0, 0], ...look };
  // 立つ場所。facing なら、画面のこちらではなく、向かい合った相手を見る
  const home = { x: 0, y: 0, size: 1, turn: 0.18, yaw: 0, facing: false };
  const speed = { x: 0, y: 0, size: 0, turn: 0, nod: 0, lagYaw: 0, lagPitch: 0 };
  const eye = { x: 0, y: 0, until: 0 };
  const phase = look.phase ?? 0;
  let mode = "idle";
  let mood = "plain";
  let shown = false;
  let lid = 0;
  let nod = 0;
  let bow = 0;
  let bowUntil = 0;
  let jolt = 0;
  let talk = null;
  let level = 0;
  let blinkAt = 1.5 + phase;
  let blinkAge = 9;
  let glance = [0, 0];
  let glanceAt = 0;
  let nodAt = 2;

  const near = (key, to, dt, rate) => {
    s[key] += (to - s[key]) * ease(dt, rate);
  };
  const spring = (value, key, to, dt, k, c) => {
    speed[key] += ((to - value) * k - speed[key] * c) * dt;
    return value + speed[key] * dt;
  };

  return {
    s,
    get mode() {
      return mode;
    },
    get level() {
      return level;
    },
    get shown() {
      return shown;
    },
    /** 現れる・消える */
    show(on = true) {
      if (on !== shown) jolt = Math.max(jolt, 0.3);
      shown = on;
    },
    set(next, feeling = "plain") {
      mode = next;
      mood = feeling;
      if (next === "think") glanceAt = 0;
    },
    /** 立つ場所（単位は 10cm。now なら動かさずに置く） */
    place(to, now = false) {
      Object.assign(home, to);
      if (now) {
        for (const k of ["x", "y", "size", "turn"]) {
          s[k] = home[k];
          speed[k] = 0;
        }
      }
    },
    jolt(v = 0.6) {
      jolt = Math.max(jolt, v);
    },
    /** 触れたほうを見る（-1〜1） */
    see(x, y) {
      eye.x = x;
      eye.y = y;
      eye.until = s.t + 2.2;
    },
    /** お辞儀 */
    bow(sec = 1.1) {
      bowUntil = s.t + sec;
    },
    /** 話す口の時間割を始める。now() は話し始めてからの秒 */
    say(text, now) {
      talk = { ...visemes(text), now, i: 0, asks: /[?？]|か。$|でしょう。$/.test(text) };
    },
    hush() {
      talk = null;
    },
    step(dt) {
      s.t += dt;
      const t = s.t + phase * 7;
      const p = POSES[mode];
      const m = MOODS[mood];
      const side = home.turn < 0 ? -1 : 1;
      const want = (key) => (p[key] + (m[key] ?? 0)) * (key === "yaw" || key === "roll" ? side : 1);
      const seen = home.facing ? 0 : Math.min(1, Math.max(0, (eye.until - s.t) / 0.7));

      s.gone = shown ? Math.max(0, s.gone - dt * 0.85) : Math.min(1.25, s.gone + dt * 1.1);

      // 話す：口の形、区切りのうなずき、終わりのまばたき
      let jaw = 0;
      let round = 0;
      if (talk) {
        const n = talk.now();
        while (talk.i < talk.list.length - 1 && talk.list[talk.i + 1][0] <= n) {
          talk.i++;
          const cut = talk.list[talk.i][3];
          if (cut) speed.nod += cut === "end" ? 0.62 : 0.3;
          if (cut === "end" && blinkAge > 0.6) blinkAge = 0;
        }
        const [at, shape, lips] = talk.list[talk.i];
        if (n >= 0 && talk.i < talk.list.length - 1) {
          [jaw, round] = SHAPES[shape];
          jaw *= 0.8 + 0.3 * Math.abs(Math.sin(n * 3.1 + phase));
          if (lips && n - at < 0.055) jaw = 0;
        } else if (n > talk.dur + 0.25) talk = null;
      } else if (mode === "listen" && s.t > nodAt) {
        speed.nod += 0.42;
        nodAt = s.t + 1.8 + Math.random() * 2;
      }
      near("jaw", jaw, dt, 22);
      near("round", round, dt, 16);
      level += (Math.min(1, s.jaw * 4.2) - level) * ease(dt, 14);
      s.voice = level;

      // 姿勢：ゆっくり揺れ、区切りでうなずく。毛先は少し遅れてついてくる
      nod = spring(nod, "nod", 0, dt, 70, 11);
      bow += ((s.t < bowUntil ? 0.42 : 0) - bow) * ease(dt, s.t < bowUntil ? 5 : 3.4);
      const sway = p.sway * (seen ? 0.6 : 1);
      near(
        "yaw",
        home.yaw + want("yaw") + wave(t * 0.8, 5) * 0.05 * sway + eye.x * 0.17 * seen,
        dt,
        3.2,
      );
      near(
        "pitch",
        want("pitch") + wave(t * 0.9, 2) * 0.026 * sway - eye.y * 0.06 * seen + nod + bow,
        dt,
        bow > 0.02 ? 9 : 7,
      );
      near("roll", want("roll") + wave(t * 0.7, 9) * 0.018 * sway, dt, 2.6);
      s.lagYaw = spring(s.lagYaw, "lagYaw", s.yaw, dt, 95, 9);
      s.lagPitch = spring(s.lagPitch, "lagPitch", s.pitch, dt, 95, 9);
      s.breath = 0.5 + 0.5 * Math.sin((t * Math.PI * 2) / 4.6);
      for (const k of ["x", "size"]) s[k] = spring(s[k], k, home[k], dt, 26, 10);
      s.y = spring(s.y, "y", home.y - bow * 0.16, dt, 26, 10);
      s.turn = spring(
        s.turn,
        "turn",
        home.turn + wave(t * 0.5, 1) * 0.018 + s.yaw * 0.12,
        dt,
        20,
        9,
      );

      // 視線：ふだんは目を合わせ、見つめ続けないように、ときどき外す
      if (s.t > glanceAt) {
        const away = Math.random() < (mode === "speak" ? 0.26 : 0.16);
        const way = Math.random() < 0.5 ? -1 : 1;
        glance =
          mode === "think"
            ? [0.2 + Math.random() * 0.12, 0.16 + Math.random() * 0.1]
            : away
              ? [way * (0.12 + Math.random() * 0.12), -0.1 - Math.random() * 0.06]
              : [(Math.random() - 0.5) * 0.05, (Math.random() - 0.5) * 0.04];
        glanceAt = s.t + (away ? 0.45 + Math.random() * 0.5 : 0.8 + Math.random() * 1.7);
      }
      const aim = home.facing ? [0, 0] : [-(s.yaw + s.turn) * 0.95, s.pitch * 0.9];
      const free = 1 - seen;
      const gx = aim[0] + glance[0] * free + eye.x * 0.22 * seen;
      const gy = aim[1] + glance[1] * free + eye.y * 0.14 * seen;
      const g = ease(dt, 26);
      s.gaze[0] += (Math.max(-0.42, Math.min(0.42, gx)) - s.gaze[0]) * g;
      s.gaze[1] += (Math.max(-0.3, Math.min(0.3, gy)) - s.gaze[1]) * g;

      // まばたき：3〜5秒に1回。たまに2回つづけて
      if (s.t > blinkAt) {
        blinkAge = 0;
        blinkAt = s.t + (Math.random() < 0.16 ? 0.32 : 2.8 + Math.random() * 2.6);
      }
      blinkAge += dt;
      const shut =
        blinkAge < 0.08
          ? blinkAge / 0.08
          : blinkAge < 0.11
            ? 1
            : Math.max(0, 1 - (blinkAge - 0.11) / 0.18);
      lid += (want("lid") - lid) * ease(dt, 6);
      s.blink = Math.max(lid, shut, Math.min(1, bow * 2.2), Math.min(1, s.gone * 5)); // 現れる間は、目を閉じている

      const ask = talk?.asks ? 0.12 : 0;
      near("smile", Math.max(0, want("smile") - s.round * 0.2), dt, 4);
      near("brow", want("brow") + level * 0.12 + ask + 0.1 * seen, dt, 6);
      near("worry", want("worry"), dt, 4);

      // 信号の乱れ：ときどき、短く
      near("noise", want("noise"), dt, 4);
      if (shown && Math.random() < dt * (mode === "think" ? 0.7 : 0.1))
        jolt = Math.max(jolt, 0.2 + Math.random() * 0.3);
      jolt *= Math.exp(-dt * 7);
      s.jump = jolt > 0.03 ? jolt : 0;
    },
    /** 動きを減らす設定のとき：その姿勢の止め絵にする */
    freeze() {
      const p = POSES[mode];
      const m = MOODS[mood];
      const side = home.turn < 0 ? -1 : 1;
      for (const k of ["x", "y", "size", "turn"]) s[k] = home[k];
      Object.assign(s, {
        gone: shown ? 0 : 1.25,
        jaw: 0,
        round: 0,
        jump: 0,
        voice: 0,
        breath: 0.5,
        blink: 0,
        t: 1,
      });
      for (const k of ["smile", "brow", "worry", "pitch", "noise"])
        s[k] = Math.max(-0.2, p[k] + (m[k] ?? 0));
      s.yaw = home.yaw + (p.yaw + (m.yaw ?? 0)) * side;
      s.roll = (p.roll + (m.roll ?? 0)) * side;
      s.lagYaw = s.yaw;
      s.lagPitch = s.pitch;
      s.gaze = home.facing ? [0, 0] : [-(s.yaw + s.turn) * 0.95, s.pitch * 0.9];
    },
  };
}
