/**
 * Pure layout helpers for the Route Finder table.
 *
 * Kept free of Phaser imports so the column/range decisions can be unit-tested
 * in Node. RoutesScene consumes the returned metrics for both initial layout
 * and relayout(), so the two paths cannot drift.
 */

/**
 * A phone-landscape virtual canvas is much shorter than a desktop one.
 * calculateGameSize() yields 450 virtual px at 750x342 / 844x390 and 541 at
 * 568x320 (the MIN_WIDTH clamp pins 960 wide and derives the height), so the
 * cutoff must sit above 541; desktop is always 720.
 */
export const SHORT_LAYOUT_MAX_HEIGHT = 600;

/** Below this virtual width the sidebar is hidden (see Layout.isCompact). */
export const COMPACT_LAYOUT_MAX_WIDTH = 1100;

export interface FinderColumnPlan {
  /** Effective pixel width after DataTable's proportional fill. */
  widths: Record<string, number>;
  showEmpire: boolean;
  showTariff: boolean;
  showPrice: boolean;
  showDist: boolean;
}

/**
 * Column widths are authored at a 620px base and scaled by DataTable to fill
 * the real viewport. Compact mode drops secondary columns (Empire, Tariff,
 * Price, Dist) so From/To/Cargo/Profit/turn keep readable, tappable widths on
 * a phone in landscape.
 */
export function planFinderColumns(
  innerWidth: number,
  compact: boolean,
): FinderColumnPlan {
  const base: Record<string, number> = compact
    ? {
        origin: 132,
        destination: 132,
        cargo: 88,
        restricted: 22,
        trend: 24,
        profit: 96,
      }
    : {
        // From/To need room for 12-character system names ("Velura Prime")
        // without ellipses; the text-integrity suite forbids any truncation.
        origin: 110,
        destination: 110,
        empire: 80,
        cargo: 68,
        restricted: 22,
        tariff: 52,
        price: 58,
        trend: 24,
        dist: 32,
        profit: 82,
      };
  // DataTable reserves 4px for its legacy scrollbar and scales all columns
  // proportionally to fill the remainder when no column declares `flex`.
  const usable = Math.max(1, innerWidth - 4);
  const total = Object.values(base).reduce((sum, w) => sum + w, 0);
  const scale = total > usable ? 1 : usable / total;
  const widths: Record<string, number> = {};
  for (const [key, w] of Object.entries(base)) {
    widths[key] = Math.floor(w * scale);
  }
  return {
    widths,
    showEmpire: !compact,
    showTariff: !compact,
    showPrice: !compact,
    showDist: !compact,
  };
}

export interface FinderLayoutMetrics {
  short: boolean;
  summaryHeight: number;
  /** Two filter rows on desktop, one compact row on short canvases. */
  filterRows: number;
  dropdownWidths: {
    cargo: number;
    distance: number;
    scope: number;
    empire: number;
    search: number;
  };
  finderTableTop: number;
  finderTableHeight: number;
  activeTableTop: number;
  activeTableHeight: number;
}

/**
 * Recompute both tabs' table geometry. `contentTop` is relative to the tab
 * content container; `contentHeight` is the panel height. The constants match
 * the chrome in RoutesScene.create() (tab strip 40, button row 52, pad 8).
 */
export function getFinderLayoutMetrics(
  contentHeight: number,
  innerWidth: number,
  gameHeight: number,
  touchMin = 0,
): FinderLayoutMetrics {
  const short = gameHeight < SHORT_LAYOUT_MAX_HEIGHT;
  const summaryHeight = short ? 30 : 50;
  const filterRows = short ? 1 : 2;
  const dropdownWidths = short
    ? { cargo: 108, distance: 110, scope: 112, empire: 160, search: 150 }
    : { cargo: 130, distance: 145, scope: 145, empire: 215, search: 180 };
  // Keep the five controls inside the inner width on very narrow canvases.
  const dropGap = 8;
  const available = Math.max(1, innerWidth - dropGap * 4);
  const sum = Object.values(dropdownWidths).reduce((a, b) => a + b, 0);
  const scale = sum > available ? available / sum : 1;
  const fittedWidths = {
    cargo: Math.floor(dropdownWidths.cargo * scale),
    distance: Math.floor(dropdownWidths.distance * scale),
    scope: Math.floor(dropdownWidths.scope * scale),
    empire: Math.floor(dropdownWidths.empire * scale),
    search: Math.floor(dropdownWidths.search * scale),
  };
  const filterY = summaryHeight - 4;
  // The dropdown art is 28px, but on a phone its tap zone grows to the touch
  // minimum (58px at 750x342) and is centred on the art, so it extends
  // (touchMin - 28) / 2 above and below. Reserve that overhang so the
  // filters' hit zones never intersect the sortable table header.
  const dropH = Math.max(28, touchMin);
  const finderTableTop =
    filterY + dropH * filterRows + (filterRows === 1 ? 8 : 4 + 8);
  const chrome = 38 + 40 + 52 + 8;
  return {
    short,
    summaryHeight,
    filterRows,
    dropdownWidths: fittedWidths,
    finderTableTop,
    finderTableHeight: Math.max(64, contentHeight - chrome - finderTableTop),
    activeTableTop: summaryHeight,
    activeTableHeight: Math.max(64, contentHeight - chrome - summaryHeight),
  };
}

/**
 * Range text shown next to the table header, describing which rows are
 * currently visible. `firstRow`/`lastRow` are 1-based row indices derived
 * from the real rendered row geometry (DataTable.getVisibleRowRange); both
 * are clamped to `[1, totalRows]`. Returns null when there are no rows or
 * every displayed row already fits on screen (nothing to scroll).
 */
export function getFinderRangeLabel(
  firstRow: number,
  lastRow: number,
  totalRows: number,
): string | null {
  if (totalRows <= 0) return null;
  const first = Math.max(1, Math.min(totalRows, firstRow));
  const last = Math.max(first, Math.min(totalRows, lastRow));
  if (first <= 1 && last >= totalRows) return null;
  return `Showing ${first}–${last} of ${totalRows} · Scroll ↕`;
}
