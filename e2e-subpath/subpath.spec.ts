import { test, expect } from "@playwright/test";

// Subpath smoke: the production build is served under /space-tycoon/ (the
// Cat Herding Games hub path). Any root-absolute fetch (e.g. /assets/...,
// /portraits/...) would escape the prefix and 404 here, failing CI.
const PREFIX = "/space-tycoon/";

test("production build hides dev chrome by default", async ({ page }) => {
  await page.goto(PREFIX);
  await expect(page.locator("canvas")).toBeVisible({ timeout: 30_000 });

  await expect(page.locator('[data-section-link="portrait-qa"]')).toHaveCount(
    0,
  );
  await expect(page.locator('a[href="#portrait-qa"]')).toHaveCount(0);
  await expect(page.locator("#portrait-qa")).toHaveCount(0);
  await expect(page.locator(".build-chip")).toHaveCount(0);

  // The small footer build link stays in production: it is informative, not QA.
  await expect(page.locator(".footer-build-link")).toHaveCount(1);
  await expect(page.getByText(/Twenty quarters/i)).toHaveCount(0);
});

test("?debug=1 restores dev chrome in a production build", async ({ page }) => {
  await page.goto(`${PREFIX}?debug=1`);
  await expect(page.locator("canvas")).toBeVisible({ timeout: 30_000 });

  await expect(page.locator('[data-section-link="portrait-qa"]')).toBeVisible();
  await expect(page.locator('a[href="#portrait-qa"]')).toHaveCount(2);
  await expect(page.locator("#portrait-qa")).toBeAttached();
  await expect(page.locator(".build-chip")).toBeVisible();
  await expect(page.evaluate(() => "__sft" in window)).resolves.toBe(true);
});

test("game boots under the /space-tycoon/ subpath with no escaped requests", async ({
  page,
}) => {
  const escaped: string[] = [];
  const failed: string[] = [];
  const pageErrors: string[] = [];

  page.on("request", (req) => {
    const url = new URL(req.url());
    if (url.hostname === "localhost" && !url.pathname.startsWith(PREFIX)) {
      escaped.push(url.pathname);
    }
  });
  page.on("response", (res) => {
    const url = new URL(res.url());
    if (url.hostname === "localhost" && res.status() >= 400) {
      failed.push(`${res.status()} ${url.pathname}`);
    }
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.goto(PREFIX);
  await expect(page.locator("canvas")).toBeVisible({ timeout: 30_000 });
  // Give boot-time asset loading (portraits, video backdrop) time to fire.
  await page.waitForTimeout(5_000);

  expect(escaped, "requests outside the base path").toEqual([]);
  expect(failed, "same-origin requests that failed").toEqual([]);
  expect(pageErrors).toEqual([]);
});
