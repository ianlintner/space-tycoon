import * as Phaser from "phaser";
import {
  Panel,
  Button,
  ProgressBar,
  DEPTH_MODAL,
  getTheme,
  getLayout,
  colorToString,
} from "@spacebiz/ui";
import type { SceneUiDirector, SceneUiLayer } from "@spacebiz/ui";
import {
  portraitLoader,
  PORTRAIT_PLACEHOLDER_KEY,
} from "../game/PortraitLoader.ts";
import {
  speakerDisplayName,
  speakerDisplayTitle,
  speakerAccentColor,
} from "../game/dialogue/SpeakerDefinitions.ts";
import { tagLabel } from "../game/events/SuccessFormula.ts";
import { classifyOutcome } from "../game/dialogue/outcomeTier.ts";
import type {
  ChoiceEvent,
  ChoiceOption,
  DialogueRequest,
  DialogueVariant,
  DilemmaCategory,
  EventEffect,
  OutcomeTier,
  SpeakerRef,
} from "../data/types.ts";

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export type DialogueResult =
  | { kind: "continue" }
  | {
      kind: "choice";
      choiceEventId: string;
      optionId: string;
      option: ChoiceOption;
      successPercent: number | null;
    };

export interface OpenDialogueOptions {
  /**
   * The ChoiceEvent to render in the choice stage. REQUIRED when
   * `request.choiceEventId` is set.
   */
  choiceEvent?: ChoiceEvent;
  /**
   * Hook to fire on open — orchestrator can play a per-variant SFX here.
   * The modal does not play SFX itself; it lets the caller decide what to
   * trigger and when.
   */
  onOpen?: () => void;
}

/**
 * Open a dialogue modal for the given request. Resolves when the player
 * dismisses (Continue) or makes a choice. The orchestrator drives the
 * intro→choice→result beat by chaining requests; this modal renders ONE
 * frame.
 */
export function openDialogueModal(
  scene: Phaser.Scene,
  ui: SceneUiDirector,
  request: DialogueRequest,
  options: OpenDialogueOptions = {},
): Promise<DialogueResult> {
  return new Promise<DialogueResult>((resolve) => {
    const layer = ui.openLayer({ key: "dialogue" });
    const theme = getTheme();
    const overlay = layer.createOverlay({
      alpha: MODAL_SCRIM_ALPHA,
      color: theme.colors.modalOverlay,
      closeOnPointerUp: false,
      activationDelayMs: 300,
    });
    if (!overlay) {
      // Owning scene was shut down while this request was queued (e.g. the
      // final turn handed off to GameOverScene). Resolve as a plain dismiss.
      resolve({ kind: "continue" });
      return;
    }
    new DialogueModalRenderer(scene, layer, request, options, resolve);
    options.onOpen?.();
  });
}

// ---------------------------------------------------------------------------
// Layout constants
// ---------------------------------------------------------------------------

const STANDARD_W = 720;
const NEWS_W = 720;
const ALERT_W = 640;
const MEMO_W = 680;

const HEADER_H = 44;
const PADDING = 16;
const PORTRAIT_SIZE = 144;
const OPTION_H = 88;
const OPTION_GAP = 8;
const BUTTON_H = 32;
const FOOTER_GAP = 12;

/** Opaque backing alpha — underlying scene text must never bleed through. */
const MODAL_BACKING_ALPHA = 0.98;
const MODAL_SCRIM_ALPHA = 0.82;

/** Rough wrapped-line count used only for pre-measuring panel height. */
export function estimateWrappedLines(
  text: string,
  width: number,
  fontSize: number,
): number {
  if (!text) return 0;
  const perLine = Math.max(1, Math.floor(width / (fontSize * 0.55)));
  return text
    .split("\n")
    .reduce((n, line) => n + Math.max(1, Math.ceil(line.length / perLine)), 0);
}

export interface OptionTextHeights {
  label: number;
  desc: number;
  chips: number;
}

export interface OptionCardLayout {
  /** Vertical offset of the description relative to the card top. */
  descY: number;
  /** Vertical offset of the effect-chip row relative to the card top. */
  chipsY: number;
  /** Measured card height (never smaller than OPTION_H). */
  cardH: number;
}

