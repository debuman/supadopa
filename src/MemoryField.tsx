import { useEffect, useRef } from "react";

// A sampled torus knot, projected orthographically into the vault header.
export function MemoryField() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current,
      ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    const ratio = 2;
    el.width = 520 * ratio;
    el.height = 182 * ratio;
    ctx.scale(ratio, ratio);
    const dots: { x: number; y: number; z: number }[] = [];
    for (let i = 0; i < 340; i++) {
      const t = (i * Math.PI * 2) / 340;
      for (let j = 0; j < 32; j++) {
        const a = (j * Math.PI * 2) / 32;
        const r = 1.4 + 0.57 * Math.cos(3 * t) + 0.2 * Math.cos(a);
        const x = r * Math.cos(2 * t),
          y = r * Math.sin(2 * t),
          z = 0.69 * Math.sin(3 * t) + 0.2 * Math.sin(a);
        dots.push({
          x: 260 + x * 86 + y * 20,
          y: 91 + y * 23 - z * 54 - x * 8,
          z: y * 0.55 + z * 0.5,
        });
      }
    }
    dots.sort((a, b) => a.z - b.z);
    for (const d of dots) {
      const f = Math.min(1, Math.max(0.12, (d.z + 1.6) / 2.9));
      ctx.fillStyle =
        "rgba(" +
        Math.round(45 + 95 * f) +
        "," +
        Math.round(115 + 135 * f) +
        "," +
        Math.round(76 + 102 * f) +
        "," +
        (0.32 + 0.6 * f) +
        ")";
      ctx.fillRect(d.x, d.y, 0.8 + f * 0.5, 0.8 + f * 0.5);
    }
  }, []);
  return <canvas className="field" ref={canvas} aria-hidden="true" />;
}
