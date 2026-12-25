/**
 * Generate WebP variants for boot-time sprites that only ship as PNG.
 * Also refreshes portrait WebPs whose pixels drifted from the served PNG
 * fallback (the planet WebPs had gone stale after a PNG art update).
 *
 * Run: node scripts/optimize-boot-assets.mjs
 */
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

const ROOT = new URL("../public/", import.meta.url).pathname;
const DIRS = [
  "dilemmas",
  "ships/map",
  "ships/portraits",
  "planets",
  "stations",
];

async function* pngFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* pngFiles(path);
    else if (entry.name.endsWith(".png")) yield path;
  }
}

let converted = 0;
let skipped = 0;
for (const dir of DIRS) {
  for await (const png of pngFiles(join(ROOT, dir))) {
    const webp = png.slice(0, -4) + ".webp";
    try {
      const srcStat = await stat(png);
      const dstStat = await stat(webp);
      if (dstStat.mtimeMs >= srcStat.mtimeMs) {
        skipped++;
        continue;
      }
    } catch {
      // No WebP yet — generate it.
    }
    const image = sharp(png);
    const meta = await image.metadata();
    // Sprites are pixel art: keep exact dimensions, use near-lossless WebP.
    await image.webp({ quality: 90, effort: 6 }).toFile(webp);
    console.log(
      `${png.slice(ROOT.length)} ${Math.round(meta.width ?? 0)}x${Math.round(meta.height ?? 0)} -> ${webp.slice(ROOT.length)}`,
    );
    converted++;
  }
}
console.log(`converted=${converted} skipped=${skipped}`);

// Portrait WebPs must always match the PNG fallback actually served: the
// repository had stale planet WebPs with completely different artwork.
let refreshed = 0;
for await (const png of pngFiles(join(ROOT, "portraits"))) {
  const webp = png.slice(0, -4) + ".webp";
  const [a, b] = await Promise.all([
    sharp(png).resize(128, 128, { fit: "cover" }).raw().toBuffer(),
    sharp(webp)
      .resize(128, 128, { fit: "cover" })
      .raw()
      .toBuffer()
      .catch(() => null),
  ]);
  if (b) {
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - b[i]);
    if (diff / a.length <= 3) continue;
  }
  await sharp(png)
    .resize(512, 512, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 82, effort: 6 })
    .toFile(webp);
  console.log(`refreshed stale portrait ${webp.slice(ROOT.length)}`);
  refreshed++;
}
console.log(`portraits refreshed=${refreshed}`);
