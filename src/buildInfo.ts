/**
 * Build provenance for the in-app build chip. Hub deploy workflows set
 * GITHUB_SHA to the hub repository's commit, not this game's commit — so the
 * game's own git HEAD must take precedence. VITE_GAME_COMMIT_SHA is an
 * explicit override for build systems that know the game's source revision.
 */
export interface BuildInfoOptions {
  env: Record<string, string | undefined>;
  readGitValue?: (command: string) => string | undefined;
}

export function normalizeGitHubRemote(
  remote: string | undefined,
): string | undefined {
  if (!remote) return undefined;

  const sshMatch = /^git@github\.com:(.+?)(?:\.git)?$/.exec(remote);
  if (sshMatch) return `https://github.com/${sshMatch[1]}`;

  if (remote.startsWith("https://github.com/")) {
    return remote.replace(/\.git$/, "");
  }

  return undefined;
}

export function resolveBuildInfo({
  env,
  readGitValue = () => undefined,
}: BuildInfoOptions): {
  buildNumber: string;
  commitSha: string;
  shortCommit: string;
  githubUrl: string;
} {
  const fromEnv = env.VITE_GAME_COMMIT_SHA?.trim() || undefined;
  const fromGit = readGitValue("git rev-parse HEAD")?.trim() || undefined;
  const fromHub = env.GITHUB_SHA?.trim() || undefined;
  const commitSha = fromEnv ?? fromGit ?? fromHub ?? "unknown";
  const shortCommit =
    commitSha === "unknown" ? "unknown" : commitSha.slice(0, 7);
  const buildNumber = env.GITHUB_RUN_NUMBER ?? env.BUILD_NUMBER ?? "local";

  // GITHUB_REPOSITORY is the hub repo in hub deploys, so it must not supply
  // this game's commit link. Prefer a local GitHub remote that matches it;
  // otherwise use any GitHub remote of this repo; only fall back to the env
  // repository when no local git remote is available.
  const repository = env.GITHUB_REPOSITORY;
  const remotes = ["origin", "github"]
    .map((name) =>
      normalizeGitHubRemote(
        readGitValue(`git config --get remote.${name}.url`)?.trim(),
      ),
    )
    .filter((value): value is string => Boolean(value));
  const matchingRemote = repository
    ? remotes.find(
        (remote) =>
          remote.replace(/^https:\/\/github\.com\//, "").toLowerCase() ===
          repository.toLowerCase(),
      )
    : undefined;
  const githubBaseUrl =
    matchingRemote ??
    remotes[0] ??
    (repository
      ? `${env.GITHUB_SERVER_URL ?? "https://github.com"}/${repository}`
      : undefined);
  const githubUrl =
    githubBaseUrl && commitSha !== "unknown"
      ? `${githubBaseUrl}/commit/${commitSha}`
      : (githubBaseUrl ?? "");

  return { buildNumber, commitSha, shortCommit, githubUrl };
}
