import * as Phaser from "phaser";
import {
  Button,
  Label,
  Modal,
  getTheme,
  getLayout,
  touchSize,
  Tooltip,
  FloatingText,
  AdviserPanel,
  attachReflowHandler,
  GROUP_TAB_STRIP_HEIGHT,
  DEPTH_MODAL,
  SceneUiDirector,
} from "../ui/index.ts";
import {
  colorToString,
  chamferedRectPoints,
  makeChamferedMaskShape,
} from "@spacebiz/ui";
import { TutorialRunner } from "../game/adviser/TutorialRunner.ts";
import {
  getFirstYearStep,
  shouldMarkRivalsVisited,
  type FirstYearStep,
} from "../game/onboarding/FirstYearGuide.ts";
import { RdAdviser } from "../game/adviser/RdAdviser.ts";
import { getRdChief } from "../game/adviser/RdChiefs.ts";
import type { RdChief } from "../game/adviser/RdChiefs.ts";
import { SettingsPanel } from "../ui/SettingsPanel.ts";
import { setTextScale, FocusManager, createFocusRing } from "@spacebiz/ui";
import type { Focusable } from "@spacebiz/ui";
import { registerWidget } from "../../packages/spacebiz-ui/src/WidgetHooks.ts";
import {
  getStandings,
  formatStandingsChip,
  getStandingsUnlockTurn,
} from "../game/scoring/Standings.ts";
import { formatTurnShort, formatTurnLong } from "../utils/turnFormat.ts";
import { HorizontalNewsTicker } from "@rogue-universe/shared";
import { gameStore } from "../data/GameStore.ts";
import { getAudioDirector } from "../audio/AudioDirector.ts";
import { checkTutorialAdvancement } from "../game/adviser/AdviserEngine.ts";
import type {
  TutorialTrigger,
  AdviserMessage,
  NavTabId,
} from "../data/types.ts";
import { TUTORIAL_STEPS } from "../game/adviser/TutorialDefinitions.ts";
import type { GameState } from "../data/types.ts";
import { generateTickerFeed } from "../generation/news/tickerFeed.ts";
import { generateOpeningFeed } from "../generation/news/openingFeed.ts";
import { drainDialogueQueue } from "../game/dialogue/DialogueOrchestrator.ts";
import { newsSpeakerFor } from "../game/dialogue/SpeakerDefinitions.ts";
import {
  openDialogueModal,
  openSfxKeyForVariant,
} from "../ui/DialogueModal.ts";
import type { SfxKey } from "../audio/AudioDirector.ts";
import type { DialogueRequest } from "../data/types.ts";
import type { RoutesScene } from "./RoutesScene.ts";
import {
  ACTION_PROMPT_CHIP_WIDTH,
  isLiveHudLabel,
  isLiveHudSceneStatus,
  isQuarterReviewScene,
  guidePromptGeometry,
  shouldShowActionPrompt,
} from "./hudActionPrompt.ts";

/**
 * Compact "Charters: 3 (2P/1F) · Upkeep: §2,400" string for the HUD.
 * Replaces the legacy three-tier slot indicator now that empires own slot
 * pools and players hold charters. The P/F suffix splits permanent vs
 * fixed-term so an upcoming auction expiry is easy to spot.
 */
function formatSlotSummary(state: GameState): {
  text: string;
  anySaturated: boolean;
} {
  const charters = state.charters ?? [];
  const permanent = charters.filter((c) => c.term.kind === "permanent").length;
  const fixedTerm = charters.filter((c) => c.term.kind === "fixedTerm").length;
  const upkeep = charters.reduce(
    (sum, c) => sum + (c.term.kind === "permanent" ? c.term.upkeepPerTurn : 0),
    0,
  );
  // Saturation = upcoming upkeep exceeds current cash, or a fixed-term
  // charter expires within 2 turns.
  const cantPay = upkeep > state.cash;
  const expiringSoon = charters.some(
    (c) =>
      c.term.kind === "fixedTerm" && c.term.expiresOnTurn - state.turn <= 2,
  );
  const text = `Charters ${charters.length} (${permanent}P/${fixedTerm}F) · §${Math.round(
    upkeep,
  ).toLocaleString("en-US")}/q`;
  return { text, anySaturated: cantPay || expiringSoon };
}
import { getPortraitTextureKey } from "../data/portraits.ts";
import {
  portraitLoader,
  PORTRAIT_PLACEHOLDER_KEY,
} from "../game/PortraitLoader.ts";
import { getNewlyUnlockedTabs } from "../game/nav/NavUnlocks.ts";
import { setGalaxy3DVisible } from "./galaxy2d/ActiveGalaxyView.ts";
import { openCommunicationModal } from "../ui/CommunicationModal.ts";
import { getStandingTier } from "../game/diplomacy/StandingTiers.ts";
import { buildAmbassadorGreeting } from "../game/diplomacy/AmbassadorGreetings.ts";
import {
  buildRivalAdviserMessage,
  buildRivalMessageDialogue,
  shouldDeferRivalMessage,
} from "../game/rivals/RivalMessageDialogue.ts";
import { replaceTag } from "../game/diplomacy/StandingTags.ts";
import type { RivalMessage } from "../data/types.ts";
import {
  NAV_GROUPS,
  SCENE_TO_NAV_TAB,
  findGroupForScene,
  hasSceneUrgency,
  resolveDefaultTab,
} from "../game/nav/NavGroups.ts";

/** Mapping from NavTabId to the Phaser scene key used for that nav item. */
const NAV_TAB_TO_SCENE: Partial<Record<NavTabId, string>> = {
  map: "GalaxyMapScene",
  routes: "RoutesScene",
  fleet: "FleetScene",
  contracts: "ContractsScene",
  research: "TechTreeScene",
  finance: "FinanceScene",
  empires: "EmpireScene",
  rivals: "CompetitionScene",
  hub: "StationBuilderScene",
};

function formatCash(amount: number): string {
  return "\u00A7" + Math.round(amount).toLocaleString("en-US");
}

function fitImageCover(
  image: Phaser.GameObjects.Image,
  width: number,
  height: number,
): void {
  const srcW = Math.max(1, image.width);
  const srcH = Math.max(1, image.height);
  const scale = Math.max(width / srcW, height / srcH);
  image.setDisplaySize(srcW * scale, srcH * scale);
}

const COMMAND_RIBBON_GUTTER = 8;
const END_TURN_SIZE = 48;
const END_TURN_MARGIN = 12;
const TICKER_SIDE_GUTTER = 8;

export class GameHUDScene extends Phaser.Scene {
  private companyLabel!: Label;
  private turnLabel!: Label;
  private cashLabel!: Label;
  private streakLabel!: Label;
  private standingsBg!: Phaser.GameObjects.Rectangle;
  private standingsLabel!: Label;
  private standingsTooltip!: Tooltip;
  private standingsTipText = "";
  private standingsFullText = "";
  private phaseLabel!: Label;
  private bottomTurnInfoLabel!: Label;
  private endTurnButton!: Button;
  private activeContentScene = "GalaxyMapScene";
  private activeContentData?: object;
  private previousCash = 0;
  // Track turn so the stateListener can detect a turn-advance and clear the
  // adviser drawer — otherwise messages from prior turns pile up.
  private lastSeenTurn = 0;
  private navIndicators = new Map<string, Phaser.GameObjects.Rectangle>();
  private navBackgrounds = new Map<string, Phaser.GameObjects.Rectangle>();
  private navIcons = new Map<string, Phaser.GameObjects.Image>();
  private navHitAreas = new Map<string, Phaser.GameObjects.Rectangle>();
  private navTooltip!: Tooltip;
  /** Tracks the tabs that were visible last time we updated, for unlock animation. */
  private knownUnlockedNavTabs: NavTabId[] = [];
  private settingsPanel: SettingsPanel | null = null;
  private adviserPanel!: AdviserPanel;
  private actionPromptLabel!: Label;
  private actionPromptBg!: Phaser.GameObjects.Rectangle;
  /** Session-only guide state; deliberately not persisted in the save. */
  private guideVisitedRivals = false;
  private guideDismissed = false;
  private firstYearStep: FirstYearStep | null = null;
  private guideCtaLabel?: Phaser.GameObjects.Text;
  private guideDismissLabel?: Phaser.GameObjects.Text;
  private guideCtaZone?: Phaser.GameObjects.Zone;
  private guideDismissZone?: Phaser.GameObjects.Zone;
  private guideButtonSize = 28;
  private routeSlotLabel!: Label;
  private researchLabel!: Label;
  private statusChipBg!: Phaser.GameObjects.Rectangle;
  private apBadgeLabel!: Label;
  private navBadges = new Map<
    string,
    { dot: Phaser.GameObjects.Arc; glyph: Phaser.GameObjects.Text }
  >();
  private navFocusables: Focusable[] = [];
  private navFocusedScene: string | null = null;
  private endTurnModal: Modal | null = null;
  private newsTicker: HorizontalNewsTicker | null = null;
  private sceneUi!: SceneUiDirector;
  private tutorialHighlight?: Phaser.GameObjects.Rectangle;
  private tutorialRunner?: TutorialRunner;
  /** Empire ids copied from state when a new turn begins — drained as ambassador modals show. */
  private sessionAmbassadorQueue: string[] = [];
  private ambassadorGreetingShowing = false;
  /** Rival messages copied from state at turn start — drained after ambassador greetings. */
  private sessionRivalMessageQueue: RivalMessage[] = [];
  private rivalMessageShowing = false;
  // ── Layout-derived widgets re-positioned/re-sized by relayout() ──
  private topBarBg!: Phaser.GameObjects.NineSlice;
  private bottomBarBg!: Phaser.GameObjects.NineSlice;
  private navSidebarBg!: Phaser.GameObjects.NineSlice;
  private navSidebarAccent!: Phaser.GameObjects.Rectangle;
  private tickerBg!: Phaser.GameObjects.Rectangle;
  private tickerBorder!: Phaser.GameObjects.Rectangle;
  private tickerGradient!: Phaser.GameObjects.Graphics;
  private ceoPortraitImg!: Phaser.GameObjects.Image;
  private ceoPortraitMask!: Phaser.GameObjects.Polygon;
  private ceoPortraitBorder!: Phaser.GameObjects.Graphics;
  /** Per-nav button containers (used by relayout to reposition the cluster). */
  private navContainers = new Map<string, Phaser.GameObjects.Container>();
  /** Order of nav scenes as built — needed to recompute Y on resize. */
  private navOrder: string[] = [];
  /** In-session memory: last scene the player opened within each group. */
  private lastVisitedByGroup = new Map<string, string>();
  /** Horizontal tab strip rendered when a grouped scene is active. */
  private tabStrip!: Phaser.GameObjects.Container;
  /** Settings (audio + save) icon buttons; stored for repositioning. */
  private settingsButtons: Array<{
    container: Phaser.GameObjects.Container;
    /** "audio" | "save" — drives Y placement relative to bottom of sidebar. */
    role: "audio" | "save";
  }> = [];
  private settingsFocusedRole: string | null = null;
  private readonly navIconButtonSize = 40;
  private readonly navIconSpacing = 8;
  private readonly navHitHeight = 46;
  private readonly navTooltipByScene: Record<string, string> = {
    GalaxyMapScene: "Galaxy overview — scan territory, lanes, and route flow",
    RoutesScene: "Route Command — create and optimize trade routes",
    FleetScene: "Fleet Ops — assign ships and monitor condition",
    ContractsScene: "Contracts — accept mission cargo for bonus income",
    DiplomacyScene: "Foreign Relations — empires, rivals, and standing",
    TechTreeScene: "Research — choose technologies and track progress",
    FinanceScene: "Finance — review cashflow, loans, and net worth",
    EmpireScene: "Empires — diplomacy, borders, and trade policy",
    CompetitionScene: "Rivals — standings and competitor performance",
    StationBuilderScene:
      "Hub Station — build rooms and upgrade your orbital hub",
  };

  private readonly contentSceneKeys = [
    "GalaxyMapScene",
    "FleetScene",
    "RoutesScene",
    "ContractsScene",
    "DiplomacyScene",
    "TechTreeScene",
    "FinanceScene",
    "EmpireScene",
    "CompetitionScene",
    "StationBuilderScene",
    "SimPlaybackScene",
    "TurnReportScene",
  ];

  private readonly overlaySceneKeys: string[] = [];

  /** True while the post-Review dialogue queue is being drained; freezes nav. */
  private drainingDialogues = false;

  /**
   * True from the moment an R&D chief intro is scheduled until its modal is
   * dismissed. Guards the inverse of `drainingDialogues`: the post-Review
   * dialogue drain (and flavour news) must not open on top of the intro, just
   * as the intro must not open on top of a drain. Without this, the intro's
   * `communication` layer and a drained `dialogue` layer have distinct keys and
   * `SceneUiDirector.openLayer` does not dedupe across them, so the two block
   * modals stack (ST-PACE-2 "≤1 blocking modal" violation).
   */
  private rdIntroPending = false;

  /**
   * R&D chief whose intro came due during playback or the quarter report. It
   * waits here and opens once the player leaves the report, so the intro never
   * covers the results or navigates away from them.
   */
  private heldRdIntro: RdChief | null = null;

  /** True when a required dilemma/choice modal was drained for this turn (ST-PACE-2). */
  private dilemmaShownThisTurn = false;

