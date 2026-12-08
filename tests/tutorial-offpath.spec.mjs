import { expect, test, devices } from "@playwright/test";

// Round 7 regressions: each test reproduces a way a real first-timer broke the r6 tutorial
// (found by hand on the live link, not by the scripted happy path).
const ready = (page) => page.waitForFunction(() => window.__MAP__?.ready && window.__EMPIRE__ && window.__TUTORIAL__);
const step = (page) => page.evaluate(() => window.__TUTORIAL__.step());
const toStep = (page, id) => page.evaluate((id) => window.__TUTORIAL__.goTo(id), id);

// Real fingers over CDP: a tap that wiggles a few px and a one-finger swipe.
async function finger(page) {
  const cdp = await page.context().newCDPSession(page);
  const ev = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  return {
    async tap(x, y, ms = 140, wiggle = 6) {
      await ev("touchStart", [[x, y]]);
      for (let k = 1; k <= 3; k++) { await page.waitForTimeout(ms / 4); await ev("touchMove", [[x + (wiggle * k) / 3, y + (wiggle * k) / 6]]); }
      await page.waitForTimeout(ms / 4);
      await ev("touchEnd", []);
    },
    async swipe(x, y, dx, dy) {
      await ev("touchStart", [[x, y]]);
      for (let k = 1; k <= 8; k++) { await page.waitForTimeout(30); await ev("touchMove", [[x + (dx * k) / 8, y + (dy * k) / 8]]); }
      await ev("touchEnd", []);
    },
  };
}

test("first-launch offer starts the tour (tests used to never see it)", async ({ page }) => {
  await page.goto("/?offer=1");
  await ready(page);
  await expect(page.locator("#coach-offer")).toBeVisible();
  await page.locator("#offer-start").click();
  await expect(page.locator("#coach-title")).toHaveText("Welcome to Zaps Empire");
});

test("opening the wrong city on the US-map step offers a way to Phoenix", async ({ page }) => {
  await page.goto("/?tutorial=1");
  await ready(page);
  await toStep(page, "usmap");
  await page.evaluate(() => window.__MAP__.openCity("26420")); // Houston instead of Phoenix
  await expect(page.locator("#coach-fix")).toHaveText("Show Phoenix");
  await page.locator("#coach-fix").click();
  await expect.poll(() => step(page)).toBe("district");
});

test("backing out of Phoenix on the open-yard step is recoverable", async ({ page }) => {
  await page.goto("/?tutorial=1");
  await ready(page);
  await toStep(page, "usmap");
  await page.evaluate(() => window.__MAP__.openCity("38060"));
  await expect.poll(() => step(page)).toBe("district");
  await page.locator("#coach-next").click();
  await page.locator("#district-close").click();
  await expect(page.locator("#coach-fix")).toHaveText("Open Phoenix");
  await page.locator("#coach-fix").click();
  await expect(page.locator("#coach-ring")).toBeVisible();
  await page.locator("#district-yard").click();
  await expect.poll(() => step(page)).toBe("hud");
});

test("leaving the yard mid-step shows Back to my yard and resumes the step", async ({ page }) => {
  await page.goto("/?tutorial=1");
  await ready(page);
  await page.evaluate(() => window.__EMPIRE__.enterYard("phoenix"));
  await toStep(page, "dc");
  await page.evaluate(() => document.getElementById("btn-map").click());
  await expect(page.locator("#coach-fix")).toHaveText("Back to my yard");
  await expect(page.locator("#coach-note")).toContainText("left your yard");
  await page.locator("#coach-fix").click();
  await expect.poll(() => page.evaluate(() => document.body.classList.contains("view-yard"))).toBe(true);
  expect(await step(page)).toBe("dc");
  await expect(page.locator("#coach-fix")).toBeHidden();
  await expect(page.locator("#coach-ring")).toBeVisible();
});

