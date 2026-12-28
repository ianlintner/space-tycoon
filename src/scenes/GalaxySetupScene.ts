import * as Phaser from "phaser";
import {
  createStarfield,
  GlassPanel,
  Button,
  Dropdown,
  Label,
  getTheme,
  getLayout,
  touchSize,
  attachReflowHandler,
} from "../ui/index.ts";
import {
  applyClippingMask,
  fitTextWithEllipsis,
  measureText,
  labelFontSize,
  isTouchLayout,
} from "@spacebiz/ui";
import { planetTypeName } from "../data/planetNames.ts";
import { gameStore } from "../data/GameStore.ts";
import { createNewGame } from "../game/NewGameSetup.ts";
import type { GameState, StarSystem, GalaxyShape } from "../data/types.ts";
import { getAudioDirector } from "../audio/AudioDirector.ts";
import { CEO_PORTRAITS, getPortraitTextureKey } from "../data/portraits.ts";
import {
  portraitLoader,
  PORTRAIT_PLACEHOLDER_KEY,
} from "../game/PortraitLoader.ts";
import { withLoadingOverlay } from "../ui/LoadingOverlay.ts";
import { GAME_LENGTH_PRESETS, type GamePreset } from "../data/constants.ts";
import { formatGoalLine } from "../game/scoring/GoalText.ts";

const PRESET_NAMES = [
  "Stellar Shipping Co.",
  "Nova Freight Lines",
  "Cosmic Haulers",
  "Galaxy Express",
  "Deep Space Transport",
];

/** Display info for each preset button */
const PRESET_OPTIONS: Array<{
  preset: GamePreset;
  label: string;
  description: string;
  /** Ellipsis-free fallback for phone-width preset buttons. */
  compactDescription?: string;
}> = [
  {
    preset: "sprint",
    label: "SPRINT",
    description: "10q · ~10m",
    compactDescription: "10q",
  },
  {
    preset: "quick",
    label: "QUICK",
    description: `${GAME_LENGTH_PRESETS.quick.maxTurns} quarters`,
    compactDescription: `${GAME_LENGTH_PRESETS.quick.maxTurns}q`,
  },
  {
    preset: "standard",
    label: "STANDARD",
    description: `${GAME_LENGTH_PRESETS.standard.maxTurns} quarters`,
    compactDescription: `${GAME_LENGTH_PRESETS.standard.maxTurns}q`,
  },
  {
    preset: "epic",
    label: "EPIC",
    description: `${GAME_LENGTH_PRESETS.epic.maxTurns} quarters`,
    compactDescription: `${GAME_LENGTH_PRESETS.epic.maxTurns}q`,
  },
];

/**
 * Module-level cache of the last-chosen setup parameters. Prevents the
 * scene from regenerating a brand-new seed / preset combo every time the
 * user backs out and re-enters Setup. Only an explicit "Randomize" click
 * rerolls the seed.
 */
interface LastSetupChoice {
  seed: number;
  nameIndex: number;
  portraitIndex: number;
  gamePreset: GamePreset;
  galaxyShape: GalaxyShape;
}
let lastSetupChoice: LastSetupChoice | null = null;

/** Below this virtual height (phone landscape is 450) the stacked layout has no
 * room for the cards, which then covered the Launch button. */
const COMPACT_MAX_HEIGHT = 600;
/** 60 virtual px plus the button's 16px padded hit zone stays >=44 CSS px
 * even when the 568x320 virtual-size clamp drops the FIT scale to ~0.59. */
const COMPACT_LAUNCH_HEIGHT = 60;
/** Authored width of the ‹ › portrait nav buttons (art; the hit zone grows). */
const PORTRAIT_NAV_W = 36;

export class GalaxySetupScene extends Phaser.Scene {
  private seed = 0;
  private nameIndex = 0;
  private portraitIndex = 0;
  private selectedSystemIndex = 0;
  private gamePreset: GamePreset = "quick";
  private galaxyShape: GalaxyShape = "spiral";
  private seedLabel!: Label;
  private nameLabel!: Label;
  private cardObjects: Phaser.GameObjects.GameObject[] = [];
  private systemCards: GlassPanel[] = [];
  private selectionBorders: Phaser.GameObjects.Rectangle[] = [];
  private selectionBadges: Label[] = [];
  private startingOptions: StarSystem[] = [];
  private currentState!: GameState;
  private portraitImage: Phaser.GameObjects.Image | null = null;
  private portraitContainer: Phaser.GameObjects.Container | null = null;
  private portraitLabel: Label | null = null;
  private portraitMask: Phaser.GameObjects.Graphics | null = null;
  private portraitBorder!: Phaser.GameObjects.Arc;
  private portraitDiameter = 0;
  /** Preset picker buttons — tracked so we can re-highlight on click */
  private presetButtons: Button[] = [];
  /** Layout values needed by buildSystemCards, set in relayout() */
  private configX = 0;
  private configW = 0;
  private cardsTopY = 0;
  private cardsBottomY = 0;
  /** Short screens stack the cards in their own column beside the settings. */
  private compact = false;
  /** Geometry of the settings column, kept so preset text changes can reflow
   * the Shape row without rebuilding every card. */
  private settingsGeometry: {
    rightX: number;
    fieldX: number;
    rightW: number;
    fieldW: number;
    rowTop: number;
    goalY: number;
  } | null = null;

