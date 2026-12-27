import "./site.css";
import { installTestAPI } from "./testing/index.ts";
import * as Phaser from "phaser";
import { createGameConfig, calculateGameSize } from "./game/config.ts";
import { updateLayout } from "@spacebiz/ui";
import { BootScene } from "./scenes/BootScene.ts";
import { VideoBackdropScene } from "./scenes/VideoBackdropScene.ts";
import { initSaveStorage } from "./game/storage/saveStorage.ts";
import { MainMenuScene, requestStartNewGame } from "./scenes/MainMenuScene.ts";
import { GalaxySetupScene } from "./scenes/GalaxySetupScene.ts";
import { GameHUDScene } from "./scenes/GameHUDScene.ts";
import { GalaxyMapScene } from "./scenes/GalaxyMapScene.ts";
import { FleetScene } from "./scenes/FleetScene.ts";
import { RoutesScene } from "./scenes/RoutesScene.ts";
import { FinanceScene } from "./scenes/FinanceScene.ts";
import { MarketScene } from "./scenes/MarketScene.ts";
import { SimPlaybackScene } from "./scenes/SimPlaybackScene.ts";
import { TurnReportScene } from "./scenes/TurnReportScene.ts";
import { GameOverScene } from "./scenes/GameOverScene.ts";
import { ContractsScene } from "./scenes/ContractsScene.ts";
import { TechTreeScene } from "./scenes/TechTreeScene.ts";
import { SandboxSetupScene } from "./scenes/SandboxSetupScene.ts";
import { AISandboxScene } from "./scenes/AISandboxScene.ts";
import { SimSummaryScene } from "./scenes/SimSummaryScene.ts";
import { EmpireScene } from "./scenes/EmpireScene.ts";
import { CompetitionScene } from "./scenes/CompetitionScene.ts";
import { StationBuilderScene } from "./scenes/StationBuilderScene.ts";
import { DiplomacyScene } from "./scenes/DiplomacyScene.ts";
import {
  CARGO_CHEAT_SHEET,
  DISCLOSURE_CARDS,
  FAQ_ITEMS,
  FEATURE_CARDS,
  HELP_TOPICS,
  HERO_METRICS,
  MANUAL_SECTIONS,
  PLANET_CHEAT_SHEET,
  STARTER_FLEET_CARDS,
} from "./siteContent.ts";
import { CEO_PORTRAITS } from "./data/portraits.ts";
import { EMPIRE_LEADER_PORTRAITS } from "./data/empireLeaderPortraits.ts";
import { writeDraft } from "./game/SaveManager.ts";
import { gameStore } from "./data/GameStore.ts";
import {
  currentQaMode,
  isDevOrDebug,
  visibleNavItems,
} from "./site/siteChrome.ts";

interface BuildInfo {
  buildNumber: string;
  commitSha: string;
  shortCommit: string;
  githubUrl: string;
}

declare const __SFT_BUILD_INFO__: BuildInfo;

// One decision, shared by the QA console install and every piece of site
// chrome: dev builds and ?debug=1 opt-ins see the QA nav, the build chip and
// the QA console. The small footer build link stays for everyone.
const QA_MODE = currentQaMode();
const SHOW_DEV_CHROME = isDevOrDebug(QA_MODE);
const NAV_ITEMS = visibleNavItems(SHOW_DEV_CHROME);

// Embed hosts and `?play=1` want the game, not the product page. Direct
// visitors keep the information page, but Play is the first and largest CTA.
const PLAY_DIRECT =
  new URLSearchParams(window.location.search).get("play") === "1" ||
  window.self !== window.top;

let activeGame: Phaser.Game | null = null;
const BUILD_INFO = __SFT_BUILD_INFO__;

function escapeHtml(value: string): string {
  const div = document.createElement("div");
  div.textContent = value;
  return div.innerHTML;
}

function renderBuildLink(className: string): string {
  const label = `Build ${BUILD_INFO.buildNumber} / ${BUILD_INFO.shortCommit}`;
  const safeLabel = escapeHtml(label);

  if (!BUILD_INFO.githubUrl) {
    return `<span class="${className}">${safeLabel}</span>`;
  }

  return `<a class="${className}" href="${escapeHtml(BUILD_INFO.githubUrl)}" target="_blank" rel="noreferrer noopener">${safeLabel}</a>`;
}

function renderNavLinks(): string {
  return NAV_ITEMS.map(
    ({ id, label }) =>
      `<li><a class="nav-link" href="#${id}" data-section-link="${id}">${label}</a></li>`,
  ).join("");
}

function renderFeatureCards(): string {
  return FEATURE_CARDS.map(
    (card) => `
      <article class="card">
        <span>${card.eyebrow}</span>
        <h3>${card.title}</h3>
        <p>${card.body}</p>
      </article>
    `,
  ).join("");
}