/**
 * Pure geometry for a choice card. Text heights come from Phaser's measured
 * `Text.height` after word-wrap; keeping the arithmetic here makes the
 * collision fix unit-testable without a WebGL canvas.
 *
 * Label → desc → chips are laid out in that order with fixed gaps, and the
 * right column (percent, bar, Choose button) is included in the height floor.
 */
export function layoutOptionCard(heights: OptionTextHeights): OptionCardLayout {
  const LABEL_Y = 8;
  const LABEL_DESC_GAP = 4;
  const DESC_CHIPS_GAP = 6;
  const CHIPS_BOTTOM_PAD = 10;
  const RIGHT_COLUMN_MIN_H = 8 + 28 + 6 + 26 + 10;

  const descY = LABEL_Y + heights.label + LABEL_DESC_GAP;
  const descBottom =
    heights.desc > 0 ? descY + heights.desc : LABEL_Y + heights.label;
  const chipsY = descBottom + DESC_CHIPS_GAP;
  const chipsBottom = chipsY + (heights.chips > 0 ? heights.chips : 0);
  const cardH = Math.max(
    OPTION_H,
    RIGHT_COLUMN_MIN_H,
    chipsBottom + CHIPS_BOTTOM_PAD,
  );
  return { descY, chipsY, cardH };
}

export interface ChoiceStackLayout {
  cards: OptionCardLayout[];
  totalH: number;
}

/** Stack measured cards with OPTION_GAP between them (not a fixed stride). */
export function layoutChoiceStack(
  heights: OptionTextHeights[],
): ChoiceStackLayout {
  const cards = heights.map(layoutOptionCard);
  const totalH =
    cards.reduce((sum, c) => sum + c.cardH, 0) +
    Math.max(0, cards.length - 1) * OPTION_GAP;
  return { cards, totalH };
}

/**
 * Body-area and panel heights for a dialogue. Choice modals need room for the
 * measured option stack plus the intro text; flavour modals need the body text
 * height. Clamped to the viewport so tall stacks stay reachable.
 */
export function computeDialoguePanelHeight(args: {
  showChoices: boolean;
  bodyTextH: number;
  stackH: number;
  viewportH: number;
}): { bodyAreaH: number; panelH: number; panelY: number } {
  const innerH = Math.max(
    args.showChoices
      ? args.bodyTextH + 80 + args.stackH + 16
      : args.bodyTextH + 24,
    PORTRAIT_SIZE + 64,
  );
  const panelH = HEADER_H + PADDING + innerH + PADDING + BUTTON_H + FOOTER_GAP;
  const cappedPanelH = Math.min(panelH, args.viewportH - 48);
  const panelY = Math.max(24, Math.floor((args.viewportH - cappedPanelH) / 2));
  return { bodyAreaH: innerH, panelH: cappedPanelH, panelY };
}

// ---------------------------------------------------------------------------
// Variant styling
// ---------------------------------------------------------------------------

interface HeaderStyle {
  bg: number;
  textColor: number;
  font: "monospace" | "heading";
  showLive: boolean;
  showAlertIcon: boolean;
  /** Override modal width. */
  width: number;
  /** Default title prefix when request.title is absent. */
  defaultTitle: string;
}

function variantStyle(
  variant: DialogueVariant,
  accent: number,
  theme: ReturnType<typeof getTheme>,
): HeaderStyle {
  switch (variant) {
    case "news":
      return {
        bg: accent,
        textColor: theme.colors.background,
        font: "monospace",
        showLive: true,
        showAlertIcon: false,
        width: NEWS_W,
        defaultTitle: "GALACTIC NEWS NETWORK",
      };
    case "alert":
      return {
        bg: theme.colors.loss,
        textColor: theme.colors.background,
        font: "monospace",
        showLive: false,
        showAlertIcon: true,
        width: ALERT_W,
        defaultTitle: "PRIORITY ALERT",
      };
    case "memo":
      return {
        bg: theme.colors.headerBg,
        textColor: theme.colors.textDim,
        font: "monospace",
        showLive: false,
        showAlertIcon: false,
        width: MEMO_W,
        defaultTitle: "INTERNAL MEMORANDUM",
      };
    case "standard":
    default:
      return {
        bg: theme.colors.headerBg,
        textColor: theme.colors.text,
        font: "heading",
        showLive: false,
        showAlertIcon: false,
        width: STANDARD_W,
        defaultTitle: "DIRECT TRANSMISSION",
      };
  }
}

