import * as Phaser from "phaser";
import {
  getBoundsOwnerSize,
  isBoundsOwner,
  isTextOverflowAllowed,
  type BoundsOwnerSize,
} from "@spacebiz/ui";
import {
  classifyOverflow,
  nearestBoundsOwner,
  type LayoutRect,
  type TextOverflow,
} from "./layoutBounds.ts";

/**
 * Walks the active scenes' display lists and reports every visible Phaser
 * Text object that escapes the camera viewport or its nearest panel bounds
 * owner. Called by `__sft.layout.textOverflows()`.
 *
 * Bounds-owner rule: a `Panel`/`GlassPanel` marks itself with its declared
 * width/height (see `BoundsOwner.ts`). For a text inside a panel container we
 * use the nearest marked ancestor; for legacy scene-level labels we fall
 * back to the smallest panel whose rect contains the text centre. Text may
 * opt out only explicitly via `allowTextOverflow()` (masked/scrolling lists).
 */

function ownerRect(
  container: Phaser.GameObjects.Container,
  size: BoundsOwnerSize,
): LayoutRect {
  const matrix = container.getBoundsTransformMatrix();
  const topLeft = matrix.transformPoint(0, 0);
  const bottomRight = matrix.transformPoint(size.width, size.height);
  return {
    x: Math.min(topLeft.x, bottomRight.x),
    y: Math.min(topLeft.y, bottomRight.y),
    width: Math.abs(bottomRight.x - topLeft.x),
    height: Math.abs(bottomRight.y - topLeft.y),
  };
}

function nearestAncestorOwner(
  text: Phaser.GameObjects.Text,
): LayoutRect | null {
  let parent = text.parentContainer;
  while (parent) {
    if (isBoundsOwner(parent)) {
      const size = getBoundsOwnerSize(parent);
      if (size) return ownerRect(parent, size);
    }
    parent = parent.parentContainer;
  }
  return null;
}

function isVisibleInTree(obj: Phaser.GameObjects.GameObject): boolean {
  let current: Phaser.GameObjects.GameObject | null = obj;
  while (current) {
    const visual = current as Phaser.GameObjects.GameObject & {
      visible?: boolean;
      active?: boolean;
    };
    if (visual.visible === false || visual.active === false) return false;
    current = current.parentContainer ?? null;
  }
  return true;
}

interface SceneTexts {
  texts: Phaser.GameObjects.Text[];
  ownerRects: LayoutRect[];
}

function collectScene(scene: Phaser.Scene): SceneTexts {
  const texts: Phaser.GameObjects.Text[] = [];
  const ownerRects: LayoutRect[] = [];

  const visit = (obj: Phaser.GameObjects.GameObject): void => {
    if (isTextOverflowAllowed(obj)) return;
    if (obj instanceof Phaser.GameObjects.Container) {
      if (isBoundsOwner(obj)) {
        const size = getBoundsOwnerSize(obj);
        if (size) ownerRects.push(ownerRect(obj, size));
      }
      for (const child of obj.list) visit(child);
      return;
    }
    if (
      obj instanceof Phaser.GameObjects.Text &&
      obj.text.length > 0 &&
      isVisibleInTree(obj)
    ) {
      texts.push(obj);
    }
  };

  for (const obj of scene.children.list) visit(obj);
  return { texts, ownerRects };
}

export function queryTextOverflows(game: Phaser.Game): TextOverflow[] {
  const findings: TextOverflow[] = [];
  const viewport: LayoutRect = {
    x: 0,
    y: 0,
    width: game.scale.gameSize.width,
    height: game.scale.gameSize.height,
  };

  for (const scene of game.scene.getScenes(true)) {
    const { texts, ownerRects } = collectScene(scene);
    for (const text of texts) {
      const raw = text.getBounds();
      const bounds: LayoutRect = {
        x: raw.x,
        y: raw.y,
        width: raw.width,
        height: raw.height,
      };
      const owner =
        nearestAncestorOwner(text) ?? nearestBoundsOwner(bounds, ownerRects);
      const finding = classifyOverflow(
        {
          scene: scene.scene.key,
          text: text.text.slice(0, 40),
          bounds,
        },
        viewport,
        owner,
      );
      if (finding) findings.push(finding);
    }
  }
  return findings;
}