function renderHeroMetrics(): string {
  return HERO_METRICS.map(
    (metric) => `
      <article class="metric-card">
        <span>${metric.label}</span>
        <strong>${metric.value}</strong>
        <p>${metric.detail}</p>
      </article>
    `,
  ).join("");
}

function renderTimelineItems(): string {
  return MANUAL_SECTIONS.map(
    (section) => `
      <article class="timeline-item">
        <h3>${section.title}</h3>
        <p>${section.summary}</p>
      </article>
    `,
  ).join("");
}

function renderManualAccordions(): string {
  return MANUAL_SECTIONS.map(
    (section, index) => `
      <details ${index === 0 ? "open" : ""} data-accordion-group="manual">
        <summary>${section.title}</summary>
        <div class="details-body">
          <p>${section.summary}</p>
          <ul>
            ${section.bullets.map((bullet) => `<li>${bullet}</li>`).join("")}
          </ul>
        </div>
      </details>
    `,
  ).join("");
}

function renderGuideCards(cards: typeof PLANET_CHEAT_SHEET): string {
  return cards
    .map(
      (card) => `
        <article class="cheat-card">
          <span>${card.caption}</span>
          <strong>${card.title}</strong>
          <ul>
            ${card.bullets.map((bullet) => `<li>${bullet}</li>`).join("")}
          </ul>
        </article>
      `,
    )
    .join("");
}

function renderHelpPanels(): string {
  return HELP_TOPICS.map(
    (topic) => `
      <article class="help-panel">
        <h3>${topic.title}</h3>
        <p>${topic.summary}</p>
        <ul>
          ${topic.bullets.map((bullet) => `<li>${bullet}</li>`).join("")}
        </ul>
      </article>
    `,
  ).join("");
}

function renderFaqItems(): string {
  return FAQ_ITEMS.map(
    (item) => `
      <article class="faq-item">
        <h3>${item.question}</h3>
        <p>${item.answer}</p>
      </article>
    `,
  ).join("");
}

function renderDisclosureCards(): string {
  return DISCLOSURE_CARDS.map(
    (card) => `
      <article class="disclosure-card">
        <span>Production Notes</span>
        <h3>${card.title}</h3>
        <p>${card.summary}</p>
        <ul>
          ${card.bullets.map((bullet) => `<li>${bullet}</li>`).join("")}
        </ul>
      </article>
    `,
  ).join("");
}

function renderWikiLinks(): string {
  return [
    {
      title: "Wiki Hub",
      href: `${import.meta.env.BASE_URL}wiki/index.html`,
      caption: "Overview and navigation for all reference sections.",
    },
    {
      title: `CEO Directory (${CEO_PORTRAITS.length})`,
      href: `${import.meta.env.BASE_URL}wiki/ceos.html`,
      caption: "Full company roster with portrait cards and metadata.",
    },
    {
      title: `Leader Directory (${EMPIRE_LEADER_PORTRAITS.length})`,
      href: `${import.meta.env.BASE_URL}wiki/leaders.html`,
      caption: "Empire leadership roster with archetype and species labels.",
    },
  ]
    .map(
      (link) => `
        <a class="qa-link" href="${link.href}" target="_blank" rel="noreferrer noopener">
          <strong>${link.title}</strong>
          <span>${link.caption}</span>
        </a>
      `,
    )
    .join("");
}

function renderQaLinks(): string {
  return [
    {
      title: "Compact CEO Portrait Gallery",
      href: `${import.meta.env.BASE_URL}qa/spacebiz-ceo-gallery-compact.html`,
      caption: "100 CEO portraits in a scan-friendly grid for visual QA.",
    },
    {
      title: "Compact Leader Portrait Gallery",
      href: `${import.meta.env.BASE_URL}qa/spacebiz-leader-gallery-compact.html`,
      caption: "20 empire leader portraits in compact card format.",
    },
    {
      title: "Compact Planet Portrait Gallery",
      href: `${import.meta.env.BASE_URL}qa/spacebiz-planet-gallery-compact.html`,
      caption: "Planet portrait set by biome type for art consistency checks.",
    },
    {
      title: "Ship Reference Sheet",
      href: `${import.meta.env.BASE_URL}qa/spacebiz-ship-reference.html`,
      caption:
        "Ship class and stat reference for balancing and regression review.",
    },
  ]
    .map(
      (link) => `
        <a class="qa-link" href="${link.href}" target="_blank" rel="noreferrer noopener">
          <strong>${link.title}</strong>
          <span>${link.caption}</span>
        </a>
      `,
    )
    .join("");
}

/** Portrait QA section and its quick link are dev-only on the site shell. */
function renderPortraitQaSection(): string {
  if (!SHOW_DEV_CHROME) {
    return "";
  }
  return `
        <section id="portrait-qa" class="section panel-surface">
          <div class="section-head">
            <div>
              <span class="kicker">Portrait QA</span>
              <h2>Compact galleries for fast art review.</h2>
            </div>
          </div>

          <div class="qa-grid">
            ${renderQaLinks()}
          </div>
        </section>
`;
}