// ---------------------------------------------------------------------------
// Effect chips (lifted from DilemmaScene)
// ---------------------------------------------------------------------------

function effectChip(
  effect: EventEffect,
  theme: ReturnType<typeof getTheme>,
): { label: string; color: number } | null {
  switch (effect.type) {
    case "modifyCash": {
      const sign = effect.value >= 0 ? "+" : "−";
      const abs = Math.abs(Math.round(effect.value)).toLocaleString();
      return {
        label: `${sign}§${abs}`,
        color: effect.value >= 0 ? theme.colors.profit : theme.colors.loss,
      };
    }
    case "modifyReputation": {
      const sign = effect.value >= 0 ? "+" : "−";
      return {
        label: `${sign}${Math.abs(Math.round(effect.value))} rep`,
        color: effect.value >= 0 ? theme.colors.profit : theme.colors.loss,
      };
    }
    case "modifyPrice":
    case "modifyDemand": {
      const pct = Math.round(effect.value * 100);
      const sign = pct >= 0 ? "+" : "−";
      return {
        label: `${sign}${Math.abs(pct)}% ${effect.type === "modifyPrice" ? "price" : "demand"}`,
        color: pct >= 0 ? theme.colors.profit : theme.colors.loss,
      };
    }
    case "modifySpeed": {
      const pct = Math.round(effect.value * 100);
      return {
        label: `${pct >= 0 ? "+" : "−"}${Math.abs(pct)}% speed`,
        color: pct >= 0 ? theme.colors.profit : theme.colors.loss,
      };
    }
    case "modifyTariff": {
      const pct = Math.round(effect.value * 100);
      return {
        label: `${pct >= 0 ? "+" : "−"}${Math.abs(pct)}% tariff`,
        color: pct >= 0 ? theme.colors.loss : theme.colors.profit,
      };
    }
    default:
      return {
        label: effect.type
          .replace(/([A-Z])/g, " $1")
          .trim()
          .toLowerCase(),
        color: theme.colors.textDim,
      };
  }
}

function successColor(
  success: number,
  theme: ReturnType<typeof getTheme>,
): number {
  if (success >= 70) return theme.colors.profit;
  if (success >= 40) return theme.colors.accent;
  return theme.colors.warning;
}

function outcomeTierColor(
  tier: OutcomeTier | undefined,
  theme: ReturnType<typeof getTheme>,
  fallback: number,
): number {
  switch (tier) {
    case "positive":
      return theme.colors.profit;
    case "negative":
      return theme.colors.loss;
    case "neutral":
      return theme.colors.accent;
    default:
      return fallback;
  }
}

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------

class DialogueModalRenderer {
  private readonly scene: Phaser.Scene;
  private readonly layer: SceneUiLayer;
  private readonly request: DialogueRequest;
  private readonly options: OpenDialogueOptions;
  private readonly resolveFn: (result: DialogueResult) => void;

  private portraitImage?: Phaser.GameObjects.Image;
  private bodyText?: Phaser.GameObjects.Text;
  private fullBodyText = "";
  private bodyCharIndex = 0;
  private typewriterEvent: Phaser.Time.TimerEvent | null = null;
  private typewriterDone = false;
  private safetyTimeoutId: number | null = null;
  private revealables: Phaser.GameObjects.GameObject[] = [];
  private skipZone?: Phaser.GameObjects.Rectangle;
  private resolved = false;
  private panelGeometry!: ReturnType<typeof computeDialoguePanelHeight> & {
    optionsYOffset: number;
  };

  constructor(
    scene: Phaser.Scene,
    layer: SceneUiLayer,
    request: DialogueRequest,
    options: OpenDialogueOptions,
    resolveFn: (result: DialogueResult) => void,
  ) {
    this.scene = scene;
    this.layer = layer;
    this.request = request;
    this.options = options;
    this.resolveFn = resolveFn;
    this.build();
    this.layer.onDestroy(() => {
      this.typewriterEvent?.remove(false);
      this.typewriterEvent = null;
      if (this.safetyTimeoutId !== null) {
        window.clearTimeout(this.safetyTimeoutId);
        this.safetyTimeoutId = null;
      }
      if (!this.resolved) {
        // Layer was destroyed externally (scene shutdown) — resolve with a
        // sentinel so awaiting callers don't hang forever.
        this.resolved = true;
        this.resolveFn({ kind: "continue" });
      }
    });
  }