  // ── Layout-dependent fields kept for reflow ──
  private mainPanel!: GlassPanel;
  private prevPortraitButton!: Button;
  private nextPortraitButton!: Button;
  private companyFieldLabel!: Label;
  private seedFieldLabel!: Label;
  private randomizeButton!: Button;
  private lengthFieldLabel!: Label;
  private presetDescriptions: Label[] = [];
  private goalLabel!: Label;
  private shapeFieldLabel!: Label;
  private shapeDropdown!: Dropdown;
  private selectStartingLabel!: Label;
  private launchButton!: Button;
  private tutorialCheckBox!: Phaser.GameObjects.Rectangle;
  private tutorialCheckHit!: Phaser.GameObjects.Zone;
  private tutorialCheckMark!: Label;
  private tutorialCheckLabel!: Label;
  private nameHitZone!: Phaser.GameObjects.Zone;

  constructor() {
    super({ key: "GalaxySetupScene" });
  }

  create(): void {
    const theme = getTheme();
    this.cameras.main.setBackgroundColor(theme.colors.background);
    getAudioDirector().setMusicState("setup");

    // Restore previous setup choice if present — only reroll seed on an
    // explicit "Randomize" click.
    if (lastSetupChoice) {
      this.seed = lastSetupChoice.seed;
      this.nameIndex = lastSetupChoice.nameIndex;
      this.portraitIndex = lastSetupChoice.portraitIndex;
      this.gamePreset = lastSetupChoice.gamePreset;
      this.galaxyShape = lastSetupChoice.galaxyShape;
    } else {
      this.seed = Math.floor(Math.random() * 1000000);
      this.nameIndex = Math.floor(Math.random() * PRESET_NAMES.length);
      this.portraitIndex = Math.floor(Math.random() * CEO_PORTRAITS.length);
      this.gamePreset = "quick";
      this.galaxyShape = "spiral";
    }
    this.selectedSystemIndex = 0;
    this.cardObjects = [];
    this.systemCards = [];
    this.presetButtons = [];
    this.presetDescriptions = [];
    // Set by relayout(). A leftover from the previous run would lay out the
    // Shape row against that run's destroyed widgets.
    this.settingsGeometry = null;

    // 1. Starfield background
    createStarfield(this);

    // 2. Centered setup panel — initial geometry; relayout() repositions/resizes.
    this.mainPanel = new GlassPanel(this, {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      title: "NEW GALAXY",
    });

    // ── CEO Portrait (large, circular) ──
    this.portraitContainer = this.add.container(0, 0);

    // Start with placeholder; swap when first portrait loads
    this.portraitImage = this.add
      .image(0, 0, PORTRAIT_PLACEHOLDER_KEY)
      .setOrigin(0.5, 0.5);
    this.portraitContainer.add(this.portraitImage);

    // Load CEO portrait (restored or first) on-demand and swap in
    const initialPortraitId = CEO_PORTRAITS[this.portraitIndex].id;
    portraitLoader
      .ensureCeoPortrait(this, initialPortraitId)
      .then((key) => {
        if (this.portraitImage) {
          this.portraitImage.setTexture(key);
          if (this.portraitDiameter > 0) {
            this.portraitImage.setDisplaySize(
              this.portraitDiameter,
              this.portraitDiameter,
            );
          }
        }
      })
      .catch(() => {
        /* leave placeholder */
      });

    this.portraitMask = this.make.graphics({});
    if (this.portraitContainer) {
      applyClippingMask(this.portraitContainer, this.portraitMask);
    }

    // Accent border ring
    this.portraitBorder = this.add
      .circle(0, 0, 1)
      .setStrokeStyle(2, theme.colors.accent)
      .setFillStyle(0x000000, 0);

    // Portrait label (name) below portrait
    this.portraitLabel = new Label(this, {
      x: 0,
      y: 0,
      text: CEO_PORTRAITS[this.portraitIndex].label,
      style: "caption",
      color: theme.colors.accent,
    });
    this.portraitLabel.setOrigin(0.5, 0);

    // Prev/Next portrait buttons
    this.prevPortraitButton = new Button(this, {
      x: 0,
      y: 0,
      width: PORTRAIT_NAV_W,
      height: 28,
      label: "◀",
      onClick: () => {
        this.portraitIndex =
          (this.portraitIndex - 1 + CEO_PORTRAITS.length) %
          CEO_PORTRAITS.length;
        this.updatePortraitPreview();
        this.saveChoice();
      },
    });
    this.nextPortraitButton = new Button(this, {
      x: 0,
      y: 0,
      width: PORTRAIT_NAV_W,
      height: 28,
      label: "▶",
      onClick: () => {
        this.portraitIndex = (this.portraitIndex + 1) % CEO_PORTRAITS.length;
        this.updatePortraitPreview();
        this.saveChoice();
      },
    });

    // ── Right column: Configuration fields ──
    // Company name
    this.companyFieldLabel = new Label(this, {
      x: 0,
      y: 0,
      text: "Company:",
      style: "body",
    });
    this.nameLabel = new Label(this, {
      x: 0,
      y: 0,
      text: PRESET_NAMES[this.nameIndex],
      style: "value",
      color: theme.colors.accent,
    });
    // The label itself stays non-interactive; a Zone overlay carries a
    // finger-sized tap target that the layout keeps aligned with the text.
    this.nameHitZone = this.add.zone(0, 0, 1, 1).setOrigin(0, 0);
    this.nameHitZone.setInteractive({ useHandCursor: true });
    if (this.nameHitZone.input) {
      this.nameHitZone.input.cursor = "pointer";
    }
    this.nameHitZone.on("pointerdown", () => {
      this.nameIndex = (this.nameIndex + 1) % PRESET_NAMES.length;
      this.nameLabel.setText(PRESET_NAMES[this.nameIndex]);
      this.saveChoice();
      this.positionNameHitZone();
    });

    // Seed
    this.seedFieldLabel = new Label(this, {
      x: 0,
      y: 0,
      text: "Seed:",
      style: "body",
    });
    this.seedLabel = new Label(this, {
      x: 0,
      y: 0,
      text: String(this.seed),
      style: "value",
      color: theme.colors.accent,
    });
    this.randomizeButton = new Button(this, {
      x: 0,
      y: 0,
      autoWidth: true,
      height: 30,
      label: "Randomize",
      onClick: () => {
        this.seed = Math.floor(Math.random() * 1000000);
        this.seedLabel.setText(String(this.seed));
        this.regenerate();
      },
    });

    // ── Game Length preset picker ──
    this.lengthFieldLabel = new Label(this, {
      x: 0,
      y: 0,
      text: "Length:",
      style: "body",
    });

    PRESET_OPTIONS.forEach(({ preset, label, description }) => {
      const btn = new Button(this, {
        x: 0,
        y: 0,
        width: 1,
        height: 32,
        label,
        hitPaddingX: 0,
        onClick: () => {
          this.gamePreset = preset;
          this.updatePresetHighlight();
          this.regenerate();
        },
      });
      this.presetButtons.push(btn);

      // Description sub-label below each button
      const descLabel = new Label(this, {
        x: 0,
        y: 0,
        text: description,
        style: "caption",
        color: theme.colors.textDim,
      });
      descLabel.setOrigin(0.5, 0);
      this.presetDescriptions.push(descLabel);
    });

    this.goalLabel = new Label(this, {
      x: 0,
      y: 0,
      text: "",
      style: "body",
      color: theme.colors.accent,
    });
    this.goalLabel.setOrigin(0, 0);

    this.updatePresetHighlight();

    // Shape dropdown
    this.shapeFieldLabel = new Label(this, {
      x: 0,
      y: 0,
      text: "Shape:",
      style: "body",
    });
    const shapeOptions: Array<{ label: string; value: GalaxyShape }> = [
      { label: "Spiral", value: "spiral" },
      { label: "Elliptical", value: "elliptical" },
      { label: "Ring", value: "ring" },
      { label: "Irregular", value: "irregular" },
    ];
    const shapeDefaultIndex = Math.max(
      0,
      shapeOptions.findIndex((o) => o.value === this.galaxyShape),
    );
    this.shapeDropdown = new Dropdown(this, {
      x: 0,
      y: 0,
      width: 100,
      height: 32,
      options: shapeOptions,
      defaultIndex: shapeDefaultIndex,
      onChange: (value) => {
        this.galaxyShape = value as GalaxyShape;
        this.regenerate();
      },
    });

    // ── Starting system header ──
    this.selectStartingLabel = new Label(this, {
      x: 0,
      y: 0,
      text: "Select Starting System:",
      style: "body",
      color: theme.colors.accent,
    });

    // ── Launch button ──
    this.launchButton = new Button(this, {
      x: 0,
      y: 0,
      width: 220,
      height: 44,
      label: "Launch",
      onClick: () => {
        const chosenPortrait = CEO_PORTRAITS[this.portraitIndex];
        this.currentState.ceoPortrait = {
          portraitId: chosenPortrait.id,
          category: chosenPortrait.category,
        };
        gameStore.setState(this.currentState);

        // Fast path — `updatePortraitPreview` pre-loaded the chosen portrait
        // when the user navigated to it during setup, so the texture is
        // virtually always already in the TextureManager by the time Launch
        // is clicked. Skip the loading overlay in that case so users don't
        // see a single-frame veil flash that reads as a page reload before
        // the HUD comes up.
        const portraitKey = getPortraitTextureKey(chosenPortrait.id);
        if (this.textures.exists(portraitKey)) {
          this.scene.start("GameHUDScene");
          return;
        }

        // Slow path — portrait was never previewed (rare). Show the overlay
        // so the user gets feedback while the WebP fetch completes.
        withLoadingOverlay(
          this,
          portraitLoader.ensureCeoPortrait(this, chosenPortrait.id),
          { label: "Preparing…" },
        )
          .catch(() => {
            /* portrait missing — HUD will show placeholder */
          })
          .finally(() => {
            this.scene.start("GameHUDScene");
          });
      },
    });

    // ── Tutorial skip checkbox ──
    // The visible box stays 16x16; the tap target is a separate Zone overlay
    // sized by the layout (finger-sized on phone) so the hit area can be
    // refreshed on layout changes without mutating the Rectangle's own input.
    const tutorialDisabled = !!localStorage.getItem("sft-tutorial-disabled");
    this.tutorialCheckBox = this.add
      .rectangle(0, 0, 16, 16, 0x000000, 0)
      .setStrokeStyle(1, theme.colors.textDim);
    this.tutorialCheckHit = this.add.zone(0, 0, 16, 16).setOrigin(0, 0);
    this.tutorialCheckHit.setInteractive({ useHandCursor: true });
    if (this.tutorialCheckHit.input) {
      this.tutorialCheckHit.input.cursor = "pointer";
    }
    this.tutorialCheckMark = new Label(this, {
      x: 0,
      y: 0,
      text: tutorialDisabled ? "✓" : "",
      style: "caption",
      color: theme.colors.accent,
    });
    this.tutorialCheckMark.setOrigin(0.5, 0.5);
    this.tutorialCheckLabel = new Label(this, {
      x: 0,
      y: 0,
      text: "Skip advisor tutorial",
      style: "caption",
      color: theme.colors.textDim,
    });
    this.tutorialCheckLabel.setOrigin(0, 0.5);
    const toggleTutorial = (): void => {
      const nowDisabled = !localStorage.getItem("sft-tutorial-disabled");
      if (nowDisabled) {
        localStorage.setItem("sft-tutorial-disabled", "1");
      } else {
        localStorage.removeItem("sft-tutorial-disabled");
      }
      this.tutorialCheckMark.setText(nowDisabled ? "✓" : "");
    };
    this.tutorialCheckHit.on("pointerup", toggleTutorial);

    this.relayout();
    // Generate the initial galaxy state + starting-system cards. Layout
    // fields (configX/configW/cardsTopY/cardsBottomY) are populated by the
    // relayout() call above, so buildSystemCards() inside regenerate() has
    // valid geometry.
    this.regenerate();
    attachReflowHandler(this, () => this.relayout());
  }

