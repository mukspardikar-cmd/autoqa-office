import { expect, test } from "@playwright/test";
import { ExplorerError, explore } from "@/lib/explorer/explorer";
import { SHOP_PASSWORD, SHOP_USER, startShopSite } from "../fixtures/shop-site";

/** Real Chromium + real Explorer against a local fixture shop (no internet needed). */
let site: Awaited<ReturnType<typeof startShopSite>>;
test.beforeAll(async () => {
  site = await startShopSite();
});
test.afterAll(async () => {
  await site.close();
});

test("logs in, crawls safely, captures elements / forms / aria baseline, never leaks the password", async () => {
  const progress: string[] = [];
  const x = await explore({
    url: `${site.url}/`,
    credentials: { username: SHOP_USER, password: SHOP_PASSWORD },
    maxPages: 10,
    onProgress: (p) => progress.push(p.message),
  });

  expect(x.login).toMatchObject({ attempted: true, succeeded: true, method: "credentials" });
  const paths = x.pages.map((p) => new URL(p.url).pathname);
  expect(paths[0]).toBe("/");
  expect(paths).toEqual(expect.arrayContaining(["/inventory.html", "/item.html", "/about.html", "/cart.html", "/checkout-step-one.html"]));

  // Safety: no logout, no external site, no form submission, no state-changing clicks.
  expect(site.hits).not.toContain("GET /logout");
  expect(site.hits).not.toContain("GET /checkout-step-two.html");
  expect(paths).not.toContain("/external");

  // SPA anchor without href (cart) and a navigation button (Checkout) were discovered by clicking.
  const cartPage = x.pages.find((p) => p.url.endsWith("/cart.html"))!;
  expect(cartPage.reachedVia).toMatch(/click/);
  expect(x.pages.find((p) => p.url.endsWith("/checkout-step-one.html"))!.reachedVia).toContain("Checkout");

  // Elements carry real DOM data and project-priority locators.
  const login = x.elements.find((e) => e.pageRef === "P1" && e.role === "button" && e.name === "Login")!;
  expect(login).toMatchObject({ testId: "login-button", testIdAttribute: "data-test", locator: 'getByTestId("login-button")' });
  const user = x.elements.find((e) => e.pageRef === "P1" && e.role === "textbox" && e.name === "Username")!;
  expect(user).toMatchObject({ placeholder: "Username", label: "Username", formRef: "P1-F1" });
  expect(x.elements.some((e) => e.testId === "shopping-cart-link" && e.role === "generic")).toBe(true);

  // Forms + accessibility baseline
  const checkout = x.forms.find((f) => f.fieldRefs.length === 3);
  expect(checkout?.fieldRefs).toHaveLength(3);
  expect(x.pages.every((p) => p.ariaSnapshot.length > 0)).toBe(true);
  expect(x.pages[1].ariaSnapshot).toContain('heading "Products"');
  expect(x.navigation.length).toBeGreaterThan(0);

  // Secrets: the site prints the username — it is scrubbed; the password never appears.
  const all = JSON.stringify(x) + progress.join("\n");
  expect(all).not.toContain(SHOP_PASSWORD);
  expect(all).not.toContain(`Welcome back, ${SHOP_USER}`);
});

test("restores a session from storageState instead of logging in", async () => {
  const host = new URL(site.url).hostname;
  const x = await explore({
    url: `${site.url}/inventory.html`,
    storageState: { cookies: [{ name: "session", value: "ok", domain: host, path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Lax" }], origins: [] },
    maxPages: 2,
  });
  expect(x.login).toMatchObject({ attempted: false, method: "storageState" });
  expect(new URL(x.pages[0].url).pathname).toBe("/inventory.html");
});

test("wrong credentials are reported, not hidden", async () => {
  const x = await explore({ url: `${site.url}/`, credentials: { username: SHOP_USER, password: "wrong-password" }, maxPages: 1 });
  expect(x.login.succeeded).toBe(false);
  expect(x.login.note).toContain("do not match");
  expect(JSON.stringify(x)).not.toContain("wrong-password");
});

test("CAPTCHA is detected and not bypassed", async () => {
  const x = await explore({ url: `${site.url}/captcha-login.html`, credentials: { username: "a@b.c", password: "pw-123456" }, maxPages: 1 });
  expect(x.login.succeeded).toBe(false);
  expect(x.login.note).toContain("CAPTCHA");
});

test("HTTP errors, unreachable hosts and invalid URLs fail clearly", async () => {
  await expect(explore({ url: `${site.url}/does-not-exist` })).rejects.toMatchObject({ code: "navigation", message: expect.stringContaining("HTTP 404") });
  await expect(explore({ url: "http://127.0.0.1:9/", navTimeoutMs: 5_000 })).rejects.toMatchObject({ code: "navigation", message: expect.stringContaining("ERR_") });
  await expect(explore({ url: "ftp://example.com" })).rejects.toBeInstanceOf(ExplorerError);
  await expect(explore({ url: "not a url" })).rejects.toMatchObject({ code: "invalid_url" });
});