function renderPortraitQaQuickLink(): string {
  if (!SHOW_DEV_CHROME) {
    return "";
  }
  return `
                <a class="quick-link" href="#portrait-qa">
                  <strong>Portrait QA</strong>
                  <span>Compact art galleries.</span>
                </a>
`;
}

/** Minimal shell for embeds and `?play=1`: game only, no product page. */
function renderPlayShell(): void {
  const app = document.querySelector<HTMLDivElement>("#app");
  if (!app) throw new Error("App root #app was not found.");
  document.body.classList.add("is-play-direct");
  app.innerHTML = `
    <div class="site-shell play-shell">
      <main class="site-main">
        <section id="overview" class="section hero hero--full-bleed">
          <div class="hero-shell">
            <div class="hero-stage hero-stage--full">
              <div id="game-frame" class="game-frame game-frame--hero" data-game-frame>
                <div class="game-frame__hud">
                  <div class="game-frame__cluster">
                    <span class="signal-light signal-light--teal"></span>
                    <span class="signal-light signal-light--blue"></span>
                    <span class="signal-light signal-light--amber"></span>
                    <span>Bridge View</span>
                  </div>
                  <div class="game-frame__status">
                    ${SHOW_DEV_CHROME ? renderBuildLink("build-chip") : ""}
                    <span class="launch-state">Ready for Launch</span>
                    <button class="game-frame__control game-frame__play" type="button" data-play-now>▶ Play</button>
                    <button class="game-frame__control" type="button" data-fullscreen-toggle aria-pressed="false">Full Screen</button>
                  </div>
                </div>
                <div class="game-frame__screen game-frame__screen--hero">
                  <div class="viewport viewport--hero">
                    <div id="game-container" aria-label="Star Freight Tycoon game viewport"></div>
                    <div class="phone-prompt" data-phone-prompt>
                      <div class="phone-prompt__card">
                        <span class="phone-prompt__icon" aria-hidden="true">↻</span>
                        <p class="phone-prompt__title">Rotate your phone or tap <span class="nowrap">Full Screen</span> to play</p>
                        <p class="phone-prompt__hint">Turn your device sideways for the full command deck, or stay here and go full screen.</p>
                        <button class="phone-prompt__button" type="button" data-phone-fullscreen>Full Screen</button>
                        <p class="phone-prompt__fallback" data-phone-fullscreen-fallback role="status" hidden>Fullscreen unavailable on this browser — rotate your phone sideways to play.</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  `;
}