  private relayout(): void {
    const theme = getTheme();
    const L = getLayout();

    this.compact = L.gameHeight < COMPACT_MAX_HEIGHT;
    const compact = this.compact;

    // Centered setup panel — recompute geometry from current viewport.
    const panelW = compact
      ? Math.min(960, L.gameWidth - 32)
      : Math.min(780, L.gameWidth - 60);
    const panelH = compact
      ? L.gameHeight - 20
      : Math.min(640, L.gameHeight - 60);
    const panelX = Math.floor((L.gameWidth - panelW) / 2);
    const panelY = Math.floor((L.gameHeight - panelH) / 2);
    this.mainPanel.setPosition(panelX, panelY);
    this.mainPanel.setSize(panelW, panelH);

    const pad = theme.spacing.lg;
    const contentTop = panelY + 30 + (compact ? theme.spacing.sm : pad); // 30 = GlassPanel GLASS_TITLE_HEIGHT
    // Compact: settings on the left, starting systems on the right.
    const settingsW = compact ? Math.floor(panelW * 0.54) : panelW;

    // ── CEO portrait geometry ──
    const portraitSize = compact ? 80 : 120;
    this.portraitDiameter = portraitSize;
    const portraitAreaW = portraitSize + pad * 2;
    const portraitCenterX = panelX + pad + portraitSize / 2;
    const portraitCenterY = contentTop + portraitSize / 2;

    if (this.portraitContainer) {
      this.portraitContainer.setPosition(portraitCenterX, portraitCenterY);
    }

    if (this.portraitImage) {
      this.portraitImage.setPosition(0, 0);
      this.portraitImage.setDisplaySize(portraitSize, portraitSize);
    }

    if (this.portraitMask) {
      this.portraitMask.clear();
      this.portraitMask.fillStyle(0xffffff);
      this.portraitMask.fillCircle(0, 0, portraitSize / 2);
      this.portraitMask.setPosition(portraitCenterX, portraitCenterY);
    }

    this.portraitBorder.setPosition(portraitCenterX, portraitCenterY);
    this.portraitBorder.setRadius(portraitSize / 2 + 2);

    if (this.portraitLabel) {
      // Static label below portrait — reposition only.
      this.portraitLabel.setPosition(
        portraitCenterX,
        portraitCenterY + portraitSize / 2 + theme.spacing.sm,
      );
    }

    // Prev/Next buttons below label. Space them by their *hit* width, not
    // their 36px art: on a phone the padded zone is 58px and would otherwise
    // overlap the neighbouring arrow.
    const navY = portraitCenterY + portraitSize / 2 + theme.spacing.sm + 20;
    const navHit = Math.max(
      this.prevPortraitButton.hitWidth,
      this.nextPortraitButton.hitWidth,
    );
    const navGap = 4;
    const prevCenter = portraitCenterX - (navHit + navGap) / 2;
    const nextCenter = portraitCenterX + (navHit + navGap) / 2;
    this.prevPortraitButton.setPosition(prevCenter - PORTRAIT_NAV_W / 2, navY);
    this.nextPortraitButton.setPosition(nextCenter - PORTRAIT_NAV_W / 2, navY);

    // ── Right column geometry ──
    const rightX = panelX + portraitAreaW + pad;
    const rightW = settingsW - portraitAreaW - pad * 2;
    const labelW = compact ? 68 : 90;
    const fieldX = rightX + labelW;
    const fieldW = Math.min(200, rightW - labelW);
    // Rows must be at least one touch target tall on a phone, or the
    // enlarged hit zones of adjacent rows intersect.
    const rowH = Math.max(44, touchSize(1));
    let rowY = contentTop;

    // Company row — static field labels reposition only.
    this.companyFieldLabel.setPosition(rightX, rowY + 8);
    // "Company:" is wider than the label column on a phone.
    this.nameLabel.setPosition(
      Math.max(fieldX, rightX + this.companyFieldLabel.width + 8),
      rowY + 8,
    );
    this.positionNameHitZone();
    rowY += rowH;

    // Seed row.
    this.seedFieldLabel.setPosition(rightX, rowY + 8);
    this.seedLabel.setPosition(fieldX, rowY + 8);
    this.randomizeButton.setPosition(fieldX + 120, rowY + 4);
    rowY += rowH;

    // Length row.
    this.lengthFieldLabel.setPosition(rightX, rowY + 6);
    const presetBtnH = compact ? 40 : 32;
    const presetCount = PRESET_OPTIONS.length;
    const touch = isTouchLayout(L.gameHeight);
    // A phone row too narrow for finger-sized, readable buttons also takes the
    // "Length:" label's column.
    const minCell = Math.max(touchSize(1), 76);
    const inline = !touch || (rightW - labelW) / presetCount >= minCell;
    this.lengthFieldLabel.setVisible(inline);
    const spanX = inline ? fieldX : rightX;
    const spanW = inline ? rightW - labelW : rightW;
    const presetGap = touch ? 4 : 6;
    const presetPitch =
      Math.floor((spanW - presetGap * (presetCount - 1)) / presetCount) +
      presetGap;
    const presetBtnW = presetPitch - presetGap;
    const captionFontSize = labelFontSize("caption");

    PRESET_OPTIONS.forEach(({ description, compactDescription }, idx) => {
      const btnX = spanX + idx * presetPitch;
      const btn = this.presetButtons[idx];
      if (btn) {
        btn.setPosition(btnX, rowY + 2);
        btn.setSize(presetBtnW, presetBtnH);
      }
      const desc = this.presetDescriptions[idx];
      if (desc) {
        // Measure the real glyphs at the rendered caption size, and prefer an
        // explicitly shorter caption over an ellipsis so neighbouring captions
        // never overlap.
        const maxW = Math.max(24, presetPitch - 4);
        const fits = (text: string): boolean =>
          measureText(this, text, theme.fonts.caption.family, captionFontSize)
            .width <= maxW;
        const short = description.replace(" quarters", " qtrs");
        const caption = fits(description)
          ? description
          : short !== description && fits(short)
            ? short
            : compactDescription && fits(compactDescription)
              ? compactDescription
              : fitTextWithEllipsis(
                  this,
                  description,
                  maxW,
                  theme.fonts.caption.family,
                  captionFontSize,
                );
        desc.setText(caption);
        desc.setPosition(btnX + presetBtnW / 2, rowY + presetBtnH + 6);
      }
    });

    const goalY = rowY + presetBtnH + 24;
    this.settingsGeometry = {
      rightX,
      fieldX,
      rightW,
      fieldW,
      rowTop: rowY,
      goalY,
    };
    this.applyGoalText(goalY, compact);
    this.layoutShapeRow();

    rowY += rowH + (compact ? 68 : 46); // room for descriptions + the goal line

    // Shape row is positioned from the measured goal bounds by
    // layoutShapeRow() above — never from a fixed offset that can overlap a
    // three-line goal at small viewports.

    rowY += rowH + theme.spacing.md;

    // ── Starting system header ──
    if (compact) {
      this.selectStartingLabel.setPosition(
        panelX + settingsW + pad,
        contentTop,
      );
      this.configX = panelX + settingsW;
      this.configW = panelW - settingsW;
      this.cardsTopY = contentTop + 24;
      this.cardsBottomY = panelY + panelH - theme.spacing.sm;
    } else {
      this.selectStartingLabel.setPosition(panelX + pad, rowY);
      this.configX = panelX;
      this.configW = panelW;
      this.cardsTopY = rowY + 28;
      this.cardsBottomY = panelY + panelH - 100;
    }

    // Rebuild starting-system cards at the new geometry.
    this.buildSystemCards();

    // ── Launch button ──
    const launchW = 220;
    const checkHit = touchSize(16);
    if (compact) {
      const launchY =
        panelY + panelH - theme.spacing.sm - COMPACT_LAUNCH_HEIGHT;
      this.launchButton.setPosition(panelX + pad, launchY);
      this.launchButton.setSize(launchW, COMPACT_LAUNCH_HEIGHT);
      // Place the checkbox's finger-sized tap zone clear of Launch's padded
      // hit zone so the two actions never intersect.
      const launchHitRight = this.launchButton.x + this.launchButton.hitWidth;
      const boxX = Math.max(
        panelX + pad + launchW + pad + 8,
        launchHitRight + checkHit / 2 + 4,
      );
      const boxY = launchY + COMPACT_LAUNCH_HEIGHT / 2;
      this.placeTutorialCheckbox(boxX, boxY, checkHit);
      return;
    }
    this.launchButton.setPosition(
      panelX + (panelW - launchW) / 2,
      panelY + panelH - 82,
    );
    this.launchButton.setSize(launchW, 44);

    // ── Tutorial skip checkbox (below launch button with 10px gap) ──
    const checkY = panelY + panelH - 82 + 44 + 10 + 8; // button top + button h + gap + half row h
    const checkX = panelX + (panelW - launchW) / 2;
    this.placeTutorialCheckbox(checkX + 8, checkY, checkHit);
  }