  private resolveAndClose(result: DialogueResult): void {
    if (this.resolved) return;
    this.resolved = true;
    this.resolveFn(result);
    this.layer.destroy();
  }

  private build(): void {
    const theme = getTheme();
    const L = getLayout();
    const accent =
      this.request.accentColor ?? speakerAccentColor(this.request.speaker);
    const style = variantStyle(this.request.variant, accent, theme);

    // Compute body height based on whether option cards are present
    const choiceEvent = this.options.choiceEvent;
    const showChoices =
      this.request.choiceEventId !== undefined && choiceEvent !== undefined;

    // Measure the body text with its final (full) string so the panel grows
    // for multi-paragraph intros instead of clipping behind the footer.
    const bodyMeasure = this.scene.add.text(
      0,
      0,
      this.request.resultText ?? this.request.introText,
      {
        fontSize: `${theme.fonts.body.size}px`,
        fontFamily: theme.fonts.body.family,
        wordWrap: {
          width: style.width - PADDING * 3 - PORTRAIT_SIZE,
          useAdvancedWrap: true,
        },
        lineSpacing: 4,
      },
    );
    const bodyTextH = bodyMeasure.height;
    bodyMeasure.destroy();
    if (showChoices) {
      const stackH = choiceEvent.options.reduce(
        (sum, option) =>
          sum +
          layoutOptionCard({
            label:
              estimateWrappedLines(
                option.label,
                style.width - PADDING * 3 - PORTRAIT_SIZE - 122,
                theme.fonts.body.size,
              ) *
              (theme.fonts.body.size + 4),
            desc: option.outcomeDescription
              ? estimateWrappedLines(
                  option.outcomeDescription,
                  style.width - PADDING * 3 - PORTRAIT_SIZE - 122,
                  theme.fonts.caption.size,
                ) *
                (theme.fonts.caption.size + 4)
              : 0,
            chips:
              option.effects.length + (option.scalingTags?.length ?? 0) > 0
                ? theme.fonts.caption.size + 8
                : 0,
          }).cardH +
          OPTION_GAP,
        0,
      );
      const dims = computeDialoguePanelHeight({
        showChoices,
        bodyTextH,
        stackH,
        viewportH: L.gameHeight,
      });
      this.panelGeometry = { ...dims, optionsYOffset: 80 };
    } else {
      const dims = computeDialoguePanelHeight({
        showChoices,
        bodyTextH,
        stackH: 0,
        viewportH: L.gameHeight,
      });
      this.panelGeometry = { ...dims, optionsYOffset: 80 };
    }
    const { bodyAreaH, panelH, panelY } = this.panelGeometry;
    const panelW = style.width;
    const panelX = Math.floor((L.gameWidth - panelW) / 2);
    const panel = new Panel(this.scene, {
      x: panelX,
      y: panelY,
      width: panelW,
      height: panelH,
    });
    panel.setDepth(DEPTH_MODAL);
    this.layer.track(panel);

    // Solid navy backing behind the nine-slice panel: the panel texture has
    // translucent edges, which let galaxy/tech-tree text bleed into the body.
    const solidBacking = this.scene.add
      .rectangle(
        panelX + 2,
        panelY + 2,
        panelW - 4,
        panelH - 4,
        0x050b18,
        MODAL_BACKING_ALPHA,
      )
      .setOrigin(0, 0)
      .setDepth(DEPTH_MODAL - 1);
    this.layer.track(solidBacking);

    // ── Header bar ───────────────────────────────────────────────────────
    const header = this.scene.add
      .rectangle(panelX, panelY, panelW, HEADER_H, style.bg, 0.92)
      .setOrigin(0, 0)
      .setDepth(DEPTH_MODAL + 1);
    this.layer.track(header);

    const fontFamily =
      style.font === "monospace" ? "monospace" : theme.fonts.heading.family;
    const headerText = this.request.title ?? style.defaultTitle;
    const headerLabel = this.scene.add
      .text(panelX + PADDING, panelY + HEADER_H / 2, headerText.toUpperCase(), {
        fontSize: "13px",
        fontFamily,
        color: colorToString(style.textColor),
        fontStyle: "bold",
      })
      .setOrigin(0, 0.5)
      .setDepth(DEPTH_MODAL + 2);
    this.layer.track(headerLabel);

    if (showChoices) {
      const badgeX = panelX + panelW - PADDING;
      const badge = this.scene.add
        .rectangle(badgeX, panelY + HEADER_H / 2, 132, 20, 0x1b2536, 0.96)
        .setOrigin(1, 0.5)
        .setDepth(DEPTH_MODAL + 2)
        .setStrokeStyle(1, accent, 0.8);
      this.layer.track(badge);
      const badgeLabel = this.scene.add
        .text(badgeX - 6, panelY + HEADER_H / 2, "DECISION REQUIRED", {
          fontSize: "10px",
          fontFamily: "monospace",
          color: colorToString(accent),
          fontStyle: "bold",
        })
        .setOrigin(1, 0.5)
        .setDepth(DEPTH_MODAL + 3);
      this.layer.track(badgeLabel);
    }

    if (style.showLive && !showChoices) {
      const live = this.scene.add
        .text(panelX + panelW - PADDING, panelY + HEADER_H / 2, "◉ LIVE", {
          fontSize: "11px",
          fontFamily: "monospace",
          color: colorToString(style.textColor),
        })
        .setOrigin(1, 0.5)
        .setDepth(DEPTH_MODAL + 2);
      this.layer.track(live);
      this.scene.tweens.add({
        targets: live,
        alpha: { from: 1, to: 0.4 },
        duration: 900,
        yoyo: true,
        repeat: -1,
        ease: "Sine.InOut",
      });
    }

    if (style.showAlertIcon && !showChoices) {
      const dot = this.scene.add
        .circle(
          panelX + panelW - PADDING - 6,
          panelY + HEADER_H / 2,
          6,
          0xffffff,
        )
        .setDepth(DEPTH_MODAL + 2);
      this.layer.track(dot);
      this.scene.tweens.add({
        targets: dot,
        alpha: { from: 1, to: 0.2 },
        duration: 450,
        yoyo: true,
        repeat: -1,
      });
    }

    // Accent stripe just below header
    const accentLine = this.scene.add
      .rectangle(panelX, panelY + HEADER_H, panelW, 2, accent, 1)
      .setOrigin(0, 0)
      .setDepth(DEPTH_MODAL + 2);
    this.layer.track(accentLine);

    // ── Portrait column ──────────────────────────────────────────────────
    const innerY = panelY + HEADER_H + PADDING;
    const portraitX = panelX + PADDING;

    const portraitBg = this.scene.add
      .rectangle(
        portraitX,
        innerY,
        PORTRAIT_SIZE,
        PORTRAIT_SIZE,
        0x000000,
        0.55,
      )
      .setOrigin(0, 0)
      .setDepth(DEPTH_MODAL + 1);
    this.layer.track(portraitBg);

    this.portraitImage = this.scene.add
      .image(
        portraitX + PORTRAIT_SIZE / 2,
        innerY + PORTRAIT_SIZE / 2,
        PORTRAIT_PLACEHOLDER_KEY,
      )
      .setDisplaySize(PORTRAIT_SIZE, PORTRAIT_SIZE)
      .setOrigin(0.5, 0.5)
      .setDepth(DEPTH_MODAL + 2);
    this.layer.track(this.portraitImage);

    const portraitFrame = this.scene.add
      .rectangle(portraitX, innerY, PORTRAIT_SIZE, PORTRAIT_SIZE)
      .setOrigin(0, 0)
      .setStrokeStyle(2, accent)
      .setFillStyle(0x000000, 0)
      .setDepth(DEPTH_MODAL + 3);
    this.layer.track(portraitFrame);

    const nameLabel = this.scene.add
      .text(
        portraitX,
        innerY + PORTRAIT_SIZE + 6,
        speakerDisplayName(this.request.speaker),
        {
          fontSize: "13px",
          fontFamily,
          color: colorToString(accent),
          fontStyle: "bold",
          wordWrap: { width: PORTRAIT_SIZE },
        },
      )
      .setOrigin(0, 0)
      .setDepth(DEPTH_MODAL + 2);
    this.layer.track(nameLabel);

    const titleLabel = this.scene.add
      .text(
        portraitX,
        innerY + PORTRAIT_SIZE + 24,
        speakerDisplayTitle(this.request.speaker),
        {
          fontSize: "11px",
          fontFamily: "monospace",
          color: colorToString(theme.colors.textDim),
          wordWrap: { width: PORTRAIT_SIZE },
        },
      )
      .setOrigin(0, 0)
      .setDepth(DEPTH_MODAL + 2);
    this.layer.track(titleLabel);

    this.loadPortrait();

    // ── Body column ──────────────────────────────────────────────────────
    const bodyX = portraitX + PORTRAIT_SIZE + PADDING;
    const bodyW = panelW - bodyX + panelX - PADDING;
    const bodyY = innerY;

    // Result body has outcome-tier color flash on the body text
    const bodyTextColor = this.request.resultText
      ? outcomeTierColor(this.request.outcomeTier, theme, theme.colors.text)
      : theme.colors.text;

    this.fullBodyText = this.request.resultText ?? this.request.introText;
    this.bodyCharIndex = 0;
    this.bodyText = this.scene.add
      .text(bodyX, bodyY, "", {
        fontSize: `${theme.fonts.body.size}px`,
        fontFamily: theme.fonts.body.family,
        color: colorToString(bodyTextColor),
        wordWrap: { width: bodyW, useAdvancedWrap: true },
        lineSpacing: 4,
      })
      .setOrigin(0, 0)
      .setDepth(DEPTH_MODAL + 2);
    this.layer.track(this.bodyText);

    // Click anywhere on body area to skip typewriter. Disabled once the
    // typewriter finishes so it does not block choice card buttons.
    this.skipZone = this.scene.add
      .rectangle(bodyX, bodyY, bodyW, bodyAreaH, 0x000000, 0)
      .setOrigin(0, 0)
      .setDepth(DEPTH_MODAL + 4)
      .setInteractive({ useHandCursor: false });
    this.skipZone.on("pointerdown", () => this.skipTypewriter());
    this.layer.track(this.skipZone);

    // ── Reveal targets: option cards OR Continue button ──────────────────
    if (showChoices) {
      // Render option cards directly under the body text
      const optionsY = bodyY + 80;
      this.renderOptionCards(choiceEvent, bodyX, optionsY, bodyW);
    } else {
      const continueBtn = new Button(this.scene, {
        x: panelX + panelW - PADDING - 130,
        y: panelY + panelH - PADDING - BUTTON_H,
        width: 130,
        height: BUTTON_H,
        label: "Continue  ▶",
        onClick: () => this.resolveAndClose({ kind: "continue" }),
      });
      continueBtn.setDepth(DEPTH_MODAL + 3);
      continueBtn.setVisible(false);
      this.layer.track(continueBtn);
      this.revealables.push(continueBtn);
    }

    // ESC closes flavor (non-required) items immediately, but blocks required.
    this.scene.input.keyboard?.once("keydown-ESC", () => {
      if (this.request.priority === "flavor") {
        this.resolveAndClose({ kind: "continue" });
      }
    });

    this.startTypewriter();
  }

