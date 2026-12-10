"use client";

/**
 * Charts drawn on a canvas and returned as PNG (base64) for the Graphs sheet of an Excel export.
 * Our chart palette and type; thin marks, recessive grid, a legend for more than one series.
 */

export const CHART_COLORS = ["#0f5c4d", "#2e7da6", "#d98b1f", "#b3261e", "#6b5b95", "#7a8a83"];
const INK = "#17211e";
const MUTED = "#55625e";
const GRID = "#e4e3dc";
const FONT = "Calibri, 'Segoe UI', Arial, sans-serif";

export type ChartSeries = { name: string; values: (number | null)[]; color?: string };
export type ChartSpec = { title: string; subtitle?: string; labels: string[]; series: ChartSeries[]; kind: "bar" | "stacked" | "line"; unit?: string };

const W = 900;
const H = 420;
const SCALE = 2;

/** A "nice" axis maximum and step (1, 2, 2.5 or 5 x 10^n). */
function niceAxis(max: number) {
  if (!(max > 0)) return { top: 1, step: 0.25 };
  const raw = max / 5;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  return { top: Math.ceil(max / step) * step, step };
}

function short(v: number) {
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(a >= 1e10 ? 0 : 1)}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K`;
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

/** Draws the chart and returns its PNG as base64 (without the data: prefix), with its size in pixels. */
export function renderChart(spec: ChartSpec): { base64: string; width: number; height: number } {
  const canvas = document.createElement("canvas");
  canvas.width = W * SCALE;
  canvas.height = H * SCALE;
  const g = canvas.getContext("2d")!;
  g.scale(SCALE, SCALE);
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, W, H);

  // Title and subtitle
  g.fillStyle = INK;
  g.font = `bold 17px ${FONT}`;
  g.textBaseline = "top";
  g.fillText(spec.title, 24, 18);
  if (spec.subtitle) {
    g.fillStyle = MUTED;
    g.font = `12px ${FONT}`;
    g.fillText(spec.subtitle, 24, 40);
  }

  // Legend (more than one series): squares and names, top right
  const series = spec.series.map((s, i) => ({ ...s, color: s.color ?? CHART_COLORS[i % CHART_COLORS.length]! }));
  if (series.length > 1) {
    g.font = `12px ${FONT}`;
    let x = W - 24;
    const y = 22;
    for (const s of [...series].reverse()) {
      const w = g.measureText(s.name).width;
      x -= w;
      g.fillStyle = MUTED;
      g.fillText(s.name, x, y);
      x -= 16;
      g.fillStyle = s.color;
      g.fillRect(x, y + 1, 10, 10);
      x -= 14;
    }
  }

  // Plot area
  const left = 70;
  const right = W - 24;
  const top = 70;
  const bottom = H - 48;
  const n = Math.max(1, spec.labels.length);
  const totals = spec.labels.map((_, i) => (spec.kind === "stacked" ? series.reduce((s, x) => s + Math.max(0, x.values[i] ?? 0), 0) : Math.max(0, ...series.map((x) => x.values[i] ?? 0))));
  const { top: axisTop, step } = niceAxis(Math.max(0, ...totals));
  const y = (v: number) => bottom - (v / axisTop) * (bottom - top);

  // Grid and y labels
  g.font = `11px ${FONT}`;
  g.textBaseline = "middle";
  g.textAlign = "right";
  for (let v = 0; v <= axisTop + step / 2; v += step) {
    g.strokeStyle = v === 0 ? "#b9b8ae" : GRID;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(left, Math.round(y(v)) + 0.5);
    g.lineTo(right, Math.round(y(v)) + 0.5);
    g.stroke();
    g.fillStyle = MUTED;
    g.fillText(short(v), left - 8, y(v));
  }
  if (spec.unit) {
    g.save();
    g.translate(16, (top + bottom) / 2);
    g.rotate(-Math.PI / 2);
    g.textAlign = "center";
    g.fillStyle = MUTED;
    g.fillText(spec.unit, 0, 0);
    g.restore();
  }

  // X labels
  const band = (right - left) / n;
  g.textAlign = "center";
  g.textBaseline = "top";
  g.fillStyle = MUTED;
  spec.labels.forEach((l, i) => g.fillText(l, left + band * (i + 0.5), bottom + 8));

  if (spec.kind === "line") {
    series.forEach((s) => {
      g.strokeStyle = s.color;
      g.lineWidth = 2;
      g.beginPath();
      let started = false;
      s.values.forEach((v, i) => {
        if (v === null || v === undefined) {
          started = false;
          return;
        }
        const px = left + band * (i + 0.5);
        if (!started) g.moveTo(px, y(v));
        else g.lineTo(px, y(v));
        started = true;
      });
      g.stroke();
      s.values.forEach((v, i) => {
        if (v === null || v === undefined) return;
        const px = left + band * (i + 0.5);
        g.beginPath();
        g.arc(px, y(v), 4, 0, Math.PI * 2);
        g.fillStyle = "#ffffff";
        g.fill();
        g.lineWidth = 2;
        g.strokeStyle = s.color;
        g.stroke();
      });
    });
  } else {
    const gap = 2;
    const groupW = Math.min(64, band * 0.7);
    spec.labels.forEach((_, i) => {
      const cx = left + band * (i + 0.5);
      if (spec.kind === "stacked") {
        let base = 0;
        series.forEach((s) => {
          const v = Math.max(0, s.values[i] ?? 0);
          if (!v) return;
          const y0 = y(base);
          const y1 = y(base + v);
          g.fillStyle = s.color;
          g.fillRect(cx - groupW / 2, y1, groupW, Math.max(0, y0 - y1 - gap));
          base += v;
        });
      } else {
        const bw = (groupW - gap * (series.length - 1)) / series.length;
        series.forEach((s, k) => {
          const v = Math.max(0, s.values[i] ?? 0);
          if (!v) return;
          g.fillStyle = s.color;
          g.fillRect(cx - groupW / 2 + k * (bw + gap), y(v), bw, bottom - y(v));
        });
      }
    });
  }

  return { base64: canvas.toDataURL("image/png").split(",")[1]!, width: W, height: H };
}
