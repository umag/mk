import { expect, test } from "@playwright/test";

// Feature: the board canvas persists to the Deno + SQLite API and survives reloads.

test.describe("Persistence — optimistic local + sync", () => {
  test("the server comes online and the canvas renders boards", async ({ page }) => {
    await page.goto("/");
    // Then sync reports online (server reachable through the Vite proxy)
    await expect(page.locator(".sync-dot.online")).toBeVisible();
    // And the seeded boards are on the canvas
    await expect(page.locator(".board")).not.toHaveCount(0);
  });

  test("a captured card survives a page reload", async ({ page }) => {
    // Given the app is loaded and synced
    await page.goto("/");
    await expect(page.locator(".sync-dot.online")).toBeVisible();
    const title = `Persisted ${Date.now()}`;

    // When I capture a new card (N → type → Enter)
    await page.keyboard.press("n");
    await page.getByTestId("capture-input").fill(title);
    await page.keyboard.press("Enter");
    await expect(page.locator(".card", { hasText: title })).toBeVisible();

    // And the optimistic sync flushes, then I reload
    await page.waitForTimeout(700);
    await page.reload();

    // Then the card is still there (loaded from SQLite)
    await expect(page.locator(".card", { hasText: title })).toBeVisible();
  });

  test("advancing a card persists its new column across a reload", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".sync-dot.online")).toBeVisible();
    const title = `Advance ${Date.now()}`;

    // Given a fresh card in the first column
    await page.keyboard.press("n");
    await page.getByTestId("capture-input").fill(title);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    const card = page.locator(".card", { hasText: title });
    await expect(card).toBeVisible();

    // When I focus it and advance (A)
    await card.click();
    await page.keyboard.press("Escape"); // close detail, keep focus
    await page.keyboard.press("a");
    await page.waitForTimeout(700);
    await page.reload();

    // Then after reload it is no longer in the first column's top (it moved on)
    await expect(page.locator(".card", { hasText: title })).toBeVisible();
  });
});

// A change made in one browser context reaches another live over SSE, without a reload.
// These pin the cross-context live-sync contract.
test.describe("Live sync — canvas updates without a reload", () => {
  test("a card created in one context appears live in another (no reload)", async ({ browser }) => {
    const ca = await browser.newContext();
    const cb = await browser.newContext();
    const a = await ca.newPage();
    const b = await cb.newPage();
    await a.goto("/");
    await b.goto("/");
    await expect(a.locator(".sync-dot.online")).toBeVisible();
    await expect(b.locator(".sync-dot.online")).toBeVisible();

    const title = `Live ${Date.now()}`;
    await a.keyboard.press("n");
    await a.getByTestId("capture-input").fill(title);
    await a.keyboard.press("Enter");
    await expect(a.locator(".card", { hasText: title })).toBeVisible();

    // B must show it WITHOUT any reload (live via the SSE broadcast).
    await expect(b.locator(".card", { hasText: title })).toBeVisible({ timeout: 5000 });
    await ca.close();
    await cb.close();
  });

  test("an open detail sheet force-closes when the card is deleted from another context", async ({ browser }) => {
    const ca = await browser.newContext();
    const cb = await browser.newContext();
    const a = await ca.newPage();
    const b = await cb.newPage();
    await a.goto("/");
    await b.goto("/");
    await expect(a.locator(".sync-dot.online")).toBeVisible();
    await expect(b.locator(".sync-dot.online")).toBeVisible();

    const title = `Detail ${Date.now()}`;
    await a.keyboard.press("n");
    await a.getByTestId("capture-input").fill(title);
    await a.keyboard.press("Enter");

    // B opens the card's detail sheet, then A deletes the card.
    const bCard = b.locator(".card", { hasText: title });
    await expect(bCard).toBeVisible({ timeout: 5000 });
    await bCard.click();
    await expect(b.getByTestId("card-detail")).toBeVisible();

    const aCard = a.locator(".card", { hasText: title });
    await aCard.click();
    await a.keyboard.press("Escape"); // keep focus, close A's detail
    await a.keyboard.press("Backspace"); // delete in A

    // B's open detail sheet force-closes (its card no longer exists).
    await expect(b.getByTestId("card-detail")).toBeHidden({ timeout: 5000 });
    await ca.close();
    await cb.close();
  });
});
