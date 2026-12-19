"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { isDark, resolveLook, type Look, type TimeOfDay } from "@/lib/look";

type Star = { x: number; y: number; r: number; a: number; speed: number; phase: number };
type Flake = { x: number; y: number; z: number; phase: number };
type Spark = { vx: number; vy: number; ttl: number; color: string };
type Shell = { x: number; y: number; radius: number; color: string; age: number; sparks: Spark[] };
type Rocket = { x: number; y: number; vy: number; targetY: number; big: boolean };
type Point = [number, number];

// warm champagne family, with one cool accent so the sky is not monochrome
const SHELL_COLORS = ["255,214,140", "255,236,200", "255,170,120", "246,150,170", "150,200,255"];

const DRAG = 2.1;
const GRAVITY = 46;
const TAIL_STEPS = 5;

const rand = (min: number, max: number) => min + Math.random() * (max - min);

// Offset from the shell centre after t seconds, under air drag and gravity.
function sparkAt(s: Spark, t: number): Point {
  const reach = (1 - Math.exp(-DRAG * t)) / DRAG;
  return [s.vx * reach, s.vy * reach + (GRAVITY * (t - reach)) / DRAG];
}

// The network on the mountain. Points are fractions of the mountain artwork
// (2400x1050): masts stand on its summits, the last three are in the town.
const ART = { w: 2400, h: 1050 };
const MASTS: Point[] = [
  [-0.03, 0.52], // off the left edge: its links run out of frame
  [0.2375, 0.476],
  [0.449, 0.572],
  [0.59, 0.356],
  [0.693, 0.27],
  [0.813, 0.43],
  [0.96, 0.529],
];
const TOWN: Point[] = [
  [0.385, 0.9],
  [0.505, 0.885],
  [0.635, 0.88],
];
const NODES = [...MASTS, ...TOWN];
const isMast = (i: number) => i < MASTS.length;
const LINKS = [
  [0, 1], [1, 2], [1, 3], [2, 3], [3, 4], [4, 5], [5, 6], [4, 6],
  [1, 7], [2, 8], [4, 9], [5, 9], [7, 8], [8, 9],
];

type Palette = {
  sky: string;
  scrim: string; // "r g b", behind white text
  mast: string;
  link: string; // "r,g,b"
  packet: string; // "r,g,b"
  starAlpha: number;
};

const PALETTES: Record<TimeOfDay, Palette> = {
  morning: {
    sky: "linear-gradient(to bottom,#3f7cc0,#8fb9de 34%,#ffd9a8 58%,#ffe3c8 85%)",
    scrim: "22 52 92",
    mast: "#33404f",
    link: "255,255,255",
    packet: "0,150,255",
    starAlpha: 0,
  },
  afternoon: {
    sky: "linear-gradient(to bottom,#1559a6,#4d97d6 45%,#b4d6ee 85%)",
    scrim: "9 42 78",
    mast: "#26333f",
    link: "255,255,255",
    packet: "0,170,255",
    starAlpha: 0,
  },
  evening: {
    sky: "linear-gradient(to bottom,#22265c,#6a4580 30%,#d9756a 50%,#f2a56b 70%,#b5738a 85%)",
    scrim: "24 18 52",
    mast: "#1d1830",
    link: "255,226,190",
    packet: "255,200,110",
    starAlpha: 0.35,
  },
  night: {
    sky: "linear-gradient(to bottom,#070a1c,#1d1f45 45%,#3d3768 85%)",
    scrim: "5 13 31",
    mast: "#8796bd",
    link: "130,215,255",
    packet: "130,230,255",
    starAlpha: 1,
  },
};

const skyOf = (look: Look) =>
  look.time === "night" && look.festival === "christmas"
    ? "linear-gradient(to bottom,#050d1f,#10294f 45%,#3a6597 85%)"
    : PALETTES[look.time].sky;