  private stateListener = (_data: unknown) => {
    const state = gameStore.getState();
    // Clear stale adviser messages when the turn advances. Without this the
    // drawer accumulates dozens of messages across turns and the player has
    // to mash Next to dismiss them all. We also wipe `state.adviser
    // .pendingMessages` so the queue doesn't keep growing in the background
    // (Rex was reaching 30+ announcements after a few turns).
    if (state.turn !== this.lastSeenTurn && this.adviserPanel) {
      this.lastSeenTurn = state.turn;
      this.adviserPanel.clear();
      this.updateAdviserBadge(0);
      if (state.adviser.pendingMessages.length > 0) {
        gameStore.update({
          adviser: { ...state.adviser, pendingMessages: [] },
        });
      }
      // Capture ambassador greetings queued during the previous turn.
      if (state.pendingAmbassadorGreetings?.length) {
        this.sessionAmbassadorQueue.push(...state.pendingAmbassadorGreetings);
        gameStore.update({ pendingAmbassadorGreetings: [] });
      }
      // Capture rival CEO messages queued during the previous turn.
      if (state.pendingRivalMessages?.length) {
        this.sessionRivalMessageQueue.push(...state.pendingRivalMessages);
        gameStore.update({ pendingRivalMessages: [] });
      }
    }
    this.updateHUD();
    if (this.newsTicker) {
      this.newsTicker.updateItems(this.buildTickerItems(state));
    }
  };

  constructor() {
    super({ key: "GameHUDScene" });
  }

  init(data?: { restoreScene?: string; restoreData?: object }): void {
    this.activeContentScene = data?.restoreScene ?? "GalaxyMapScene";
    this.activeContentData = data?.restoreData;
    // Only reset guide flags on a fresh start, not on a display-scale
    // restart of the same campaign (restoreScene present).
    if (!data?.restoreScene) {
      this.guideVisitedRivals = false;
      this.guideDismissed = false;
      this.firstYearStep = null;
    }
  }

