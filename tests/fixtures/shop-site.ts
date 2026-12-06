/**
 * Tiny local web shop used by integration and E2E tests, so the real
 * Playwright Explorer can be exercised offline and deterministically.
 * Features: login form + session cookie, SPA-style anchors without href,
 * navigation buttons, a checkout form, a logout link, an external link,
 * a CAPTCHA-protected login and a 404.
 *
 * `site.setRelease("v2")` simulates a new release for regression / self-healing tests:
 *  - login button test id  login-button → submit-login     (role + name unchanged → safe fallback heal)
 *  - first-name field       data-test firstName → first-name, "First Name" → "First name"
 *                                                            (all stored locators break → semantic heal)
 *  - cart "Checkout" button removed                         (genuine application change → no heal)
 */
import http from "node:http";
import type { AddressInfo } from "node:net";

export const SHOP_USER = "shop_tester";
export const SHOP_PASSWORD = "s3cret-Pa55";

const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

const header = `<header><nav aria-label="Main">
  <a href="/inventory.html">Products</a>
  <a href="/about.html">About</a>
  <a href="https://example.org/external">Partner site</a>
  <a href="/logout">Logout</a>
  <a data-test="shopping-cart-link" class="cart" style="display:inline-block;width:24px;height:24px;background:#334155;cursor:pointer" onclick="location.href='/cart.html'"></a>
  <button type="button" onclick="document.getElementById('menu').hidden=false">Open Menu</button>
  <div id="menu" hidden><a href="#" data-test="inventory-sidebar-link" onclick="location.href='/inventory.html';return false">All Items</a><a href="#" data-test="reset-sidebar-link">Reset App State</a></div>
</nav></header>`;

const products = [
  { id: 1, name: "Trail Backpack", price: "29.99" },
  { id: 2, name: "Bike Light", price: "9.99" },
];

function authed(req: http.IncomingMessage) {
  return /(?:^|;\s*)session=ok/.test(req.headers.cookie ?? "");
}

export type ShopRelease = "v1" | "v2";

