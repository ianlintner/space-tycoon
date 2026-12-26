import * as Phaser from "phaser";
import {
  addFloatTween,
  Button,
  getTheme,
  getLayout,
  attachReflowHandler,
} from "../ui/index.ts";
import {
  getContinueSource,
  loadContinueSourceIntoStore,
} from "../game/SaveManager.ts";
import type { ContinueSource } from "../game/SaveManager.ts";
import { getAudioDirector } from "../audio/AudioDirector.ts";
import {
  hasResumableSandbox,
  getActiveSandboxData,
} from "../game/simulation/SandboxSaveManager.ts";

// Once the player picks a destination from the menu, we tear the ambient
// video backdrop down for the rest of the session — it's a boot-time mood
// piece, not a recurring layer. Survives only until the next full page load.
let videoDismissed = false;

// True for the first MainMenuScene mount of this page load. Once the menu has
// been shown (or the player is already past it), later returns to the menu
// are ordinary menu visits.
let isInitialMenuBoot = true;

// `?play=1` and embedded frames skip the product page entirely (main.ts shows
// the game-only shell), so the menu should hand off to setup on its first
// mount. Direct visitors keep the menu; their Play clicks arrive as
// `requestStartNewGame()`.
function launchWantsDirectPlay(): boolean {
  if (typeof window === "undefined") return false;
  return (
    new URLSearchParams(window.location.search).get("play") === "1" ||
    window.self !== window.top
  );
}

// Set only while the menu is mounted and the player asked to start now, e.g.
// a frame-header Play click during boot. Always cleared by the click's own
// `sft:play-now` delivery or by `startNewGame()`, so it can never leak into a
// later return to the menu (Game Over → Main Menu, Sandbox → Back to Menu).
let pendingStartNewGame = false;

export function requestStartNewGame(): void {
  pendingStartNewGame = true;
}

/**
 * Decide whether a fresh MainMenuScene mount should hand straight off to
 * GalaxySetupScene. Pure: takes every input so the boot/latch/return rules
 * are unit-testable.
 *
 * - `boot`: this is the first menu mount since the page loaded.
 * - `requested`: a Play click is pending that this mount should honour.
 * - `directLaunch`: the page was opened with `?play=1` or embedded.
 * - `hasSave`: a resumable save/autosave/draft exists. A forced new game must
 *   never shadow returning progress, so a save keeps the menu (with Continue)
 *   on screen even for direct launches.
 */
export function shouldAutoStart(params: {
  boot: boolean;
  requested: boolean;
  directLaunch: boolean;
  hasSave: boolean;
}): boolean {
  if (params.hasSave) return false;
  if (params.boot && params.directLaunch) return true;
  // A pending request is only honoured on the menu that received it (boot),
  // or while the menu is already on screen. A menu reached later from a
  // played game is an ordinary return and shows its buttons.
  return params.boot && params.requested;
}

export class MainMenuScene extends Phaser.Scene {
  private continueSource: ContinueSource | null = null;
  private canResumeSandbox = false;

  // Decorative layer (rebuilt on every relayout — raw Phaser objects without setSize)
  private decorativeLayer: Phaser.GameObjects.GameObject[] = [];

  // Title — single text element with a dark scrim so it stays crisp where
  // the station/planet highlights cross the letters.
  private titleText!: Phaser.GameObjects.Text;
  private titleScrim!: Phaser.GameObjects.Graphics;

  // Primary CTA ring — emphasizes New Game (or Continue when a save exists).
  private primaryCtaRing!: Phaser.GameObjects.Graphics;

  // Bottom command dock — flat translucent scrim + thin accent line
  private dockBg!: Phaser.GameObjects.Rectangle;
  private dockAccent!: Phaser.GameObjects.Rectangle;
  private deckText!: Phaser.GameObjects.Text;
  private promptText!: Phaser.GameObjects.Text;
  private statusText!: Phaser.GameObjects.Text;