  create(): void {
    // Scene instance is reused on restart; clear build-time collections so
    // navOrder/relayout don't duplicate entries on every display restart.
    for (const w of this.navFocusables)
      FocusManager.forScene(this).unregister(w);
    this.navOrder = [];
    this.navFocusables = [];
    this.settingsButtons = [];
    const L = getLayout();
    const theme = getTheme();
    const state = gameStore.getState();
    const audio = getAudioDirector();

    this.previousCash = state.cash;
    this.lastSeenTurn = state.turn;
    // Phaser reuses this instance across games; an intro left over from a
    // previous session must not block this one's dialogue queue.
    this.rdIntroPending = false;
    this.heldRdIntro = null;
    audio.setMusicState("planning");
    audio.setPlanningSubstate("galaxy");
    this.sceneUi = new SceneUiDirector(this);

    // ── Command Ribbon ───────────────────────────────────────
    this.topBarBg = this.add
      .nineslice(
        L.contentLeft,
        COMMAND_RIBBON_GUTTER / 2,
        "hud-bar-bg",
        undefined,
        L.maxContentWidth,
        L.hudTopBarHeight - COMMAND_RIBBON_GUTTER,
        10,
        10,
        10,
        10,
      )
      .setOrigin(0, 0)
      .setAlpha(0.72)
      .setDepth(20);

    // CEO portrait (small, left of company name)
    const portraitSize = L.hudTopBarHeight - 14;
    const portraitKey = getPortraitTextureKey(state.ceoPortrait.portraitId);
    const hudPortraitX = L.contentLeft + 10 + portraitSize / 2;
    const hudPortraitY = L.hudTopBarHeight / 2;

    // Eagerly kick off portrait load to maximize time for it to complete.
    // Don't await — create() must be synchronous for Phaser's scene lifecycle.
    const portraitLoadPromise = portraitLoader.ensureCeoPortrait(
      this,
      state.ceoPortrait.portraitId,
    );

    // Always add the image — start with placeholder if texture not yet loaded
    const initialKey = this.textures.exists(portraitKey)
      ? portraitKey
      : PORTRAIT_PLACEHOLDER_KEY;
    const portraitImg = this.add
      .image(hudPortraitX, hudPortraitY, initialKey)
      .setOrigin(0.5, 0.5);
    fitImageCover(portraitImg, portraitSize, portraitSize);
    this.ceoPortraitImg = portraitImg;
    this.ceoPortraitImg.setDepth(22);
    // Chamfered mask (Phaser 4 filter-based mask)
    const c = getTheme().shape.portrait.chamfer;
    const hudMask = makeChamferedMaskShape(
      this,
      hudPortraitX - portraitSize / 2,
      hudPortraitY - portraitSize / 2,
      portraitSize,
      portraitSize,
      c,
      0xffffff,
    );
    portraitImg.filters?.internal.addMask(hudMask);
    this.ceoPortraitMask = hudMask;
    // Chamfered border ring (Graphics stroke)
    const borderSize = portraitSize + 2;
    const borderC = c + 1;
    const borderPts = chamferedRectPoints(
      0,
      0,
      borderSize,
      borderSize,
      borderC,
    );
    this.ceoPortraitBorder = this.add.graphics();
    this.ceoPortraitBorder.setPosition(
      hudPortraitX - borderSize / 2,
      hudPortraitY - borderSize / 2,
    );
    this.ceoPortraitBorder.lineStyle(1, theme.colors.panelBorder, 1);
    this.ceoPortraitBorder.beginPath();
    this.ceoPortraitBorder.moveTo(borderPts[0], borderPts[1]);
    for (let i = 2; i < borderPts.length; i += 2) {
      this.ceoPortraitBorder.lineTo(borderPts[i], borderPts[i + 1]);
    }
    this.ceoPortraitBorder.closePath();
    this.ceoPortraitBorder.strokePath();
    this.ceoPortraitBorder.setDepth(23);

    // Update the portrait image once the texture loads. We only need to skip
    // if the image has been destroyed outright (scene shut down) — being
    // non-`active` is OK and shouldn't block the texture swap.
    portraitLoadPromise
      .then((key) => {
        if (!portraitImg.scene) return; // image destroyed (scene shutdown)
        if (!this.textures.exists(key)) {
          console.warn(
            `[GameHUDScene] CEO portrait "${key}" resolved but missing from TextureManager`,
          );
          return;
        }
        portraitImg.setTexture(key);
        fitImageCover(portraitImg, portraitSize, portraitSize);
      })
      .catch((err) => {
        console.warn(
          `[GameHUDScene] CEO portrait load failed for "${state.ceoPortrait.portraitId}":`,
          err,
        );
      });

    // Company name (left-aligned, shifted right for portrait)
    const nameOffsetX = L.contentLeft + 10 + portraitSize + 10;
    this.companyLabel = new Label(this, {
      x: nameOffsetX,
      y: L.hudTopBarHeight / 2,
      text: state.companyName,
      style: "body",
    });
    this.companyLabel.setOrigin(0, 0.5);
    this.companyLabel.setDepth(24);
    this.companyLabel.setInteractive({ useHandCursor: true });
    this.companyLabel.on("pointerover", () => {
      this.companyLabel.setLabelColor(theme.colors.accent);
    });
    this.companyLabel.on("pointerout", () => {
      this.companyLabel.setLabelColor(theme.colors.text);
    });
    this.companyLabel.on("pointerup", () => {
      if (gameStore.getState().phase === "planning") {
        this.switchContentScene("GalaxyMapScene");
      }
    });

    // Turn display (centered)
    this.turnLabel = new Label(this, {
      x: L.gameWidth / 2,
      y: L.hudTopBarHeight / 2,
      text: formatTurnLong(state.turn),
      style: "value",
    });
    this.turnLabel.setOrigin(0.5, 0.5);
    this.turnLabel.setDepth(24);
    this.turnLabel.setInteractive({ useHandCursor: true });
    this.turnLabel.on("pointerover", () => {
      this.turnLabel.setLabelColor(theme.colors.accent);
    });
    this.turnLabel.on("pointerout", () => {
      this.turnLabel.setLabelColor(theme.colors.text);
    });
    this.turnLabel.on("pointerup", () => {
      if (gameStore.getState().phase === "planning") {
        this.switchContentScene("RoutesScene");
      }
    });

    // AP badge (right of turn label, shows current action points)
    const apCurrent = state.actionPoints?.current ?? 0;
    const apMax = state.actionPoints?.max ?? 0;
    this.apBadgeLabel = new Label(this, {
      x: L.gameWidth / 2 + 80,
      y: L.hudTopBarHeight / 2,
      text: `\u2B21 ${apCurrent}/${apMax} AP`,
      style: "caption",
      color: apCurrent > 0 ? theme.colors.accent : theme.colors.textDim,
    });
    this.apBadgeLabel.setOrigin(0, 0.5);
    this.apBadgeLabel.setDepth(24);

    const statusChipW = Math.min(420, Math.max(280, L.maxContentWidth * 0.36));
    this.statusChipBg = this.add
      .rectangle(
        L.contentLeft + L.maxContentWidth - 8,
        L.hudTopBarHeight / 2,
        statusChipW,
        34,
        theme.colors.background,
        0.42,
      )
      .setOrigin(1, 0.5)
      .setStrokeStyle(1, theme.colors.panelBorder, 0.26)
      .setDepth(21);

    // Cash display (right-aligned, green/red conditional)
    this.cashLabel = new Label(this, {
      x: L.contentLeft + L.maxContentWidth - 18,
      y: L.hudTopBarHeight / 2,
      text: formatCash(state.cash),
      style: "value",
      color: state.cash >= 0 ? theme.colors.profit : theme.colors.loss,
    });
    this.cashLabel.setOrigin(1, 0.5);
    this.cashLabel.setDepth(24);
    this.cashLabel.setInteractive({ useHandCursor: true });
    this.cashLabel.on("pointerover", () => {
      this.cashLabel.setScale(1.03);
    });
    this.cashLabel.on("pointerout", () => {
      this.cashLabel.setScale(1);
    });
    this.cashLabel.on("pointerup", () => {
      if (gameStore.getState().phase === "planning") {
        this.switchContentScene("FinanceScene");
      }
    });

    // Streak counter (left of cash, hidden until streak >= 2)
    const initStreak = state.storyteller?.consecutiveProfitTurns ?? 0;
    this.streakLabel = new Label(this, {
      x: this.statusChipBg.x - this.statusChipBg.displayWidth - 8,
      y: L.hudTopBarHeight / 2,
      text: initStreak >= 2 ? `\uD83D\uDD25 ${initStreak}` : "",
      style: "caption",
      color: theme.colors.accent,
    });
    this.streakLabel.setOrigin(1, 0.5);
    this.streakLabel.setAlpha(initStreak >= 2 ? 1 : 0);
    this.streakLabel.setDepth(25);

    this.createStandingsChip();

    // ── Left Navigation Sidebar (Paradox-style icon strip) ──
    // 6-icon nav: 4 standalone (Map/Routes/Fleet/Finance) + 2 grouped
    // (Empire / Ops). Grouped icons open via `resolveDefaultTab` (urgency
    // → last-visited → first tab). Each nav button is keyed by the
    // group's *primary* scene (`group.scenes[0]`), so existing per-scene
    // map infrastructure (icons, badges, indicators) keeps working.
    const navItems = NAV_GROUPS.map((group) => ({
      label: group.label,
      scene: group.scenes[0],
      icon: group.icon,
      group,
    }));

    const navSidebarTop = L.hudTopBarHeight;
    const navSidebarH = L.hudBottomBarTop - L.hudTopBarHeight;

    // Sidebar background strip
    this.navSidebarBg = this.add
      .nineslice(
        0,
        navSidebarTop,
        "hud-bar-bg",
        undefined,
        L.navSidebarWidth,
        navSidebarH,
        10,
        10,
        10,
        10,
      )
      .setOrigin(0, 0)
      .setAlpha(0.62)
      .setDepth(18);

    // Right edge accent line
    this.navSidebarAccent = this.add
      .rectangle(
        L.navSidebarWidth - 1,
        navSidebarTop,
        1,
        navSidebarH,
        theme.colors.panelBorder,
      )
      .setOrigin(0, 0)
      .setAlpha(0.5)
      .setDepth(19);

    this.navTooltip = new Tooltip(this, { showDelay: 300 });
    this.navTooltip.attachTo(this.companyLabel, "Back to galaxy map");
    this.navTooltip.attachTo(this.turnLabel, "Open route planning");
    this.navTooltip.attachTo(this.cashLabel, "Open finance overview");

    const iconBtnSize = this.navIconButtonSize;
    const iconSpacing = this.navIconSpacing;
    const navStartY = navSidebarTop + 8;
    const navCenterX = L.navSidebarWidth / 2;

    for (let i = 0; i < navItems.length; i++) {
      const item = navItems[i];
      const btnY =
        navStartY + i * (iconBtnSize + iconSpacing) + iconBtnSize / 2;

      // Explicit hit target aligned in world coordinates.
      // Using a separate rectangle avoids container-local hit area drift.
      const hitRect = this.add
        .rectangle(
          navCenterX,
          btnY,
          L.navSidebarWidth,
          this.navHitHeight,
          0x0,
          0,
        )
        .setOrigin(0.5, 0.5)
        .setInteractive({ useHandCursor: true })
        .setDepth(30);

      const btnContainer = this.add.container(navCenterX, btnY);
      btnContainer.setSize(L.navSidebarWidth, this.navHitHeight);
      btnContainer.setDepth(31);

      // Button background (hover/active states)
      const bg = this.add
        .rectangle(
          0,
          0,
          iconBtnSize + 4,
          iconBtnSize + 4,
          theme.colors.buttonBg,
          0.0,
        )
        .setOrigin(0.5, 0.5);

      // Icon image
      const icon = this.add.image(0, 0, item.icon).setOrigin(0.5, 0.5);

      // Active indicator: left-edge accent bar (3px wide, full button height)
      const indicator = this.add
        .rectangle(-(iconBtnSize / 2), 0, 3, iconBtnSize, theme.colors.accent)
        .setOrigin(0, 0.5)
        .setX(-(iconBtnSize / 2));

      // A grouped nav icon is "active" when ANY scene in its group is the
      // active content scene (e.g. Empire icon stays lit while user has
      // Diplomacy or Rivals open).
      const isItemActive = (): boolean =>
        item.group.scenes.includes(this.activeContentScene);

      const isActive = isItemActive();
      indicator.setVisible(isActive);
      if (isActive) {
        bg.setAlpha(0.3);
        icon.setTint(theme.colors.accent);
      } else {
        icon.setTint(theme.colors.textDim);
      }

      btnContainer.add([bg, icon, indicator]);

      // Tooltip
      this.navTooltip.attachTo(
        hitRect,
        this.navTooltipByScene[item.scene] ?? item.label,
      );

      hitRect.on("pointerover", () => {
        if (!isItemActive()) {
          getAudioDirector().sfx("ui_hover");
          bg.setAlpha(0.22);
          icon.setTint(theme.colors.text);
        }
      });
      hitRect.on("pointerout", () => {
        if (!isItemActive()) {
          bg.setAlpha(0.0);
          icon.setTint(theme.colors.textDim);
        }
      });
      hitRect.on("pointerdown", () => {
        if (!isItemActive()) {
          bg.setAlpha(0.32);
        }
      });
      hitRect.on("pointerup", () => {
        getAudioDirector().sfx("ui_click_primary");
        const target = resolveDefaultTab(
          item.group,
          gameStore.getState(),
          this.lastVisitedByGroup,
        );
        this.switchContentScene(target);
      });
      hitRect.on("pointerupoutside", () => {
        if (!isItemActive()) {
          bg.setAlpha(0.0);
        }
      });

      this.navIndicators.set(item.scene, indicator);
      this.navBackgrounds.set(item.scene, bg);
      this.navIcons.set(item.scene, icon);
      this.navHitAreas.set(item.scene, hitRect);
      this.navContainers.set(item.scene, btnContainer);
      this.navOrder.push(item.scene);

      // Attention badge: colour + shape/symbol, never colour alone.
      const badgeDot = this.add
        .circle(iconBtnSize / 2 - 4, -iconBtnSize / 2 + 4, 5, theme.colors.loss)
        .setVisible(false);
      const badgeGlyph = this.add
        .text(iconBtnSize / 2 - 4, -iconBtnSize / 2 + 4, "", {
          fontSize: "12px",
          fontFamily: theme.fonts.body.family,
          color: "#ffffff",
          backgroundColor: "#000000",
        })
        .setOrigin(0.5)
        .setVisible(false);
      btnContainer.add([badgeDot, badgeGlyph]);
      this.navBadges.set(item.scene, { dot: badgeDot, glyph: badgeGlyph });
      // Keyboard focus ring for this nav control.
      const navRing = createFocusRing(
        this,
        iconBtnSize,
        iconBtnSize,
        -iconBtnSize / 2,
        -iconBtnSize / 2,
      );
      btnContainer.add(navRing);
      const navFocusable: Focusable = {
        focus: () => {
          this.navFocusedScene = item.scene;
          navRing.setVisible(true);
        },
        blur: () => {
          if (this.navFocusedScene === item.scene) this.navFocusedScene = null;
          navRing.setVisible(false);
        },
        isFocusable: () =>
          btnContainer.visible && btnContainer.active && !!hitRect.input,
      };
      this.input.keyboard?.on(
        "keydown",
        (event: KeyboardEvent) => {
          if (
            this.navFocusedScene === item.scene &&
            (event.code === "Enter" || event.code === "Space") &&
            !FocusManager.suspended
          ) {
            const target = resolveDefaultTab(
              item.group,
              gameStore.getState(),
              this.lastVisitedByGroup,
            );
            this.switchContentScene(target);
            event.preventDefault();
          }
        },
        this,
      );
      this.navFocusables.push(navFocusable);
      FocusManager.forScene(this).register(navFocusable);
    }

    this.updateNavBadges();
    this.updateNavVisibility();

    // (Adviser tab is now integrated into the AdviserPanel drawer — see below)

    // ── Settings buttons (Audio + Save) at bottom of nav sidebar ──
    // Two icon buttons stacked vertically. Audio opens the Audio tab,
    // Save opens the Save/Load tab of the same panel.
    const bottomCluster = navSidebarTop + navSidebarH - 12;
    const audioBtnY = bottomCluster - iconBtnSize / 2 - (iconBtnSize + 6);
    const saveBtnY = bottomCluster - iconBtnSize / 2;

    const audioBtn = this.createSettingsIconButton({
      x: navCenterX,
      y: audioBtnY,
      iconKey: "icon-audio",
      tooltip: "Audio Settings",
      onClick: () => this.toggleSettingsPanel("audio"),
    });
    this.settingsButtons.push({ container: audioBtn, role: "audio" });
    const saveBtn = this.createSettingsIconButton({
      x: navCenterX,
      y: saveBtnY,
      iconKey: "icon-save",
      tooltip: "Save / Load",
      onClick: () => this.toggleSettingsPanel("save"),
    });
    this.settingsButtons.push({ container: saveBtn, role: "save" });

    // ── Floating Status / End Turn ───────────────────────────
    const bottomBarY = L.hudBottomBarTop;
    // The map scene owns the two-line hint block from contentTop+10 to about
    // contentTop+40. Park the action chip below it (measured line height +
    // gutter) instead of dropping it into the same top-right corner.
    const promptY = L.contentTop + 98;

    this.bottomBarBg = this.add
      .nineslice(
        0,
        bottomBarY,
        "hud-bar-bg",
        undefined,
        L.gameWidth,
        1,
        10,
        10,
        10,
        10,
      )
      .setOrigin(0, 0)
      .setAlpha(0);

    // Phase is no longer visible as a dedicated label; actionPromptLabel
    // carries phase context inside a small glass chip.
    this.phaseLabel = new Label(this, {
      x: 20,
      y: promptY,
      text: `Phase: ${state.phase}`,
      style: "caption",
    });
    this.phaseLabel.setOrigin(0, 0.5);
    this.phaseLabel.setVisible(false);

    this.actionPromptBg = this.add
      .rectangle(
        L.contentLeft + L.maxContentWidth - 8,
        promptY,
        ACTION_PROMPT_CHIP_WIDTH,
        28,
        theme.colors.background,
        0.88,
      )
      .setOrigin(1, 0.5)
      .setStrokeStyle(1, theme.colors.panelBorder, 0.22)
      .setDepth(21);

    // Action prompt chip under the command ribbon.
    this.actionPromptLabel = new Label(this, {
      x: L.contentLeft + L.maxContentWidth - 18,
      y: promptY,
      text: "",
      style: "caption",
      color: theme.colors.textDim,
      maxWidth: 340,
    });
    this.actionPromptLabel.setOrigin(1, 0.5);
    this.actionPromptLabel.setDepth(24);

    // Guided First Year strip: lives in the same non-blocking chip as the
    // action prompt. The CTA jumps to the unlocked target scene; × dismisses
    // the guide for the rest of the session. No modal is ever opened here.
    // Each control is a text glyph centred on an invisible finger-sized hit
    // zone (44 CSS px on phones via touchSize) instead of a raw 13px text
    // hit area, so both are comfortably tappable on a phone.
    const guideTheme = getTheme();
    const guideButtonSize = touchSize(28);
    const makeGuideControl = (
      text: string,
      color: number,
      onTap: () => void,
    ): { zone: Phaser.GameObjects.Zone; label: Phaser.GameObjects.Text } => {
      const label = this.add
        .text(0, promptY, text, {
          fontSize: `${guideTheme.fonts.caption.size}px`,
          fontFamily: guideTheme.fonts.caption.family,
          color: colorToString(color),
        })
        .setOrigin(0.5)
        .setDepth(26)
        .setVisible(false);
      const zone = this.add
        .zone(0, promptY, guideButtonSize, guideButtonSize)
        .setOrigin(0.5)
        .setDepth(25)
        .setInteractive({ useHandCursor: true })
        .setVisible(false);
      zone.on("pointerup", onTap);
      return { zone, label };
    };
    const cta = makeGuideControl("Go →", guideTheme.colors.accent, () => {
      if (this.firstYearStep && this.isHudUiLive()) {
        this.switchContentScene(this.firstYearStep.targetScene);
      }
    });
    this.guideCtaLabel = cta.label;
    this.guideCtaZone = cta.zone;
    const dismiss = makeGuideControl("×", guideTheme.colors.textDim, () => {
      this.guideDismissed = true;
      this.updateActionPrompt();
    });
    this.guideDismissLabel = dismiss.label;
    this.guideDismissZone = dismiss.zone;
    this.guideButtonSize = guideButtonSize;
    registerWidget({
      testId: "hud-guide-cta",
      kind: "button",
      label: "Go to objective",
      scene: this,
      invoke: () => this.guideCtaZone?.emit("pointerup"),
      isEnabled: () => Boolean(this.firstYearStep) && this.isHudUiLive(),
      isVisible: () => Boolean(this.guideCtaZone?.visible),
      getBounds: () => {
        const zone = this.guideCtaZone;
        const size = this.guideButtonSize;
        return {
          x: (zone?.x ?? 0) - size / 2,
          y: (zone?.y ?? 0) - size / 2,
          width: size,
          height: size,
        };
      },
    });
    registerWidget({
      testId: "hud-guide-dismiss",
      kind: "button",
      label: "Dismiss guided first year",
      scene: this,
      invoke: () => this.guideDismissZone?.emit("pointerup"),
      isEnabled: () => Boolean(this.guideDismissZone?.visible),
      isVisible: () => Boolean(this.guideDismissZone?.visible),
      getBounds: () => {
        const zone = this.guideDismissZone;
        const size = this.guideButtonSize;
        return {
          x: (zone?.x ?? 0) - size / 2,
          y: (zone?.y ?? 0) - size / 2,
          width: size,
          height: size,
        };
      },
    });

    // Route slot indicator (bottom bar, to the left of the end turn area).
    // Shows all three pools inline so a saturated tier is immediately visible.
    const slotSummary = formatSlotSummary(state);
    this.routeSlotLabel = new Label(this, {
      x: L.contentLeft + L.maxContentWidth - 122,
      y: L.hudTopBarHeight / 2 - 8,
      text: slotSummary.text,
      style: "caption",
      color: slotSummary.anySaturated
        ? theme.colors.loss
        : theme.colors.textDim,
      maxWidth: statusChipW - 124,
    });
    this.routeSlotLabel.setOrigin(1, 0.5);
    this.routeSlotLabel.setDepth(24);

    // Research progress indicator (bottom bar, below route slots)
    const techState = state.tech;
    const researchText = techState?.currentResearchId
      ? `Researching...`
      : "No research";
    this.researchLabel = new Label(this, {
      x: L.contentLeft + L.maxContentWidth - 122,
      y: L.hudTopBarHeight / 2 + 8,
      text: researchText,
      style: "caption",
      color: techState?.currentResearchId
        ? theme.colors.accent
        : theme.colors.textDim,
    });
    this.researchLabel.setOrigin(1, 0.5);
    this.researchLabel.setDepth(24);
    this.layoutTopRightCluster(statusChipW);

    this.updateActionPrompt();

    // End Turn button cluster (bottom right area)
    // End Turn button (rounded, bottom-right corner)
    const endTurnSize = END_TURN_SIZE;
    const endTurnX = L.gameWidth - endTurnSize - END_TURN_MARGIN;
    const endTurnY = L.hudBottomBarTop - endTurnSize - END_TURN_MARGIN;
    // Turn info display — sits to the LEFT of the ▶ button with a 12px gap,
    // not stacked above it (previous placement collided with the button).
    this.bottomTurnInfoLabel = new Label(this, {
      x: endTurnX - 12,
      y: endTurnY + endTurnSize / 2,
      text: formatTurnShort(state.turn),
      style: "caption",
    });
    this.bottomTurnInfoLabel.setOrigin(1, 0.5);
    this.bottomTurnInfoLabel.setDepth(56);

    this.endTurnButton = new Button(this, {
      x: endTurnX,
      y: endTurnY,
      width: endTurnSize,
      height: endTurnSize,
      label: "▶",
      testId: "btn-end-turn",
      onClick: () => {
        this.handleEndTurn();
      },
    });
    this.endTurnButton.setDepth(56);
    this.endTurnButton.setVisible(state.phase === "planning");

    // ── Horizontal News Ticker strip (below bottom bar) ──
    const tickerY = L.gameHeight - L.hudTickerHeight;
    this.tickerBg = this.add
      .rectangle(
        0,
        tickerY,
        L.gameWidth,
        L.hudTickerHeight,
        theme.colors.background,
      )
      .setOrigin(0, 0)
      .setAlpha(0.68)
      .setDepth(290);
    // 1px top border
    this.tickerBorder = this.add
      .rectangle(0, tickerY, L.gameWidth, 1, theme.colors.panelBorder)
      .setOrigin(0, 0)
      .setDepth(291);
    // Gradient fade strip above the ticker — fades from transparent at top to
    // background at bottom so the strip emerges naturally from the screen edge.
    this.tickerGradient = this.add.graphics().setDepth(289);
    const bg = theme.colors.background;
    this.tickerGradient.fillGradientStyle(bg, bg, bg, bg, 0, 0, 0.95, 0.95);
    this.tickerGradient.fillRect(0, tickerY - 14, L.gameWidth, 14);
    // newsTicker is created/recreated by relayout() so the geometry is
    // owned by a single code path.

    // ── Adviser Panel (drawer-style, upper-right) ──
    // Tab (36px) is at x=0 of the container, panel body at x=36.
    // When closed, only the tab peeks from the right edge.
    // config.x = open position of the container's left edge (tab).
    const advPanelW = 220;
    const advTabW = 36; // must match TAB_WIDTH in AdviserPanel
    // 8px right-edge gutter so the × close button doesn't collide with
    // right-side HUD nav badges at narrow viewports (~813px).
    const advPanelX = L.gameWidth - advTabW - advPanelW - 8;
    const advPanelY = L.hudTopBarHeight + 8;
    this.adviserPanel = new AdviserPanel(this, {
      x: advPanelX,
      y: advPanelY,
      width: advPanelW,
    });
    this.adviserPanel.setDepth(200);

    // Show any pending adviser messages on load
    const pendingMsgs = state.adviser?.pendingMessages ?? [];
    if (pendingMsgs.length > 0) {
      this.adviserPanel.showMessages(pendingMsgs);
      this.updateAdviserBadge(pendingMsgs.length);
    }

    // Rex adviser auto-open on new game is disabled for now.

    // ── State Subscription ───────────────────────────────────
    gameStore.on("stateChanged", this.stateListener);

    this.events.once("shutdown", () => {
      gameStore.off("stateChanged", this.stateListener);
      this.settingsPanel?.destroy();
      this.settingsPanel = null;
      this.newsTicker?.destroy();
      this.newsTicker = null;
    });

    // Tab strip: empty container, populated by `rebuildTabStrip()` whenever
    // the active scene belongs to a NavGroup with multiple tabs.
    this.tabStrip = this.add.container(0, 0).setDepth(50);

    // Initial layout pass + reflow on viewport resize. Content scenes own
    // their own reflow handlers, so the HUD only repositions its own widgets.
    this.relayout();
    attachReflowHandler(this, () => this.relayout());

    // Launch content scene (restored on resize, default GalaxyMapScene)
    this.scene.launch(this.activeContentScene, this.activeContentData);
    setGalaxy3DVisible(this.activeContentScene === "GalaxyMapScene");
    this.rebuildTabStrip();
    this.scene.bringToTop();

    // Dialogue drain intentionally omitted here.
    // Dilemma dialogs and post-review social beats (ambassador, rival) only
    // fire after the player dismisses TurnReportScene — see switchContentScene()
    // where maybeDrainDialogueQueue() is called when switchingAwayFromReport.
    // Firing here would surface required dilemmas during planning (on any
    // content scene the player last had open), which breaks the intended
    // Sim → Review → Dialogue sequence.

    // Scripted tutorial on fresh game start (turn starts at 1, no routes yet)
    if (
      state.turn === 1 &&
      state.activeRoutes.length === 0 &&
      !state.adviser?.tutorialSkipped &&
      !state.adviser?.tutorialComplete &&
      !localStorage.getItem("sft-tutorial-disabled")
    ) {
      this.tutorialRunner = new TutorialRunner(this, this.sceneUi, {
        navigateTo: (sceneName) => this.switchContentScene(sceneName),
        skipTutorial: () => this.skipTutorial(),
        showNamedHighlight: (region) => this.showNamedHighlight(region),
        hideHighlight: () => this.hideTutorialHighlight(),
        showActiveRoutes: () => {
          if (!this.scene.isActive("RoutesScene")) return;
          const routesScene = this.scene.get("RoutesScene") as
            | RoutesScene
            | undefined;
          routesScene?.switchToActiveRoutesTab();
        },
      });
      // Start synchronously: a scene-clock delay here is stretched by Phaser's
      // out-of-focus delta clamp on loaded CI runners, so the intro modal can
      // miss a wall-clock-bounded pointer-driven QA flow entirely.
      this.tutorialRunner.start();
    }
  }