  /** Position the checkbox art, check mark, label, and its tap zone. */
  private placeTutorialCheckbox(
    boxX: number,
    boxY: number,
    checkHit: number,
  ): void {
    this.tutorialCheckBox.setPosition(boxX, boxY);
    this.tutorialCheckMark.setPosition(boxX, boxY);
    this.tutorialCheckLabel.setPosition(boxX + 14, boxY);
    // Zone is top-left origin (so it can be positioned as a rect) and
    // centred on the 16x16 box.
    this.tutorialCheckHit
      .setPosition(boxX - checkHit / 2, boxY - checkHit / 2)
      .setSize(checkHit, checkHit, true);
  }

  /**
   * Align the company-name tap zone with the rendered text. The zone is at
   * least one finger-sized square on a phone, so a 18px-tall label still has
   * a 44 CSS px target; the text itself stays non-interactive.
   */
  private positionNameHitZone(): void {
    if (!this.nameHitZone || !this.nameLabel) return;
    const min = touchSize(1);
    const w = Math.max(this.nameLabel.displayWidth + 8, min);
    const h = Math.max(this.nameLabel.displayHeight, min);
    this.nameHitZone
      .setPosition(
        this.nameLabel.x - (w - this.nameLabel.displayWidth) / 2,
        this.nameLabel.y - (h - this.nameLabel.displayHeight) / 2,
      )
      .setSize(w, h, true);
  }

