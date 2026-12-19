import { useEffect, useLayoutEffect, useRef } from "react";
import { BASES, BASE_R, BOUNDS, CELLS, DISTRICT, DISTRICT_CENTER, DISTRICT_NAMES, LANDMARKS, N, playable, xOf, yOf } from "../game/map";
import { canSpawn, costOf, spawnCells } from "../game/rules";
import { activeEvent } from "../game/events";
import type { GameStore } from "../game/store";
import { TEAMS } from "../game/teams";

export interface Focus { n: number; cell?: number; fit?: boolean }

interface Props {
  store: GameStore;
  interactive?: boolean;
  team?: number | null;
  me?: string;
  spawnMode?: boolean;
  labels?: boolean;
  targets?: number[];
  focus?: Focus;
  onTap?: (cell: number) => void;
  onLongPress?: (cell: number) => void;
}

// İlçe zeminleri: iki koyu ton dönüşümlü, ilçeler fark edilsin ama göz yormasın
const FLOOR: [number, number, number][] = [[38, 30, 66], [46, 37, 78]];

/** Kenar çizgileri: bir hücre `inA`, komşusu değilse aradaki kenar */
function edges(inA: (c: number) => boolean): Path2D {
  const p = new Path2D();
  for (let c = 0; c < CELLS; c++) {
    if (!inA(c)) continue;
    const x = xOf(c), y = yOf(c);
    if (x === 0 || !inA(c - 1)) { p.moveTo(x, y); p.lineTo(x, y + 1); }
    if (x === N - 1 || !inA(c + 1)) { p.moveTo(x + 1, y); p.lineTo(x + 1, y + 1); }
    if (y === 0 || !inA(c - N)) { p.moveTo(x, y); p.lineTo(x + 1, y); }
    if (y === N - 1 || !inA(c + N)) { p.moveTo(x, y + 1); p.lineTo(x + 1, y + 1); }
  }
  return p;
}
const OUTLINE = edges(playable);
const DISTRICT_EDGES = DISTRICT_NAMES.map((_, d) => edges((c) => DISTRICT[c] === d + 1));