  /**
   * Reposition + resize every layout-dependent widget when the viewport
   * changes. Children themselves are built once in `create()`; this only
   * touches geometry, not content/state.
   */
  /** Compact "Rank #N/M · gap" chip between the company name and turn label. */
  private createStandingsChip(): void {
    const theme = getTheme();
    this.standingsBg = this.add
      .rectangle(0, 0, 10, 24, theme.colors.background, 0.42)
      .setOrigin(1, 0.5)
      .setStrokeStyle(1, theme.colors.panelBorder, 0.26)
      .setDepth(21);
    this.standingsLabel = new Label(this, {
      x: 0,
      y: 0,
      text: "",
      style: "caption",
      color: theme.colors.accent,
    });
    this.standingsLabel.setOrigin(1, 0.5);
    this.standingsLabel.setDepth(24);
    this.standingsLabel.setInteractive({ useHandCursor: true });
    this.standingsTooltip = new Tooltip(this, { showDelay: 300 });
    this.standingsTooltip.attachTo(this.standingsLabel, "");
    const open = (): void => {
      const st = gameStore.getState();
      if (st.phase !== "planning") return;
      if (st.turn < getStandingsUnlockTurn(st)) return;
      this.switchContentScene("CompetitionScene");
    };
    this.standingsLabel.on("pointerup", open);
    const self = this;
    const unregister = registerWidget({
      testId: "hud-standings",
      kind: "button",
      get label() {
        return self.standingsFullText;
      },
      scene: this,
      invoke: open,
      isEnabled: () => {
        const st = gameStore.getState();
        return st.turn >= getStandingsUnlockTurn(st);
      },
      isVisible: () => this.standingsLabel.visible,
    });
    if (unregister) this.events.once("shutdown", unregister);
  }

  /**
   * Lay out the three top-right metrics as one cluster: cash on the right,
   * charters/research stacked to its left, all vertically centred in the
   * 34px status chip. Deriving the left column's right edge from the live
   * cash text keeps growing cash/charter values from colliding.
   */
  private layoutTopRightCluster(statusChipW: number): void {
    if (!this.isHudUiLive()) return;
    const L = getLayout();
    const centerY = L.hudTopBarHeight / 2;
    const rightEdge = L.contentLeft + L.maxContentWidth - 8;
    const cashRight = rightEdge - 10;

    const chipH =
      Math.max(16, Math.ceil(getTheme().fonts.caption.size * 1.25) + 4) * 2 +
      32;
    const chipCenterY = Math.max(centerY, chipH / 2 + 2);
    this.statusChipBg.setPosition(rightEdge, chipCenterY);
    this.statusChipBg.setSize(statusChipW, chipH);
    this.cashLabel.setPosition(cashRight, chipCenterY);

    const metricRight = cashRight - this.cashLabel.displayWidth - 12;
    const chipLeft = rightEdge - statusChipW;
    const metricWidth = Math.max(96, metricRight - chipLeft - 12);
    // Single-line height from the (scaled) theme font; grow the chip
    // around the pair so the two labels never overlap or escape it.
    // Measure single-line heights (disable wrap first: the creation-time
    // maxWidth wraps long summaries into two lines at larger text scales).
    // Font-derived single-line height with generous margin (measured
    // getBounds heights vary with wrap state across relayouts).
    this.routeSlotLabel.setWordWrapWidth(400);
    this.researchLabel.setWordWrapWidth(400);
    const lineH = Math.max(
      16,
      Math.ceil(getTheme().fonts.caption.size * 1.25) + 4,
    );
    this.routeSlotLabel.setPosition(metricRight, chipCenterY - chipH / 4);
    this.routeSlotLabel.setSize(metricWidth, lineH);
    this.researchLabel.setPosition(metricRight, chipCenterY + chipH / 4);
    this.researchLabel.setSize(metricWidth, lineH);
    // Label.setSize resets wordWrapWidth to the display width; keep the
    // generous single-line wrap so summaries never re-wrap on relayout.
    this.routeSlotLabel.setWordWrapWidth(400);
    this.researchLabel.setWordWrapWidth(400);
    this.routeSlotLabel.setVisible(!L.isCompact);
    this.researchLabel.setVisible(!L.isCompact);
  }

  /** Right-align the chip to the turn label; fall back to short text if tight. */
  private layoutStandingsChip(): void {
    if (!this.standingsLabel) return;
    const L = getLayout();
    const state = gameStore.getState();
    const snap = getStandings(state);
    const full = formatStandingsChip(snap);
    const topMidY = L.hudTopBarHeight / 2;
    const right = L.gameWidth / 2 - this.turnLabel.displayWidth / 2 - 14;
    const left = this.companyLabel.x + this.companyLabel.displayWidth + 12;
    const padX = 8;
    this.standingsLabel.setText(full);
    let visible = true;
    if (right - left < this.standingsLabel.displayWidth + padX * 2) {
      this.standingsLabel.setText(formatStandingsChip(snap, true));
      visible = right - left >= this.standingsLabel.displayWidth + padX * 2;
    }
    this.standingsLabel.setVisible(visible);
    this.standingsBg.setVisible(visible);
    this.standingsLabel.setPosition(right - padX, topMidY);
    this.standingsBg.setPosition(right, topMidY);
    this.standingsBg.setSize(this.standingsLabel.displayWidth + padX * 2, 24);
    // Tooltip text depends on the turn; Tooltip has no setText, so re-attach.
    const unlockTurn = getStandingsUnlockTurn(state);
    const tip =
      state.turn < unlockTurn
        ? `Your rank among all companies. Standings unlock on turn ${unlockTurn}.`
        : `${full} — click to open rival standings`;
    if (tip !== this.standingsTipText) {
      this.standingsTipText = tip;
      this.standingsTooltip.attachTo(this.standingsLabel, tip);
    }
    this.standingsFullText = full;
  }

  private relayout(): void {
    if (!this.isHudUiLive()) return;
    const L = getLayout();

    // ── Command ribbon ─────────────────────────────────────
    this.topBarBg.setPosition(L.contentLeft, COMMAND_RIBBON_GUTTER / 2);
    this.topBarBg.setSize(
      L.maxContentWidth,
      L.hudTopBarHeight - COMMAND_RIBBON_GUTTER,
    );

    // CEO portrait cluster (image + mask + border ring) — left side of ribbon.
    const portraitSize = L.hudTopBarHeight - 14;
    const hudPortraitX = L.contentLeft + 10 + portraitSize / 2;
    const hudPortraitY = L.hudTopBarHeight / 2;
    this.ceoPortraitImg.setPosition(hudPortraitX, hudPortraitY);
    fitImageCover(this.ceoPortraitImg, portraitSize, portraitSize);
    // Reposition chamfered mask polygon (origin is top-left)
    this.ceoPortraitMask.setPosition(
      hudPortraitX - portraitSize / 2,
      hudPortraitY - portraitSize / 2,
    );
    // Rebuild chamfered border ring at new size/position
    const relayoutC = getTheme().shape.portrait.chamfer;
    const relayoutBorderSize = portraitSize + 2;
    const relayoutBorderC = relayoutC + 1;
    const relayoutBorderPts = chamferedRectPoints(
      0,
      0,
      relayoutBorderSize,
      relayoutBorderSize,
      relayoutBorderC,
    );
    const relayoutTheme = getTheme();
    this.ceoPortraitBorder.setPosition(
      hudPortraitX - relayoutBorderSize / 2,
      hudPortraitY - relayoutBorderSize / 2,
    );
    this.ceoPortraitBorder.clear();
    this.ceoPortraitBorder.lineStyle(1, relayoutTheme.colors.panelBorder, 1);
    this.ceoPortraitBorder.beginPath();
    this.ceoPortraitBorder.moveTo(relayoutBorderPts[0], relayoutBorderPts[1]);
    for (let i = 2; i < relayoutBorderPts.length; i += 2) {
      this.ceoPortraitBorder.lineTo(
        relayoutBorderPts[i],
        relayoutBorderPts[i + 1],
      );
    }
    this.ceoPortraitBorder.closePath();
    this.ceoPortraitBorder.strokePath();

    // Top-bar labels.
    const topMidY = L.hudTopBarHeight / 2;
    const nameOffsetX = L.contentLeft + 10 + portraitSize + 10;
    this.companyLabel.setPosition(nameOffsetX, topMidY);
    this.turnLabel.setPosition(L.gameWidth / 2, topMidY);
    this.apBadgeLabel.setPosition(L.gameWidth / 2 + 80, topMidY);
    const statusChipW = Math.min(420, Math.max(280, L.maxContentWidth * 0.36));
    this.layoutTopRightCluster(statusChipW);
    // Streak sits left of the status chip so it never covers the cash figure.
    this.streakLabel.setPosition(
      this.statusChipBg.x - this.statusChipBg.displayWidth - 8,
      topMidY,
    );
    this.layoutStandingsChip();

    // ── Nav sidebar background + accent line ──────────────
    const navSidebarTop = L.hudTopBarHeight;
    const navSidebarH = L.hudBottomBarTop - L.hudTopBarHeight;
    this.navSidebarBg.setPosition(0, navSidebarTop);
    this.navSidebarBg.setSize(L.navSidebarWidth, navSidebarH);
    this.navSidebarAccent.setPosition(L.navSidebarWidth - 1, navSidebarTop);
    this.navSidebarAccent.setSize(1, navSidebarH);

    // Nav button cluster — recompute Y for each scene in build order.
    const iconBtnSize = this.navIconButtonSize;
    const iconSpacing = this.navIconSpacing;
    const navStartY = navSidebarTop + 8;
    const navCenterX = L.navSidebarWidth / 2;
    for (let i = 0; i < this.navOrder.length; i++) {
      const sceneKey = this.navOrder[i];
      const btnY =
        navStartY + i * (iconBtnSize + iconSpacing) + iconBtnSize / 2;
      const container = this.navContainers.get(sceneKey);
      const hit = this.navHitAreas.get(sceneKey);
      // Nav button container holds a fixed-size icon — reposition only.
      if (container) container.setPosition(navCenterX, btnY);
      if (hit) hit.setPosition(navCenterX, btnY);
    }

    // Settings buttons (audio above, save below) — anchored to sidebar bottom.
    const bottomCluster = navSidebarTop + navSidebarH - 12;
    const audioBtnY = bottomCluster - iconBtnSize / 2 - (iconBtnSize + 6);
    const saveBtnY = bottomCluster - iconBtnSize / 2;
    for (const btn of this.settingsButtons) {
      // Settings icon button is a fixed-size container — reposition only.
      btn.container.setPosition(
        navCenterX,
        btn.role === "audio" ? audioBtnY : saveBtnY,
      );
    }

    // ── Floating prompt + end-turn cluster ──────────────────
    const bottomBarY = L.hudBottomBarTop;
    this.bottomBarBg.setPosition(0, bottomBarY);
    this.bottomBarBg.setSize(L.gameWidth, 1);

    // Keep the prompt below the galaxy map's two-line hint block on resize.
    // The guide labels are repositioned by layoutPromptChip from the new
    // geometry (not from the stale pre-resize right edge).
    const promptY = L.contentTop + 98;
    this.phaseLabel.setPosition(20, promptY);
    this.phaseLabel.setVisible(false);
    this.layoutPromptChip(Boolean(this.guideCtaLabel?.visible));
    this.updateActionPrompt();

    // End Turn cluster (button + small turn-info label) — right edge.
    const endTurnSize = END_TURN_SIZE;
    const endTurnX = L.gameWidth - endTurnSize - END_TURN_MARGIN;
    const endTurnY = L.hudBottomBarTop - endTurnSize - END_TURN_MARGIN;
    this.bottomTurnInfoLabel.setPosition(
      endTurnX - 12,
      endTurnY + endTurnSize / 2,
    );
    this.endTurnButton.setPosition(endTurnX, endTurnY);

    // ── News ticker strip ──────────────────────────────────
    const tickerY = L.gameHeight - L.hudTickerHeight;
    this.tickerBg.setPosition(0, tickerY);
    this.tickerBg.setSize(L.gameWidth, L.hudTickerHeight);
    this.tickerBorder.setPosition(0, tickerY);
    this.tickerBorder.setSize(L.gameWidth, 1);
    const tickerTheme = getTheme();
    const tickerBgColor = tickerTheme.colors.background;
    this.tickerGradient.clear();
    this.tickerGradient.fillGradientStyle(
      tickerBgColor,
      tickerBgColor,
      tickerBgColor,
      tickerBgColor,
      0,
      0,
      0.95,
      0.95,
    );
    this.tickerGradient.fillRect(0, tickerY - 14, L.gameWidth, 14);

    // News ticker reflows in place — mask + scroll travel rebuild against
    // the new bounds without destroying the underlying graphics objects.
    if (this.newsTicker) {
      this.newsTicker.setPosition(
        L.navSidebarWidth + TICKER_SIDE_GUTTER,
        tickerY,
      );
      this.newsTicker.setSize(
        L.gameWidth - L.navSidebarWidth - TICKER_SIDE_GUTTER * 2,
        L.hudTickerHeight,
      );
    } else {
      this.newsTicker = new HorizontalNewsTicker(
        this,
        L.navSidebarWidth + TICKER_SIDE_GUTTER,
        tickerY,
        L.gameWidth - L.navSidebarWidth - TICKER_SIDE_GUTTER * 2,
        L.hudTickerHeight,
        {
          onItemClick: (item) => {
            this.openNewsDialogue(item);
          },
        },
      );
      this.newsTicker.updateItems(this.buildTickerItems(gameStore.getState()));
    }

    // ── Adviser drawer (upper-right, anchored to right edge) ──
    // setSize first so panelWidth tracks any width change; setAnchor then
    // recomputes openX/closedX and snaps the container to whichever
    // position matches the current drawer state (open vs. tab-only).
    const advPanelW = 220;
    const advTabW = 36;
    const advPanelX = L.gameWidth - advTabW - advPanelW - 8;
    const advPanelY = L.hudTopBarHeight + 8;
    // Height is content-driven inside AdviserPanel; pass 0 to keep the
    // current internal panelHeight (the override skips heights below the
    // content-driven minimum).
    this.adviserPanel.setSize(advPanelW, 0);
    this.adviserPanel.setAnchor(advPanelX, advPanelY);

    // Tab strip repositions on resize (strip is already visible/hidden by
    // rebuildTabStrip; here we only need to reflow positions).
    if (this.tabStrip) {
      this.rebuildTabStrip();
    }
  }

