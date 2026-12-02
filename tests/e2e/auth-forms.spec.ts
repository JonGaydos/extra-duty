import { expect, test } from "@playwright/test";

/**
 * ZAP scan 2026-12-01: a sign-in form sent before the page's scripts load must never put the email or password in the
 * address (browser history, proxy and server logs). With scripts off, as before they load, each form posts.
 */
test.describe("auth forms submitted before scripts load", () => {
  test.use({ javaScriptEnabled: false });

  for (const [path, fields] of [
    ["/sign-in", { Email: "someone@example.test", Password: "not-a-real-password" }],
    ["/forgot-password", { Email: "someone@example.test" }],
  ] as const) {
    test(`${path} posts, so nothing typed reaches the address`, async ({ page }) => {
      await page.goto(path);
      for (const [label, value] of Object.entries(fields)) await page.getByLabel(label, { exact: true }).fill(value);
      // The submit is a full page request (no scripts): catch it, whatever its method.
      const sent = page.waitForRequest((r) => r.isNavigationRequest() && new URL(r.url()).pathname === path);
      await page.locator("form button[type=submit]").click();
      const request = await sent;
      expect(request.method()).toBe("POST");
      expect(request.url()).not.toContain("?");
      expect(request.url()).not.toContain("example.test");
    });
  }
});
