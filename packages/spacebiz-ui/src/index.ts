// ─── @spacebiz/ui ─────────────────────────────────────────────────────────────
// Reusable Phaser 3 UI component library.
// Game-specific components (portraits, adviser, route builder) live in src/ui/
// of the consuming game and are not part of this package.
// ─────────────────────────────────────────────────────────────────────────────

// Foundation
export {
  getTheme,
  setTheme,
  setTextScale,
  getTextScale,
  colorToString,
  lerpColor,
  DEFAULT_THEME,
} from "./Theme.ts";
export type { ThemeConfig, TextScale } from "./Theme.ts";

export { BRANCH_COLORS, getBranchColor } from "./theme/branchColors.ts";
export type { BranchId } from "./theme/branchColors.ts";

export * from "./Layout.ts";
export * from "./TouchTarget.ts";
export * from "./DepthLayers.ts";
export * from "./TextMetrics.ts";
export * from "./BoundsOwner.ts";

// Sound registration (call once at game boot)
export { registerUiSoundHandler } from "./UiSound.ts";
export type { UiSoundHandler } from "./UiSound.ts";

// Core components
export { Panel } from "./Panel.ts";
export type { PanelConfig } from "./Panel.ts";

export { GlassPanel } from "./GlassPanel.ts";
export type { GlassPanelConfig } from "./GlassPanel.ts";

export { StatusChip } from "./StatusChip.ts";
export type { StatusChipConfig, ChipVariant } from "./StatusChip.ts";

export { Button } from "./Button.ts";
export type { ButtonConfig } from "./Button.ts";

export { Dropdown } from "./Dropdown.ts";
export type { DropdownConfig, DropdownOption } from "./Dropdown.ts";

export { Label } from "./Label.ts";
export type { LabelConfig, LabelStyle } from "./Label.ts";
export { labelFontSize, TOUCH_CAPTION_FONT_SIZE } from "./Label.ts";

export { Modal } from "./Modal.ts";
export type { ModalConfig } from "./Modal.ts";

export { Tooltip } from "./Tooltip.ts";
export type { TooltipConfig } from "./Tooltip.ts";

export { ProgressBar } from "./ProgressBar.ts";
export type { ProgressBarConfig } from "./ProgressBar.ts";

export { ScrollableList } from "./ScrollableList.ts";
export type { ScrollableListConfig } from "./ScrollableList.ts";

export { TabGroup } from "./TabGroup.ts";
export type { TabGroupConfig, TabConfig } from "./TabGroup.ts";

export { DataTable } from "./DataTable.ts";
export type { DataTableConfig, ColumnDef } from "./DataTable.ts";

export { ScrollFrame } from "./ScrollFrame.ts";
export type { ScrollFrameConfig } from "./ScrollFrame.ts";

export { applyClippingMask } from "./MaskUtils.ts";

// Ambient / visual effects
export { createStarfield } from "./Starfield.ts";
export type { StarfieldConfig, StarfieldHandle } from "./Starfield.ts";

export {
  addPulseTween,
  addTwinkleTween,
  addFloatTween,
  addRotateTween,
  registerAmbientCleanup,
  flashScreen,
} from "./AmbientFX.ts";
export type { PulseConfig, TwinkleConfig, FloatConfig } from "./AmbientFX.ts";

export { FloatingText } from "./FloatingText.ts";
export type { FloatingTextConfig } from "./FloatingText.ts";

// Scene utilities
export {
  SceneUiDirector,
  SceneUiLayer,
  listOpenUiLayers,
} from "./SceneUiDirector.ts";
export type { UiLayerInfo } from "./SceneUiDirector.ts";

// Read-only QA registration used by pointer-driven drivers to discover real
// hit-zone bounds (e.g. the dialogue typewriter skip area).
export { registerWidget } from "./WidgetHooks.ts";
export type { WidgetRegistration, WidgetBounds } from "./WidgetHooks.ts";

// Composite widgets
export { StatRow } from "./StatRow.ts";
export type { StatRowConfig } from "./StatRow.ts";

export { InfoCard } from "./InfoCard.ts";
export type { InfoCardConfig } from "./InfoCard.ts";

export { IconButton } from "./IconButton.ts";
export type { IconButtonConfig } from "./IconButton.ts";

export { StatusBadge } from "./StatusBadge.ts";
export type { StatusBadgeConfig, BadgeVariant } from "./StatusBadge.ts";

// Form controls (Slider, Checkbox, Toggle, RadioGroup)
export * from "./input/index.ts";

// Misc widgets (Spinner, Accordion, ContextMenu, Toolbar)
export * from "./misc/index.ts";

// Layout primitives (Sizer-style flex containers + resize contract)
export * from "./layout/index.ts";

// Notifications
export * from "./notifications/index.ts";

// Focus management
export { FocusManager, createFocusRing } from "./foundation/FocusManager.ts";
export type { Focusable } from "./foundation/FocusManager.ts";

// Shape primitives
export {
  fillChamferedRect,
  strokeChamferedRect,
  traceChamferedPath,
  makeChamferedMaskShape,
  chamferedRectPoints,
} from "./foundation/shapes.ts";