  /** Set the goal line's text and wrap it within the settings column. */
  private applyGoalText(goalY: number, compact: boolean): void {
    const g = this.settingsGeometry;
    if (!g) return;
    const config = GAME_LENGTH_PRESETS[this.gamePreset];
    this.goalLabel.setText(
      formatGoalLine({
        maxTurns: config.maxTurns,
        companyCount: config.aiCompanyCount + 1,
      }),
    );
    this.goalLabel.setPosition(compact ? g.rightX : g.fieldX, goalY);
    if (compact) {
      this.goalLabel.setWordWrapWidth(g.rightW, true);
    } else {
      this.goalLabel.setWordWrapWidth(null);
      this.goalLabel.setSize(g.rightW - g.fieldX + g.rightX, 20);
    }
  }

  /** Position the Shape row below the real (measured) goal text bounds. */
  private layoutShapeRow(): void {
    const g = this.settingsGeometry;
    if (!g) return;
    const goalBottom = this.goalLabel.y + this.goalLabel.height;
    // On a phone the dropdown's tap zone grows past its 32px art (58px tall),
    // so leave that overhang as extra clearance below the goal text.
    const overhang = Math.max(0, (touchSize(32) - 32) / 2);
    const shapeY = Math.max(
      g.rowTop + 112,
      goalBottom + getTheme().spacing.sm + overhang,
    );
    this.shapeFieldLabel.setPosition(g.rightX, shapeY + 6);
    this.shapeDropdown.setPosition(g.fieldX, shapeY + 2);
    this.shapeDropdown.setSize(g.fieldW, 32);
  }