export function MapView(props: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const p = useRef(props);
  useLayoutEffect(() => { p.current = props; });
  const cam = useRef({ unit: 4, ox: 0, oy: 0, w: 1, h: 1, fitted: false });
  const dirty = useRef(true);
  const press = useRef<{ cell: number; at: number } | null>(null);
  const hover = useRef<number | null>(null);

  // kamera odak komutları
  useEffect(() => {
    const f = props.focus;
    if (!f) return;
    const c = cam.current;
    if (f.fit || f.cell === undefined) fit();
    else {
      c.unit = Math.max(c.unit, Math.min(c.w, c.h) / 34);
      c.ox = xOf(f.cell) + 0.5 - c.w / c.unit / 2;
      c.oy = yOf(f.cell) + 0.5 - c.h / c.unit / 2;
      clamp();
    }
    dirty.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.focus?.n]);

  function fit() {
    const c = cam.current;
    const bw = BOUNDS.x1 - BOUNDS.x0, bh = BOUNDS.y1 - BOUNDS.y0;
    c.unit = Math.min(c.w / (bw + 2), c.h / (bh + 2));
    c.ox = BOUNDS.x0 - (c.w / c.unit - bw) / 2;
    c.oy = BOUNDS.y0 - (c.h / c.unit - bh) / 2;
  }
  function clamp() {
    const c = cam.current;
    const minUnit = Math.min(c.w / (BOUNDS.x1 - BOUNDS.x0 + 2), c.h / (BOUNDS.y1 - BOUNDS.y0 + 2));
    c.unit = Math.max(minUnit, Math.min(48, c.unit));
    const vw = c.w / c.unit, vh = c.h / c.unit;
    const cx = (BOUNDS.x0 + BOUNDS.x1) / 2, cy = (BOUNDS.y0 + BOUNDS.y1) / 2;
    const bw = BOUNDS.x1 - BOUNDS.x0, bh = BOUNDS.y1 - BOUNDS.y0;
    c.ox = vw >= bw ? cx - vw / 2 : Math.max(BOUNDS.x0 - 2, Math.min(BOUNDS.x1 + 2 - vw, c.ox));
    c.oy = vh >= bh ? cy - vh / 2 : Math.max(BOUNDS.y0 - 2, Math.min(BOUNDS.y1 + 2 - vh, c.oy));
  }

  useEffect(() => {
    const wrap = wrapRef.current!, canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    const layer = document.createElement("canvas");
    layer.width = N; layer.height = N;
    const lctx = layer.getContext("2d")!;
    const img = lctx.createImageData(N, N);
    let layerKey = "";
    let dpr = 1, raf = 0;

    const resize = () => {
      const r = wrap.getBoundingClientRect();
      dpr = Math.min(2, window.devicePixelRatio || 1);
      const c = cam.current;
      c.w = Math.max(1, r.width); c.h = Math.max(1, r.height);
      canvas.width = Math.floor(c.w * dpr); canvas.height = Math.floor(c.h * dpr);
      canvas.style.width = c.w + "px"; canvas.style.height = c.h + "px";
      if (!c.fitted) { fit(); c.fitted = true; }
      clamp();
      dirty.current = true;
    };
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    resize();
    const unsub = props.store.subscribe(() => { dirty.current = true; });

    const buildLayer = () => {
      const { store, team, interactive, spawnMode } = p.current;
      const key = `${store.version}|${team}|${spawnMode}|${store.pending.size}`;
      if (key === layerKey) return;
      layerKey = key;
      const d = img.data, cells = store.cells;
      const my = interactive && team != null ? team + 1 : 0;
      for (let c = 0; c < CELLS; c++) {
        const o = c * 4;
        const dist = DISTRICT[c];
        if (!dist) { d[o + 3] = 0; continue; }
        const v = cells[c];
        let col: [number, number, number] = v ? TEAMS[v - 1].rgb : FLOOR[dist % 2];
        const pend = store.pending.get(c);
        if (spawnMode && interactive) {
          // doğma: dolu yerler kararır, boşlar sadece hafifçe aydınlanır (takım rengi değil: sahipli sanılmasın)
          // doğulabilir boş yerler belirgin parlar (nötr açık renk + piksel deseni: takım rengi değil, sahipli sanılmasın)
          if (v) col = [col[0] * 0.3, col[1] * 0.3, col[2] * 0.3];
          else if (canSpawn(cells, c)) col = mix(col, [236, 230, 255], ((c >> 7) + c) % 2 ? 0.42 : 0.3);
        } else if (pend) {
          col = mix(col, TEAMS[pend - 1].rgb, 0.6);
        } else if (my && v !== my && costOf(cells, c, my)) {
          // alabileceğim sınır hücreleri hafifçe takım rengine çalar
          col = mix(col, TEAMS[my - 1].rgb, v ? 0.2 : 0.32);
        }
        d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = 255;
      }
      lctx.putImageData(img, 0, 0);
    };

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const now = Date.now();
      const { store, team, interactive, spawnMode, labels, targets, me } = p.current;
      const ev = spawnMode ? null : activeEvent(now);
      const animating = store.flashes.size > 0 || store.pings.length > 0 || !!targets?.length || !!ev || press.current !== null;
      if (!dirty.current && !animating) return;
      dirty.current = false;
      buildLayer();
      const c = cam.current, u = c.unit;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(u * dpr, 0, 0, u * dpr, -c.ox * u * dpr, -c.oy * u * dpr);
      ctx.imageSmoothingEnabled = false;

      // dış parıltı + harita
      ctx.save();
      ctx.shadowColor = "rgba(131,110,249,0.6)";
      ctx.shadowBlur = 16 * dpr;
      ctx.strokeStyle = "rgba(170,150,255,0.9)";
      ctx.lineWidth = Math.max(0.15, 1.6 / u);
      ctx.stroke(OUTLINE);
      ctx.restore();
      ctx.drawImage(layer, 0, 0);
      if (labels) {
        ctx.strokeStyle = "rgba(8,5,20,0.7)";
        ctx.lineWidth = Math.max(0.1, 1.2 / u);
        for (const e of DISTRICT_EDGES) ctx.stroke(e);
      }
      ctx.strokeStyle = "rgba(190,175,255,0.95)";
      ctx.lineWidth = Math.max(0.15, 1.5 / u);
      ctx.stroke(OUTLINE);

      // yakınlaşınca ızgara
      if (u > 12) {
        ctx.strokeStyle = "rgba(0,0,0,0.2)";
        ctx.lineWidth = 1 / u;
        ctx.beginPath();
        const x0 = Math.floor(c.ox), y0 = Math.floor(c.oy), x1 = Math.ceil(c.ox + c.w / u), y1 = Math.ceil(c.oy + c.h / u);
        for (let x = x0; x <= x1; x++) { ctx.moveTo(x, y0); ctx.lineTo(x, y1); }
        for (let y = y0; y <= y1; y++) { ctx.moveTo(x0, y); ctx.lineTo(x1, y); }
        ctx.stroke();
      }

      // yeni boyanan hücreler kısa bir parıltı
      for (const [cell, t] of store.flashes) {
        const age = now - t;
        if (age > 800) { store.flashes.delete(cell); continue; }
        ctx.fillStyle = `rgba(255,255,255,${(0.7 * (1 - age / 800)).toFixed(2)})`;
        ctx.fillRect(xOf(cell), yOf(cell), 1, 1);
      }

      // canlı olay hedefi nabız gibi atar
      const pulse = 0.55 + 0.45 * Math.sin(now / 170);
      if (ev?.kind === "district") {
        ctx.save();
        ctx.shadowColor = "#ffd84d"; ctx.shadowBlur = 12 * dpr;
        ctx.strokeStyle = `rgba(255,216,77,${pulse.toFixed(2)})`;
        ctx.lineWidth = Math.max(0.3, 3 / u);
        ctx.stroke(DISTRICT_EDGES[ev.target]);
        ctx.restore();
      }
      if (ev?.kind === "landmark") {
        const l = LANDMARKS[ev.target];
        ctx.beginPath();
        ctx.arc(xOf(l.cell) + 0.5, yOf(l.cell) + 0.5, Math.max(3, 22 / u) * (1 + 0.2 * pulse), 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255,216,77,${pulse.toFixed(2)})`;
        ctx.lineWidth = Math.max(0.3, 3 / u);
        ctx.stroke();
      }

      // üsler
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      BASES.forEach((b, t) => {
        const s = BASE_R * 2 + 1, x = xOf(b) - BASE_R, y = yOf(b) - BASE_R;
        ctx.strokeStyle = "rgba(255,255,255,0.9)";
        ctx.lineWidth = Math.max(0.2, 2 / u);
        ctx.strokeRect(x, y, s, s);
        ctx.font = `${Math.max(2.4, 15 / u)}px "Segoe UI Emoji","Apple Color Emoji",sans-serif`;
        ctx.fillText(TEAMS[t].emoji, x + s / 2, y + s / 2 + 0.15);
      });

      // simge noktalar
      ctx.globalAlpha = spawnMode ? 0.3 : 1;
      for (const l of LANDMARKS) {
        const x = xOf(l.cell) + 0.5, y = yOf(l.cell) + 0.5, r = Math.max(1.6, 11 / u);
        const v = store.cells[l.cell];
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(12,8,30,0.85)";
        ctx.fill();
        ctx.strokeStyle = v ? TEAMS[v - 1].color : "rgba(255,255,255,0.6)";
        ctx.lineWidth = Math.max(0.25, 2 / u);
        ctx.stroke();
        ctx.font = `${r * 1.1}px "Segoe UI Emoji","Apple Color Emoji",sans-serif`;
        ctx.fillText(l.emoji, x, y + r * 0.08);
      }
      ctx.globalAlpha = 1;

      // ilçe adları (projeksiyon)
      if (labels) {
        ctx.font = `600 ${Math.max(1.6, 11 / u)}px system-ui, sans-serif`;
        ctx.lineWidth = 3 / u;
        DISTRICT_NAMES.forEach((name, d) => {
          const { x, y } = DISTRICT_CENTER[d];
          ctx.strokeStyle = "rgba(10,6,24,0.85)";
          ctx.strokeText(name, x + 0.5, y + 0.5);
          ctx.fillStyle = "rgba(255,255,255,0.85)";
          ctx.fillText(name, x + 0.5, y + 0.5);
        });
      }

      // doğma noktaları: oyuncu kendi takımını, projeksiyon hepsini görür
      for (const s of store.spawns.values()) {
        if (interactive && team != null && s.team !== team) continue;
        if (store.cells[s.center] !== s.team + 1) continue;
        const x = xOf(s.center), y = yOf(s.center);
        const mine = me && s.player.toLowerCase() === me.toLowerCase();
        ctx.strokeStyle = mine ? "#fff" : "rgba(255,255,255,0.7)";
        ctx.lineWidth = Math.max(0.15, (mine ? 2.5 : 1.5) / u);
        ctx.strokeRect(x + 0.1, y + 0.1, 0.8, 0.8);
        const name = store.names.get(s.player.toLowerCase());
        if (name && u >= 6) {
          ctx.font = `600 ${11 / u}px system-ui, sans-serif`;
          ctx.lineWidth = 3 / u;
          ctx.strokeStyle = "rgba(0,0,0,0.75)";
          ctx.strokeText(name, x + 0.5, y + 1.2 + 6 / u);
          ctx.fillStyle = "#fff";
          ctx.fillText(name, x + 0.5, y + 1.2 + 6 / u);
        }
      }

      // takım sinyalleri: genişleyen halka
      for (const pg of store.pings) {
        const age = (now - pg.at) / 1000;
        if (age > 10 || (interactive && team != null && pg.team !== team)) continue;
        const ph = (age % 1.2) / 1.2;
        ctx.beginPath();
        ctx.arc(xOf(pg.cell) + 0.5, yOf(pg.cell) + 0.5, Math.max(1, 6 / u) + ph * Math.max(4, 30 / u), 0, Math.PI * 2);
        ctx.strokeStyle = TEAMS[pg.team].glow;
        ctx.globalAlpha = 1 - ph;
        ctx.lineWidth = Math.max(0.3, 3 / u);
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.font = `${Math.max(2, 16 / u)}px "Segoe UI Emoji",sans-serif`;
        ctx.fillText(pg.kind === 1 ? "⚔️" : "📍", xOf(pg.cell) + 0.5, yOf(pg.cell) - Math.max(1, 8 / u));
      }

      // süren saldırıların hedefleri
      if (targets?.length && team != null) {
        const spin = (now / 500) % (Math.PI * 2);
        for (const t of targets) {
          if (t < 0) continue;
          ctx.beginPath();
          ctx.arc(xOf(t) + 0.5, yOf(t) + 0.5, Math.max(2, 14 / u), spin, spin + Math.PI * 1.4);
          ctx.strokeStyle = TEAMS[team].glow;
          ctx.lineWidth = Math.max(0.3, 3 / u);
          ctx.stroke();
        }
      }

      // doğma önizlemesi (fareyle gezerken)
      if (spawnMode && interactive && team != null && hover.current !== null) {
        const h = hover.current;
        const ok = canSpawn(store.cells, h);
        ctx.fillStyle = ok ? TEAMS[team].glow + "bb" : "rgba(255,80,80,0.5)";
        for (const cc of ok ? spawnCells(store.cells, h) : [h]) ctx.fillRect(xOf(cc), yOf(cc), 1, 1);
      }

      // basılı tutma ilerleme halkası
      if (press.current) {
        const k = Math.min(1, (now - press.current.at) / 550);
        ctx.beginPath();
        ctx.arc(xOf(press.current.cell) + 0.5, yOf(press.current.cell) + 0.5, Math.max(2, 18 / u), -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2);
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = Math.max(0.3, 3 / u);
        ctx.stroke();
      }
    };
    raf = requestAnimationFrame(draw);

    // ---------------------------------------------------- dokunma / fare
    const pts = new Map<number, { x: number; y: number }>();
    let start: { x: number; y: number; ox: number; oy: number } | null = null;
    let pinch: { d: number; unit: number; mx: number; my: number; ox: number; oy: number } | null = null;
    let moved = false;
    let longTimer = 0;

    const cellAt = (cx: number, cy: number) => {
      const r = canvas.getBoundingClientRect(), c = cam.current;
      const x = Math.floor(c.ox + (cx - r.left) / c.unit), y = Math.floor(c.oy + (cy - r.top) / c.unit);
      return x < 0 || y < 0 || x >= N || y >= N ? -1 : y * N + x;
    };
    const cancelPress = () => { clearTimeout(longTimer); press.current = null; };

    const down = (e: PointerEvent) => {
      if (e.isPrimary) pts.clear();
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { canvas.setPointerCapture(e.pointerId); } catch { /* sentetik olay */ }
      const c = cam.current;
      if (pts.size === 1) {
        start = { x: e.clientX, y: e.clientY, ox: c.ox, oy: c.oy };
        moved = false;
        const cell = cellAt(e.clientX, e.clientY);
        if (p.current.interactive && cell >= 0 && playable(cell) && p.current.onLongPress && !p.current.spawnMode) {
          press.current = { cell, at: Date.now() };
          longTimer = window.setTimeout(() => {
            if (!moved && press.current) { p.current.onLongPress?.(press.current.cell); moved = true; }
            press.current = null;
          }, 550);
        }
      } else if (pts.size === 2) {
        cancelPress();
        const [a, b] = [...pts.values()];
        const r = canvas.getBoundingClientRect();
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), unit: c.unit, mx: (a.x + b.x) / 2 - r.left, my: (a.y + b.y) / 2 - r.top, ox: c.ox, oy: c.oy };
        moved = true;
      }
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && !pts.size) {
        const cell = cellAt(e.clientX, e.clientY);
        if (cell !== hover.current) { hover.current = cell >= 0 ? cell : null; dirty.current = true; }
      }
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const c = cam.current;
      if (pinch && pts.size >= 2) {
        const [a, b] = [...pts.values()];
        const k = Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, pinch.d);
        const wx = pinch.ox + pinch.mx / pinch.unit, wy = pinch.oy + pinch.my / pinch.unit;
        c.unit = pinch.unit * k;
        clamp();
        c.ox = wx - pinch.mx / c.unit; c.oy = wy - pinch.my / c.unit;
        clamp();
      } else if (start) {
        const dx = e.clientX - start.x, dy = e.clientY - start.y;
        if (!moved && Math.hypot(dx, dy) > 8) { moved = true; cancelPress(); }
        if (moved) { c.ox = start.ox - dx / c.unit; c.oy = start.oy - dy / c.unit; clamp(); }
      }
      dirty.current = true;
    };
    const up = (e: PointerEvent) => {
      const wasTap = pts.size === 1 && !moved && start !== null;
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (wasTap && press.current) {
        cancelPress();
        const cell = cellAt(e.clientX, e.clientY);
        if (cell >= 0 && playable(cell)) p.current.onTap?.(cell);
      }
      cancelPress();
      if (!pts.size) start = null;
      dirty.current = true;
    };
    const tapNoLong = (e: PointerEvent) => {
      // basılı tutma kurulmadığında (doğma modu) da dokunuşu yakala
      if (press.current || moved || pts.size !== 1 || !start) return;
      const cell = cellAt(e.clientX, e.clientY);
      if (cell >= 0 && playable(cell)) p.current.onTap?.(cell);
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const c = cam.current, r = canvas.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      const wx = c.ox + mx / c.unit, wy = c.oy + my / c.unit;
      c.unit *= Math.exp(-e.deltaY * 0.0015);
      clamp();
      c.ox = wx - mx / c.unit; c.oy = wy - my / c.unit;
      clamp();
      dirty.current = true;
    };
    const leave = () => { hover.current = null; dirty.current = true; };
    const upAll = (e: PointerEvent) => { tapNoLong(e); up(e); };

    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", upAll);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("pointerleave", leave);
    canvas.addEventListener("wheel", wheel, { passive: false });
    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); unsub(); clearTimeout(longTimer);
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", upAll);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("pointerleave", leave);
      canvas.removeEventListener("wheel", wheel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.store]);

  // prop değişince yeniden çiz
  useEffect(() => { dirty.current = true; });

  return (
    <div ref={wrapRef} className="mapview">
      <canvas ref={canvasRef} style={{ touchAction: "none", cursor: props.interactive ? "crosshair" : "default" }} />
    </div>
  );
}

function mix(a: [number, number, number], b: [number, number, number], k: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}
