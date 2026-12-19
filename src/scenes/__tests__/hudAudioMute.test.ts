import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  loadAudioSettings,
  saveAudioSettings,
  type AudioSettings,
} from "../../audio/AudioSettings.ts";

const store = new Map<string, string>();

vi.stubGlobal("localStorage", {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
  clear: () => store.clear(),
  key: (index: number) => Array.from(store.keys())[index] ?? null,
  get length() {
    return store.size;
  },
});

/** Mirrors the SettingsPanel "Toggle Mute" button's zero/non-zero contract. */
function toggleMute(settings: AudioSettings): AudioSettings {
  const muted = settings.musicVolume === 0 && settings.sfxVolume === 0;
  return {
    ...settings,
    musicVolume: muted ? 0.7 : 0,
    sfxVolume: muted ? 0.8 : 0,
  };
}

describe("audio mute state and persistence", () => {
  beforeEach(() => store.clear());

  it("toggles to muted and back to audible volumes", () => {
    const initial = loadAudioSettings();
    const muted = toggleMute(initial);
    expect(muted.musicVolume).toBe(0);
    expect(muted.sfxVolume).toBe(0);
    const restored = toggleMute(muted);
    expect(restored.musicVolume).toBeGreaterThan(0);
    expect(restored.sfxVolume).toBeGreaterThan(0);
  });

  it("survives a save/load round trip while muted", () => {
    const muted = toggleMute(loadAudioSettings());
    saveAudioSettings(muted);
    const loaded = loadAudioSettings();
    expect(loaded.musicVolume).toBe(0);
    expect(loaded.sfxVolume).toBe(0);
    expect(loaded.musicStyle).toBe(muted.musicStyle);
  });

  it("toggles back after reload", () => {
    saveAudioSettings(toggleMute(loadAudioSettings()));
    const unmuted = toggleMute(loadAudioSettings());
    expect(unmuted.musicVolume).toBeGreaterThan(0);
    expect(unmuted.sfxVolume).toBeGreaterThan(0);
  });
});
