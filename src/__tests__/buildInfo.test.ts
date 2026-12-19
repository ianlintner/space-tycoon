import { describe, expect, it } from "vitest";
import { resolveBuildInfo, normalizeGitHubRemote } from "../buildInfo.ts";

describe("resolveBuildInfo", () => {
  it("prefers the game's git HEAD over a hub workflow's GITHUB_SHA", () => {
    const info = resolveBuildInfo({
      env: {
        GITHUB_SHA: "fe2f90eaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        GITHUB_REPOSITORY: "ianlintner/cat-herding-games",
      },
      readGitValue: (cmd) => {
        if (cmd === "git rev-parse HEAD")
          return "40230afaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n";
        if (cmd === "git config --get remote.github.url")
          return "git@github.com:ianlintner/space-tycoon.git\n";
        return undefined;
      },
    });
    expect(info.commitSha).toBe("40230afaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    expect(info.shortCommit).toBe("40230af");
    // The hub repo's SHA/repo must not leak into the commit link.
    expect(info.githubUrl).toBe(
      "https://github.com/ianlintner/space-tycoon/commit/40230afaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    );
  });

  it("honors an explicit VITE_GAME_COMMIT_SHA override", () => {
    const info = resolveBuildInfo({
      env: { VITE_GAME_COMMIT_SHA: "1234567" },
      readGitValue: () => "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    });
    expect(info.commitSha).toBe("1234567");
  });

  it("falls back to GITHUB_SHA then unknown when git is unavailable", () => {
    expect(
      resolveBuildInfo({ env: { GITHUB_SHA: "deadbeef" } }).commitSha,
    ).toBe("deadbeef");
    expect(resolveBuildInfo({ env: {} }).commitSha).toBe("unknown");
  });

  it("uses GITHUB_REPOSITORY when it matches the game's remote", () => {
    const info = resolveBuildInfo({
      env: {
        GITHUB_REPOSITORY: "ianlintner/space-tycoon",
        GITHUB_SERVER_URL: "https://github.com",
      },
      readGitValue: (cmd) =>
        cmd === "git rev-parse HEAD"
          ? "abc1234"
          : "https://github.com/ianlintner/space-tycoon.git",
    });
    expect(info.githubUrl).toBe(
      "https://github.com/ianlintner/space-tycoon/commit/abc1234",
    );
    expect(normalizeGitHubRemote(undefined)).toBeUndefined();
  });
});