  /**
   * Schedule the R&D chief intro modal. Retries on a 400ms cadence while any
   * dialogue/communication modal is already open (or a dialogue drain is in
   * flight) so the intro never layers on top of a dilemma or ambassador
   * greeting. Bails after ~20 retries to avoid a runaway loop if a modal hangs.
   *
   * Research unlocks as the turn advances, i.e. exactly while playback hands
   * over to the quarter report. The intro is held for that whole flow (see
   * `heldRdIntro`) and released by `switchContentScene()`.
   */
  private scheduleRdIntro(chief: RdChief, attempt = 0): void {
    if (attempt > 20) {
      // Give up rather than spam; release the pending lock so the drain is
      // not permanently deferred by an intro that will never open.
      this.rdIntroPending = false;
      return; // ~8s of waiting
    }
    const delay = attempt === 0 ? 600 : 400;
    // Mark the intro pending up front so a concurrent dialogue drain (which
    // only checks `drainingDialogues`) can see it and defer before either
    // modal opens. Cleared when the intro modal is dismissed.
    this.rdIntroPending = true;
    this.time.delayedCall(delay, () => {
      if (isQuarterReviewScene(this.activeContentScene)) {
        this.holdRdIntro(chief);
        return;
      }
      // Checked right before opening — another modal could have appeared
      // during the delay window.
      if (this.sceneUi.hasAnyLayer()) {
        this.scheduleRdIntro(chief, attempt + 1);
        return;
      }
      const adviser = new RdAdviser(this, this.sceneUi, chief);
      adviser.introduce({
        canOpen: () => !isQuarterReviewScene(this.activeContentScene),
        onBlocked: () => this.holdRdIntro(chief),
        onDismiss: () => {
          this.rdIntroPending = false;
          // A quarter under review keeps the screen; its own exit drains the
          // dialogue queue.
          if (isQuarterReviewScene(this.activeContentScene)) return;
          this.switchContentScene("TechTreeScene");
          // Re-drain any dialogues deferred while the intro was pending, so a
          // queued dilemma/news beat is not silently dropped on this turn.
          void this.maybeDrainDialogueQueue();
        },
      });
    });
  }

  /** Park the intro until the player leaves the quarter review. */
  private holdRdIntro(chief: RdChief): void {
    this.heldRdIntro = chief;
    // Not pending while parked: news items stay readable from the report.
    this.rdIntroPending = false;
  }

  private releaseHeldRdIntro(): void {
    const chief = this.heldRdIntro;
    if (!chief) return;
    this.heldRdIntro = null;
    this.scheduleRdIntro(chief);
  }

  /**
   * Kick off the post-Review dialogue drain if any are pending. Idempotent —
   * re-entrant calls early-exit while a drain is already in progress.
   * Resolves when the queue is empty.
   */
  private async maybeDrainDialogueQueue(): Promise<void> {
    if (this.drainingDialogues) return;
    // Defer while an R&D chief intro is scheduled or showing: its
    // `communication` modal and a drained `dialogue` modal use distinct layer
    // keys, so without this they stack into two simultaneous blocking modals
    // (ST-PACE-2 ≤1 bound). The intro's dismiss re-triggers the drain.
    if (this.rdIntroPending) return;
    const state = gameStore.getState();
    this.dilemmaShownThisTurn = false;
    const hasDialogue =
      (state.pendingDialogues?.length ?? 0) > 0 ||
      state.pendingChoiceEvents.length > 0;
    if (!hasDialogue) {
      // No queued dialogues — fall through to legacy ambassador/rival flows.
      this.maybeShowAmbassadorGreeting();
      return;
    }
    this.drainingDialogues = true;
    this.dilemmaShownThisTurn = true;
    try {
      await drainDialogueQueue(this, this.sceneUi, {
        onDrainStart: () => this.setNavInteractive(false),
        onDrainEnd: () => this.setNavInteractive(true),
      });
    } finally {
      this.drainingDialogues = false;
    }
    // After dialogues drain, chain into the ambassador/rival queues so the
    // start-of-turn social beats still play.
    this.maybeShowAmbassadorGreeting();
  }

  /**
   * Enable/disable HUD nav inputs while a required dialogue is on screen.
   *
   * Previously called `tabStrip.setInteractive(enabled)` to toggle. That's a
   * subtle Phaser footgun: `Container.setInteractive(hitArea, hitAreaCallback)`
   * treats the first arg as the hit area, so `setInteractive(false)` produces
   * an interactive entry with `hitArea: false, hitAreaCallback: undefined`.
   * The next pointer move crashes inside Phaser's hit-test loop with
   * "input.hitAreaCallback is not a function", which kills the input update —
   * and any modal opened during the drain (the dilemma choice cards) becomes
   * silently unclickable. The dialogue's modal scrim already blocks pointer
   * events from reaching the nav, so this hook is a no-op until we add an
   * explicit dim/disable pass.
   */
  private setNavInteractive(_enabled: boolean): void {
    // Intentionally empty. See comment above.
    // TODO: dim/disable nav sidebar buttons during dialogue drains.
  }

  /**
   * Player clicked a news ticker item — open the dialogue modal directly
   * with the news variant. Not part of the post-Review queue; flavor only.
   */
  private openNewsDialogue(
    item: import("../generation/news/types.ts").TickerItem,
  ): void {
    // Don't layer a flavor news item on top of a required dilemma drain — or
    // on top of an R&D intro, whose `communication` modal uses a distinct
    // layer key and would otherwise stack (ST-PACE-2 ≤1 blocking-modal bound).
    if (this.drainingDialogues || this.rdIntroPending) return;
    const audio = getAudioDirector();
    const speaker = newsSpeakerFor(item.category, "standby");
    const request: DialogueRequest = {
      id: `news-${item.category}-${Date.now()}`,
      variant: "news",
      speaker,
      introText: item.story ?? item.text,
      priority: "flavor",
    };
    void openDialogueModal(this, this.sceneUi, request, {
      onOpen: () => audio.sfx(openSfxKeyForVariant("news") as SfxKey),
    });
  }

  private maybeShowAmbassadorGreeting(): void {
    if (this.ambassadorGreetingShowing) return;
    if (!this.sessionAmbassadorQueue.length) {
      // No ambassador greetings — proceed to rival messages
      this.maybeShowRivalMessage();
      return;
    }
    if (this.drainingDialogues) return;

    const empireId = this.sessionAmbassadorQueue.shift()!;
    const state = gameStore.getState();

    const ambassador = state.diplomacy?.empireAmbassadors[empireId];
    const empire = state.galaxy.empires.find((e) => e.id === empireId);
    if (!ambassador || !empire) {
      // Unknown empire — skip and try the next one
      this.maybeShowAmbassadorGreeting();
      return;
    }

    const standingValue = state.empireReputation?.[empireId] ?? 50;
    const tier = getStandingTier(standingValue);
    const text = buildAmbassadorGreeting(
      ambassador.personality,
      tier,
      empire.name,
    );

    this.ambassadorGreetingShowing = true;
    openCommunicationModal(this, this.sceneUi, {
      speakerName: ambassador.name,
      speakerTitle: `Ambassador, ${empire.name}`,
      accentColor: empire.color,
      ambassadorPortraitId: ambassador.portrait.portraitId,
      text,
      onDismiss: () => {
        this.ambassadorGreetingShowing = false;
        // Chain: more ambassador greetings first, then rival messages
        if (this.sessionAmbassadorQueue.length) {
          this.maybeShowAmbassadorGreeting();
        } else {
          this.maybeShowRivalMessage();
        }
      },
    });
  }

  private maybeShowRivalMessage(): void {
    if (this.rivalMessageShowing) return;
    if (!this.sessionRivalMessageQueue.length) return;
    if (this.drainingDialogues) return;
    if (this.ambassadorGreetingShowing) return;

    const msg = this.sessionRivalMessageQueue.shift()!;
    const state = gameStore.getState();

    const rival = state.aiCompanies?.find((c) => c.id === msg.rivalId);
    const liaison = state.diplomacy?.rivalLiaisons[msg.rivalId];
    if (!rival || !liaison) {
      this.maybeShowRivalMessage();
      return;
    }

    const { text, choices } = buildRivalMessageDialogue(
      msg.kind,
      liaison.personality,
      rival.name,
    );

    // Density bound: a dilemma already interrupted this turn, so deliver an
    // informational rival message via the adviser drawer + badge, not a modal.
    if (
      this.adviserPanel?.active &&
      shouldDeferRivalMessage(this.dilemmaShownThisTurn, choices)
    ) {
      const advMsg = buildRivalAdviserMessage(
        msg.rivalId,
        msg.kind,
        liaison.name,
        rival.name,
        text,
        state.turn,
      );
      this.adviserPanel.appendMessages([advMsg]);
      this.updateAdviserBadge(this.adviserPanel.remaining);
      this.maybeShowRivalMessage();
      return;
    }

    const next = () => {
      this.rivalMessageShowing = false;
      this.maybeShowRivalMessage();
    };

    this.rivalMessageShowing = true;
    openCommunicationModal(this, this.sceneUi, {
      speakerName: liaison.name,
      speakerTitle: `${rival.name}`,
      accentColor: 0x8888bb,
      ambassadorPortraitId: liaison.portrait.portraitId,
      text,
      ...(choices
        ? {
            choices: [
              {
                label: choices[0],
                onClick: () => {
                  this.handleRivalProposalResponse(msg, true);
                  next();
                },
              },
              {
                label: choices[1],
                onClick: () => {
                  this.handleRivalProposalResponse(msg, false);
                  next();
                },
              },
            ],
          }
        : { onDismiss: next }),
    });
  }