function renderSite(): void {
  const app = document.querySelector<HTMLDivElement>("#app");
  if (!app) {
    throw new Error("App root #app was not found.");
  }

  app.innerHTML = `
    <div class="site-shell">
      <header class="site-header" data-site-header>
        <a class="brand" href="#overview" aria-label="Star Freight Tycoon home">
          <span class="brand__mark">SF</span>
          <span class="brand__text">
            <span class="brand__title">Star Freight Tycoon</span>
            <span class="brand__subtitle">Trade lanes, quarterly P&Ls, and the slow art of empire.</span>
          </span>
        </a>

        <nav class="site-nav" aria-label="Site navigation">
          <ul class="nav-list">
            ${renderNavLinks()}
          </ul>
        </nav>

        <button
          class="nav-toggle"
          type="button"
          aria-expanded="false"
          aria-label="Toggle site menu"
          data-nav-toggle
        >☰</button>

        <div class="header-status" aria-live="polite">
          <span class="status-dot"></span>
          <span id="section-indicator">Overview</span>
        </div>
      </header>

      <main class="site-main">
        <section id="overview" class="section hero hero--full-bleed">
          <div class="hero-shell">
            <div class="hero-stage hero-stage--full">
              <div id="game-frame" class="game-frame game-frame--hero" data-game-frame>
                <div class="game-frame__hud">
                  <div class="game-frame__cluster">
                    <span class="signal-light signal-light--teal"></span>
                    <span class="signal-light signal-light--blue"></span>
                    <span class="signal-light signal-light--amber"></span>
                    <span>Bridge View</span>
                  </div>
                  <div class="game-frame__status">
                    ${SHOW_DEV_CHROME ? renderBuildLink("build-chip") : ""}
                    <span class="launch-state">Ready for Launch</span>
                    <button class="game-frame__control game-frame__play" type="button" data-play-now>▶ Play</button>
                    <button class="game-frame__control" type="button" data-fullscreen-toggle aria-pressed="false">Full Screen</button>
                  </div>
                </div>

                <div class="game-frame__screen game-frame__screen--hero">
                  <div class="viewport viewport--hero">
                    <div id="game-container" aria-label="Playable Star Freight Tycoon game viewport"></div>
                    <div class="phone-prompt" data-phone-prompt>
                      <div class="phone-prompt__card">
                        <span class="phone-prompt__icon" aria-hidden="true">↻</span>
                        <p class="phone-prompt__title">Rotate your phone or tap <span class="nowrap">Full Screen</span> to play</p>
                        <p class="phone-prompt__hint">Turn your device sideways for the full command deck, or stay here and go full screen.</p>
                        <button class="phone-prompt__button" type="button" data-phone-fullscreen>Full Screen</button>
                        <p class="phone-prompt__fallback" data-phone-fullscreen-fallback role="status" hidden>Fullscreen unavailable on this browser — rotate your phone sideways to play.</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div class="frame-caption frame-caption--hero">
                <p>
                  Captain on deck. Charters drawn, hulls fueled, market open.
                </p>
                <span class="frame-caption__meta">Phaser 4 • TypeScript • Vite</span>
              </div>
            </div>

            <div class="hero-copy-wrap panel-surface">
              <div class="hero-copy hero-copy--full">
                <span class="kicker">Cleared for Launch</span>
                <h1>Run a freight empire across a procedural galaxy.</h1>
                <p>
                  Buy low, sell high, expand the fleet, weather the events. Finish #1 in net worth before the clock runs out.
                </p>

                <div class="hero-actions">
                  <button class="button-link button-link--primary hero-play" type="button" data-play-now>▶ Play — start a new game</button>
                  <a class="button-link" href="#manual">Read the manual</a>
                  <a class="text-link" href="#help">Need quick-start help?</a>
                  <a class="text-link" href="#ai-disclosure">AI disclosure</a>
                </div>

                <div class="hero-badges">
                  <article class="badge">
                    <span>Loop</span>
                    <strong>Plan → Simulate → Review</strong>
                  </article>
                  <article class="badge">
                    <span>Systems</span>
                    <strong>Routes, fleets, contracts, dilemmas, AI rivals</strong>
                  </article>
                  <article class="badge">
                    <span>Vibes</span>
                    <strong>Retro command-deck — Aerobiz meets MOO2</strong>
                  </article>
                </div>

                <div class="hero-metrics">
                  <h2 class="hero-metrics__title">Mission briefing</h2>
                  <div class="metrics-grid">
                    ${renderHeroMetrics()}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="command-deck" class="section panel-surface">
          <div class="section-head">
            <div>
              <span class="kicker">Command Deck</span>
              <h2>Pick a heading.</h2>
            </div>
          </div>

          <div class="command-layout">
            <div class="card-grid">
              ${renderFeatureCards()}
            </div>

            <div class="copy-block">
              <h3 class="panel-title">Quick warps</h3>
              <div class="quick-links">
                <a class="quick-link" href="#overview">
                  <strong>Back to the bridge</strong>
                  <span>Hands on the controls.</span>
                </a>
                <a class="quick-link" href="#manual">
                  <strong>Operations manual</strong>
                  <span>Opening moves, cargo logic, expansion timing.</span>
                </a>
                <a class="quick-link" href="#help">
                  <strong>Strategy panels</strong>
                  <span>Mid-run answers when something's off.</span>
                </a>
                <a class="quick-link" href="#ai-disclosure">
                  <strong>Production notes</strong>
                  <span>Receipts and credits.</span>
                </a>
                <a class="quick-link" href="#wiki">
                  <strong>Codex</strong>
                  <span>CEOs, empire leaders, every ship class.</span>
                </a>
              </div>
            </div>
          </div>
        </section>

        <section id="manual" class="section panel-surface">
          <div class="section-head">
            <div>
              <span class="kicker">Operations Manual</span>
              <h2>Six chapters between you and a profitable run.</h2>
            </div>
          </div>

          <div class="manual-layout">
            <div class="manual-timeline">
              ${renderTimelineItems()}
            </div>

            <div class="accordion-group">
              ${renderManualAccordions()}
            </div>
          </div>

          <div class="cheat-grid">
            ${renderGuideCards(STARTER_FLEET_CARDS)}
          </div>

          <div class="cheat-grid">
            ${renderGuideCards(PLANET_CHEAT_SHEET)}
          </div>

          <div class="cheat-grid">
            ${renderGuideCards(CARGO_CHEAT_SHEET)}
          </div>
        </section>

        <section id="wiki" class="section panel-surface">
          <div class="section-head">
            <div>
              <span class="kicker">Codex</span>
              <h2>CEOs, empire leaders, every ship in the catalog.</h2>
            </div>
          </div>

          <div class="qa-grid">
            ${renderWikiLinks()}
          </div>
        </section>

${renderPortraitQaSection()}

        <section id="help" class="section panel-surface">
          <div class="section-head">
            <div>
              <span class="kicker">Strategy Tips</span>
              <h2>Fast answers for the decisions that actually swing a run.</h2>
            </div>
          </div>

          <div class="help-layout">
            <div class="card-grid">
              ${renderHelpPanels()}
            </div>

            <div class="help-panel">
              <h3>Fast answers</h3>
              <div class="faq-list">
                ${renderFaqItems()}
              </div>
            </div>
          </div>
        </section>

        <section id="ai-disclosure" class="section panel-surface">
          <div class="section-head">
            <div>
              <span class="kicker">Production Notes</span>
              <h2>Receipts, credits, and an honest map of who made what.</h2>
            </div>
          </div>

          <div class="disclosure-grid">
            ${renderDisclosureCards()}
          </div>

          <div class="footer-layout" style="margin-top: 1rem;">
            <div class="footer-panel">
              <h3>Quick links</h3>
              <div class="footer-links">
                <a class="quick-link" href="#overview">
                  <strong>Bridge</strong>
                  <span>Take the controls.</span>
                </a>
                <a class="quick-link" href="#manual">
                  <strong>Manual</strong>
                  <span>Loop, hulls, cheat sheets.</span>
                </a>
${renderPortraitQaQuickLink()}
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer class="footer">
        <p class="footer-note">
          <strong>Star Freight Tycoon</strong> <span id="site-year"></span> · ${renderBuildLink("footer-build-link")}
        </p>
      </footer>
    </div>
  `;
}

