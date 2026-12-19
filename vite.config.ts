import { defineConfig } from "vite";
import path from "path";
import { execSync } from "node:child_process";

function readGitValue(command: string): string | undefined {
  try {
    return execSync(command, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return undefined;
  }
}

import { resolveBuildInfo } from "./src/buildInfo.ts";

const { buildNumber, commitSha, shortCommit, githubUrl } = resolveBuildInfo({
  env: process.env,
  readGitValue,
});

export default defineConfig({
  // Configurable via VITE_BASE_PATH (or `vite build --base=...`). The game is
  // hosted at https://games.cat-herding.net/space-tycoon/ so CI builds with
  // "/space-tycoon/"; default "/" keeps local dev unchanged.
  base: process.env.VITE_BASE_PATH ?? "/",
  resolve: {
    alias: {
      "@spacebiz/ui": path.resolve(
        __dirname,
        "packages/spacebiz-ui/src/index.ts",
      ),
      "@rogue-universe/shared": path.resolve(
        __dirname,
        "packages/rogue-universe-shared/src/index.ts",
      ),
    },
  },
  define: {
    __SFT_BUILD_INFO__: JSON.stringify({
      buildNumber,
      commitSha,
      shortCommit,
      githubUrl: githubUrl || "",
    }),
  },
  build: {
    target: "esnext",
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, "index.html"),
        styleguide: path.resolve(__dirname, "styleguide/index.html"),
      },
    },
  },
  test: {
    globals: true,
    // jsdom enables real Phaser GameObjects under Vitest. The headless harness
    // (packages/spacebiz-ui/src/__tests__/_harness) installs a canvas polyfill
    // via setupFiles so Phaser's text/texture pipeline can boot. Pure-logic
    // tests don't depend on `node` env specifically and run unchanged.
    environment: "jsdom",
    setupFiles: ["packages/spacebiz-ui/src/__tests__/_harness/setup.ts"],
    exclude: [
      "node_modules",
      "dist",
      "e2e",
      "e2e-subpath",
      "playwright-report",
      "test-results",
      ".claude/worktrees/**",
    ],
  },
});