  private renderOptionCards(
    event: ChoiceEvent,
    x: number,
    startY: number,
    width: number,
  ): void {
    let cursorY = startY;
    for (const option of event.options) {
      const card = this.renderOption(
        option,
        event,
        x,
        cursorY,
        width,
        getTheme(),
      );
      card.setDepth(DEPTH_MODAL + 2);
      card.setVisible(false);
      this.layer.track(card);
      this.revealables.push(card);
      // Each card knows its own measured height: never advance by a fixed
      // stride, or a tall card overlaps the next one.
      cursorY += (card.getData("cardH") as number) + OPTION_GAP;
    }
  }

  private renderOption(
    option: ChoiceOption,
    event: ChoiceEvent,
    x: number,
    y: number,
    width: number,
    theme: ReturnType<typeof getTheme>,
  ): Phaser.GameObjects.Container {
    const success = event.optionSuccess?.[option.id] ?? 100;
    const card = this.scene.add.container(x, y);

    const colWidth = 110;
    const colX = width - colWidth - 12;
    const leftPad = 12;
    const leftWidth = width - colWidth - 32;

    const labelText = this.scene.add.text(leftPad, 8, option.label, {
      fontSize: `${theme.fonts.body.size}px`,
      fontFamily: theme.fonts.body.family,
      color: colorToString(theme.colors.text),
      wordWrap: { width: leftWidth, useAdvancedWrap: true },
    });
    card.add(labelText);

    const desc = option.outcomeDescription
      ? this.scene.add.text(leftPad, 0, option.outcomeDescription, {
          fontSize: `${theme.fonts.caption.size}px`,
          fontFamily: theme.fonts.caption.family,
          color: colorToString(theme.colors.textDim),
          wordWrap: { width: leftWidth, useAdvancedWrap: true },
        })
      : undefined;
    if (desc) card.add(desc);

    // Chips are built first (off-card) purely to measure the tallest row.
    // Wrapped chips stack in rows so long effect lists cannot spill right.
    const chips: Phaser.GameObjects.Text[] = [];
    let chipX = leftPad;
    let chipY = 0;
    const addChip = (label: string, color: number, fontSize: number) => {
      const chip = this.scene.add.text(chipX, chipY, label, {
        fontSize: `${fontSize}px`,
        fontFamily: theme.fonts.caption.family,
        color: colorToString(color),
        backgroundColor: colorToString(theme.colors.headerBg),
        padding: { left: 6, right: 6, top: 2, bottom: 2 },
      });
      if (chipX + chip.width > colX - 6 && chipX > leftPad) {
        chipX = leftPad;
        chipY += chip.height + 4;
        chip.setPosition(chipX, chipY);
      }
      chipX += chip.width + 6;
      chips.push(chip);
      card.add(chip);
    };
    for (const eff of option.effects) {
      const chipInfo = effectChip(eff, theme);
      if (chipInfo)
        addChip(chipInfo.label, chipInfo.color, theme.fonts.caption.size);
    }
    for (const tag of option.scalingTags ?? []) {
      addChip(
        `⚑ ${tagLabel(tag)}`,
        theme.colors.accentHover,
        theme.fonts.caption.size - 1,
      );
    }

    const chipsH = chips.reduce(
      (max, chip) => Math.max(max, chip.y + chip.height),
      0,
    );
    const layout = layoutOptionCard({
      label: labelText.height,
      desc: desc?.height ?? 0,
      chips: chipsH,
    });
    const cardH = layout.cardH;
    card.setData("cardH", cardH);

    const bg = this.scene.add
      .rectangle(0, 0, width, cardH, 0x0a1426, 1)
      .setOrigin(0, 0)
      .setStrokeStyle(1, theme.colors.panelBorder);
    // Insert the background at index 0 so it renders behind text and chips.
    card.addAt(bg, 0);

    const successPct = this.scene.add
      .text(colX + colWidth / 2, 8, `${success}%`, {
        fontSize: `${theme.fonts.heading.size}px`,
        fontFamily: theme.fonts.heading.family,
        color: colorToString(successColor(success, theme)),
      })
      .setOrigin(0.5, 0);
    card.add(successPct);

    const bar = new ProgressBar(this.scene, {
      x: colX,
      y: 36,
      width: colWidth,
      height: 6,
      value: success,
      maxValue: 100,
      fillColor: successColor(success, theme),
      showLabel: false,
    });
    card.add(bar);

    const chooseBtn = new Button(this.scene, {
      x: colX,
      y: cardH - 32,
      width: colWidth,
      height: 26,
      label: "Choose",
      onClick: () => this.handleChoose(event, option, success),
    });
    chooseBtn.setDepth(DEPTH_MODAL + 5);
    card.add(chooseBtn);

    if (desc) desc.y = layout.descY;
    for (const chip of chips) chip.y += layout.chipsY;

    return card;
  }

