/** Width provider for text measurement (e.g. a scratch Phaser Text). */
export type MeasureText = (text: string) => number;

/**
 * Wrap an empire name into the available pixel width using real glyph
 * measurements. Unlike the old `size * 0.6` character-count estimate this
 * handles proportional fonts and never drops characters from the name.
 */
export function wrapPlayerEmpireName(
  name: string,
  maxWidth: number,
  measure: MeasureText,
): string {
  const trimmed = name.trim();
  if (!trimmed) return "—";
  if (measure(trimmed) <= maxWidth) return trimmed;

  const lines: string[] = [];
  let line = "";
  for (const word of trimmed.split(/\s+/)) {
    const candidate = line ? `${line} ${word}` : word;
    if (measure(candidate) <= maxWidth) {
      line = candidate;
      continue;
    }
    if (line) {
      lines.push(line);
      line = "";
    }
    if (measure(word) <= maxWidth) {
      line = word;
      continue;
    }
    // A single word wider than the panel: break it by measured glyphs.
    let chunk = "";
    for (const char of word) {
      if (chunk && measure(chunk + char) > maxWidth) {
        lines.push(chunk);
        chunk = "";
      }
      chunk += char;
    }
    line = chunk;
  }
  if (line) lines.push(line);
  return lines.join("\n");
}
