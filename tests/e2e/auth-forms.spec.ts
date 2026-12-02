import { expect, test } from "@playwright/test";

/**
 * ZAP scan 2026-12-01: a sign-in form sent before the page's scripts load must never put the email or password in the
 * address (browser history, proxy and server logs). With scripts off, as before they load, each form posts.
 */
test.describe("auth forms submitted before scripts load", () => {
  test.use({ javaScriptEnabled: false });

  const secret = "Not-a-real-passw0rd";
  // Every form that takes an email, a password or a code. The reset and invite pages show their form for any token.
  for (const [path, fields] of [
    ["/sign-in", { Email: "someone@example.test", Password: secret }],
    ["/forgot-password", { Email: "someone@example.test" }],
    ["/reset-password?token=e2e-token", { "New password": secret, "Confirm new password": secret }],
    ["/accept-invite?token=e2e-token", { Password: secret, "Confirm password": secret }],
    ["/two-factor", { Code: "123456" }],
  ] as const) {
    test(`${path} posts, so nothing typed reaches the address`, async ({ page }) => {
      await page.goto(path);
      for (const [label, value] of Object.entries(fields)) await page.getByLabel(label, { exact: true }).fill(value);
      // The submit is a full page request (no scripts): catch it, whatever its method.
      const target = new URL(path, "http://x").pathname;
      const sent = page.waitForRequest((r) => r.isNavigationRequest() && new URL(r.url()).pathname === target);
      await page.locator("form button[type=submit]").click();
      const request = await sent;
      expect(request.method()).toBe("POST");
      for (const value of Object.values(fields)) expect(request.url()).not.toContain(encodeURIComponent(value));
    });
  }
});
