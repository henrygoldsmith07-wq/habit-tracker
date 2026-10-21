/*
 * Generates the Habit PNG icons from the exact geometry of public/logo.svg,
 * with no image dependency and no network.
 *
 * Why this exists: the PWA manifest only advertised a single SVG icon, and the
 * layout pointed apple-touch-icon at that same SVG. iOS refuses SVG for a touch
 * icon, so "Add to Home Screen" on iPhone fell back to a screenshot of the page
 * instead of the brand mark; Android's install prompt likewise wants raster
 * 192×512 and a maskable icon. Committing the generated PNGs keeps the
 * advertised PWA capability real rather than aspirational.
 *
 * The mark is rasterised by evaluating the very shapes in logo.svg:
 *   - a filled circle, #18181b, r=22 centred at (24,24)
 *   - a checkmark stroke, #10b981, width 5, from (14,25.5) → (20.5,32) → (34,17)
 * Each output pixel is 3×3 supersampled so the edges are anti-aliased rather
 * than stepped. Re-run with `node scripts/generate-icons.mjs` after any logo
 * change; the PNGs it writes are committed, so a fresh checkout needs no build
 * step.
 *
 * PNG is written from scratch (IHDR/IDAT/IEND + CRC-32) over zlib deflate —
 * the only stdlib needed for a valid RGBA PNG.
 */
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "public");

const CIRCLE = { cx: 24, cy: 24, r: 22, color: [0x18, 0x18, 0x1b] };
const STROKE = { width: 5, color: [0x10, 0xb9, 0x81] };
const CHECK_POINTS = [
  [14, 25.5],
  [20.5, 32],
  [34, 17],
];
const SSAA = 3;

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function checkDistance(sx, sy) {
  let best = Infinity;
  for (let i = 0; i < CHECK_POINTS.length - 1; i += 1) {
    const [ax, ay] = CHECK_POINTS[i];
    const [bx, by] = CHECK_POINTS[i + 1];
    best = Math.min(best, distToSegment(sx, sy, ax, ay, bx, by));
  }
  return best;
}

/**
 * Colour one sample in SVG coordinates. `scale` maps SVG units to output
 * pixels; `ox/oy` translate so the logo can be centred. `background`, when
 * given, is an opaque [r,g,b] that fills the whole canvas (for icons that must
 * be full-bleed); otherwise the canvas stays transparent.
 */
function sampleColour(px, py, scale, ox, oy, background) {
  const sx = (px - ox) / scale;
  const sy = (py - oy) / scale;
  const inCircle = (sx - CIRCLE.cx) ** 2 + (sy - CIRCLE.cy) ** 2 <= CIRCLE.r * CIRCLE.r;
  const inStroke = checkDistance(sx, sy) <= STROKE.width / 2;
  let color;
  if (inStroke) color = [...STROKE.color, 255];
  else if (inCircle) color = [...CIRCLE.color, 255];
  else if (background) color = [...background, 255];
  else color = [0, 0, 0, 0];
  return color;
}

/** Rasters a size×size RGBA image; `logoDiameter` is the circle diameter in px. */
function raster(size, logoDiameter, background) {
  const scale = logoDiameter / (CIRCLE.r * 2); // js units → px
  const ox = size / 2 - CIRCLE.cx * scale;
  const oy = size / 2 - CIRCLE.cy * scale;
  const px = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SSAA; sy += 1) {
        for (let sx = 0; sx < SSAA; sx += 1) {
          const c = sampleColour(
            x + (sx + 0.5) / SSAA,
            y + (sy + 0.5) / SSAA,
            scale,
            ox,
            oy,
            background,
          );
          // Straight average of RGBA samples; valid because samples are either
          // fully transparent or fully opaque, so this is true coverage.
          r += c[0] * c[3];
          g += c[1] * c[3];
          b += c[2] * c[3];
          a += c[3];
        }
      }
      const n = SSAA * SSAA;
      const alpha = a / n;
      const i = (y * size + x) * 4;
      // Un-premultiply so the stored channels match the source colours.
      px[i] = alpha > 0 ? Math.round(r / a) : 0;
      px[i + 1] = alpha > 0 ? Math.round(g / a) : 0;
      px[i + 2] = alpha > 0 ? Math.round(b / a) : 0;
      px[i + 3] = Math.round(alpha);
    }
  }
  return px;
}

// ---- minimal PNG encoder (8-bit RGBA) ----------------------------------------
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([length, typeAndData, crc]);
}

function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  // bytes 10..12 stay 0 (compression, filter, interlace)
  // Prepend a per-row filter byte (0 = None) as the PNG spec expects.
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function write(name, size, logoDiameter, background) {
  const png = encodePng(size, size, raster(size, logoDiameter, background));
  writeFileSync(join(OUT_DIR, name), png);
  console.log(`${name}  ${size}×${size}  ${png.length} bytes`);
}

const NATURAL = (size) => (size / 48) * (CIRCLE.r * 2); // faithful to logo.svg aspect

write("icon-192.png", 192, NATURAL(192), null);
write("icon-512.png", 512, NATURAL(512), null);
// Maskable: full-bleed brand dark, logo held inside the 80% safe zone.
write("icon-maskable-512.png", 512, 512 * 0.8, [0x0b, 0x0b, 0x0d]);
// Apple touch icon: opaque app canvas, logo centred — iOS applies its own mask.
write("apple-touch-icon.png", 180, 180 * 0.74, [0xf4, 0xf4, 0xf6]);

console.log("done");