  private regenerate(): void {
    const result = createNewGame(
      this.seed,
      PRESET_NAMES[this.nameIndex],
      this.gamePreset,
      this.galaxyShape,
    );
    this.currentState = result.state;
    this.startingOptions = result.startingSystemOptions;
    this.selectedSystemIndex = 0;
    this.buildSystemCards();
    this.saveChoice();
  }

  /** Persist the current user choices in the module-level cache so
   * re-entering Setup doesn't regenerate a fresh seed/preset. */
  private saveChoice(): void {
    lastSetupChoice = {
      seed: this.seed,
      nameIndex: this.nameIndex,
      portraitIndex: this.portraitIndex,
      gamePreset: this.gamePreset,
      galaxyShape: this.galaxyShape,
    };
  }

  /** Highlight the currently-selected preset button and refresh the goal line. */
  private updatePresetHighlight(): void {
    PRESET_OPTIONS.forEach(({ preset }, idx) => {
      const btn = this.presetButtons[idx];
      if (!btn) return;
      btn.setActive(preset === this.gamePreset);
    });
    if (this.goalLabel && this.settingsGeometry) {
      this.applyGoalText(this.settingsGeometry.goalY, this.compact);
      this.layoutShapeRow();
    }
  }

  private updatePortraitPreview(): void {
    const def = CEO_PORTRAITS[this.portraitIndex];

    if (this.portraitLabel) {
      this.portraitLabel.setText(def.label);
    }

    // If already in cache swap immediately; otherwise load on-demand
    const key = getPortraitTextureKey(def.id);
    if (this.portraitImage) {
      if (this.textures.exists(key)) {
        this.portraitImage.setTexture(key);
        if (this.portraitDiameter > 0) {
          this.portraitImage.setDisplaySize(
            this.portraitDiameter,
            this.portraitDiameter,
          );
        }
      } else {
        // Show placeholder while loading
        this.portraitImage.setTexture(PORTRAIT_PLACEHOLDER_KEY);
        portraitLoader
          .ensureCeoPortrait(this, def.id)
          .then((loadedKey) => {
            // Only apply if user hasn't navigated away to a different portrait
            if (
              this.portraitImage &&
              CEO_PORTRAITS[this.portraitIndex]?.id === def.id
            ) {
              this.portraitImage.setTexture(loadedKey);
              if (this.portraitDiameter > 0) {
                this.portraitImage.setDisplaySize(
                  this.portraitDiameter,
                  this.portraitDiameter,
                );
              }
            }
          })
          .catch(() => {
            /* leave placeholder */
          });
      }
    }
  }

