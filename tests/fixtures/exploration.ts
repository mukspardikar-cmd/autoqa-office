import type { ExplorationResult, ObservedElement } from "@/lib/pipeline/types";

/** Small synthetic exploration (SauceDemo-like) for unit tests. */
function el(ref: string, role: string, name: string, extra: Partial<ObservedElement> = {}): ObservedElement {
  return {
    ref, pageRef: ref.split("-")[0], role, name, tag: role === "link" ? "a" : role === "button" ? "button" : "input",
    testId: null, testIdAttribute: null, id: null, inputType: null, placeholder: null, label: null, href: null,
    landmark: null, formRef: null, disabled: false, locator: `getByRole("${role}", { name: "${name}" })`, ...extra,
  };
}

export const EXPLORATION: ExplorationResult = {
  startUrl: "https://shop.test/",
  finalUrl: "https://shop.test/inventory.html",
  pages: [
    { ref: "P1", url: "https://shop.test/", title: "Swag Labs", depth: 0, reachedVia: "start", ariaSnapshot: "", headings: [], elementCount: 3 },
    { ref: "P2", url: "https://shop.test/inventory.html", title: "Swag Labs", depth: 1, reachedVia: "login", ariaSnapshot: "", headings: ["Products"], elementCount: 3 },
  ],
  elements: [
    el("P1-E1", "textbox", "Username", { testId: "username", placeholder: "Username" }),
    el("P1-E2", "textbox", "Password", { testId: "password", inputType: "password" }),
    el("P1-E3", "button", "Login", { testId: "login-button" }),
    el("P2-E1", "combobox", "", { testId: "product-sort-container" }),
    el("P2-E2", "link", "Sauce Labs Backpack", { href: "#" }),
    el("P2-E3", "button", "Add to cart", { testId: "add-to-cart-sauce-labs-backpack" }),
  ],
  forms: [],
  navigation: [{ fromPage: "P1", toPage: "P2", via: "P1-E3", label: "Login" }],
  login: { attempted: true, succeeded: true, method: "credentials", note: "" },
  warnings: [],
  durationMs: 1000,
};

