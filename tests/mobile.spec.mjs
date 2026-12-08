import { expect, test, devices } from "@playwright/test";

// Phone smoke: layout fits, touch taps build, drag pans, pinch zooms, long-press / Cancel back out.
const phones = [
  ["iPhone 13", devices["iPhone 13"]],
  ["Pixel 7", devices["Pixel 7"]],
];

async function pinch(page, cx, cy, from, to) {
  const cdp = await page.context().newCDPSession(page);
  const pts = (d) => [{ x: cx - d, y: cy, id: 1 }, { x: cx + d, y: cy, id: 2 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pts(from) });
  for (let i = 1; i <= 8; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pts(from + ((to - from) * i) / 8) });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

async function drag(page, x0, y0, x1, y1) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x0, y: y0, id: 1 }] });
  for (let i = 1; i <= 8; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x0 + ((x1 - x0) * i) / 8, y: y0 + ((y1 - y0) * i) / 8, id: 1 }] });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

async function longPress(page, x, y) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] });
  await page.waitForTimeout(700);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

async function smallTargets(page, sel) {
  return page.$$eval(sel, (els) => els
    .filter((el) => el.offsetParent !== null && getComputedStyle(el).visibility !== "hidden")
    .map((el) => ({ id: el.id || el.textContent.trim().slice(0, 18), r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 0 && (r.width < 44 || r.height < 44))
    .map(({ id, r }) => `${id} ${Math.round(r.width)}x${Math.round(r.height)}`));
}

for (const [name, device] of phones) {
  const { defaultBrowserType, ...use } = device;
  test.describe(name, () => {
    test.use(use);

    test(`${name}: map, district and yard work by touch`, async ({ page }) => {
      test.setTimeout(60000);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));

      await page.goto("/");
      await page.waitForFunction(() => window.__MAP__?.ready && window.__EMPIRE_SMOKE__?.ready);
      const meta = await page.getAttribute('meta[name="viewport"]', "content");
      expect(meta).toContain("width=device-width");
      const fit = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
      expect(fit[0]).toBeLessThanOrEqual(fit[1]);

      // Country map: pinch zooms in.
      const vw = page.viewportSize();
      const s0 = await page.evaluate(() => window.__MAP__.scale());
      await pinch(page, vw.width / 2, vw.height / 2, 40, 120);
      expect(await page.evaluate(() => window.__MAP__.scale())).toBeGreaterThan(s0 * 1.3);

      // District map: card is a bottom sheet, pinch zooms the map.
      await page.evaluate(() => window.__MAP__.openCity("38060"));
      await expect(page.locator("#district-canvas")).toBeVisible();
      const card = await page.locator("#district-card").boundingBox();
      expect(card.width).toBeGreaterThan(vw.width - 4);
      const dbox = await page.locator("#district-canvas").boundingBox();
      await pinch(page, dbox.x + dbox.width / 2, dbox.y + dbox.height / 2, 30, 90);
      expect((await page.evaluate(() => window.__MAP__.districtView())).z).toBeGreaterThan(1.5);
      expect(await smallTargets(page, "#district-card button")).toEqual([]);

      // Yard.
      await page.goto("/?yard=1");
      await page.waitForFunction(() => window.__EMPIRE_SMOKE__?.ready);
      await page.waitForTimeout(400);
      expect(await smallTargets(page, "#m-dock button, #cmd button, .clock-block button, #btn-age, #btn-map, #btn-idle")).toEqual([]);
      await expect(page.locator("#m-dock")).toBeVisible();
      await expect(page.locator("#minimap")).toBeHidden();

      // Tap DC dispenser, then tap a pad: a crew starts raising it.
      await page.locator("#cmd button[data-build=dc]").tap();
      expect(await page.evaluate(() => window.__EMPIRE_SMOKE__.buildMode())).toBe("dc");
      await expect(page.locator("#m-cancel")).toBeVisible();
      await expect(page.locator("#build-hint")).toContainText(/Tap/);
      const pad = await page.evaluate(() => window.__EMPIRE_SMOKE__.tile(1, -2));
      await page.touchscreen.tap(pad.x, pad.y);
      const raising = await page.evaluate(() =>
        window.__EMPIRE_SMOKE__.buildings().filter((b) => b.kind === "dc" && b.faction === 1 && !b.done).length);
      expect(raising).toBe(1);

      // Cancel button disarms. A long press no longer silently disarms the kit (r7: first-timers press and
      // hold the glowing spot); it acts like a tap on release, so on a taken pad the kit stays armed.
      await page.locator("#cmd button[data-build=dc]").tap();
      await page.locator("#m-cancel").tap();
      expect(await page.evaluate(() => window.__EMPIRE_SMOKE__.buildMode())).toBeNull();
      await page.locator("#cmd button[data-build=dc]").tap();
      await longPress(page, pad.x, pad.y);
      expect(await page.evaluate(() => window.__EMPIRE_SMOKE__.buildMode())).toBe("dc");
      await page.locator("#m-cancel").tap();
      expect(await page.evaluate(() => window.__EMPIRE_SMOKE__.buildMode())).toBeNull();

      // One finger pans, two fingers zoom.
      const c0 = await page.evaluate(() => window.__EMPIRE_SMOKE__.camera());
      await drag(page, vw.width / 2, vw.height / 2, vw.width / 2 - 80, vw.height / 2 - 40);
      const c1 = await page.evaluate(() => window.__EMPIRE_SMOKE__.camera());
      expect(Math.abs(c1.x - c0.x) + Math.abs(c1.y - c0.y)).toBeGreaterThan(30);
      await pinch(page, vw.width / 2, vw.height / 2, 40, 100);
      expect((await page.evaluate(() => window.__EMPIRE_SMOKE__.camera())).zoom).toBeGreaterThan(c1.zoom * 1.3);

      // Info sheet shows the selection; build sheet comes back.
      await page.locator("#m-info").tap();
      await expect(page.locator("#select-panel")).toBeVisible();
      await page.locator("#m-build").tap();
      await expect(page.locator("#cmd")).toBeVisible();

      expect(errors).toEqual([]);
    });
  });
}

for (const [name, dev] of phones) {
  test.describe(`${name} round 6`, () => {
    const { defaultBrowserType, ...d } = dev;
    test.use(d);
    test(`${name}: district map fills the screen, US banner is a 44px target`, async ({ page }) => {
      await page.goto("/?tutorial=0");
      await page.waitForFunction(() => window.__MAP__?.ready);
      // US map: the banner tap area is at least 44x44 CSS px
      await page.evaluate(() => { window.__MAP__.focusCity("38060"); window.__MAP__.selectCity("38060"); });
      await page.waitForTimeout(900);
      const r = await page.evaluate(() => window.__MAP__.bannerRect("38060"));
      expect(r.w).toBeGreaterThanOrEqual(44);
      expect(r.h).toBeGreaterThanOrEqual(44);
      // District maps: the baked frame covers the whole canvas, no empty bands, no clipped page
      for (const id of ["26420", "31080", "35620", "38060"]) {
        await page.evaluate((i) => window.__MAP__.openCity(i), id);
        await page.waitForFunction(() => window.__MAP__.districtReady(), null, { timeout: 15000 });
        await page.waitForTimeout(500);
        expect(await page.evaluate(() => window.__MAP__.districtCovers()), `district ${id} covers canvas`).toBe(true);
        await page.evaluate(() => document.getElementById("district-close").click());
        await page.waitForTimeout(250);
      }
      const sw = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
      expect(sw[0]).toBeLessThanOrEqual(sw[1] + 1);
    });
  });
}
