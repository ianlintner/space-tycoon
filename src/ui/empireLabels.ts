/**
 * Empire labels for tight table cells. Never hard-slices a name ("The Out"):
 * the full name is used when it fits, otherwise an initialism ("TOC").
 */

const SKIP_WORDS = new Set(["the", "of", "and", "for"]);

/** "The Outer Compact" → "OC", "United Reach Imperium" → "URI". */
export function empireInitials(name: string): string {
  const words = name
    .split(/[\s-]+/)
    .filter((w) => w.length > 0 && !SKIP_WORDS.has(w.toLowerCase()));
  if (words.length >= 2) {
    return words.map((w) => w[0].toUpperCase()).join("");
  }
  return (words[0] ?? name).slice(0, 3).toUpperCase();
}

/** Full name when `fits(name)`, else its initialism. */
export function fitEmpireName(
  name: string,
  fits: (text: string) => boolean,
): string {
  return fits(name) ? name : empireInitials(name);
}

/** Inter-empire route label: "OC→URI". */
export function interEmpireLabel(from: string, to: string): string {
  return `${empireInitials(from)}\u2192${empireInitials(to)}`;
}