  private handleRivalProposalResponse(
    msg: RivalMessage,
    accepted: boolean,
  ): void {
    const state = gameStore.getState();
    if (!state.diplomacy) return;
    const rival = state.aiCompanies?.find((c) => c.id === msg.rivalId);
    const standing = state.diplomacy.rivalStanding[msg.rivalId] ?? 50;
    const currentTags = state.diplomacy.rivalTags[msg.rivalId] ?? [];

    if (accepted && msg.proposalType === "nonCompete" && rival) {
      // Add a NonCompete tag covering the player's empire and the rival's home empire.
      const protectedPair = [state.playerEmpireId, rival.empireId].filter(
        Boolean,
      ) as string[];
      const newTags = replaceTag(currentTags, {
        kind: "NonCompete",
        protectedEmpireIds: protectedPair,
        expiresOnTurn: state.turn + 8,
      });
      gameStore.update({
        diplomacy: {
          ...state.diplomacy,
          rivalStanding: {
            ...state.diplomacy.rivalStanding,
            [msg.rivalId]: Math.min(100, standing + 15),
          },
          rivalTags: { ...state.diplomacy.rivalTags, [msg.rivalId]: newTags },
        },
      });
      return;
    }

    if (accepted && msg.proposalType === "sharedIntel") {
      gameStore.update({
        tech: {
          ...state.tech,
          researchPoints: state.tech.researchPoints + 150,
        },
        diplomacy: {
          ...state.diplomacy,
          rivalStanding: {
            ...state.diplomacy.rivalStanding,
            [msg.rivalId]: Math.min(100, standing + 10),
          },
        },
      });
      return;
    }

    // Declined — standing penalty only.
    gameStore.update({
      diplomacy: {
        ...state.diplomacy,
        rivalStanding: {
          ...state.diplomacy.rivalStanding,
          [msg.rivalId]: Math.max(0, standing - 8),
        },
      },
    });
  }

  private updateHUD(): void {
    const L = getLayout();
    const theme = getTheme();
    const state = gameStore.getState();
    const audio = getAudioDirector();

    this.companyLabel.setText(state.companyName);

    this.turnLabel.setText(formatTurnLong(state.turn));
    this.bottomTurnInfoLabel.setText(formatTurnShort(state.turn));

    // AP badge update
    const apCurrent = state.actionPoints?.current ?? 0;
    const apMax = state.actionPoints?.max ?? 0;
    this.apBadgeLabel.setText(`\u2B21 ${apCurrent}/${apMax} AP`);
    this.apBadgeLabel.setLabelColor(
      apCurrent > 0 ? theme.colors.accent : theme.colors.textDim,
    );

    // Cash display with flash effect on change
    const newCash = state.cash;
    this.cashLabel.setText(formatCash(newCash));
    this.cashLabel.setLabelColor(
      newCash >= 0 ? theme.colors.profit : theme.colors.loss,
    );

    if (newCash !== this.previousCash) {
      const delta = newCash - this.previousCash;
      const isGain = delta > 0;
      audio.sfx(isGain ? "ui_confirm" : "ui_error");
      const flashTint = isGain ? theme.colors.profit : theme.colors.loss;
      this.cashLabel.setTint(flashTint);
      this.tweens.add({
        targets: this.cashLabel,
        alpha: { from: 1, to: 0.5 },
        duration: 150,
        yoyo: true,
        onComplete: () => {
          this.cashLabel.clearTint();
        },
      });

      // Floating delta popup near the cash label
      const sign = isGain ? "+" : "";
      const deltaStr = sign + formatCash(delta);
      new FloatingText(
        this,
        L.gameWidth - 24,
        L.hudTopBarHeight / 2 - 8,
        deltaStr,
        isGain ? theme.colors.profit : theme.colors.loss,
        { size: "small", riseDistance: 36, driftX: -12 },
      );

      this.previousCash = newCash;
    }

    // Streak label
    const streakTurns = state.storyteller?.consecutiveProfitTurns ?? 0;
    if (streakTurns >= 2) {
      this.streakLabel.setText(`\uD83D\uDD25 ${streakTurns}`);
      this.streakLabel.setAlpha(1);
    } else {
      this.streakLabel.setText("");
      this.streakLabel.setAlpha(0);
    }

    this.layoutStandingsChip();
    this.phaseLabel.setText(`Phase: ${state.phase}`);
    this.endTurnButton.setVisible(state.phase === "planning");
    this.updateActionPrompt();
    this.updateNavBadges();
    this.updateNavVisibility();

    // Route slot indicator (system / empire / galactic pools).
    const slotSummary = formatSlotSummary(state);
    this.routeSlotLabel.setText(slotSummary.text);
    this.routeSlotLabel.setLabelColor(
      slotSummary.anySaturated ? theme.colors.loss : theme.colors.textDim,
    );

    // Research indicator
    const techState = state.tech;
    if (techState?.currentResearchId) {
      const techCount = (state.tech?.completedTechIds ?? []).length;
      this.researchLabel.setText(`Research \u2022 ${techCount} techs`);
      this.researchLabel.setLabelColor(theme.colors.accent);
    } else {
      this.researchLabel.setText("No research");
      this.researchLabel.setLabelColor(theme.colors.textDim);
    }
    this.layoutTopRightCluster(
      Math.min(420, Math.max(280, L.maxContentWidth * 0.36)),
    );

    // Disable nav buttons during simulation and review phases
    const navEnabled = state.phase === "planning";
    const disabledReason =
      state.phase === "simulation"
        ? "Locked during simulation"
        : "Quarter complete — review results to continue";
    for (const [scene, hitArea] of this.navHitAreas) {
      if (navEnabled) {
        hitArea.setInteractive({ useHandCursor: true });
        if (hitArea.input) {
          hitArea.input.cursor = "pointer";
        }
        // Restore original tooltip
        if (this.navTooltipByScene[scene]) {
          this.navTooltip.attachTo(hitArea, this.navTooltipByScene[scene]);
        }
      } else {
        hitArea.disableInteractive();
        this.navTooltip.attachTo(hitArea, disabledReason);
      }
    }
  }

  /**
   * Central method for all content scene transitions. Content scenes
   * must use this instead of calling scene.start() directly.
   * Access from any scene: (this.scene.get("GameHUDScene") as GameHUDScene).switchContentScene(name)
   */
  switchContentScene(sceneName: string, data?: Record<string, unknown>): void {
    const audio = getAudioDirector();
    const theme = getTheme();

    // The Q4 "visited rivals" latch is session-only UI state, so it must be
    // flipped only when the tab is genuinely available AND the scene really
    // launches. Setting it at method entry would burn the objective on
    // bail-outs and on presets where rivals is still locked.
    const rivalsTabs = gameStore.getState().unlockedNavTabs;

    if (this.settingsPanel?.isVisible()) {
      this.settingsPanel.close();
    }

    // Stop overlay scenes that might be stacked on top.
    for (const key of this.overlaySceneKeys) {
      if (this.scene.isActive(key)) {
        this.scene.stop(key);
      }
    }

    for (const key of this.contentSceneKeys) {
      if (key === sceneName) continue;
      // Keep GalaxyMapScene running as backdrop when launching SimPlaybackScene
      // so the sim renders as an overlay on the same galaxy view.
      if (sceneName === "SimPlaybackScene" && key === "GalaxyMapScene")
        continue;
      if (this.scene.isActive(key) || this.scene.isPaused(key)) {
        this.scene.stop(key);
      }
    }

    if (sceneName === "SimPlaybackScene") {
      gameStore.update({ phase: "simulation" });
      audio.setMusicState("sim");
      audio.sfx("ui_end_turn");
      // Close + clear the Rex drawer so it doesn't sit open over the
      // simulation playback. The state-listener-driven clear (lines
      // 173-176) only fires once `state.turn` advances at the END of
      // the simulation, but players want the panel out of the way the
      // moment they hit End Turn.
      this.adviserPanel?.clear();
      this.updateAdviserBadge(0);
    } else if (sceneName === "TurnReportScene") {
      // Quarter summary is non-blocking — keep phase as planning so the
      // player can navigate freely while the report is on screen.
      gameStore.update({ phase: "planning" });
      audio.setMusicState("report");
      audio.sfx("ui_confirm");
      // Dialogue drain is intentionally NOT triggered here. The player should
      // get a clean turn-summary view first; queued dialogues (dilemmas, news)
      // fire only after they leave the TurnReportScene (see below).
    } else {
      // Player is leaving TurnReportScene for another planning scene — this
      // is the "review complete" signal. Drain any pending turn-end dialogues
      // (dilemmas, news beats) over the new content scene.
      // A held R&D intro goes first: it marks itself pending, so the drain
      // below defers and is re-run when the intro is dismissed.
      if (this.heldRdIntro) this.releaseHeldRdIntro();
      if (this.activeContentScene === "TurnReportScene") {
        void this.maybeDrainDialogueQueue();
      }
      audio.setMusicState("planning");
      switch (sceneName) {
        case "GalaxyMapScene":
          audio.setPlanningSubstate("galaxy");
          break;
        case "FleetScene":
          audio.setPlanningSubstate("fleet");
          break;
        case "RoutesScene":
          audio.setPlanningSubstate("routes");
          break;
        case "FinanceScene":
          audio.setPlanningSubstate("finance");
          break;
      }
    }

    if (
      sceneName === this.activeContentScene &&
      this.scene.isActive(sceneName)
    ) {
      if (
        shouldMarkRivalsVisited(
          sceneName,
          rivalsTabs,
          this.scene.isActive(sceneName),
        )
      ) {
        this.guideVisitedRivals = true;
      }
      if (this.isHudUiLive()) {
        this.updateActionPrompt();
        this.updateNavVisualState(sceneName, theme);
        this.scene.bringToTop();
      }
      if (
        sceneName === "GalaxyMapScene" &&
        data !== undefined &&
        "filterCompanyId" in data &&
        (typeof data.filterCompanyId === "string" ||
          data.filterCompanyId === null)
      ) {
        (
          this.scene.get("GalaxyMapScene") as unknown as {
            applyCompanyFilter?: (id: string | null) => void;
          }
        ).applyCompanyFilter?.(data.filterCompanyId);
      }
      return;
    }

    // Stop current content scene (check it's actually running).
    // Exception: keep GalaxyMapScene alive when launching SimPlaybackScene
    // so it continues running as the 3D backdrop.
    const keepForSim = sceneName === "SimPlaybackScene";
    if (
      !keepForSim &&
      (this.scene.isActive(this.activeContentScene) ||
        this.scene.isPaused(this.activeContentScene))
    ) {
      this.scene.stop(this.activeContentScene);
    }

    if (this.scene.isActive(sceneName) || this.scene.isPaused(sceneName)) {
      this.scene.stop(sceneName);
    }

    // When launching SimPlaybackScene, GalaxyMapScene must be running as the
    // 3D backdrop regardless of which tab the player was on. If it's not
    // active (player came from Routes, Fleet, Tech, etc.) launch it now so
    // the Three.js canvas has something to render — otherwise the backdrop
    // is black for the entire simulation.
    if (
      sceneName === "SimPlaybackScene" &&
      !this.scene.isActive("GalaxyMapScene") &&
      !this.scene.isPaused("GalaxyMapScene")
    ) {
      this.scene.launch("GalaxyMapScene");
    }

    // Flip the Q4 rivals latch only when the scene's create() actually runs,
    // not when the navigation is merely requested. The guard at fire time
    // also prevents a stale queued listener from an aborted navigation from
    // consuming the objective.
    if (sceneName === "CompetitionScene" && rivalsTabs.includes("rivals")) {
      const target = this.scene.get(sceneName);
      target?.events.once("create", () => {
        if (
          shouldMarkRivalsVisited(
            sceneName,
            gameStore.getState().unlockedNavTabs,
            /* sceneActive */ true,
          ) &&
          this.activeContentScene === sceneName
        ) {
          this.guideVisitedRivals = true;
          this.updateActionPrompt();
        }
      });
    }

    // Launch new content scene
    this.scene.launch(sceneName, data);
    // SimPlaybackScene overlays GalaxyMapScene — keep the 3D canvas visible.
    setGalaxy3DVisible(
      sceneName === "GalaxyMapScene" || sceneName === "SimPlaybackScene",
    );

    this.activeContentScene = sceneName;
    this.activeContentData = data;
    // Remember last-visited tab within its group, so re-clicking the group
    // icon (when no urgency fires) returns the player here.
    const group = findGroupForScene(sceneName);
    if (group) {
      this.lastVisitedByGroup.set(group.id, sceneName);
    }

    // Every helper below mutates HUD display objects. A callback from a
    // content scene can arrive after the Scene Manager stopped this HUD,
    // which destroys its whole display list; skip all of them as a class.
    if (!this.isHudUiLive()) return;

    // Scene scope changed — hide the map-only prompt before any new content
    // scene renders its own headers over the old position.
    this.updateActionPrompt();
    this.updateNavVisualState(sceneName, theme);
    this.rebuildTabStrip();
    this.scene.bringToTop();
  }

