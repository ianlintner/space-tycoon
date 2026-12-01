import type * as Phaser from "phaser";
import type { SceneUiDirector } from "@spacebiz/ui";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TutorialRunner } from "../TutorialRunner.ts";
import type { TutorialCallbacks } from "../TutorialRunner.ts";

const { openCommunicationModalMock, gameStoreMock } = vi.hoisted(() => ({
  openCommunicationModalMock: vi.fn(),
  gameStoreMock: {
    getState: vi.fn(),
    update: vi.fn(),
  },
}));

vi.mock("../../../ui/CommunicationModal.ts", () => ({
  openCommunicationModal: openCommunicationModalMock,
}));

vi.mock("../../../data/GameStore.ts", () => ({ gameStore: gameStoreMock }));

function makeScene(): Phaser.Scene & {
  time: { delayedCall: ReturnType<typeof vi.fn> };
} {
  return {
    time: { delayedCall: vi.fn() },
  } as unknown as Phaser.Scene & {
    time: { delayedCall: ReturnType<typeof vi.fn> };
  };
}

function makeCallbacks(): TutorialCallbacks {
  return {
    navigateTo: vi.fn(),
    skipTutorial: vi.fn(),
    showNamedHighlight: vi.fn(),
    hideHighlight: vi.fn(),
    showActiveRoutes: vi.fn(),
  };
}

describe("TutorialRunner modal timing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    gameStoreMock.getState.mockReturnValue({
      maxTurns: 12,
      aiCompanies: [],
    });
  });

  it("opens the intro dialogue without a scene-clock timer", () => {
    const scene = makeScene();
    const runner = new TutorialRunner(
      scene,
      {} as SceneUiDirector,
      makeCallbacks(),
    );

    runner.start();

    expect(scene.time.delayedCall).not.toHaveBeenCalled();
    expect(openCommunicationModalMock).toHaveBeenCalledWith(
      scene,
      expect.anything(),
      expect.objectContaining({ targetScene: "GameHUDScene" }),
    );
  });

  it("opens the routes dialogue synchronously when the player accepts the intro", () => {
    const scene = makeScene();
    const runner = new TutorialRunner(
      scene,
      {} as SceneUiDirector,
      makeCallbacks(),
    );

    runner.start();
    const intro = openCommunicationModalMock.mock.calls[0]?.[2] as {
      choices: Array<{ label: string; onClick: () => void }>;
    };
    const letsGo = intro.choices.find((choice) => choice.label === "Let's go!");
    expect(letsGo).toBeDefined();
    letsGo!.onClick();

    expect(scene.time.delayedCall).not.toHaveBeenCalled();
    expect(openCommunicationModalMock).toHaveBeenCalledWith(
      scene,
      expect.anything(),
      expect.objectContaining({ targetScene: "RoutesScene" }),
    );
  });
});