function scrollToSection(id: string): void {
  const target = document.getElementById(id);
  if (!target) {
    return;
  }

  target.scrollIntoView({ behavior: "smooth", block: "start" });
}

function setupNavigation(): void {
  // Every Play button in the shell — the frame header, the hero CTA and the
  // ?play=1 shell — routes through the same `sft:play-now` event: the mounted
  // MainMenuScene starts GalaxySetupScene if it is showing, otherwise the
  // request is latched and the next MainMenuScene boot honours it.
  document.querySelectorAll("[data-play-now]").forEach((button) => {
    button.addEventListener("click", () => {
      requestStartNewGame();
      window.dispatchEvent(new Event("sft:play-now"));
    });
  });

  const header = document.querySelector<HTMLElement>("[data-site-header]");
  const toggle = document.querySelector<HTMLButtonElement>("[data-nav-toggle]");
  const links = Array.from(
    document.querySelectorAll<HTMLAnchorElement>("a[href^='#']"),
  );

  toggle?.addEventListener("click", () => {
    const isOpen = header?.classList.toggle("is-open") ?? false;
    toggle.setAttribute("aria-expanded", String(isOpen));
  });

  links.forEach((link) => {
    link.addEventListener("click", (event) => {
      const href = link.getAttribute("href");
      if (!href?.startsWith("#")) {
        return;
      }

      const sectionId = href.slice(1);
      event.preventDefault();
      scrollToSection(sectionId);
      header?.classList.remove("is-open");
      toggle?.setAttribute("aria-expanded", "false");
    });
  });
}

function setupSectionObserver(): void {
  const sectionIndicator =
    document.querySelector<HTMLElement>("#section-indicator");
  const sectionLabels = new Map(NAV_ITEMS.map((item) => [item.id, item.label]));
  const navLinks = Array.from(
    document.querySelectorAll<HTMLAnchorElement>("[data-section-link]"),
  );
  const sections = NAV_ITEMS.map((item) =>
    document.getElementById(item.id),
  ).filter((section): section is HTMLElement => section instanceof HTMLElement);

  const setActiveSection = (id: string): void => {
    navLinks.forEach((link) => {
      link.classList.toggle("is-active", link.dataset.sectionLink === id);
    });

    if (sectionIndicator) {
      sectionIndicator.textContent = sectionLabels.get(id) ?? "Overview";
    }
  };

  if (sections.length === 0) {
    return;
  }

  setActiveSection(sections[0].id);

  const observer = new IntersectionObserver(
    (entries) => {
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((a, b) => b.intersectionRatio - a.intersectionRatio);

      const candidate = visible[0];
      if (candidate?.target instanceof HTMLElement) {
        setActiveSection(candidate.target.id);
      }
    },
    {
      threshold: [0.2, 0.35, 0.6],
      rootMargin: "-20% 0px -55% 0px",
    },
  );

  sections.forEach((section) => observer.observe(section));
}

function setupAccordions(): void {
  const detailsElements = Array.from(
    document.querySelectorAll<HTMLDetailsElement>(
      "details[data-accordion-group]",
    ),
  );

  detailsElements.forEach((details) => {
    details.addEventListener("toggle", () => {
      if (!details.open) {
        return;
      }

      const group = details.dataset.accordionGroup;
      detailsElements.forEach((other) => {
        if (other !== details && other.dataset.accordionGroup === group) {
          other.open = false;
        }
      });
    });
  });
}

