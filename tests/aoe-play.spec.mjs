import { expect, test } from "@playwright/test";

test("a crew builds a DC row, traffic pays, and the age advances", async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto("/?yard=1");
  await page.waitForFunction(() => window.__EMPIRE_SMOKE__?.ready);
  await page.waitForTimeout(400);

  await page.click("#cmd button[data-build=dc]");
  await expect(page.locator("#select-name")).toHaveText(/Crew/);
  await expect(page.locator("#build-hint")).toContainText(/DC dispenser/);
  const pad = await page.evaluate(() => window.__EMPIRE_SMOKE__.padScreen());
  await page.mouse.click(pad.x, pad.y);
  const raising = await page.evaluate(() =>
    window.__EMPIRE_SMOKE__.buildings().some((b) => b.kind === "dc" && b.faction === 1 && b.progress < 1)
  );
  expect(raising).toBe(true);

  await page.evaluate(() => window.__EMPIRE_SMOKE__.fast(24));
  const done = await page.evaluate(() =>
    window.__EMPIRE_SMOKE__.buildings().some((b) => b.kind === "dc" && b.faction === 1 && b.done)
  );
  expect(done).toBe(true);

  await page.evaluate(() => window.__EMPIRE_SMOKE__.fast(18));
  expect(await page.evaluate(() => window.__EMPIRE_SMOKE__.paid())).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__EMPIRE_SMOKE__.floats())).toBeGreaterThan(0);

  const before = await page.evaluate(() => window.__EMPIRE_SMOKE__.resources());
  await page.evaluate(() => window.__EMPIRE_SMOKE__.fast(60));
  const after = await page.evaluate(() => window.__EMPIRE_SMOKE__.resources());
  expect(after.capital).toBeGreaterThan(before.capital);
  expect(after.permits).toBeGreaterThan(before.permits);
  expect(after.copper).toBeGreaterThan(before.copper);
  expect(after.steel).toBeGreaterThan(before.steel);

  const prep = await page.evaluate(() => window.__EMPIRE_SMOKE__.prepFleet());
  expect(prep.dc).toBeGreaterThanOrEqual(4);
  expect(prep.warehouse).toBe(true);
  expect(prep.gate).toBe("");
  await expect(page.locator("#btn-age")).toBeEnabled();
  await page.click("#btn-age");
  await page.evaluate(() => window.__EMPIRE_SMOKE__.fast(62));
  await expect(page.locator("#age-name")).toHaveText("FLEET AGE");
  await expect(page.locator("#age-banner")).toBeVisible();
  await expect(page.locator("#age-banner")).toHaveText("FLEET AGE");
});

test("a second Phoenix lot founds its own yard and survives reload", async ({ page }) => {
  test.setTimeout(90000);
  await page.goto("/?yard=1");
  await page.waitForFunction(() => window.__EMPIRE__?.foundDepot);
  await page.evaluate(() => window.__EMPIRE_SMOKE__.prepFleet());
  await page.click("#btn-age");
  await page.evaluate(() => window.__EMPIRE_SMOKE__.fast(400));
  const blocked = await page.evaluate(() => window.__EMPIRE__.foundDepot("vegas", "Strip"));
  expect(blocked.ok).toBe(false);
  const res = await page.evaluate(() => window.__EMPIRE__.foundDepot("phoenix", "Tempe"));
  expect(res.ok).toBe(true);
  expect(res.id).not.toBe("phoenix");
  const depots = await page.evaluate(() => window.__EMPIRE__.depots("phoenix").map((d) => d.district));
  expect(depots).toEqual(expect.arrayContaining(["Downtown", "Tempe"]));
  await page.evaluate((id) => window.__EMPIRE__.enterYard(id), res.id);
  expect(await page.evaluate(() => window.__EMPIRE__.yardId())).toBe(res.id);
  expect(await page.evaluate(() => document.body.classList.contains("view-yard"))).toBe(true);
  await page.reload();
  await page.waitForFunction(() => window.__EMPIRE__?.depots);
  const again = await page.evaluate(() => window.__EMPIRE__.depots("phoenix").map((d) => d.district));
  expect(again).toContain("Tempe");
});

test("overflow cities sit east of Dallas on the wider board", async ({ page }) => {
  await page.goto("/?yard=1");
  await page.waitForFunction(() => window.__EMPIRE__?.cities);
  const pos = await page.evaluate(() => Object.fromEntries(window.__EMPIRE__.cities().map((c) => [c.id, [c.col, c.row]])));
  expect(pos.phoenix[0]).toBe(53);
  expect(pos.dallas[0]).toBe(117);
  expect(pos.philadelphia[0]).toBeGreaterThan(pos.dallas[0] + 40);
  expect(pos.newyork[0]).toBeGreaterThan(pos.philadelphia[0]);
  expect(pos.boston[0]).toBeGreaterThan(pos.newyork[0]);
  expect(pos.chicago[0]).toBeGreaterThan(pos.dallas[0]);
  expect(pos.miami[0]).toBeGreaterThan(pos.houston[0]);
  expect(pos.boston[0]).toBeLessThan(228);
});

test("the goal Found button opens the named city from the yard", async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto("/?yard=1");
  await page.waitForFunction(() => window.__EMPIRE_SMOKE__?.ready);
  await page.evaluate(() => window.__EMPIRE_SMOKE__.prepFleet());
  await page.click("#btn-age");
  await page.evaluate(() => window.__EMPIRE_SMOKE__.fast(62));
  const city = await page.evaluate(() => {
    const E = window.__EMPIRE__, S = window.__EMPIRE_SMOKE__;
    for (const k of ["substation", "lounge"]) {
      const pad = E.suggestPad(k);
      if (pad) S.place(k, pad.col, pad.row);
    }
    S.fast(40);
    E.grant({ capital: 250000, permits: 40, copper: 40, steel: 40 });
    return E.goal().city;
  });
  expect(city).toBeTruthy();
  const act = page.locator("#hint-act");
  await expect(act).toBeVisible();
  await expect(act).toHaveText(new RegExp(`Found `, "i"));
  const label = await act.innerText();
  await act.click();
  await page.waitForTimeout(400);
  const yard = await page.evaluate(() => window.__EMPIRE__.yardId());
  expect(yard).toBe(city);
  expect(label.toLowerCase()).toContain((await page.evaluate((id) => window.__EMPIRE__.cities().find((c) => c.id === id)?.name, city)).toLowerCase());
  expect(await page.evaluate(() => document.body.classList.contains("view-yard"))).toBe(true);
});