  // Buttons
  private newGameButton!: Button;
  private continueButton!: Button;
  private sandboxButton!: Button;
  private resumeSandboxButton: Button | null = null;
  private styleGuideButton: Button | null = null;

  constructor() {
    super({ key: "MainMenuScene" });
  }

  create(): void {
    const theme = getTheme();
    // Transparent camera so the persistent VideoBackdropScene shows through.
    this.cameras.main.setBackgroundColor("rgba(0,0,0,0)");

    // The save slots decide both the menu status line and whether a direct
    // launch may skip the menu; GameOver/Sandbox always return here as an
    // ordinary menu visit (boot=false).
    const canContinue = getContinueSource();
    const isBoot = isInitialMenuBoot;
    isInitialMenuBoot = false;
    const canResumeSandbox = hasResumableSandbox();
    const hasSave = canContinue !== null || canResumeSandbox;
    const requested = pendingStartNewGame;
    pendingStartNewGame = false;

    // A `?play=1` / embedded launch (or a header Play click before the menu
    // mounted) may hand straight off to setup — but only on the initial boot,
    // only without a save, and never for a later return to the menu. Clear the
    // pending latch before routing so it cannot hijack a future return.
    if (
      shouldAutoStart({
        boot: isBoot,
        requested,
        directLaunch: launchWantsDirectPlay(),
        hasSave,
      })
    ) {
      this.dismissVideo();
      this.scene.start("GalaxySetupScene");
      return;
    }

    // Make sure the video scene is below this one in the render order, in
    // case we returned here from a deeper scene that re-ordered scenes.
    // Once dismissed (after the first menu pick), it stays gone until reload.
    if (!videoDismissed) {
      if (this.scene.isActive("VideoBackdropScene")) {
        this.scene.sendToBack("VideoBackdropScene");
      } else {
        this.scene.launch("VideoBackdropScene");
        this.scene.sendToBack("VideoBackdropScene");
      }
    }
    const audio = getAudioDirector();
    audio.setMusicState("menu");

    this.continueSource = canContinue;
    this.canResumeSandbox = canResumeSandbox;

    // Soft dark halo behind the title: layered ellipses approximate a radial
    // scrim so bright planet/station highlights never wash out the letters.
    this.titleScrim = this.add.graphics();
    for (let i = 5; i >= 1; i--) {
      this.titleScrim.fillStyle(0x020711, 0.11 * (1 - i / 7));
      this.titleScrim.fillEllipse(0, 0, 1080 + i * 34, 108 + i * 17);
    }

    // Slick cinematic title: thin, tightly-tracked, off-white over the video.
    // No panel, no strap, no subtitle — the video does the talking.
    const textDpr = Math.min(
      typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
      3,
    );
    this.titleText = this.add
      .text(0, 0, "STAR FREIGHT TYCOON", {
        fontFamily: "monospace",
        fontSize: "44px",
        color: "#f4f8fc",
        letterSpacing: 11,
      })
      .setOrigin(0.5, 0.5)
      .setAlpha(1)
      .setShadow(0, 2, "rgba(0,0,0,0.95)", 14, false, true)
      .setResolution(textDpr);
    addFloatTween(this, this.titleText, {
      dx: 0,
      dy: -4,
      duration: 4000,
      delay: 800,
    });

    // Bottom command dock — flat scrim with a hairline accent edge.
    // Denser scrim so environmental "TERMINAL 7" signage cannot bleed
    // through behind the button row.
    this.dockBg = this.add.rectangle(0, 0, 10, 10, 0x05101a, 0.9).setOrigin(0);
    this.dockAccent = this.add
      .rectangle(0, 0, 10, 1, theme.colors.accent, 0.55)
      .setOrigin(0);

    // Bright cyan/teal ring marks the recommended primary action.
    this.primaryCtaRing = this.add.graphics();

    // Eyebrow label, wide-tracked uppercase
    this.deckText = this.add
      .text(0, 0, "COMMAND DECK", {
        fontFamily: "monospace",
        fontSize: `${theme.fonts.caption.size}px`,
        color: "#b4dcee",
        letterSpacing: 4,
      })
      .setOrigin(0, 0)
      .setResolution(textDpr);

    this.promptText = this.add
      .text(0, 0, "Select your next operation.", {
        fontFamily: "monospace",
        fontSize: "20px",
        color: "#f4f8fc",
        letterSpacing: 1,
      })
      .setOrigin(0, 0)
      .setAlpha(0.95)
      .setShadow(0, 1, "rgba(0,0,0,0.7)", 6, false, true)
      .setResolution(textDpr);

    const src = this.continueSource;
    const where = src
      ? `${src.meta.companyName || "Your company"}, Q${src.meta.turn}`
      : "";
    const statusString = src
      ? `Continue — ${where}${src.kind === "auto" ? " (autosave)" : src.kind === "draft" ? " (unsaved session)" : ""}.`
      : this.canResumeSandbox
        ? "Sandbox session detected — resume current simulation or start a new run."
        : "No save detected — initialize a new company profile.";
    this.statusText = this.add
      .text(0, 0, statusString, {
        fontFamily: "monospace",
        fontSize: `${theme.fonts.body.size}px`,
        color: "#dcecf4",
        letterSpacing: 1,
        wordWrap: { width: 760 - 56 },
      })
      .setOrigin(0, 0)
      .setResolution(textDpr);

    const startNewGame = (): void => {
      // A Play that lands here (in-canvas button or the DOM Play listener)
      // consumes the latch so it can never resurface on a later menu return.
      pendingStartNewGame = false;
      this.dismissVideo();
      this.scene.start("GalaxySetupScene");
    };

    // The DOM Play buttons in the frame header dispatch this event so direct
    // visitors can start a run without hunting for the in-canvas button.
    const onPlayNow = (): void => startNewGame();
    window.addEventListener("sft:play-now", onPlayNow);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () =>
      window.removeEventListener("sft:play-now", onPlayNow),
    );