function updateFooterYear(): void {
  const yearTarget = document.querySelector<HTMLElement>("#site-year");
  if (yearTarget) {
    yearTarget.textContent = String(new Date().getFullYear());
  }
}

// Cache the last source dimensions (the canvas parent's box) so we can
// no-op when nothing actually changed. Tracking the source — not the
// rounded virtual game size — matters for fullscreen on 16:10-ish MacBook
// panels: the virtual size can round to the same value across small parent
// changes, but Phaser's FIT-mode layout still needs a refresh to recompute
// the canvas display rect against the new container aspect. Skipping that
// refresh leaves residual top/bottom letterboxing.
//
// `lastIsFullscreen` is part of the dedupe key because the ultra-wide cap
// only applies in fullscreen — a maximised browser window and the same
// monitor in fullscreen can report identical parent dims, but the virtual
// game width must change between them or the cap doesn't take effect on
// toggle.
let lastSourceWidth = 0;
let lastSourceHeight = 0;
let lastIsFullscreen = false;
const disposers: Array<() => void> = [];

function resizeGameToViewport(): void {
  if (!activeGame) {
    return;
  }

  // Check fullscreen state first — it affects both source-dim reading and the
  // ultra-wide cap below.
  const isFullscreen =
    document.fullscreenElement != null ||
    (document
      .querySelector<HTMLElement>("[data-game-frame]")
      ?.classList.contains("is-browser-fullscreen") ??
      false);

  // In fullscreen use window.innerWidth/Height (guaranteed integers that match
  // what Phaser's ScaleManager reads from offsetWidth/offsetHeight). Reading
  // game-container.getBoundingClientRect() instead travels through a
  // flex-height CSS chain that can produce a fractional pixel different from
  // offsetHeight, causing Phaser's FIT scale to leave a 1–2 px gap at the
  // bottom or right edge.
  //
  // Outside fullscreen, prefer the canvas parent's bounding box so we track
  // the actual container width (which can be narrower than the browser window
  // when the game is embedded in a marketing column), and avoid the
  // scrollbar-flicker feedback loop that window.innerWidth can trigger.
  let sourceW: number;
  let sourceH: number;
  if (isFullscreen) {
    sourceW = window.innerWidth || screen.width || 1280;
    sourceH = window.innerHeight || screen.height || 720;
  } else {
    const parent = document.getElementById("game-container");
    const parentRect = parent?.getBoundingClientRect();
    const parentW = parentRect && parentRect.width > 0 ? parentRect.width : 0;
    const parentH = parentRect && parentRect.height > 0 ? parentRect.height : 0;
    sourceW = parentW > 0 ? parentW : window.innerWidth || 1280;
    sourceH = parentH > 0 ? parentH : window.innerHeight || 720;
  }

  // Round to integers so sub-pixel reflows don't fire a resize per frame.
  const sourceWInt = Math.round(sourceW);
  const sourceHInt = Math.round(sourceH);

  // On ultra-wide displays in fullscreen, cap the virtual game width so the
  // canvas fills no more than 2.2:1 AR. Phaser's FIT mode then centres the
  // canvas and leaves side bars whose CSS background shows the starfield.
  const FULLSCREEN_ULTRAWIDE_RATIO = 2.2;

  if (
    sourceWInt === lastSourceWidth &&
    sourceHInt === lastSourceHeight &&
    isFullscreen === lastIsFullscreen
  ) {
    return;
  }
  lastSourceWidth = sourceWInt;
  lastSourceHeight = sourceHInt;
  lastIsFullscreen = isFullscreen;

  let calcW = sourceW;
  let calcH = sourceH;
  if (isFullscreen && calcW / calcH > FULLSCREEN_ULTRAWIDE_RATIO) {
    calcW = calcH * FULLSCREEN_ULTRAWIDE_RATIO;
  }

  const size = calculateGameSize(calcW, calcH);
  updateLayout(size.width, size.height);
  // setGameSize, not resize: in FIT mode resize() keeps the aspect ratio the
  // game booted with (the window's), so a differently shaped container showed
  // the whole game squashed sideways between two empty bars.
  activeGame.scale.setGameSize(size.width, size.height);
  // Force Phaser to recompute the FIT-scaled display rect against the new
  // parent box. setGameSize alone doesn't always refresh the layout when
  // the virtual size happens to round to the previous value but the
  // container's aspect changed (e.g., entering Mac fullscreen on a 16:10.4
  // panel after sizing on a 16:9 window).
  activeGame.scale.refresh();
}