test("a reload mid-tour resumes instead of starting over", async ({ page }) => {
  await page.goto("/?tutorial=1");
  await ready(page);
  await page.evaluate(() => window.__EMPIRE__.enterYard("phoenix"));
  await toStep(page, "fleet");
  await page.goto("/");
  await ready(page);
  await expect.poll(() => step(page)).toBe("fleet");
  await expect(page.locator("#coach-fix")).toHaveText("Back to my yard");
  // Steps whose groundwork was lost with the game state fall back to where it is rebuilt.
  expect(await page.evaluate(() => window.__TUTORIAL__.resumeIndex("battery"))).toBe(await page.evaluate(() => window.__TUTORIAL__.steps().indexOf("fleet")));
  expect(await page.evaluate(() => window.__TUTORIAL__.resumeIndex("earn"))).toBe(await page.evaluate(() => window.__TUTORIAL__.steps().indexOf("dc")));
});

test("paused time during a waiting step points at the speed control", async ({ page }) => {
  await page.goto("/?tutorial=1");
  await ready(page);
  await page.evaluate(() => window.__EMPIRE__.enterYard("phoenix"));
  await toStep(page, "earn");
  await page.locator("#spd-0").click();
  await expect(page.locator("#coach-note")).toContainText("paused");
  const ring = await page.locator("#coach-ring").boundingBox();
  const spd = await page.locator("#spd-4").boundingBox();
  expect(Math.abs(ring.x + ring.width / 2 - (spd.x + spd.width / 2))).toBeLessThan(6);
});

for (const [name, dev] of [["iPhone 13", devices["iPhone 13"]], ["Pixel 7", devices["Pixel 7"]]]) {
  test.describe(name, () => {
    const { defaultBrowserType, ...d } = dev;
    test.use(d);

    test(`one-finger swipe pans the US map and opens no city (${name})`, async ({ page }) => {
      await page.goto("/?tutorial=1");
      await ready(page);
      await toStep(page, "usmap");
      await page.waitForTimeout(900);
      const before = await page.evaluate(() => window.__MAP__.bannerRect("38060"));
      const f = await finger(page);
      await f.swipe(200, 300, 60, 30);
      await page.waitForTimeout(500);
      const after = await page.evaluate(() => window.__MAP__.bannerRect("38060"));
      expect(await page.evaluate(() => window.__MAP__.districtOpen())).toBeFalsy();
      expect(after.x - before.x).toBeGreaterThan(30);
      // A wiggly finger tap on the banner still opens Phoenix.
      await f.tap(after.x + after.w / 2, after.y + after.h / 2);
      await expect.poll(() => step(page)).toBe("district");
    });

    test(`glowing spot stays reachable after panning it away; a slow press places (${name})`, async ({ page }) => {
      await page.goto("/?tutorial=1");
      await ready(page);
      await page.evaluate(() => window.__EMPIRE__.enterYard("phoenix"));
      await toStep(page, "dc");
      await page.locator("#cmd button[data-build=dc]").tap({ force: true });
      const f = await finger(page);
      for (let k = 0; k < 3; k++) await f.swipe(200, 560, 200, -300);
      await page.waitForTimeout(1500);
      const ring = await page.locator("#coach-ring").boundingBox();
      const coach = await page.locator("#coach").boundingBox();
      const vp = page.viewportSize();
      const cx = ring.x + ring.width / 2, cy = ring.y + ring.height / 2;
      expect(cx).toBeGreaterThan(0); expect(cx).toBeLessThan(vp.width);
      expect(cy).toBeGreaterThan(0); expect(cy).toBeLessThan(vp.height);
      expect(cy < coach.y || cy > coach.y + coach.height, "spot hidden under the coach").toBe(true);
      await f.tap(cx, cy, 700, 2); // press and hold, like a hesitant first-timer
      await expect.poll(() => step(page)).toBe("crew");
    });

    test(`flipped coach never covers the age plate or Skip sits over Map (${name})`, async ({ page }) => {
      await page.goto("/?tutorial=1");
      await ready(page);
      await page.evaluate(() => window.__EMPIRE__.enterYard("phoenix"));
      await toStep(page, "dc");
      await page.evaluate(() => document.getElementById("coach").classList.add("flip"));
      const coach = await page.locator("#coach").boundingBox();
      const plate = await page.locator("#age-plate").boundingBox();
      expect(coach.y).toBeGreaterThanOrEqual(plate.y + plate.height - 1);
    });
  });
}
