import { Figtree } from "next/font/google";

/** Brand typeface for headlines in ads; the CRM itself uses Inter. */
export const figtree = Figtree({ subsets: ["latin"], weight: "800", preload: false });

/** Images are JPEGs of this width. Ads are square: Meta accepts the shape in every feed. */
export const AD_SIZE = 1080;
const MIN_PHOTO = 600;

const FONT = (px: number, family = figtree.style.fontFamily) => `800 ${px}px ${family}`;

/** Brand mosaic, on a 320 × 160 grid. */
const SHAPES: [string, string][] = [
  ["M0 0h80a80 80 0 0 1-80 80z", "#7ed957"],
  ["M80 40a40 40 0 1 0 80 0a40 40 0 1 0-80 0z", "#ffffff"],
  ["M160 80V40a40 40 0 0 1 40-40h40v40a40 40 0 0 1-40 40z", "#1f7a35"],
  ["M240 0h80v80a80 80 0 0 1-80-80z", "#7ed957"],
  ["M240 120a40 40 0 1 0 80 0a40 40 0 1 0-80 0z", "#f5821f"],
  ["M160 160a80 80 0 0 1 80-80v80z", "#7ed957"],
];

/** Splits on spaces, and inside a word only when it does not fit on its own line. */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= width) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const ch of word) {
      if (line && ctx.measureText(line + ch).width > width) {
        lines.push(line);
        line = "";
      }
      line += ch;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Draws the default artwork: brand mosaic above the headline. */
export async function drawArtwork(canvas: HTMLCanvasElement, headline: string, height = AD_SIZE): Promise<void> {
  // Only the real family: its fallback is a local font that some phones lack, and that would reject the load early.
  const [family] = figtree.style.fontFamily.split(",");
  await document.fonts.load(FONT(100, family), headline || "a").catch(() => undefined);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Este navegador no puede crear la imagen.");
  canvas.width = AD_SIZE;
  canvas.height = height;
  ctx.fillStyle = "#165c27";
  ctx.fillRect(0, 0, AD_SIZE, height);
  const scale = AD_SIZE / 320;
  ctx.save();
  ctx.scale(scale, scale);
  for (const [path, color] of SHAPES) {
    ctx.fillStyle = color;
    ctx.fill(new Path2D(path));
  }
  ctx.restore();

  const top = 160 * scale;
  const pad = 68;
  const room = height - top - pad * 2;
  let size = 122;
  let lines: string[];
  do {
    ctx.font = FONT(size);
    lines = wrap(ctx, headline, AD_SIZE - pad * 2);
    if (lines.length * size * 1.04 <= room) break;
    size -= 6;
  } while (size > 40);
  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "top";
  const lead = size * 1.04;
  const start = top + pad + Math.max(0, (room - lines.length * lead) / 2);
  lines.forEach((l, i) => ctx.fillText(l, pad, start + i * lead));
}

export function toJpeg(canvas: HTMLCanvasElement): Promise<File> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(new File([blob], "imagen.jpg", { type: "image/jpeg" })) : reject(new Error("No se pudo crear la imagen."))),
      "image/jpeg",
      0.9,
    ),
  );
}

/** Crops the chosen photo, centred, to the size of the ad or post. */
export async function photoToAd(file: File, height = AD_SIZE): Promise<File> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("No se pudo abrir la imagen. Prueba con una foto JPG o PNG.");
  });
  if (Math.min(bitmap.width, bitmap.height) < MIN_PHOTO) {
    bitmap.close();
    throw new Error(`La imagen es muy pequeña: necesita al menos ${MIN_PHOTO} píxeles por lado.`);
  }
  const canvas = document.createElement("canvas");
  canvas.width = AD_SIZE;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Este navegador no puede crear la imagen.");
  // A transparent PNG would turn black as a JPEG.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, AD_SIZE, height);
  const scale = Math.max(AD_SIZE / bitmap.width, height / bitmap.height);
  const w = bitmap.width * scale;
  const h = bitmap.height * scale;
  ctx.drawImage(bitmap, (AD_SIZE - w) / 2, (height - h) / 2, w, h);
  bitmap.close();
  return toJpeg(canvas);
}
