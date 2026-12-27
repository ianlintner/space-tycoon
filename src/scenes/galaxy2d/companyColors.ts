/**
 * Deterministic per-company colors shared by ship glows, route lines, HQ
 * markers and the sidebar legend. A company id always maps to the same hue
 * within and across sessions, so rival networks are recognizable at a glance.
 */
export const PLAYER_COMPANY_COLOR = 0xffe89a; // warm bright gold
const COMPANY_COLORS: readonly number[] = [
  0x6dc8ff, // cyan
  0xff7060, // coral red
  0xa78bfa, // violet
  0x66dd88, // emerald
  0xff9d3e, // orange
  0xff6dc8, // hot pink
  0x77ffe6, // teal
  0xa8ff3e, // lime (amber read as the player's gold)
  0x9bc4ff, // sky blue
  0xc0a07a, // tan
];

export function getCompanyColor(companyId: string): number {
  if (companyId === "player") return PLAYER_COMPANY_COLOR;
  let h = 0;
  for (let i = 0; i < companyId.length; i++) {
    h = ((h << 5) - h + companyId.charCodeAt(i)) | 0;
  }
  return COMPANY_COLORS[Math.abs(h) % COMPANY_COLORS.length];
}

/** "#6dc8ff" style CSS color for canvas/Phaser text. */
export function getCompanyColorHex(companyId: string): string {
  return `#${getCompanyColor(companyId).toString(16).padStart(6, "0")}`;
}
