/**
 * Site-shell helpers shared by the chrome renderer and the QA console install.
 * Keeping the DEV / `?debug=1` decision here means the nav, the build chip and
 * `window.__sft` always agree on whether a visitor opted into QA tooling.
 */

export type QaMode = "dev" | "debug" | null;

export interface NavItem {
  id: string;
  label: string;
}

/** Full nav list, including the developer-only Portrait QA section. */
export const NAV_ITEMS: readonly NavItem[] = [
  { id: "overview", label: "Overview" },
  { id: "command-deck", label: "Command Deck" },
  { id: "manual", label: "Manual" },
  { id: "wiki", label: "Wiki" },
  { id: "portrait-qa", label: "Portrait QA" },
  { id: "help", label: "Help" },
  { id: "ai-disclosure", label: "AI & Credits" },
];

/** Resolve the QA mode from injected inputs so the rule is unit-testable. */
export function resolveQaMode(search: string, isDev: boolean): QaMode {
  if (isDev) {
    return "dev";
  }
  return new URLSearchParams(search).get("debug") === "1" ? "debug" : null;
}

/** Read the current page's QA mode. Safe to call outside a browser. */
export function currentQaMode(): QaMode {
  const search = typeof location === "undefined" ? "" : location.search;
  return resolveQaMode(search, import.meta.env.DEV);
}

/** True when dev chrome (QA nav, build chip, QA console) should be shown. */
export function isDevOrDebug(mode: QaMode = currentQaMode()): boolean {
  return mode !== null;
}

/** Nav entries safe for a production build; the shared list is not mutated. */
export function visibleNavItems(showDevChrome: boolean): NavItem[] {
  return showDevChrome
    ? [...NAV_ITEMS]
    : NAV_ITEMS.filter((item) => item.id !== "portrait-qa");
}
