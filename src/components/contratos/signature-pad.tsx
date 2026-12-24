"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/** Draw a signature with finger, pen or mouse. Reports a cropped transparent PNG, or null while empty. */
export function SignaturePad({ onChange, className }: { onChange: (png: string | null) => void; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    // The drawing buffer is fixed once, so rotating the phone keeps the strokes.
    const r = c.getBoundingClientRect();
    c.width = Math.round((r.width || 480) * 2);
    c.height = Math.round((r.height || 160) * 2);
  }, []);

  const at = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = e.currentTarget;
    const r = c.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * c.width, y: ((e.clientY - r.top) / r.height) * c.height };
  };
  const stroke = (c: HTMLCanvasElement, a: { x: number; y: number }, b: { x: number; y: number }) => {
    const g = c.getContext("2d");
    if (!g) return;
    g.strokeStyle = "#1b1b6b";
    g.lineWidth = 5;
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(a.x, a.y);
    g.lineTo(b.x, b.y);
    g.stroke();
  };

  const exportPng = () => {
    const c = ref.current;
    const g = c?.getContext("2d");
    if (!c || !g) return;
    const { data, width, height } = g.getImageData(0, 0, c.width, c.height);
    let [x0, y0, x1, y1] = [width, height, -1, -1];
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++)
        if (data[(y * width + x) * 4 + 3]) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
    // A dot or a tap is not a signature.
    if (x1 - x0 < 40) return onChange(null);
    const out = document.createElement("canvas");
    const k = Math.min(1, 900 / (x1 - x0 + 1));
    out.width = Math.ceil((x1 - x0 + 1) * k);
    out.height = Math.ceil((y1 - y0 + 1) * k);
    out.getContext("2d")!.drawImage(c, x0, y0, x1 - x0 + 1, y1 - y0 + 1, 0, 0, out.width, out.height);
    onChange(out.toDataURL("image/png"));
  };

  const clear = () => {
    const c = ref.current;
    c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
    setEmpty(true);
    onChange(null);
  };

  return (
    <div className={cn("space-y-1", className)}>
      <div className="relative">
        <canvas
          ref={ref}
          role="img"
          aria-label="Recuadro para dibujar la firma"
          className="h-40 w-full touch-none rounded-lg border bg-white"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            const p = at(e);
            last.current = p;
            setEmpty(false);
            stroke(e.currentTarget, p, { x: p.x + 0.1, y: p.y });
          }}
          onPointerMove={(e) => {
            if (!last.current) return;
            const p = at(e);
            stroke(e.currentTarget, last.current, p);
            last.current = p;
          }}
          onPointerUp={() => {
            last.current = null;
            exportPng();
          }}
          onPointerCancel={() => {
            last.current = null;
            exportPng();
          }}
        />
        {empty && (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-neutral-400">
            Dibuja aquí la firma
          </span>
        )}
      </div>
      <button type="button" onClick={clear} disabled={empty} className="text-xs text-muted-foreground underline disabled:opacity-40">
        Borrar y dibujar de nuevo
      </button>
    </div>
  );
}