  /**
   * Build (or rebuild + reposition) the horizontal tab strip shown above
   * the content area when the active scene belongs to a NavGroup with
   * more than one tab. Hidden for solo groups (Map, Routes, Fleet, Finance).
   */
  private rebuildTabStrip(): void {
    const theme = getTheme();
    const L = getLayout();

    if (!this.tabStrip) return;
    this.tabStrip.removeAll(true);

    const group = findGroupForScene(this.activeContentScene);
    if (!group || group.scenes.length < 2) {
      this.tabStrip.setVisible(false);
      return;
    }
    this.tabStrip.setVisible(true);

    const stripHeight = GROUP_TAB_STRIP_HEIGHT;
    const stripTop = L.hudTopBarHeight;
    const stripLeft = L.sidebarLeft;
    const stripWidth = L.maxContentWidth;

    // Translucent background — keeps scene content visible behind tabs but
    // creates a clear "this is chrome" affordance.
    const bg = this.add
      .rectangle(
        stripLeft,
        stripTop,
        stripWidth,
        stripHeight,
        theme.colors.background,
        0.38,
      )
      .setOrigin(0, 0)
      .setStrokeStyle(1, theme.colors.panelBorder, 0.28);
    this.tabStrip.add(bg);

    // Render tabs left-to-right.
    const tabHeight = stripHeight - 4;
    const tabSpacing = 4;
    const tabWidth = 110;
    const tabsTotalWidth =
      group.scenes.length * tabWidth + (group.scenes.length - 1) * tabSpacing;
    let tabX = stripLeft + 10;
    void tabsTotalWidth; // reserved for right-aligned variant

    const state = gameStore.getState();

    for (const sceneKey of group.scenes) {
      const isActive = sceneKey === this.activeContentScene;
      const tabY = stripTop + 2;

      const tabBg = this.add
        .rectangle(
          tabX,
          tabY,
          tabWidth,
          tabHeight,
          isActive ? theme.colors.buttonBg : theme.colors.headerBg,
          isActive ? 0.78 : 0.42,
        )
        .setOrigin(0, 0)
        .setStrokeStyle(
          1,
          isActive ? theme.colors.accent : theme.colors.panelBorder,
          isActive ? 1 : 0.4,
        )
        .setInteractive({ useHandCursor: true });

      const label = this.add
        .text(
          tabX + tabWidth / 2,
          tabY + tabHeight / 2,
          this.tabLabel(sceneKey),
          {
            fontSize: `${theme.fonts.caption.size}px`,
            fontFamily: theme.fonts.caption.family,
            color: colorToString(
              isActive ? theme.colors.accent : theme.colors.textDim,
            ),
          },
        )
        .setOrigin(0.5, 0.5);

      // Urgency dot on this tab if its scene wants attention.
      let urgencyDot: Phaser.GameObjects.Arc | null = null;
      if (hasSceneUrgency(sceneKey, state)) {
        urgencyDot = this.add
          .circle(tabX + tabWidth - 8, tabY + 6, 4, theme.colors.warning)
          .setDepth(1);
      }

      tabBg.on("pointerover", () => {
        if (!isActive) {
          tabBg.setFillStyle(theme.colors.buttonHover);
          label.setColor(colorToString(theme.colors.text));
        }
      });
      tabBg.on("pointerout", () => {
        if (!isActive) {
          tabBg.setFillStyle(theme.colors.headerBg, 0.6);
          label.setColor(colorToString(theme.colors.textDim));
        }
      });
      tabBg.on("pointerup", () => {
        if (sceneKey !== this.activeContentScene) {
          getAudioDirector().sfx("ui_click_primary");
          this.switchContentScene(sceneKey);
        }
      });

      this.tabStrip.add(tabBg);
      this.tabStrip.add(label);
      if (urgencyDot) this.tabStrip.add(urgencyDot);

      tabX += tabWidth + tabSpacing;
    }
  }

  private tabLabel(sceneKey: string): string {
    switch (sceneKey) {
      case "EmpireScene":
        return "Empires";
      case "DiplomacyScene":
        return "Diplomacy";
      case "CompetitionScene":
        return "Rivals";
      case "ContractsScene":
        return "Contracts";
      case "TechTreeScene":
        return "Research";
      case "StationBuilderScene":
        return "Hub";
      default:
        return sceneKey;
    }
  }

  private updateNavVisualState(sceneName: string, theme = getTheme()): void {
    // Each nav icon is keyed by its group's primary scene. The icon is
    // active when the active content scene belongs to that same group.
    const activeGroup = findGroupForScene(sceneName);
    for (const [scene, indicator] of this.navIndicators) {
      const itemGroup = findGroupForScene(scene);
      const isActive = !!(
        itemGroup &&
        activeGroup &&
        itemGroup.id === activeGroup.id
      );
      indicator.setVisible(isActive);
      const bg = this.navBackgrounds.get(scene);
      const icon = this.navIcons.get(scene);
      if (bg && icon) {
        bg.setAlpha(isActive ? 0.32 : 0.0);
        icon.setTint(isActive ? theme.colors.accent : theme.colors.textDim);
      }
    }
  }

  private createSettingsIconButton(opts: {
    x: number;
    y: number;
    iconKey: string;
    tooltip: string;
    onClick: () => void;
  }): Phaser.GameObjects.Container {
    const L = getLayout();
    const theme = getTheme();
    const iconBtnSize = this.navIconButtonSize;

    const container = this.add.container(opts.x, opts.y);

    const hit = this.add
      .rectangle(0, 0, L.navSidebarWidth, iconBtnSize + 6, 0x000000, 0)
      .setOrigin(0.5, 0.5)
      .setInteractive(
        new Phaser.Geom.Rectangle(0, 0, L.navSidebarWidth, iconBtnSize + 6),
        Phaser.Geom.Rectangle.Contains,
      );
    if (hit.input) {
      hit.input.cursor = "pointer";
    }

    const bg = this.add
      .rectangle(0, 0, iconBtnSize, iconBtnSize, theme.colors.buttonBg, 0.0)
      .setOrigin(0.5, 0.5);

    const icon = this.add
      .image(0, 0, opts.iconKey)
      .setOrigin(0.5, 0.5)
      .setTint(theme.colors.textDim);

    container.add([hit, bg, icon]);
    const settingsRing = createFocusRing(
      this,
      iconBtnSize,
      iconBtnSize,
      -iconBtnSize / 2,
      -iconBtnSize / 2,
    );
    container.add(settingsRing);
    const settingsFocusable: Focusable = {
      focus: () => {
        this.settingsFocusedRole = opts.tooltip;
        settingsRing.setVisible(true);
      },
      blur: () => {
        if (this.settingsFocusedRole === opts.tooltip)
          this.settingsFocusedRole = null;
        settingsRing.setVisible(false);
      },
      isFocusable: () => container.visible && container.active,
    };
    FocusManager.forScene(this).register(settingsFocusable);
    this.input.keyboard?.on(
      "keydown",
      (event: KeyboardEvent) => {
        if (
          this.settingsFocusedRole === opts.tooltip &&
          (event.code === "Enter" || event.code === "Space")
        ) {
          opts.onClick();
          event.preventDefault();
        }
      },
      this,
    );
    this.navTooltip.attachTo(hit, opts.tooltip);

    hit.on("pointerover", () => {
      getAudioDirector().sfx("ui_hover");
      bg.setAlpha(0.2);
      icon.setTint(theme.colors.text);
    });
    hit.on("pointerout", () => {
      bg.setAlpha(0.0);
      icon.setTint(theme.colors.textDim);
    });
    hit.on("pointerup", () => {
      opts.onClick();
    });

    return container;
  }

  private toggleSettingsPanel(initialTab: "audio" | "save" | "display"): void {
    if (!this.settingsPanel) {
      this.settingsPanel = new SettingsPanel(this);
    }
    if (this.settingsPanel.isVisible()) {
      // If the panel is already open on a different tab, switch tabs;
      // if it's already on this tab, close it.
      if (this.settingsPanel.getActiveTabId() === initialTab) {
        this.settingsPanel.close();
      } else {
        this.settingsPanel.open({ initialTab });
      }
      return;
    }
    this.settingsPanel.open({
      initialTab,
      onTextScaleChange: (scale) => this.reloadForDisplayChange(scale),
    });
  }

  /** Live text-scale change: persist, then restart HUD + content scene. */
  reloadForDisplayChange(scale: 1 | 1.15 | 1.3): void {
    setTextScale(scale);
    const restoreScene = this.activeContentScene;
    const restoreData = this.activeContentData;
    this.settingsPanel?.close();
    this.settingsPanel = null;
    if (
      this.scene.isActive(restoreScene) ||
      this.scene.isPaused(restoreScene)
    ) {
      this.scene.stop(restoreScene);
    }
    this.scene.stop(this.scene.key);
    this.scene.start(this.scene.key, { restoreScene, restoreData });
  }

  // ── Adviser integration ──────────────────────────────────

  private updateAdviserBadge(count: number): void {
    this.adviserPanel.updateBadge(count);
  }

  /** Call from scenes or HUD to advance tutorial on user actions. */
  fireTutorialTrigger(trigger: TutorialTrigger): void {
    const state = gameStore.getState();
    if (
      !state.adviser ||
      state.adviser.tutorialComplete ||
      state.adviser.tutorialSkipped
    )
      return;

    if (trigger === "firstRoute") {
      this.tutorialRunner?.handleFirstRoute();
    }

    const result = checkTutorialAdvancement(state.adviser, trigger, state.turn);
    if (result === state.adviser) return; // no change

    // Update game store
    gameStore.update({ adviser: result });

    // Show tutorial overlay for current step
    const step = TUTORIAL_STEPS[result.tutorialStepIndex];
    if (step && result.tutorialStepIndex > state.adviser.tutorialStepIndex) {
      // Previous step was already shown, show the new one
      this.showTutorialStep(result.tutorialStepIndex - 1);
    } else if (result.tutorialStepIndex === 0 && trigger === "newGame") {
      this.showTutorialStep(0);
    }
  }

  private showTutorialStep(stepIndex: number): void {
    const step = TUTORIAL_STEPS[stepIndex];
    if (!step) return;

    // Dedup is by message id (via shownMessageIds in AdviserEngine), and
    // each tutorial step has a unique id, so firing across turns is safe.
    const msg: AdviserMessage = {
      id: step.id,
      text: step.text,
      mood: step.mood,
      priority: 3,
      context: "tutorial",
      turnGenerated: gameStore.getState().turn,
    };
    this.adviserPanel.appendMessages([msg]);
  }

  /** Skip the entire tutorial. */
  skipTutorial(): void {
    const state = gameStore.getState();
    if (!state.adviser) return;
    // Keep both tutorial flags consistent for existing callers: the final
    // modal's onDismiss sets tutorialComplete, while the guide checks
    // tutorialSkipped. Preserving the historical "skip also completes"
    // contract avoids a half-skipped state for save/QA consumers.
    gameStore.update({
      adviser: {
        ...state.adviser,
        tutorialSkipped: true,
        tutorialComplete: true,
      },
    });
    // Close only the Rex communication layer that hosts the "Skip intro"
    // choice. closeAll() would also destroy a pending R&D intro or a queued
    // dialogue layer on the same director, silently dropping them.
    this.sceneUi.closeLayer("communication");
    this.hideTutorialHighlight();
  }

  showNamedHighlight(
    region: "endTurn" | "routesNav" | "createRouteBtn" | "routeFirstRow",
  ): void {
    this.hideTutorialHighlight();
    const L = getLayout();
    const theme = getTheme();

    let x: number, y: number, w: number, h: number;

    if (region === "endTurn") {
      const sz = END_TURN_SIZE;
      x = L.gameWidth - sz - END_TURN_MARGIN - 4;
      y = L.hudBottomBarTop - sz - END_TURN_MARGIN - 4;
      w = sz + 8;
      h = sz + 8;
    } else if (region === "createRouteBtn") {
      const routesScene = this.scene.get("RoutesScene") as
        | RoutesScene
        | undefined;
      const bounds = routesScene?.getCreateRouteBtnBounds();
      if (!bounds) return;
      x = bounds.x - 4;
      y = bounds.y - 4;
      w = bounds.w + 8;
      h = bounds.h + 8;
    } else if (region === "routeFirstRow") {
      const routesScene = this.scene.get("RoutesScene") as
        | RoutesScene
        | undefined;
      const bounds = routesScene?.getFirstFinderRowBounds();
      if (!bounds) return;
      x = bounds.x - 3;
      y = bounds.y - 3;
      w = bounds.w + 6;
      h = bounds.h + 6;
    } else {
      const hitArea = this.navHitAreas.get("RoutesScene");
      if (!hitArea) return;
      x = hitArea.x - this.navIconButtonSize / 2 - 4;
      y = hitArea.y - this.navHitHeight / 2 - 4;
      w = this.navIconButtonSize + 8;
      h = this.navHitHeight + 8;
    }

    this.tutorialHighlight = this.add
      .rectangle(x, y, w, h)
      .setOrigin(0, 0)
      .setStrokeStyle(2, theme.colors.accent, 1)
      .setFillStyle(theme.colors.accent, 0.08)
      .setDepth(DEPTH_MODAL + 10);

    this.tweens.add({
      targets: this.tutorialHighlight,
      alpha: { from: 0.4, to: 1 },
      duration: 500,
      yoyo: true,
      repeat: -1,
    });
  }

  hideTutorialHighlight(): void {
    if (this.tutorialHighlight) {
      this.tweens.killTweensOf(this.tutorialHighlight);
      this.tutorialHighlight.destroy();
      this.tutorialHighlight = undefined;
    }
  }

  // ── Action prompt & nav badges ─────────────────────────────

  /**
   * Content scenes can call back into `switchContentScene()` while the HUD is
   * stopped (e.g. `__sft.actions.openScene()` stops every scene before
   * starting the target). Phaser destroys a stopped scene's display objects,
   * including the Text canvas/texture that `setLabelColor` uploads to. Guard
   * every shared HUD helper so stale instances never touch destroyed Text
   * objects — otherwise Phaser throws `Cannot read properties of null
   * (reading 'drawImage')` inside `Frame.updateUVs`.
   */
  private isHudUiLive(): boolean {
    return (
      isLiveHudSceneStatus(this.sys.settings.status) &&
      isLiveHudLabel(this.actionPromptLabel, this)
    );
  }