    this.newGameButton = new Button(this, {
      x: 0,
      y: 0,
      width: 220,
      height: 52,
      label: "New Game",
      onClick: startNewGame,
    });

    this.continueButton = new Button(this, {
      x: 0,
      y: 0,
      width: 220,
      height: 52,
      label: this.continueSource ? "Continue" : "Continue (No Save)",
      testId: "btn-continue",
      disabled: !this.continueSource,
      onClick: () => {
        const source = this.continueSource;
        if (source && loadContinueSourceIntoStore(source)) {
          this.dismissVideo();
          this.scene.start("GameHUDScene");
        }
      },
    });

    this.sandboxButton = new Button(this, {
      x: 0,
      y: 0,
      width: 220,
      height: 52,
      label: "AI Sandbox",
      onClick: () => {
        this.dismissVideo();
        this.scene.start("SandboxSetupScene");
      },
    });

    if (this.canResumeSandbox) {
      this.resumeSandboxButton = new Button(this, {
        x: 0,
        y: 0,
        width: 168,
        height: 52,
        label: "Resume Sandbox",
        onClick: () => {
          const data = getActiveSandboxData();
          if (!data) return;
          this.dismissVideo();
          this.scene.start("AISandboxScene", {
            seed: data.config.seed,
            gameSize: data.config.gameSize,
            galaxyShape: data.config.galaxyShape,
            companyCount: data.config.companyCount,
            speed: data.speed,
            logLevel: data.config.logLevel,
            resumeFrom: data,
          });
        },
      });
    }

    if (import.meta.env.DEV) {
      this.styleGuideButton = new Button(this, {
        x: 0,
        y: 0,
        width: 120,
        height: 32,
        label: "Style Guide",
        onClick: () => {
          window.open("./styleguide/index.html", "_blank");
        },
      });
    }