  private handleChoose(
    event: ChoiceEvent,
    option: ChoiceOption,
    successPercent: number,
  ): void {
    this.resolveAndClose({
      kind: "choice",
      choiceEventId: event.id,
      optionId: option.id,
      option,
      successPercent: event.optionSuccess ? successPercent : null,
    });
  }

  private startTypewriter(): void {
    // If the body text couldn't be created OR there's nothing to type, reveal
    // the Continue button immediately so the modal can always be dismissed.
    // (Previously a missing bodyText silently froze the modal — no Continue,
    // no escape.)
    if (!this.bodyText || this.fullBodyText.length === 0) {
      this.revealAfterTypewriter();
      return;
    }
    const text = this.fullBodyText;
    this.typewriterEvent = this.scene.time.addEvent({
      delay: 20,
      repeat: text.length - 1,
      callback: () => {
        if (this.resolved) return;
        this.bodyCharIndex++;
        this.bodyText?.setText(text.slice(0, this.bodyCharIndex));
        if (this.bodyCharIndex >= text.length) {
          this.revealAfterTypewriter();
        }
      },
    });
    // Wall-clock safety: if the scene's time clock is paused/scaled and the
    // typewriter callback never runs, force-reveal Continue after a generous
    // upper bound (20ms per char + 2s slack, capped at 10s). setTimeout runs
    // independently of scene time.
    const safetyMs = Math.min(10_000, text.length * 20 + 2_000);
    this.safetyTimeoutId = window.setTimeout(() => {
      this.safetyTimeoutId = null;
      if (this.resolved || this.typewriterDone) return;
      // bodyText may be destroyed if the scene shut down during the timeout
      // window — guard with optional chaining + a scene-existence check.
      if (this.bodyText?.scene) {
        this.bodyText.setText(text);
      }
      this.revealAfterTypewriter();
    }, safetyMs);
  }