  /**
   * Single source of truth for the action-prompt chip geometry. Both
   * create()/relayout() and updateActionPrompt() call this so the guide CTA
   * and dismiss labels follow the resized background/label instead of using
   * a stale hard-coded right edge after a viewport change.
   */
  private layoutPromptChip(guideActive: boolean): void {
    const L = getLayout();
    const g = guidePromptGeometry(
      L.contentLeft,
      L.maxContentWidth,
      L.contentTop,
      guideActive,
      this.guideButtonSize,
    );
    this.actionPromptBg
      .setPosition(g.promptRight, g.promptY)
      .setSize(ACTION_PROMPT_CHIP_WIDTH, 28);
    this.guideCtaLabel?.setPosition(g.ctaX, g.promptY);
    this.guideDismissLabel?.setPosition(g.dismissX, g.promptY);
    this.guideCtaZone?.setPosition(g.ctaX, g.promptY);
    this.guideDismissZone?.setPosition(g.dismissX, g.promptY);
    if (!guideActive) {
      this.guideCtaLabel?.setVisible(false);
      this.guideDismissLabel?.setVisible(false);
      this.guideCtaZone?.setVisible(false);
      this.guideDismissZone?.setVisible(false);
    }
    this.actionPromptLabel
      .setPosition(g.labelX, g.promptY)
      .setSize(g.labelWidth, 16);
  }

  /**
   * Grow the prompt chip's height to fit its text. The caption renders at
   * 16 virtual px on phone layouts so the next-step prompt stays >= 12 CSS px;
   * the chip must follow so the text isn't clipped.
   */
  private syncActionPromptChip(): void {
    if (!this.isHudUiLive()) return;
    const h = Math.max(28, Math.ceil(this.actionPromptLabel.height) + 8);
    this.actionPromptBg.setSize(ACTION_PROMPT_CHIP_WIDTH, h);
    this.actionPromptLabel.setSize(
      Math.max(120, this.actionPromptLabel.width),
      h - 8,
    );
  }

  private updateActionPrompt(): void {
    if (!this.isHudUiLive()) return;
    const theme = getTheme();
    const state = gameStore.getState();

    const hideGuideControls = (): void => {
      this.guideCtaLabel?.setVisible(false);
      this.guideDismissLabel?.setVisible(false);
      this.guideCtaZone?.setVisible(false);
      this.guideDismissZone?.setVisible(false);
    };

    // The prompt lives in the persistent HUD overlay. Only the galaxy map in
    // planning phase may show it: elsewhere it collides with scene-owned
    // headers, tab strips, summaries and grade badges.
    if (!shouldShowActionPrompt(this.activeContentScene, state.phase)) {
      this.actionPromptBg.setVisible(false);
      this.actionPromptLabel.setVisible(false);
      hideGuideControls();
      this.layoutPromptChip(/* guideActive */ false);
      return;
    }

    // Guided First Year takes priority over the generic planning hints. It
    // replaces the chip text with one objective, a click-to-jump CTA and a
    // dismiss control — never a modal, never a second stacked layer.
    const step = getFirstYearStep(state, {
      visitedRivals: this.guideVisitedRivals,
      dismissed: this.guideDismissed,
    });
    // The strip is a navigation hint, so it is intentionally hidden once the
    // player is already on the objective's target scene (there is nowhere to
    // jump); the generic prompt takes over there. This does not consume the
    // objective — leaving the scene brings the guide back with the next step.
    this.firstYearStep =
      step && step.targetScene !== this.activeContentScene ? step : null;
    if (this.firstYearStep) {
      this.actionPromptBg.setVisible(true);
      this.actionPromptLabel.setVisible(true);
      this.actionPromptLabel.setText(this.firstYearStep.label);
      this.actionPromptLabel.setLabelColor(theme.colors.accent);
      if (this.guideCtaLabel && this.guideDismissLabel) {
        this.layoutPromptChip(/* guideActive */ true);
        this.guideCtaLabel.setVisible(true);
        this.guideDismissLabel.setVisible(true);
        this.guideCtaZone?.setVisible(true);
        this.guideDismissZone?.setVisible(true);
      }
      // `setText()` re-lays out the label against its last wrap width, so the
      // chip height must be re-synced after the new objective text. Keep the
      // wrap width fixed by the guide geometry so the objective can never
      // spill to the left of the chip.
      this.syncActionPromptChip();
      return;
    }
    hideGuideControls();
    this.layoutPromptChip(/* guideActive */ false);

    // Planning phase — context-sensitive prompt
    if (state.activeRoutes.length === 0) {
      this.actionPromptBg.setVisible(true);
      this.actionPromptLabel.setVisible(true);
      this.actionPromptLabel.setText("Open Routes to create your first lane");
      this.actionPromptLabel.setLabelColor(theme.colors.warning);
      this.syncActionPromptChip();
      return;
    }

    // Capacity-pool model: no per-ship unassigned / condition prompts.

    if (state.cash < 0 && state.storyteller.turnsInDebt >= 2) {
      this.actionPromptBg.setVisible(true);
      this.actionPromptLabel.setVisible(true);
      this.actionPromptLabel.setText("In debt — use Finance tools");
      this.actionPromptLabel.setLabelColor(theme.colors.loss);
      this.syncActionPromptChip();
      return;
    }

    // New Phase 3 prompts: contracts and research
    const availableContracts = (state.contracts ?? []).filter(
      (c) => c.status === "available",
    );
    if (availableContracts.length > 0 && state.activeRoutes.length > 0) {
      this.actionPromptBg.setVisible(true);
      this.actionPromptLabel.setVisible(true);
      this.actionPromptLabel.setText(
        `${availableContracts.length} contract${availableContracts.length > 1 ? "s" : ""} available — Contracts`,
      );
      this.actionPromptLabel.setLabelColor(theme.colors.accent);
      this.syncActionPromptChip();
      return;
    }

    if (!state.tech?.currentResearchId && state.activeRoutes.length > 0) {
      this.actionPromptBg.setVisible(true);
      this.actionPromptLabel.setVisible(true);
      this.actionPromptLabel.setText("No active research — Research");
      this.actionPromptLabel.setLabelColor(theme.colors.warning);
      this.syncActionPromptChip();
      return;
    }

    this.actionPromptBg.setVisible(false);
    this.actionPromptLabel.setVisible(false);
  }

  /**
   * Shows/hides nav icons based on `unlockedNavTabs` in the current game state.
   * Icons for locked tabs are hidden (alpha 0, non-interactive).
   * Icons for newly unlocked tabs play a brief scale-in tween.
   */
  private updateNavVisibility(): void {
    const state = gameStore.getState();
    const unlocked = new Set(state.unlockedNavTabs);

    // Determine which tabs are newly unlocked since last call
    const newlyUnlocked = getNewlyUnlockedTabs(
      this.knownUnlockedNavTabs,
      state.unlockedNavTabs,
    );
    const newlyUnlockedScenes = new Set(
      newlyUnlocked.flatMap((tab) => {
        const scene = NAV_TAB_TO_SCENE[tab];
        return scene ? [scene] : [];
      }),
    );

    // A grouped nav icon is visible iff ANY scene in its group has its
    // NavTabId unlocked (DiplomacyScene has no NavTabId — treat as always
    // unlocked, mirroring the legacy behavior).
    const isSceneUnlocked = (sceneKey: string): boolean => {
      const tabId = SCENE_TO_NAV_TAB[sceneKey];
      if (tabId === undefined) return true; // e.g. DiplomacyScene
      return unlocked.has(tabId);
    };

    const activeGroup = findGroupForScene(this.activeContentScene);

    for (const group of NAV_GROUPS) {
      const primaryScene = group.scenes[0];
      const icon = this.navIcons.get(primaryScene);
      const hitArea = this.navHitAreas.get(primaryScene);
      const bg = this.navBackgrounds.get(primaryScene);
      const indicator = this.navIndicators.get(primaryScene);
      const badge = this.navBadges.get(primaryScene);

      if (!icon || !hitArea) continue;

      const groupUnlocked = group.scenes.some(isSceneUnlocked);
      const isActive = activeGroup?.id === group.id;

      if (groupUnlocked) {
        icon.setAlpha(1);
        if (bg) bg.setAlpha(isActive ? 0.32 : 0.0);
        if (indicator) indicator.setVisible(isActive);
        if (badge) badge.dot.setAlpha(1);

        if (!hitArea.input) {
          hitArea.setInteractive({ useHandCursor: true });
        }

        // Unlock animation if any scene in this group was newly unlocked.
        if (group.scenes.some((s) => newlyUnlockedScenes.has(s))) {
          icon.setScale(0.5);
          this.tweens.add({
            targets: icon,
            scaleX: 1,
            scaleY: 1,
            duration: 300,
            ease: "Back.Out",
          });
        }
      } else {
        icon.setAlpha(0);
        if (bg) bg.setAlpha(0);
        if (indicator) indicator.setVisible(false);
        if (badge) {
          badge.dot.setAlpha(0);
          badge.dot.setVisible(false);
          badge.glyph.setVisible(false);
        }
        hitArea.disableInteractive();
      }
    }

    // Fire R&D chief intro when research tab unlocks for the first time.
    if (newlyUnlocked.includes("research") && !state.adviser?.rdIntroComplete) {
      const chief = getRdChief(state.adviser?.rdChiefId ?? "");
      if (chief) {
        this.scheduleRdIntro(chief);
      }
    }

    // Remember the current set for next call
    this.knownUnlockedNavTabs = [...state.unlockedNavTabs];
  }

  private updateNavBadges(): void {
    const theme = getTheme();
    const state = gameStore.getState();

    // Hide all badges during sim/review.
    if (state.phase !== "planning") {
      for (const [, badge] of this.navBadges) {
        badge.dot.setVisible(false);
        badge.glyph.setVisible(false);
      }
      return;
    }

    // Per-group urgency: a group's badge fires if ANY of its scenes has
    // urgency. Color reflects the most severe scene (loss > warning > accent).
    for (const group of NAV_GROUPS) {
      const primaryScene = group.scenes[0];
      const badge = this.navBadges.get(primaryScene);
      if (!badge) continue;

      let badgeColor: number | null = null;
      for (const sceneKey of group.scenes) {
        if (!hasSceneUrgency(sceneKey, state)) continue;
        const sceneColor = this.urgencyColorForScene(sceneKey, theme);
        if (
          badgeColor === null ||
          this.urgencySeverity(sceneColor, theme) <
            this.urgencySeverity(badgeColor, theme)
        ) {
          badgeColor = sceneColor;
        }
      }

      if (badgeColor !== null) {
        badge.dot.setFillStyle(badgeColor);
        badge.dot.setVisible(true);
        const worst =
          group.scenes.find(
            (k) =>
              hasSceneUrgency(k, state) &&
              this.urgencyColorForScene(k, theme) === badgeColor,
          ) ?? group.scenes[0];
        if (!this.navHitAreas.get(primaryScene)?.input) continue; // locked groups show no stray marker
        badge.glyph.setText(this.urgencyGlyphForScene(worst));
        badge.glyph.setVisible(true);
        this.navTooltip?.attachTo(
          this.navHitAreas.get(primaryScene)!,
          `${this.urgencyLabelForScene(worst)}: ${worst}`,
        );
      } else {
        badge.dot.setVisible(false);
        badge.glyph.setVisible(false);
      }
    }
  }

  /** Color of the urgency dot for a given scene (loss/warning/accent). */
  private urgencyColorForScene(sceneKey: string, theme = getTheme()): number {
    switch (sceneKey) {
      case "RoutesScene":
      case "FinanceScene":
        return theme.colors.loss;
      case "ContractsScene":
        return theme.colors.accent;
      default:
        return theme.colors.warning;
    }
  }

  private urgencyGlyphForScene(sceneKey: string): string {
    switch (sceneKey) {
      case "RoutesScene":
      case "FinanceScene":
        return "!";
      case "ContractsScene":
        return "●";
      default:
        return "▲";
    }
  }
  private urgencyLabelForScene(sceneKey: string): string {
    const g = this.urgencyGlyphForScene(sceneKey);
    return g === "!" ? "Critical" : g === "▲" ? "Warning" : "Opportunity";
  }

  /** Lower number = higher severity. Used to pick the worst color across a group. */
  private urgencySeverity(color: number, theme = getTheme()): number {
    if (color === theme.colors.loss) return 0;
    if (color === theme.colors.warning) return 1;
    return 2;
  }

  private handleEndTurn(): void {
    const state = gameStore.getState();
    const issues: string[] = [];

    if (state.activeRoutes.length === 0) {
      issues.push("You have no active routes. Open Routes to create one.");
    }

    if (issues.length === 0) {
      this.switchContentScene("SimPlaybackScene");
      return;
    }

    // Show confirmation modal
    if (this.endTurnModal) {
      this.endTurnModal.destroy();
      this.endTurnModal = null;
    }

    this.endTurnModal = new Modal(this, {
      title: "Before You End Turn",
      body: issues.join("\n") + "\n\nEnd turn anyway?",
      testId: "modal-end-turn-confirm",
      okText: "End Turn",
      cancelText: "Go Back",
      onOk: () => {
        this.endTurnModal?.destroy();
        this.endTurnModal = null;
        this.switchContentScene("SimPlaybackScene");
      },
      onCancel: () => {
        this.endTurnModal?.destroy();
        this.endTurnModal = null;
      },
    });
    this.endTurnModal.setDepth(DEPTH_MODAL);
    this.endTurnModal.show();
  }

  private buildTickerItems(state: GameState) {
    const lastTurn = state.history[state.history.length - 1];
    if (!lastTurn) return generateOpeningFeed(state);
    return generateTickerFeed(state, lastTurn);
  }

  /** Determine the best scene to show after a turn report, based on game state. */
  getSmartPostTurnScene(): string {
    const state = gameStore.getState();
    if (state.activeRoutes.length === 0) return "RoutesScene";
    if (state.cash < 0) return "FinanceScene";
    return "GalaxyMapScene";
  }
}
