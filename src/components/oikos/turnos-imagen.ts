import { BRAND } from "@/lib/brand";
import { coverage, forNotice, groupByDay, missing, shiftHours, type Shift } from "@/lib/oikos/turnos";

const W = 1080;
const H = 1920;
const BLUE = "#0546b2";
const TOP = 520;
const BOTTOM = H - 200;

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("No se pudo cargar el logo."));
    img.src = src;
  });

/** Story-size pictures (1080×1920) of the shifts; as many as the list needs. */
export async function noticeImages(shifts: Shift[], o: { title: string; names: boolean; onlyOpen: boolean }): Promise<Blob[]> {
  const mark = await loadImage(BRAND.mark!.src);
  const font = getComputedStyle(document.body).fontFamily;
  type Line = { day: string } | { shift: Shift };
  const pages: Line[][] = [[]];
  let y = TOP;
  for (const d of groupByDay(forNotice(shifts, o.onlyOpen))) {
    d.shifts.forEach((shift, i) => {
      const needsDay = i === 0;
      const height = (needsDay ? 90 : 0) + 76;
      if (y + height > BOTTOM) {
        pages.push([]);
        y = TOP;
      }
      const page = pages[pages.length - 1];
      if (needsDay || page.length === 0) {
        page.push({ day: d.label });
        y += 90;
      }
      page.push({ shift });
      y += 76;
    });
  }

  return Promise.all(
    pages.map(async (lines, n) => {
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const c = canvas.getContext("2d")!;
      const text = (s: string, x: number, at: number, size: number, weight: number, color: string, align: CanvasTextAlign = "left", max?: number) => {
        c.font = `${weight} ${size}px ${font}`;
        c.fillStyle = color;
        c.textAlign = align;
        let out = s;
        while (max && c.measureText(out).width > max && out.length > 2) out = `${out.slice(0, -2).trimEnd()}…`;
        c.fillText(out, x, at);
      };
      c.fillStyle = "#ffffff";
      c.fillRect(0, 0, W, H);
      c.drawImage(mark, 80, 150, 125, 120);
      text(BRAND.name, 235, 228, 52, 600, "#1d1d1f");
      text(o.title, 80, 400, 76, 700, BLUE, "left", W - 160);
      let at = TOP;
      for (const l of lines) {
        if ("day" in l) {
          text(l.day, 80, at + 46, 40, 700, "#1d1d1f", "left", W - 160);
          at += 90;
          continue;
        }
        const open = missing(l.shift) > 0;
        c.fillStyle = open ? "#e2ebfb" : "#f5f5f7";
        c.beginPath();
        c.roundRect(80, at - 8, W - 160, 64, 16);
        c.fill();
        text(shiftHours(l.shift), 108, at + 36, 34, 600, open ? BLUE : "#6e6e73");
        text(coverage(l.shift, o.names), W - 108, at + 36, 32, open ? 600 : 400, open ? BLUE : "#6e6e73", "right", 540);
        at += 76;
      }
      if (pages.length > 1) text(`${n + 1} de ${pages.length}`, W - 80, H - 100, 30, 400, "#6e6e73", "right");
      return new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("No se pudo crear la imagen."))), "image/png"));
    }),
  );
}
