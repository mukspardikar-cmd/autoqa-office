# Functional Requirements Document — Swag Labs (SauceDemo)

| Field | Value |
|---|---|
| Application | Swag Labs demo store |
| Target URL | https://www.saucedemo.com |
| Document version | 1.0 |
| Purpose | Sample FRD for demonstrating AutoQA Office end-to-end |

## 1. Overview

Swag Labs is a small e-commerce web application. Authenticated users browse a catalogue of products, add items to a cart, and complete a three-step checkout. This FRD describes the functional behaviour that the automated test suite must verify.

## 2. Test Accounts

All accounts share the password `secret_sauce` (published on the application's login page).

| Username | Behaviour |
|---|---|
| `standard_user` | Normal user; all features work |
| `locked_out_user` | Account is locked; login must be refused |
| `problem_user` | Known UI defects (images, form fields) |
| `performance_glitch_user` | Login and navigation are artificially slow |
| `error_user` | Some actions raise errors |
| `visual_user` | Visual/layout differences |

## 3. Functional Requirements

### REQ-01: Login with valid credentials
- The login page shows a **Username** field, a **Password** field and a **Login** button.
- Entering a valid username and password and clicking **Login** navigates to the Products page (`/inventory.html`).
- The page header shows the title **Products**.

### REQ-02: Login validation and error handling
- Submitting with an empty username shows `Epic sadface: Username is required`.
- Submitting with a username but empty password shows `Epic sadface: Password is required`.
- Invalid credentials show `Epic sadface: Username and password do not match any user in this service`.
- `locked_out_user` shows `Epic sadface: Sorry, this user has been locked out.`
- The error banner can be dismissed with its close (X) button; fields are highlighted while an error is shown.

### REQ-03: Product inventory display
- The Products page lists exactly **6** products.
- Each product shows an image, name, description, price (format `$NN.NN`) and an **Add to cart** button.

### REQ-04: Product sorting
- A sort dropdown offers: *Name (A to Z)*, *Name (Z to A)*, *Price (low to high)*, *Price (high to low)*.
- Default order is *Name (A to Z)*.
- Selecting an option immediately re-orders the list accordingly.

### REQ-05: Product details page
- Clicking a product name or image opens its details page showing name, description, price and an add/remove button.
- **Back to products** returns to the Products page.

### REQ-06: Add to cart and remove from cart
- Clicking **Add to cart** changes the button to **Remove** and increments the cart badge.
- Clicking **Remove** reverts the button and decrements the badge; the badge disappears at 0 items.
- Cart contents persist while navigating between pages.

### REQ-07: Shopping cart page
- The cart icon opens the **Your Cart** page listing each item's quantity, name, description and price.
- **Continue Shopping** returns to Products; **Checkout** starts checkout.
- Items can be removed from the cart page.

### REQ-08: Checkout — customer information
- Step one asks for **First Name**, **Last Name** and **Zip/Postal Code**.
- Each field is mandatory; missing values show `Error: First Name is required`, `Error: Last Name is required` or `Error: Postal Code is required` respectively.
- **Cancel** returns to the cart; **Continue** proceeds to the overview.

### REQ-09: Checkout — overview and totals
- The overview lists the items, payment information, shipping information, **Item total**, **Tax** and **Total**.
- Item total equals the sum of item prices; Total equals Item total + Tax.
- **Cancel** returns to Products; **Finish** completes the order.

### REQ-10: Order confirmation
- After **Finish**, the page shows `Thank you for your order!`.
- The cart badge is cleared.
- **Back Home** returns to the Products page.

### REQ-11: Navigation menu and logout
- The burger menu contains **All Items**, **About**, **Logout** and **Reset App State**.
- **Logout** returns to the login page; protected pages (e.g. `/inventory.html`) are not accessible after logout.
- **Reset App State** clears the cart.

## 4. Non-Functional Notes

- Primary browsers: Chromium, Firefox, WebKit.
- Tests must not rely on auto-generated CSS class names; prefer `data-test` attributes and accessible roles/names.
- `performance_glitch_user` flows must still pass within a 10-second action timeout.

## 5. Out of Scope

- Payment processing (the checkout uses fixed demo payment data).
- Real order fulfilment and email notifications.