  private skipTypewriter(): void {
    if (this.typewriterDone) return;
    this.typewriterEvent?.remove(false);
    this.typewriterEvent = null;
    this.bodyText?.setText(this.fullBodyText);
    this.revealAfterTypewriter();
  }

  private revealAfterTypewriter(): void {
    // Don't try to reveal anything if the modal has already been dismissed.
    // Without this, the safety timeout (or a late typewriter tick) can fire
    // after layer.destroy() and call setVisible(true) on already-destroyed
    // Buttons — which re-arms their hitZone's input plugin entry while the
    // underlying Rectangle is gone, producing the
    // "input.hitAreaCallback is not a function" hit-test crash.
    if (this.typewriterDone || this.resolved) return;
    this.typewriterDone = true;
    if (this.safetyTimeoutId !== null) {
      window.clearTimeout(this.safetyTimeoutId);
      this.safetyTimeoutId = null;
    }
    // Remove the click-to-skip zone so it no longer intercepts pointer
    // events destined for the choice card buttons (which live at DEPTH_MODAL+2,
    // below the skipZone's DEPTH_MODAL+4).
    this.skipZone?.disableInteractive();
    for (const obj of this.revealables) {
      if ("setVisible" in obj) {
        (obj as { setVisible(v: boolean): void }).setVisible(true);
      }
    }
  }

