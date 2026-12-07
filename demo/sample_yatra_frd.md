# Functional Requirement Document (FRD)
## Yatra.com – Flight Search Module

**Application:** Yatra.com (https://www.yatra.com)
**Module under test:** Home page & Flight Search
**Document version:** 1.0
**Prepared by:** Mukta Pardikar
**Purpose:** Input FRD for AutoQA Office – test-case generation for the flight search flow

---

## 1. Scope

### In scope
- Home page load and main navigation
- Flight search form (One Way and Round Trip)
- Field validations on the search form
- Search results page: display, sorting and filtering

### Out of scope
- Login / sign-up
- Seat selection, passenger details, booking and payment
- Hotels, holidays, buses, trains and other modules
- Any action that submits personal data or completes a transaction

---

## 2. Functional Requirements

### REQ-01: Home page load
- The home page shall load successfully at https://www.yatra.com.
- The Yatra logo and main navigation menu shall be visible.
- The Flights tab shall be visible and selected by default (or selectable).

### REQ-02: Trip type selection
- The user shall be able to choose a trip type: **One Way** or **Round Trip**.
- When **One Way** is selected, the Return date field shall be hidden or disabled.
- When **Round Trip** is selected, the Return date field shall be enabled.

### REQ-03: Departure city ("From") field
- The "From" field shall accept text input.
- Typing at least 2–3 characters shall show an auto-suggest list of matching cities/airports.
- Each suggestion shall show the city name and airport code (e.g., "New Delhi (DEL)").
- Selecting a suggestion shall fill the field with that city.

### REQ-04: Arrival city ("To") field
- The "To" field shall behave the same as the "From" field (auto-suggest, selection).
- **Validation:** "From" and "To" cannot be the same city. If they are, the system shall show an error or prevent the search.

### REQ-05: Swap cities
- A swap control between "From" and "To" shall exchange the two selected cities.

### REQ-06: Departure date
- Clicking the Departure date field shall open a calendar.
- Past dates shall be disabled and not selectable.
- The selected date shall be shown in the field.

### REQ-07: Return date (Round Trip)
- The Return date shall not be earlier than the Departure date.
- Dates before the selected Departure date shall be disabled.

### REQ-08: Travellers and class
- The user shall be able to select the number of Adults, Children and Infants.
- At least 1 Adult is required.
- The number of Infants shall not exceed the number of Adults.
- A maximum total traveller limit shall apply (e.g., 9 passengers); the "+" control shall stop at the limit.
- The user shall be able to choose a cabin class: Economy, Premium Economy, Business (and First Class where offered).

### REQ-09: Search button and mandatory fields
- "From", "To" and "Departure date" are mandatory.
- Clicking **Search** with a mandatory field empty shall show a validation message and shall not navigate.
- Clicking **Search** with all valid inputs shall navigate to the Search Results page.

### REQ-10: Search results page
- The results page shall show the searched route and date in a summary header.
- Each flight card shall show: airline name, departure time, arrival time, duration, number of stops and price.
- If no flights are available, a clear "no flights found" message shall be shown.

### REQ-11: Sorting results
- The user shall be able to sort results by **Price**, **Departure time**, **Duration** (and Arrival time where offered).
- Sorting by price (low to high) shall display the cheapest flight first.

### REQ-12: Filtering results
- The user shall be able to filter by **Stops** (Non-stop, 1 stop, 2+ stops).
- The user shall be able to filter by **Airline**.
- The user shall be able to filter by **Departure time range**.
- Applying a filter shall update the results list; clearing filters shall restore all results.

### REQ-13: Modify search
- The results page shall allow the user to modify the search (change cities, date or travellers) without returning to the home page.

---

## 3. Business Rules

| ID | Rule |
|----|------|
| BR-01 | Departure date cannot be in the past. |
| BR-02 | Return date must be on or after the Departure date. |
| BR-03 | Origin and destination must be different. |
| BR-04 | Minimum 1 adult per booking search. |
| BR-05 | Infants cannot outnumber adults. |
| BR-06 | Total travellers cannot exceed the site's maximum limit. |

---

## 4. Edge Cases to Cover

- Entering special characters or numbers in "From"/"To" (e.g., `@@@`, `1234`) – no valid suggestion, search blocked.
- Entering a city name with only 1 character – auto-suggest should not break.
- Selecting today's date as departure.
- Selecting the same date for departure and return.
- Trying to add travellers beyond the maximum limit.
- Switching from Round Trip back to One Way after selecting a return date.
- Browser back button from results page returns to the search form.

---

## 5. Test Constraints (for automated exploration)

- Tests must **not** proceed to booking, passenger details or payment.
- Tests must **not** log in or create an account.
- If a CAPTCHA or bot-check appears, the test run shall stop and report it; it must not be bypassed.
- Exact UI labels may differ slightly from this document; the Explorer agent should map requirements to the elements actually observed on the live site.