// Colour of the artwork's foreground trees ([plain, snow] versions), so a
// section below can carry on from it.
const TREELINE: Record<TimeOfDay, [string, string]> = {
  morning: ["#17302c", "#172c3c"],
  afternoon: ["#10241b", "#13283a"],
  evening: ["#0e1020", "#0d1126"],
  night: ["#070814", "#040b18"],
};

export const treelineColor = (look: Look) =>
  TREELINE[look.time][look.festival === "christmas" ? 1 : 0];

// Background for the product section between the hero and the footer scene:
// it starts at the treeline and ends at the footer's sky. By day the page
// keeps its own light background.
export function sectionBackground(look: Look): string | undefined {
  const from = treelineColor(look);
  if (look.time === "evening") return `linear-gradient(to bottom,${from},#2a1f44 420px,#37264f 60%,#22265c)`;
  if (look.time === "night")
    return look.festival === "christmas"
      ? `linear-gradient(to bottom,${from},#0c2242 420px,#0f2a50 60%,#050d1f)`
      : `linear-gradient(to bottom,${from},#17183a 420px,#1f1d45 60%,#070a1c)`;
  return undefined;
}

// The NETDOI mountain under the current sky. Layers, back to front: sky,
// clouds, back canvas (stars, fireworks), lettering, pre-rendered mountain with
// a transparent sky, mist, scrim, front canvas (network, snow). Fills its
// nearest positioned ancestor.
function DoiScene({
  look,
  lettering,
  scrim,
  imageClassName,
  frontClassName = "",
  lazy = false,
}: {
  look: Look;
  lettering?: ReactNode;
  scrim?: ReactNode;
  imageClassName: string;
  frontClassName?: string;
  lazy?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const skyRef = useRef<HTMLCanvasElement>(null);
  const frontRef = useRef<HTMLCanvasElement>(null);
  const { time, festival } = look;

  useEffect(() => {
    const root = rootRef.current;
    const image = imageRef.current;
    const sky = skyRef.current?.getContext("2d");
    const front = frontRef.current?.getContext("2d");
    if (!root || !image || !sky || !front) return;

    const palette = PALETTES[time];
    const snowing = festival === "christmas";
    const fireworks = festival === "newyear" && (time === "evening" || time === "night");
    const goldDust = festival === "newyear" && !fireworks;

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0;
    let h = 0;
    let stars: Star[] = [];
    let flakes: Flake[] = [];
    let shells: Shell[] = [];
    let rockets: Rocket[] = [];
    let nodes: Point[] = [];
    let nextLaunch = 0.4;
    let nextMeteor = 4;
    let meteor: { x: number; y: number; age: number } | null = null;
    let frame = 0;
    let last = 0;
    let visible = true;

    // Artwork fractions -> canvas pixels, following the image's object-fit.
    const placeNodes = () => {
      const iw = image.offsetWidth;
      const ih = image.offsetHeight;
      const style = getComputedStyle(image);
      let sx = iw / ART.w;
      let sy = ih / ART.h;
      if (style.objectFit === "cover") sx = sy = Math.max(sx, sy);
      const [px, py] = style.objectPosition.split(" ").map((v) => parseFloat(v) / 100);
      const ox = image.offsetLeft + (iw - ART.w * sx) * px;
      const oy = image.offsetTop + (ih - ART.h * sy) * py;
      nodes = NODES.map(([x, y]) => [ox + x * ART.w * sx, oy + y * ART.h * sy]);
    };

    const resize = () => {
      const box = root.getBoundingClientRect();
      if (box.width === w && box.height === h) return;
      w = box.width;
      h = box.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      for (const ctx of [sky, front]) {
        ctx.canvas.width = Math.round(w * dpr);
        ctx.canvas.height = Math.round(h * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      placeNodes();
      stars = palette.starAlpha
        ? Array.from({ length: Math.round((w * h) / 5200) }, () => ({
            x: Math.random() * w,
            y: Math.random() ** 1.5 * h * 0.7,
            r: rand(0.35, 1.15),
            a: rand(0.25, 0.9) * palette.starAlpha,
            speed: rand(0.4, 1.6),
            phase: rand(0, 6.28),
          }))
        : [];
      let count = 0;
      if (snowing) count = Math.min(230, Math.round(w / 5) + 40);
      else if (goldDust) count = Math.min(90, Math.round(w / 14) + 14);
      flakes = Array.from({ length: count }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        z: Math.random() ** 2.4, // mostly distant, a few close to the lens
        phase: rand(0, 6.28),
      }));
      shells = [];
      rockets = [];
      if (still) draw(1, 0);
    };

    const burst = (x: number, y: number, big: boolean) => {
      const color = SHELL_COLORS[Math.floor(Math.random() * SHELL_COLORS.length)];
      const heart = Math.random() < 0.5 ? SHELL_COLORS[1] : color;
      const radius = (big ? 1 : 0.66) * Math.min(240, h * 0.34);
      const n = big ? 150 : 90;
      const sparks = Array.from({ length: n }, (_, i) => {
        // even directions on a sphere, so the shell reads as a round volume
        const u = 1 - (2 * (i + 0.5)) / n;
        const ring = Math.sqrt(1 - u * u);
        const inner = i % 4 === 0;
        const v = radius * DRAG * rand(0.92, 1.05) * (inner ? 0.55 : 1);
        return {
          vx: Math.cos(i * 2.39996) * ring * v,
          vy: u * v,
          ttl: rand(1.7, 2.7),
          color: inner ? heart : color,
        };
      });
      shells.push({ x, y, radius, color, age: 0, sparks });
    };

    const drawStars = (t: number) => {
      for (const s of stars) {
        sky.globalAlpha = s.a * (0.7 + 0.3 * Math.sin(t * s.speed + s.phase));
        sky.fillStyle = "#e8f0ff";
        sky.beginPath();
        sky.arc(s.x, s.y, s.r, 0, 6.283);
        sky.fill();
      }
      sky.globalAlpha = 1;
    };

    const drawMeteor = (dt: number) => {
      nextMeteor -= dt;
      if (nextMeteor <= 0) {
        meteor = { x: rand(w * 0.35, w * 0.95), y: rand(h * 0.04, h * 0.16), age: 0 };
        nextMeteor = rand(7, 15);
      }
      if (!meteor) return;
      meteor.age += dt;
      if (meteor.age > 0.9) {
        meteor = null;
        return;
      }
      const x = meteor.x - meteor.age * 420;
      const y = meteor.y + meteor.age * 130;
      const tail = sky.createLinearGradient(x, y, x + 120, y - 37);
      tail.addColorStop(0, `rgba(235,245,255,${Math.sin((meteor.age / 0.9) * Math.PI)})`);
      tail.addColorStop(1, "rgba(235,245,255,0)");
      sky.strokeStyle = tail;
      sky.lineWidth = 1.5;
      sky.beginPath();
      sky.moveTo(x, y);
      sky.lineTo(x + 120, y - 37);
      sky.stroke();
    };

    const drawFireworks = (dt: number) => {
      sky.globalCompositeOperation = "lighter";
      sky.lineCap = "round";

      nextLaunch -= dt;
      if (nextLaunch <= 0 && rockets.length < 4) {
        const wide = w >= 1024;
        rockets.push({
          x: wide ? rand(w * 0.3, w * 0.97) : rand(w * 0.12, w * 0.9),
          y: h * 0.72,
          vy: -h * rand(0.5, 0.62),
          targetY: h * rand(0.12, 0.34),
          big: Math.random() < 0.4,
        });
        nextLaunch = Math.random() < 0.3 ? 0.25 : rand(0.6, 1.5);
      }
      rockets = rockets.filter((r) => {
        r.y += r.vy * dt;
        const tail = sky.createLinearGradient(0, r.y, 0, r.y + 60);
        tail.addColorStop(0, "rgba(255,230,190,0.9)");
        tail.addColorStop(1, "rgba(255,200,130,0)");
        sky.strokeStyle = tail;
        sky.lineWidth = 1.6;
        sky.beginPath();
        sky.moveTo(r.x, r.y + 60);
        sky.lineTo(r.x, r.y);
        sky.stroke();
        if (r.y > r.targetY) return true;
        burst(r.x, r.y, r.big);
        return false;
      });

      shells = shells.filter((shell) => {
        shell.age += dt;
        const { x, y, radius, color, age } = shell;
        const flash = Math.exp(-age * 3.2);
        if (flash > 0.01) {
          const glow = sky.createRadialGradient(x, y, 0, x, y, radius * 1.7);
          glow.addColorStop(0, `rgba(${color},${0.55 * flash})`);
          glow.addColorStop(0.4, `rgba(${color},${0.16 * flash})`);
          glow.addColorStop(1, `rgba(${color},0)`);
          sky.fillStyle = glow;
          sky.fillRect(x - radius * 1.7, y - radius * 1.7, radius * 3.4, radius * 3.4);
        }
        let alive = false;
        for (const s of shell.sparks) {
          if (age >= s.ttl) continue;
          alive = true;
          const k = 1 - age / s.ttl;
          const glitter = k < 0.4 ? 0.35 + Math.random() * 0.65 : 1;
          // the path is closed-form, so the tail is the same curve a moment ago
          let [x0, y0] = sparkAt(s, age);
          for (let step = 1; step <= TAIL_STEPS; step++) {
            const [x1, y1] = sparkAt(s, Math.max(0, age - step * 0.055));
            const fade = 1 - (step - 1) / TAIL_STEPS;
            sky.strokeStyle = `rgba(${s.color},${Math.min(1, k * 1.7) * glitter * fade ** 1.6})`;
            sky.lineWidth = 2.1 * (0.45 + 0.55 * k) * fade;
            sky.beginPath();
            sky.moveTo(x + x0, y + y0);
            sky.lineTo(x + x1, y + y1);
            sky.stroke();
            x0 = x1;
            y0 = y1;
          }
        }
        return alive;
      });
      sky.globalCompositeOperation = "source-over";
    };

    const drawSnow = (t: number, dt: number) => {
      front.clearRect(0, 0, w, h);
      const wind = 10 + 8 * Math.sin(t * 0.22);
      for (const f of flakes) {
        f.y += (16 + f.z * 74) * dt;
        f.x += (wind * (0.4 + f.z) + Math.sin(t * 0.8 + f.phase) * 9) * dt;
        if (f.y > h + 12) {
          f.y = -12;
          f.x = Math.random() * w;
        }
        if (f.x > w + 12) f.x = -12;
        const r = 0.55 + f.z * 4.6;
        // flakes near the lens are large, soft and faint
        if (f.z > 0.4) {
          const g = front.createRadialGradient(f.x, f.y, 0, f.x, f.y, r * 1.5);
          g.addColorStop(0, `rgba(240,246,255,${0.5 - f.z * 0.24})`);
          g.addColorStop(1, "rgba(240,246,255,0)");
          front.fillStyle = g;
          front.beginPath();
          front.arc(f.x, f.y, r * 1.5, 0, 6.283);
        } else {
          front.fillStyle = `rgba(240,246,255,${0.4 + f.z})`;
          front.beginPath();
          front.arc(f.x, f.y, r, 0, 6.283);
        }
        front.fill();
      }
    };

    // New Year by day: fireworks would not show, so fine gold drifts instead.
    const drawGoldDust = (t: number, dt: number) => {
      front.clearRect(0, 0, w, h);
      for (const f of flakes) {
        f.y += (14 + f.z * 40) * dt;
        f.x += Math.sin(t * 0.7 + f.phase) * 12 * dt;
        if (f.y > h + 8) {
          f.y = -8;
          f.x = Math.random() * w;
        }
        // each piece turns over as it falls, catching the light
        const turn = Math.sin(t * (1.6 + f.z * 2) + f.phase);
        const size = 2.2 + f.z * 4;
        front.save();
        front.translate(f.x, f.y);
        front.rotate(f.phase + t * 0.5);
        front.fillStyle = turn > 0.75 ? "#fff3cf" : turn > 0 ? "#f2c04e" : "#c98d24";
        front.fillRect((-size / 2) * Math.abs(turn), -size * 0.7, size * Math.abs(turn) + 0.4, size * 1.4);
        front.restore();
      }
    };

    const drawMast = (x: number, y: number, size: number, t: number, i: number) => {
      // lattice, its foot sunk a little into the summit
      const top = y - size;
      const foot = y + size * 0.16;
      const half = size * 0.15;
      front.strokeStyle = palette.mast;
      front.lineWidth = 1.2;
      front.beginPath();
      front.moveTo(x - half, foot);
      front.lineTo(x, top);
      front.lineTo(x + half, foot);
      for (let k = 0; k < 4; k++) {
        const y0 = foot + ((top - foot) * k) / 5;
        const y1 = foot + ((top - foot) * (k + 1)) / 5;
        const w0 = half * (1 - k / 5);
        const w1 = half * (1 - (k + 1) / 5);
        front.moveTo(x - w0, y0);
        front.lineTo(x + w1, y1);
        front.moveTo(x + w0, y0);
        front.lineTo(x - w1, y1);
      }
      front.moveTo(x, top);
      front.lineTo(x, top - size * 0.22);
      front.stroke();
      // antenna panels
      front.fillStyle = palette.mast;
      front.fillRect(x - half * 1.1, top + size * 0.06, 2, size * 0.2);
      front.fillRect(x + half * 1.1 - 2, top + size * 0.06, 2, size * 0.2);

      // radio waves leaving the antenna
      const wave = ((t + i * 0.9) / 3.6) % 1;
      for (const ring of [wave, (wave + 0.5) % 1]) {
        front.strokeStyle = `rgba(${palette.link},${0.6 * (1 - ring) ** 1.5})`;
        front.lineWidth = 1.2;
        for (const side of [0, Math.PI]) {
          front.beginPath();
          front.arc(x, top, size * (0.25 + ring * 1.5), side - 0.6, side + 0.6);
          front.stroke();
        }
      }

      // aviation light
      const on = Math.max(0, Math.sin(t * 2.2 + i * 1.7)) ** 3;
      front.fillStyle = `rgba(255,70,60,${0.25 + 0.75 * on})`;
      front.beginPath();
      front.arc(x, top - size * 0.22, 1.5 + on * 0.7, 0, 6.283);
      front.fill();
    };

    const drawTownNode = (x: number, y: number, t: number, i: number) => {
      front.fillStyle = `rgba(${palette.packet},0.28)`;
      front.beginPath();
      front.arc(x, y, 6 + Math.sin(t * 2 + i) * 1.2, 0, 6.283);
      front.fill();
      front.fillStyle = "#fff";
      front.beginPath();
      front.arc(x, y, 2.3, 0, 6.283);
      front.fill();
    };

    const drawNetwork = (t: number) => {
      front.clearRect(0, 0, w, h);
      front.lineCap = "round";
      const mast = Math.max(13, Math.min(30, h * 0.045));
      // links end at the antenna, not at the mast's foot
      const ends = nodes.map(([x, y], i): Point => [x, isMast(i) ? y - mast : y]);

      LINKS.forEach(([a, b], i) => {
        const [x0, y0] = ends[a];
        const [x1, y1] = ends[b];
        const cx = (x0 + x1) / 2;
        const cy = (y0 + y1) / 2 - Math.hypot(x1 - x0, y1 - y0) * 0.16;
        const at = (u: number): Point => {
          const v = 1 - u;
          return [v * v * x0 + 2 * v * u * cx + u * u * x1, v * v * y0 + 2 * v * u * cy + u * u * y1];
        };

        // radio between summits is dashed; fibre into the town is solid
        const radio = isMast(a) && isMast(b);
        front.strokeStyle = `rgba(${palette.link},${radio ? 0.5 : 0.32})`;
        front.lineWidth = 1.1;
        front.setLineDash(radio ? [2, 5] : []);
        front.beginPath();
        front.moveTo(x0, y0);
        front.quadraticCurveTo(cx, cy, x1, y1);
        front.stroke();
        front.setLineDash([]);

        // packets: one each way, offset per link so they never march in step
        for (const way of [0, 1]) {
          const period = 3.4 + ((i * 7) % 5) * 0.55 + way * 0.8;
          const u = ((t + i * 1.37 + way * 2.1) / period) % 1.35;
          if (u > 1) continue;
          const place = (q: number) => at(way ? 1 - q : q);
          const [hx, hy] = place(u);
          let from: Point = [hx, hy];
          for (let k = 1; k <= 7; k++) {
            const to = place(Math.max(0, u - k * 0.014));
            front.strokeStyle = `rgba(${palette.packet},${0.85 * (1 - k / 8)})`;
            front.lineWidth = 2.4 * (1 - k / 9);
            front.beginPath();
            front.moveTo(from[0], from[1]);
            front.lineTo(to[0], to[1]);
            front.stroke();
            from = to;
          }
          const halo = front.createRadialGradient(hx, hy, 0, hx, hy, 8);
          halo.addColorStop(0, `rgba(${palette.packet},0.75)`);
          halo.addColorStop(1, `rgba(${palette.packet},0)`);
          front.fillStyle = halo;
          front.fillRect(hx - 8, hy - 8, 16, 16);
          front.fillStyle = "#fff";
          front.beginPath();
          front.arc(hx, hy, 1.6, 0, 6.283);
          front.fill();
        }
      });

      nodes.forEach(([x, y], i) => {
        if (isMast(i)) drawMast(x, y, mast, t, i);
        else drawTownNode(x, y, t, i);
      });
    };

    const draw = (t: number, dt: number) => {
      sky.clearRect(0, 0, w, h);
      drawStars(t);
      if (snowing) drawSnow(t, dt);
      else if (goldDust) drawGoldDust(t, dt);
      else if (fireworks) {
        if (!still) drawFireworks(dt);
      } else {
        if (time === "night" && !still) drawMeteor(dt);
        drawNetwork(t);
      }
    };

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      draw(now / 1000, dt);
      frame = requestAnimationFrame(loop);
    };
    const sync = () => {
      cancelAnimationFrame(frame);
      if (still || !visible || document.hidden) return;
      last = performance.now();
      frame = requestAnimationFrame(loop);
    };

    resize();
    sync();
    const ro = new ResizeObserver(resize);
    ro.observe(root);
    // no work while the hero is scrolled away or the tab is in the background
    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    io.observe(root);
    document.addEventListener("visibilitychange", sync);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, [time, festival]);

  const layer = "absolute inset-0 h-full w-full";
  return (
    <div
      ref={rootRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
      style={{ background: skyOf(look), "--scrim": PALETTES[time].scrim } as CSSProperties}
    >
      {time !== "night" && (
        <div className="scene-clouds" style={{ backgroundImage: `url(/season/clouds-${time}.webp)` }} />
      )}
      <canvas ref={skyRef} className={layer} />
      {lettering}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={imageRef}
        src={`/season/${festival === "christmas" ? "snow" : "doi"}-${time}.webp`}
        alt=""
        loading={lazy ? "lazy" : "eager"}
        fetchPriority={lazy ? "low" : "high"}
        className={`absolute inset-x-0 bottom-0 w-full ${imageClassName}`}
      />
      {time === "morning" && <div className="scene-mist" />}
      {scrim}
      <canvas ref={frontRef} className={`${layer} ${frontClassName}`} />
    </div>
  );
}

// Home page hero backdrop.
export default function DoiHero({ look }: { look: Look }) {
  return (
    <DoiScene
      look={look}
      imageClassName={`object-cover object-[70%_65%] lg:h-full min-[1440px]:object-fill ${
        look.festival ? "h-[62%]" : "h-[45%]"
      }`}
      frontClassName="lg:[mask-image:linear-gradient(to_right,rgb(0_0_0/0.3)_15%,#000_55%)]"
      lettering={
        look.festival && (
          <div className="absolute inset-x-0 top-0 mx-auto hidden h-full max-w-[1400px] lg:block">
            <div
              className={`absolute right-6 top-7 w-[46%] text-center font-display ${
                look.festival === "christmas" ? "text-white" : "text-[#ffe2ac]"
              }`}
            >
              {look.festival === "christmas" ? (
                <p className="text-[clamp(4.2rem,6.3vw,6.4rem)] italic leading-[0.92] tracking-tight [text-shadow:0_2px_30px_rgb(var(--scrim)/0.5),0_0_60px_rgb(150_195_255/0.5)]">
                  Merry
                  <br />
                  Christmas
                </p>
              ) : (
                <>
                  <p className="font-sans text-lg font-medium tracking-wide text-[#ffe9c4]">สวัสดีปีใหม่</p>
                  <p className="text-[clamp(8rem,12.6vw,12rem)] leading-[0.9] tracking-tight [text-shadow:0_2px_30px_rgb(var(--scrim)/0.55),0_0_70px_rgb(255_190_110/0.4)]">
                    {look.yearBE}
                  </p>
                </>
              )}
            </div>
          </div>
        )
      }
      scrim={
        <>
          {/* keeps the headline readable over snow, mist and daylight */}
          <div className="absolute inset-0 bg-gradient-to-b from-[rgb(var(--scrim)/0.6)] via-[rgb(var(--scrim)/0.55)] via-60% to-transparent to-95% lg:hidden" />
          <div className="absolute inset-0 hidden bg-gradient-to-r from-[rgb(var(--scrim)/0.78)] via-[rgb(var(--scrim)/0.42)] via-35% to-transparent to-[62%] lg:block" />
          {/* by day the valley dissolves into the light page below */}
          {!isDark(look) && (
            <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-b from-slate-50/0 via-slate-50/60 to-slate-50" />
          )}
        </>
      }
    />
  );
}

// Each cap: a drifted top line and a lower lip that sags over the card edge.
const SNOW_CAPS = [
  "M3 15C2 9 9 7 22 7C40 6 52 2 78 2C104 2 122 7 148 6C172 5 186 4 202 8C213 10 218 12 217 16C216 21 209 21 204 18C198 15 192 17 187 21C181 26 172 25 167 19C162 15 150 16 143 18C134 20 128 17 118 17C107 17 104 25 95 25C86 25 84 17 73 17C62 17 58 20 49 20C41 20 38 16 30 17C22 18 20 24 13 23C6 22 4 19 3 15Z",
  "M3 16C3 9 14 9 34 8C58 7 74 8 98 6C122 4 138 1 162 2C186 3 196 7 208 9C216 11 218 13 217 17C216 22 208 23 202 19C196 16 186 16 178 19C168 23 163 28 154 26C146 24 146 17 134 17C122 16 114 20 104 19C94 18 88 16 78 18C70 20 68 24 60 24C51 24 49 17 38 17C28 17 24 20 16 21C8 22 4 20 3 16Z",
  "M3 15C2 10 10 5 30 3C54 1 68 6 94 7C120 8 134 5 158 6C180 7 190 4 204 8C214 10 218 12 217 16C216 20 210 20 203 18C194 16 190 21 182 22C172 23 168 17 157 17C146 17 142 19 133 22C124 26 116 25 110 20C104 16 94 17 84 18C74 19 66 16 56 18C47 20 45 26 36 26C27 26 26 19 18 19C10 20 4 20 3 15Z",
];

// Snow settled on the top edge of a product card.
export function SnowCap({ variant }: { variant: number }) {
  const n = variant % SNOW_CAPS.length;
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 220 28"
      preserveAspectRatio="none"
      className="pointer-events-none absolute -left-[3px] -top-[11px] z-10 h-[26px] w-[calc(100%+6px)] [filter:drop-shadow(0_2px_2px_rgb(40_80_140/0.28))] print:hidden"
    >
      <defs>
        <linearGradient id={`snow-cap-${variant}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.25" stopColor="#ffffff" />
          <stop offset="0.65" stopColor="#e6effb" />
          <stop offset="1" stopColor="#b9d0ee" />
        </linearGradient>
      </defs>
      <path d={SNOW_CAPS[n]} fill={`url(#snow-cap-${variant})`} />
    </svg>
  );
}

// Low mountain band carrying a page title (camera-set, calculator).
export function DoiBand({
  look,
  title,
  subtitle,
  containerClassName,
}: {
  look: Look;
  title: string;
  subtitle: string;
  containerClassName: string;
}) {
  return (
    <section className="relative overflow-hidden bg-brand-950 text-white">
      <DoiScene
        look={look}
        imageClassName="h-full object-cover object-[70%_36%]"
        frontClassName="[mask-image:linear-gradient(to_right,rgb(0_0_0/0.25)_20%,#000_60%)]"
        scrim={
          <div className="absolute inset-0 bg-gradient-to-r from-[rgb(var(--scrim)/0.85)] via-[rgb(var(--scrim)/0.75)] to-[rgb(var(--scrim)/0.6)] sm:via-[rgb(var(--scrim)/0.5)] sm:to-[rgb(var(--scrim)/0.1)]" />
        }
      />
      <div className={`relative mx-auto pb-9 pt-14 sm:pb-11 sm:pt-24 ${containerClassName}`}>
        <h1 className="text-2xl font-bold tracking-tight sm:text-4xl">{title}</h1>
        <p className="mt-1.5 text-slate-100">{subtitle}</p>
      </div>
    </section>
  );
}

// Closing scene above the footer.
export function DoiFooterScene({ look }: { look: Look }) {
  return (
    <div className="relative h-72 overflow-hidden sm:h-[clamp(320px,30vw,620px)] print:hidden">
      <DoiScene
        look={look}
        lazy
        imageClassName="h-[88%] object-cover object-[70%_100%] sm:h-full lg:object-fill"
        scrim={
          !isDark(look) && (
            <div className="absolute inset-x-0 top-0 h-[22%] bg-gradient-to-b from-slate-50 to-slate-50/0" />
          )
        }
        lettering={
          look.festival && (
            <div
              className={`relative mx-auto max-w-[1400px] px-4 sm:px-6 ${
                isDark(look) ? "pt-8 sm:pt-[3.2vw]" : "pt-14 sm:pt-[6.4vw]"
              }`}
            >
              {/* daylight sky is too bright for pale lettering on its own */}
              {!isDark(look) && (
                <div className="absolute -top-10 left-[-12vw] h-[150%] w-[68vw] bg-[radial-gradient(closest-side,rgb(var(--scrim)/0.75),transparent)]" />
              )}
              <div className="relative">
                {look.festival === "christmas" ? (
                  <p className="font-display text-[clamp(2.6rem,5.4vw,5.4rem)] italic leading-none text-white [text-shadow:0_0_50px_rgb(150_195_255/0.5)]">
                    Merry Christmas
                  </p>
                ) : (
                  <div className="text-[#ffe2ac]">
                    <p className="text-sm font-medium sm:text-lg">สวัสดีปีใหม่</p>
                    <p className="font-display text-[clamp(4rem,8vw,8rem)] leading-[0.95] [text-shadow:0_0_60px_rgb(255_190_110/0.45)]">
                      {look.yearBE}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )
        }
      />
    </div>
  );
}

// Faint topology drawing behind the product grid, outside festivals.
export function NetworkMesh({ look }: { look: Look }) {
  return (
    <div
      aria-hidden="true"
      className={`net-mesh pointer-events-none absolute inset-0 print:hidden ${
        isDark(look) ? "bg-sky-200 opacity-[0.1]" : "bg-brand-700 opacity-[0.09]"
      }`}
    />
  );
}

// The look in the browser, for pages whose cached HTML may be hours old.
export function useLook(): Look | null {
  const [look, setLook] = useState<Look | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setLook(resolveLook({ season: params.get("season") ?? undefined, time: params.get("time") ?? undefined }));
  }, []);
  return look;
}