function setupFullscreenControl(): void {
  const frame = document.querySelector<HTMLElement>("[data-game-frame]");
  const toggle = document.querySelector<HTMLButtonElement>(
    "[data-fullscreen-toggle]",
  );
  const phoneButton = document.querySelector<HTMLButtonElement>(
    "[data-phone-fullscreen]",
  );
  const fallbackNote = document.querySelector<HTMLElement>(
    "[data-phone-fullscreen-fallback]",
  );
  const game = activeGame;

  if (!frame || !toggle || !game) {
    return;
  }

  const showFallback = (): void => {
    if (fallbackNote) fallbackNote.hidden = false;
  };

  // Phaser's Device.Fullscreen probes vendor-prefixed APIs at boot — defer
  // to it instead of document.fullscreenEnabled, which lies in some embed
  // contexts.
  if (!game.scale.fullscreen.available) {
    toggle.hidden = true;
    if (phoneButton) phoneButton.hidden = true;
    showFallback();
    return;
  }

  // Take the entire game-frame chrome (HUD + viewport) into fullscreen
  // rather than just the canvas. Setting fullscreenTarget post-boot avoids
  // Phaser's config-time string-ID resolution (which runs before this
  // module renders the DOM in some load orders). Phaser's scale manager
  // then owns the requestFullscreen/exit lifecycle, fires
  // ENTER_FULLSCREEN / LEAVE_FULLSCREEN, and recomputes the FIT-mode
  // display rect against the post-transition container box. The previous
  // DOM-driven approach (frame.requestFullscreen + manual double-rAF
  // refresh) raced with the browser's layout pass — Phaser's resize would
  // read pre-transition dimensions and the canvas stayed at its windowed
  // size after entering fullscreen.
  game.scale.fullscreenTarget = frame;
  const onEnter = (): void => {
    toggle.textContent = "Exit Full Screen";
    toggle.setAttribute("aria-pressed", "true");
    frame.classList.add("is-browser-fullscreen");
    if (fallbackNote) fallbackNote.hidden = true;
    // Phone browsers can rotate into landscape automatically. Rejections are
    // normal on desktop and where the API needs a user gesture — ignore them.
    try {
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (value: "landscape") => Promise<void>;
      };
      void orientation?.lock?.("landscape")?.catch(() => undefined);
    } catch {
      // Orientation locking is optional.
    }
  };
  const onLeave = (): void => {
    toggle.textContent = "Full Screen";
    toggle.setAttribute("aria-pressed", "false");
    frame.classList.remove("is-browser-fullscreen");
  };

  game.scale.on(Phaser.Scale.Events.ENTER_FULLSCREEN, onEnter);
  game.scale.on(Phaser.Scale.Events.LEAVE_FULLSCREEN, onLeave);

  // Phaser's docs require fullscreen requests to come from a `pointerup`
  // gesture (not `pointerdown` and, per some browsers, not synthesised
  // `click`). Bind pointerup directly. We still register `click` for
  // keyboard activation (Enter/Space dispatches synthetic click on a
  // <button>); the dedupe flag prevents both paths firing on a real click.
  let inFlight = false;
  const trigger = (): void => {
    if (inFlight) return;
    const wasFullscreen =
      document.fullscreenElement != null ||
      frame.classList.contains("is-browser-fullscreen");
    inFlight = true;
    try {
      game.scale.toggleFullscreen({ navigationUI: "hide" });
    } finally {
      // Reset on the next tick so the next click can fire.
      setTimeout(() => {
        inFlight = false;
      }, 0);
    }
    // Safari/iOS can reject requestFullscreen without a promise surfacing
    // through Phaser. If we asked to enter fullscreen and it never happened,
    // show an actionable inline hint instead of failing silently.
    if (!wasFullscreen) {
      setTimeout(() => {
        const entered =
          document.fullscreenElement != null ||
          frame.classList.contains("is-browser-fullscreen");
        if (!entered) showFallback();
      }, 800);
    }
  };

  const onFullscreenError = (): void => showFallback();
  document.addEventListener("fullscreenerror", onFullscreenError);
  toggle.addEventListener("pointerup", trigger);
  toggle.addEventListener("click", trigger);
  if (phoneButton) {
    phoneButton.addEventListener("pointerup", trigger);
    phoneButton.addEventListener("click", trigger);
  }

  disposers.push(() => {
    game.scale.off(Phaser.Scale.Events.ENTER_FULLSCREEN, onEnter);
    game.scale.off(Phaser.Scale.Events.LEAVE_FULLSCREEN, onLeave);
    document.removeEventListener("fullscreenerror", onFullscreenError);
    toggle.removeEventListener("pointerup", trigger);
    toggle.removeEventListener("click", trigger);
    phoneButton?.removeEventListener("pointerup", trigger);
    phoneButton?.removeEventListener("click", trigger);
  });
}

