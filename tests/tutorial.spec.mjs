import { expect, test, devices } from "@playwright/test";

// First-timer tutorial: play every step the way a player would (tap/click the highlighted target or the
// coach's button), on desktop and on phones. Game time is fast-forwarded only while a step waits on the sim.
const WAITS = new Set(["crew", "earn", "fleet", "aging"]);

async function playTutorial(page, touch) {
  const seen = [];
  for (let guard = 0; guard < 160; guard++) {
    const step = await page.evaluate(() => window.__TUTORIAL__.step());
    if (!step) break;
    if (seen[seen.length - 1] !== step) seen.push(step);
    const next = page.locator("#coach-next");
    if (await next.isVisible()) {
      await (touch ? next.tap() : next.click());
    } else {
      if (WAITS.has(step)) await page.evaluate(() => window.__EMPIRE_SMOKE__.fast(15));
      const ring = page.locator("#coach-ring");
      if (await ring.isVisible()) {
        const b = await ring.boundingBox();
        const x = b.x + b.width / 2, y = b.y + b.height / 2;
        if (touch) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
      }
    }
    await page.waitForTimeout(450);
  }
  return seen;
}

// "age" can finish within one poll when the age plate is clicked on the previous step, and "earn" when the
// crew step's fast-forward already produced the first payment, so either may not be sampled.
const covered = (seen) => STEPS.filter((s) => s !== "age" && s !== "earn").every((s) => seen.includes(s)) && seen[seen.length - 1] === "end";
const STEPS = ["goal", "usmap", "district", "openyard", "hud", "dc", "crew", "earn", "profit", "fleet", "age", "aging", "cabinet", "battery", "advisor", "end"];

test("tutorial completes on desktop with clicks", async ({ page }) => {
  test.setTimeout(150000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.waitForFunction(() => window.__MAP__?.ready && window.__EMPIRE__ && window.__TUTORIAL__);
  await page.locator("#btn-tutorial").click();
  await expect(page.locator("#coach")).toBeVisible();
  await expect(page.locator(".coach-hint")).toHaveCount(1);
  const seen = await playTutorial(page, false);
  expect(covered(seen), seen.join(",")).toBe(true);
  await expect(page.locator("#coach")).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem("zaps-tutorial-v1"))).toBe("done");
  expect(await page.evaluate(() => window.__EMPIRE__.resources().ageIndex)).toBeGreaterThanOrEqual(1);
  expect(errors).toEqual([]);
});

test("tutorial can be skipped and replayed", async ({ page }) => {
  await page.goto("/?tutorial=1");
  await page.waitForFunction(() => window.__TUTORIAL__?.step() === "goal");
  // One stray tap only arms Skip; the second tap ends the tour.
  await page.locator("#coach-skip").click();
  await expect(page.locator("#coach")).toBeVisible();
  await expect(page.locator("#coach-skip")).toHaveText(/again to skip/);
  await page.locator("#coach-skip").click();
  await expect(page.locator("#coach")).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem("zaps-tutorial-v1"))).toBe("skipped");
  await page.locator("#btn-tutorial").click();
  await expect(page.locator("#coach-title")).toHaveText("Welcome to Zaps Empire");
});

for (const [name, dev] of [["iPhone 13", devices["iPhone 13"]], ["Pixel 7", devices["Pixel 7"]]]) {
  test.describe(name, () => {
    const { defaultBrowserType, ...d } = dev;
    test.use(d);
    test(`tutorial completes with taps on ${name}`, async ({ page }) => {
      test.setTimeout(150000);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto("/?tutorial=1");
      await page.waitForFunction(() => window.__TUTORIAL__?.step() === "goal");
      // Coach buttons are thumb-sized and the panel stays inside the screen.
      for (const id of ["#coach-next", "#coach-skip"]) {
        const b = await page.locator(id).boundingBox();
        expect(b.height).toBeGreaterThanOrEqual(44);
      }
      const box = await page.locator("#coach").boundingBox();
      const vp = page.viewportSize();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(vp.width + 1);
      const seen = await playTutorial(page, true);
      expect(covered(seen), seen.join(",")).toBe(true);
      expect(await page.evaluate(() => localStorage.getItem("zaps-tutorial-v1"))).toBe("done");
      expect(errors).toEqual([]);
    });
  });
}