    this.relayout();
    attachReflowHandler(this, () => this.relayout());
  }

  private relayout(): void {
    const L = getLayout();
    const cx = L.gameWidth / 2;

    // Decorative layer (hero image, sheen, scrims, depth circle) has no
    // setSize() — destroy and rebuild on each reflow.
    this.rebuildDecorativeLayer();

    // Title — centered horizontally near the top of the frame. The scrim
    // centers on the same point and is rebuilt with the decorative layer.
    this.titleText.setPosition(cx, 84);
    this.titleScrim.setPosition(cx, 84);

    // Bottom command dock — full-width scrim, content centered.
    const panelW = 820;
    const panelH = 200;
    const panelX = cx - panelW / 2;
    const panelY = L.gameHeight - panelH - getTheme().spacing.xl - 16;
    const btnHeight = 52;
    const btnGap = 18;
    const extraBtns = this.canResumeSandbox ? 1 : 0;
    const totalBtns = 3 + extraBtns;
    const btnWidth = totalBtns > 3 ? 168 : 220;
    const totalBtnWidth = btnWidth * totalBtns + btnGap * (totalBtns - 1);
    const btnStartX = panelX + (panelW - totalBtnWidth) / 2;
    const btnY = panelY + panelH - btnHeight - 22;
    const textLeftX = panelX + 28;

    this.dockBg.setPosition(panelX, panelY);
    this.dockBg.setSize(panelW, panelH);
    this.dockAccent.setPosition(panelX, panelY);
    this.dockAccent.setSize(panelW, 1);

    this.deckText.setPosition(textLeftX, panelY + 18);
    this.promptText.setPosition(textLeftX, panelY + 38);
    this.statusText.setPosition(textLeftX, panelY + 72);

    this.newGameButton.setPosition(btnStartX, btnY);
    this.newGameButton.setSize(btnWidth, btnHeight);
    this.continueButton.setPosition(btnStartX + (btnWidth + btnGap), btnY);
    this.continueButton.setSize(btnWidth, btnHeight);
    this.sandboxButton.setPosition(btnStartX + (btnWidth + btnGap) * 2, btnY);
    this.sandboxButton.setSize(btnWidth, btnHeight);
    if (this.resumeSandboxButton) {
      this.resumeSandboxButton.setPosition(
        btnStartX + (btnWidth + btnGap) * 3,
        btnY,
      );
      this.resumeSandboxButton.setSize(btnWidth, btnHeight);
    }

    // Primary CTA ring: New Game without a save, Continue with one.
    // Drawn as an outer stroke so the Button's own fill remains visible.
    const primaryX = this.continueSource
      ? btnStartX + (btnWidth + btnGap)
      : btnStartX;
    const accent = getTheme().colors.accent;
    this.primaryCtaRing.clear();
    this.primaryCtaRing.lineStyle(2, accent, 0.85);
    this.primaryCtaRing.strokeRoundedRect(
      primaryX - 4,
      btnY - 4,
      btnWidth + 8,
      btnHeight + 8,
      6,
    );

    if (this.styleGuideButton) {
      const sgBtnW = 120;
      const sgBtnH = 32;
      this.styleGuideButton.setPosition(
        L.gameWidth - sgBtnW - 16,
        L.gameHeight - sgBtnH - 8,
      );
    }
  }

  private dismissVideo(): void {
    if (videoDismissed) return;
    videoDismissed = true;
    // stop() fires shutdown which destroys the Video GameObject (releasing
    // the HTMLVideoElement). remove() drops the scene from the manager so
    // it can't be relaunched without a full page reload.
    if (this.scene.isActive("VideoBackdropScene")) {
      this.scene.stop("VideoBackdropScene");
    }
    this.scene.remove("VideoBackdropScene");
  }

  private rebuildDecorativeLayer(): void {
    // Tear down previous decorative objects (and their tweens).
    for (const obj of this.decorativeLayer) {
      this.tweens.killTweensOf(obj);
      obj.destroy();
    }
    this.decorativeLayer = [];

    // Backdrop is now the cycling video (VideoBackdropScene) — no scrims,
    // bars, or depth overlays on top of it.
  }
}