  private loadPortrait(): void {
    if (!this.portraitImage) return;
    const speaker: SpeakerRef = this.request.speaker;

    const setIfActive = (key: string) => {
      if (!this.portraitImage?.active) return;
      this.portraitImage
        .setTexture(key)
        .setDisplaySize(PORTRAIT_SIZE, PORTRAIT_SIZE);
    };

    const promise =
      speaker.pool === "newscaster"
        ? portraitLoader.ensureNewscasterPortrait(
            this.scene,
            speaker.archetypeId,
          )
        : portraitLoader.ensureAdviserPortrait(
            this.scene,
            speaker.archetypeId,
            speaker.mood,
          );

    promise.then(setIfActive).catch(() => {
      // Placeholder stays on failure.
    });
  }
}

// ---------------------------------------------------------------------------
// Helpers for orchestrators
// ---------------------------------------------------------------------------

/**
 * Build a SFX key for opening a dialogue of the given variant.
 */
export function openSfxKeyForVariant(variant: DialogueVariant): string {
  return `dialogue_open_${variant}`;
}

/**
 * Build a SFX key for a result of the given outcome tier + category. Returns
 * null for the neutral tier — callers should fall back to the synthesized
 * `ui_confirm` for neutral outcomes.
 */
export function resultSfxKey(
  tier: OutcomeTier,
  category: DilemmaCategory | undefined,
): string | null {
  if (tier === "neutral") return null;
  const cat = category ?? "narrative";
  return `result_${tier}_${cat}`;
}

/**
 * Re-export classifyOutcome so orchestrators can map success% → tier without
 * importing two paths.
 */
export { classifyOutcome };