function mountGame(): void {
  if (activeGame) {
    return;
  }

  const config = createGameConfig([
    BootScene,
    VideoBackdropScene,
    MainMenuScene,
    GalaxySetupScene,
    GameHUDScene,
    GalaxyMapScene,
    FleetScene,
    RoutesScene,
    ContractsScene,
    TechTreeScene,
    FinanceScene,
    MarketScene,
    SimPlaybackScene,
    TurnReportScene,
    GameOverScene,
    SandboxSetupScene,
    AISandboxScene,
    SimSummaryScene,
    EmpireScene,
    CompetitionScene,
    StationBuilderScene,
    DiplomacyScene,
  ]);

  activeGame = new Phaser.Game(config);
  // Place the Phaser canvas above the Three.js galaxy canvas (z-index 1) so
  // Phaser UI elements always render on top of the galaxy regardless of depth.
  activeGame.canvas.style.zIndex = "2";
  // The initial calculateGameSize() in createGameConfig() uses window
  // dimensions, but the game-container's actual box is usually narrower
  // (constrained by a column on the marketing page). Fire one extra resize
  // pass after the first paint so the canvas snaps to the real container
  // aspect — without this the canvas can stay locked to the wider window
  // ratio and letterbox inside its column.
  window.requestAnimationFrame(() => {
    activeGame?.scale.refresh();
    resizeGameToViewport();
  });

  // QA testing façade (`window.__sft`). DEV builds always install it; prod
  // builds install only with `?debug=1`. The same helper drives the nav and
  // build chip above, so dev chrome and the QA console can never disagree.
  if (QA_MODE && activeGame) {
    installTestAPI(activeGame, QA_MODE);
  }

  // Track resizes via a ResizeObserver on the canvas parent. This is more
  // accurate than window.resize because the game cares about its own
  // container's box, not the window — and it avoids the scrollbar-flicker
  // feedback loop where a window.resize fires every time the canvas resize
  // itself toggles a page scrollbar.
  let pendingFrame = 0;
  const scheduleResize = (): void => {
    if (pendingFrame) return;
    pendingFrame = window.requestAnimationFrame(() => {
      pendingFrame = 0;
      resizeGameToViewport();
    });
  };

  const parent = document.getElementById("game-container");
  if (parent && typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(scheduleResize);
    observer.observe(parent);
    disposers.push(() => observer.disconnect());
  }
  // Keep a window.resize fallback for orientation flips and browsers that
  // don't fire the ResizeObserver on viewport-driven CSS changes.
  window.addEventListener("resize", scheduleResize);
  disposers.push(() => window.removeEventListener("resize", scheduleResize));
}

function setupDraftSave(): void {
  // Debounced idle callback — writes draft 3s after the last state change.
  // requestIdleCallback keeps this off the frame budget; falls back to
  // setTimeout on browsers that don't support it (e.g. Safari < 16.4).
  const rIC =
    typeof requestIdleCallback !== "undefined"
      ? requestIdleCallback
      : (cb: () => void) => window.setTimeout(cb, 200);
  const cIC =
    typeof cancelIdleCallback !== "undefined"
      ? cancelIdleCallback
      : (id: number) => clearTimeout(id);

  let debounceTimer = 0;
  let idleHandle = 0;

  const scheduleWrite = (): void => {
    clearTimeout(debounceTimer);
    cIC(idleHandle);
    debounceTimer = window.setTimeout(() => {
      idleHandle = rIC(() => {
        const state = gameStore.getState();
        // Only draft when a real game is running (turn > 0, not over, not
        // still on the default seed that hasn't been set up yet).
        if (state.turn > 0 && !state.gameOver && state.playerEmpireId) {
          writeDraft(state);
        }
      });
    }, 3_000);
  };

  gameStore.on("stateChanged", scheduleWrite);

  // Immediate write on tab hide — synchronous, before browser may suspend JS.
  const onVisibilityChange = (): void => {
    if (document.visibilityState !== "hidden") return;
    const state = gameStore.getState();
    if (state.turn > 0 && !state.gameOver && state.playerEmpireId) {
      writeDraft(state);
    }
  };
  document.addEventListener("visibilitychange", onVisibilityChange);

  disposers.push(() => {
    gameStore.off("stateChanged", scheduleWrite);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    clearTimeout(debounceTimer);
    cIC(idleHandle);
  });
}

if (PLAY_DIRECT) {
  renderPlayShell();
} else {
  renderSite();
}
setupNavigation();
setupSectionObserver();
setupAccordions();
updateFooterYear();
// Initialize save storage (IndexedDB + in-memory cache) before mounting the
// game so MainMenuScene's hasSaveGame()/hasFreshDraft() reads see the
// hydrated cache. BootScene's 2.5s minimum display gives this plenty of
// headroom even on slow disks.
void initSaveStorage().then(() => {
  mountGame();
  setupFullscreenControl();
  setupDraftSave();
});

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    activeGame?.destroy(true);
    activeGame = null;
    lastSourceWidth = 0;
    lastSourceHeight = 0;
    lastIsFullscreen = false;
    while (disposers.length) {
      try {
        disposers.pop()?.();
      } catch (err) {
        console.warn("HMR disposer threw", err);
      }
    }
  });
}
