/**
 * Generate WebP variants for boot-time sprites that only ship as PNG.
 * Portraits already have WebP variants; this covers dilemmas, ships,
 * biome tiles, station levels and the UI icon sheet.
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