  private buildSystemCards(): void {
    // Clean up previous card objects
    for (const obj of this.cardObjects) {
      obj.destroy();
    }
    this.cardObjects = [];
    this.systemCards = [];
    this.selectionBorders = [];
    this.selectionBadges = [];

    if (this.startingOptions.length === 0) return;

    const theme = getTheme();

    const compact = this.compact;
    const gap = compact ? 8 : 16;
    const count = this.startingOptions.length;
    const availW = this.configW - theme.spacing.lg * 2;
    const availH = this.cardsBottomY - this.cardsTopY;
    // Side by side normally; one full-width card per row on short screens.
    const cardW = compact
      ? availW
      : Math.min(240, Math.floor((availW - gap * (count - 1)) / count));
    const cardH = compact
      ? Math.floor((availH - gap * (count - 1)) / count)
      : Math.max(140, availH);
    const totalW = compact ? cardW : cardW * count + gap * (count - 1);
    const startX = this.configX + (this.configW - totalW) / 2;
    const planets = this.currentState.galaxy.planets;

    this.startingOptions.forEach((system, index) => {
      const cardX = compact ? startX : startX + index * (cardW + gap);
      const cardsY = compact
        ? this.cardsTopY + index * (cardH + gap)
        : this.cardsTopY;
      const systemPlanets = planets.filter((p) => p.systemId === system.id);

      // Card panel with title
      const panel = new GlassPanel(this, {
        x: cardX,
        y: cardsY,
        width: cardW,
        height: cardH,
        title: system.name,
        titleFontSize: theme.fonts.body.size,
      });
      this.cardObjects.push(panel);
      this.systemCards.push(panel);

      // Info row: planet count on the left, explicit SELECTED badge on the right.
      const infoX = cardX + theme.spacing.md;
      const infoRight = cardX + cardW - theme.spacing.md;
      const textMaxW = infoRight - infoX;
      const infoY = cardsY + 30 + (compact ? 6 : theme.spacing.md); // 30 = GlassPanel GLASS_TITLE_HEIGHT

      const countLabel = new Label(this, {
        x: infoX,
        y: infoY,
        text: `Planets: ${systemPlanets.length}`,
        style: "body",
      });
      this.cardObjects.push(countLabel);

      const badge = new Label(this, {
        x: infoRight,
        y: infoY + 2,
        text: "SELECTED",
        style: "caption",
        color: theme.colors.accent,
      }).setOrigin(1, 0);
      this.cardObjects.push(badge);
      this.selectionBadges.push(badge);

      // Use the roomy card for a real system summary instead of dead space.
      const sectorName =
        this.currentState.galaxy.sectors.find((s) => s.id === system.sectorId)
          ?.name ?? "Uncharted";
      const sectorLabel = new Label(this, {
        x: infoX,
        y: infoY + 22,
        text: `Sector: ${sectorName}`,
        style: "caption",
        color: theme.colors.textDim,
      });
      // Long sector names wrap onto a second line rather than ending in an
      // ellipsis; the planet list below starts under whatever height results.
      sectorLabel.setWordWrapWidth(textMaxW, true);
      this.cardObjects.push(sectorLabel);

      // Planet type list — measured with real glyph widths, never char counts.
      let listY = Math.max(infoY + 44, infoY + 22 + sectorLabel.height + 4);
      const lineH = 17;
      const listBottom = cardsY + cardH - theme.spacing.sm;
      // Entries wrap rather than ellipsise; each is placed only if it (plus a
      // "+N more" line when planets remain) still fits inside the card.
      let shown = 0;
      for (let i = 0; i < systemPlanets.length; i++) {
        const planet = systemPlanets[i];
        const reserve = i < systemPlanets.length - 1 ? lineH : 0;
        const pLabel = new Label(this, {
          x: infoX,
          y: listY,
          text: `${planet.name} (${planetTypeName(planet.type)})`,
          style: "caption",
        });
        pLabel.setWordWrapWidth(textMaxW, true);
        if (listY + pLabel.height + reserve > listBottom) {
          pLabel.destroy();
          break;
        }
        this.cardObjects.push(pLabel);
        listY += Math.max(lineH, pLabel.height + 2);
        shown++;
      }
      // With no room for any planet the "Planets: N" row already says it all.
      if (shown < systemPlanets.length && !(compact && shown === 0)) {
        const moreLabel = new Label(this, {
          x: infoX,
          y: listY,
          text: `+${systemPlanets.length - shown} more`,
          style: "caption",
          color: theme.colors.textDim,
        });
        this.cardObjects.push(moreLabel);
      }

      // Visible selection border — the GlassPanel alpha change alone was too
      // subtle to read in a screenshot.
      const border = this.add
        .rectangle(
          cardX + cardW / 2,
          cardsY + cardH / 2,
          cardW,
          cardH,
          0x000000,
          0,
        )
        .setStrokeStyle(2, theme.colors.accent, 0.18);
      this.cardObjects.push(border);
      this.selectionBorders.push(border);

      // Transparent clickable overlay
      const hitRect = this.add
        .rectangle(
          cardX + cardW / 2,
          cardsY + cardH / 2,
          cardW,
          cardH,
          0x000000,
          0,
        )
        .setInteractive({ useHandCursor: true });

      hitRect.on("pointerover", () => {
        if (this.selectedSystemIndex !== index) {
          panel.setAlpha(0.9);
        }
      });
      hitRect.on("pointerout", () => {
        panel.setAlpha(1);
      });
      hitRect.on("pointerdown", () => {
        this.selectedSystemIndex = index;
        this.updateSelectionHighlight();
      });
      this.cardObjects.push(hitRect);
    });

    this.updateSelectionHighlight();
  }

  private updateSelectionHighlight(): void {
    const theme = getTheme();
    // Use panel.setActive for the subtle background shift, plus an explicit
    // border + badge so the selected starting system is obvious at a glance.
    this.systemCards.forEach((panel, index) => {
      panel.setActive(index === this.selectedSystemIndex);
    });
    this.selectionBorders.forEach((border, index) => {
      border.setStrokeStyle(
        2,
        theme.colors.accent,
        index === this.selectedSystemIndex ? 1 : 0.18,
      );
    });
    this.selectionBadges.forEach((badge, index) => {
      badge.setVisible(index === this.selectedSystemIndex);
    });
  }
}
