import { expect, test } from "@playwright/test";

/**
 * Public-route smoke tests. Every assertion targets stable, user-visible copy
 * or landmarks rather than implementation details, so the tests survive
 * styling churn. No sign-in, no real backend: the dev server runs with
 * placeholder Supabase env values and every protected route must bounce to
 * /auth.
 */

test.describe("public routes", () => {
  test("auth page renders the sign-in form", async ({ page }) => {
    await page.goto("/auth", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: "Welcome Back" }),
    ).toBeVisible();
    await expect(page.locator('input[type="email"]').first()).toBeVisible();
    await expect(page.locator('input[type="password"]').first()).toBeVisible();
  });

  test("download page renders", async ({ page }) => {
    await page.goto("/download", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: /Rutex Master/i }),
    ).toBeVisible();
  });

  test("install page renders the app identity", async ({ page }) => {
    await page.goto("/install", { waitUntil: "domcontentloaded" });
    await expect(
      page.locator('img[alt="Rutex Master app icon"]'),
    ).toBeVisible();
  });

  test("programme selection self-guards signed-out visitors to auth", async ({
    page,
  }) => {
    // The route is registered publicly, but the page itself requires a user
    // before offering the JUPEB/JAMB choice — it must bounce to /auth.
    await page.goto("/onboarding/program", { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/auth/);
    await expect(
      page.getByRole("heading", { name: "Welcome Back" }),
    ).toBeVisible();
  });

  test("unknown route shows the 404 page", async ({ page }) => {
    await page.goto("/this-route-does-not-exist", {
      waitUntil: "domcontentloaded",
    });
    await expect(page.getByText("404")).toBeVisible();
  });

  test("protected route redirects to auth when signed out", async ({
    page,
  }) => {
    await page.goto("/stats", { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/auth/);
    await expect(
      page.getByRole("heading", { name: "Welcome Back" }),
    ).toBeVisible();
  });

  test("new study tools are registered and protected", async ({ page }) => {
    // A missing route would show 404 instead of bouncing to auth. This checks
    // that both new surfaces exist and sit behind the same guard as the app.
    for (const path of ["/snap", "/calculator", "/jamb/snap", "/jamb/calculator"]) {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await page.waitForURL(/\/auth/);
      await expect(
        page.getByRole("heading", { name: "Welcome Back" }),
      ).toBeVisible();
    }
  });
});