export async function startShopSite(): Promise<{
  url: string;
  close: () => Promise<void>;
  hits: string[];
  setRelease: (r: ShopRelease) => void;
  /** Serve app pages with HTTP 404 like a static SPA host (SauceDemo does this for deep links). */
  setSpaStatus404: (on: boolean) => void;
}> {
  const hits: string[] = [];
  let release: ShopRelease = "v1";
  let spa404 = false;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    hits.push(`${req.method} ${url.pathname}`);
    const send = (code: number, html: string, headers: Record<string, string> = {}) => {
      if (spa404 && code === 200 && url.pathname.endsWith(".html")) code = 404;
      res.writeHead(code, { "content-type": "text/html; charset=utf-8", ...headers });
      res.end(html);
    };
    const loginForm = (error = "") =>
      page(
        "Shop Login",
        `<main><h1>Shop Login</h1>
         <form method="post" action="/login">
           <label for="user">Username</label><input id="user" name="user" data-test="username" placeholder="Username" autocomplete="username">
           <label for="pass">Password</label><input id="pass" name="pass" type="password" data-test="password" placeholder="Password">
           ${error ? `<div data-test="error" role="alert">${error}</div>` : ""}
           <button type="submit" data-test="${release === "v2" ? "submit-login" : "login-button"}">Login</button>
         </form></main>`,
      );

    if (url.pathname === "/" && req.method === "GET") return send(200, loginForm());
    if (url.pathname === "/login" && req.method === "POST") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const f = new URLSearchParams(body);
        if (f.get("user") === SHOP_USER && f.get("pass") === SHOP_PASSWORD) {
          res.writeHead(302, { location: "/inventory.html", "set-cookie": "session=ok; Path=/; HttpOnly" });
          res.end();
        } else send(200, loginForm("Username and password do not match any user"));
      });
      return;
    }
    if (url.pathname === "/captcha-login.html") {
      return send(200, page("Protected Login", `<main><h1>Login</h1><form><input name="u" placeholder="Email" type="email"><input type="password" placeholder="Password"><div class="g-recaptcha" data-sitekey="test"></div><button type="submit">Sign in</button></form></main>`));
    }
    if (url.pathname === "/logout") {
      res.writeHead(302, { location: "/", "set-cookie": "session=; Path=/; Max-Age=0" });
      return res.end();
    }
    const protectedPaths = ["/inventory.html", "/item.html", "/cart.html", "/checkout-step-one.html", "/about.html"];
    if (protectedPaths.includes(url.pathname) && !authed(req)) {
      res.writeHead(302, { location: "/" });
      return res.end();
    }
    switch (url.pathname) {
      case "/inventory.html":
        return send(
          200,
          page(
            "Shop — Products",
            `${header}<main><h1>Products</h1><p>Welcome back, ${SHOP_USER}!</p>
             <label for="sort">Sort</label><select id="sort" data-test="product-sort"><option value="az">Name (A to Z)</option><option value="lohi">Price (low to high)</option></select>
             <ul>${products
               .map(
                 (p) => `<li><a href="/item.html?id=${p.id}" data-test="item-${p.id}-title-link">${p.name}</a> $${p.price}
                 <button type="button" data-test="add-to-cart-${p.id}" onclick="this.textContent='Remove'">Add to cart</button></li>`,
               )
               .join("")}</ul></main>`,
          ),
        );
      case "/item.html": {
        const p = products.find((x) => String(x.id) === url.searchParams.get("id")) ?? products[0];
        return send(200, page(`Shop — ${p.name}`, `${header}<main><h1>${p.name}</h1><p>$${p.price}</p><button type="button" onclick="location.href='/inventory.html'" data-test="back-to-products">Back to products</button></main>`));
      }
      case "/cart.html":
        return send(
          200,
          page(
            "Shop — Your Cart",
            `${header}<main><h1>Your Cart</h1>
             <button type="button" data-test="continue-shopping" onclick="location.href='/inventory.html'">Continue Shopping</button>
             ${release === "v2" ? "" : `<button type="button" data-test="checkout" onclick="location.href='/checkout-step-one.html'">Checkout</button>`}</main>`,
          ),
        );
      case "/checkout-step-one.html":
        return send(
          200,
          page(
            "Shop — Checkout: Your Information",
            `${header}<main><h1>Checkout: Your Information</h1>
             <form action="/checkout-step-two.html">
               ${release === "v2" ? `<input data-test="first-name" placeholder="First name" aria-label="First name">` : `<input data-test="firstName" placeholder="First Name" aria-label="First Name">`}
               <input data-test="lastName" placeholder="Last Name" aria-label="Last Name">
               <input data-test="postalCode" placeholder="Zip/Postal Code" aria-label="Zip/Postal Code">
               <button type="button" data-test="cancel" onclick="location.href='/cart.html'">Cancel</button>
               <input type="submit" data-test="continue" value="Continue">
             </form></main>`,
          ),
        );
      case "/checkout-step-two.html":
        return send(200, page("Shop — Overview", `${header}<main><h1>Overview</h1></main>`));
      case "/about.html":
        return send(200, page("Shop — About", `${header}<main><h1>About us</h1></main>`));
      default:
        return send(404, page("Not found", "<h1>404</h1>"));
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    hits,
    setRelease: (r) => {
      release = r;
    },
    setSpaStatus404: (on) => {
      spa404 = on;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

/** FRD for the fixture shop (used by the dashboard E2E test). */
export const SHOP_FRD = `# Shop FRD

### REQ-01: Login
- The login page has a Username field, a Password field and a Login button.
- Valid credentials open the Products page.
- Invalid credentials show "Username and password do not match any user".

### REQ-02: Product list
- The Products page lists products with a name, a price and an Add to cart button.
- Products can be sorted with the Sort dropdown: Name (A to Z), Price (low to high).

### REQ-03: Shopping cart
- The cart link opens Your Cart.
- Checkout opens Checkout: Your Information; Continue Shopping returns to Products.

### REQ-04: Checkout information
- First Name, Last Name and Zip/Postal Code are required.
- Missing First Name shows an error.

### REQ-05: Gift wrapping
- Users can choose gift wrapping with a personal message of at most 200 characters.
`;
