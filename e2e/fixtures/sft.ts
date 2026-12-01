import { test as base, type Page } from "@playwright/test";
import { SftDriver } from "./SftDriver.ts";

export const test = base.extend<{ sft: SftDriver }>({
  sft: async (
    { page }: { page: Page },
    use: (d: SftDriver) => Promise<void>,
  ) => {
    const rate = Number(process.env.SFT_CPU_THROTTLE ?? 0);
    if (rate > 0) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate });
    }
    await page.goto("/?debug=1");
    const driver = new SftDriver(page);
    await driver.ready();
    await use(driver);
  },
});

export { expect } from "@playwright/test";
