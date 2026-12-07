# Functional Requirement Document (FRD)
## BlazeDemo – Flight Search and Selection

**Application:** BlazeDemo (https://blazedemo.com), a public practice site for test automation that works like a travel agency
**Module under test:** Home page, flight search and flight selection
**Document version:** 1.0
**Prepared by:** Mukta Pardikar
**Purpose:** Sample FRD for AutoQA Office, covering a flight-booking flow like the one on Yatra.com

> Why BlazeDemo? Live travel sites such as Yatra.com block automated (headless) browsers. BlazeDemo has the same kind of flight search flow and is published specifically so people can practise test automation on it.

---

## 1. Scope

### In scope
- Home page load and header
- Departure and destination city selection
- "Find Flights" search
- Flight results page (list of flights)
- Choosing a flight and reaching the purchase page
- "Destination of the week" link

### Out of scope
- Submitting the purchase form (no real or test payment)
- Login and registration
- Performance and load testing

---

## 2. Functional Requirements

### REQ-01: Home page load
- The home page shall load at https://blazedemo.com.
- The page shall show the heading "Welcome to the Simple Travel Agency!".
- The header shall show the "Travel The World" link and a "home" link.

### REQ-02: Departure city selection
- The home page shall have a departure city dropdown.
- It shall list: Paris, Philadelphia, Boston, Portland, San Diego, Mexico City, São Paolo.
- One city shall be selected by default.

### REQ-03: Destination city selection
- The home page shall have a destination city dropdown.
- It shall list: Buenos Aires, Rome, London, Berlin, New York, Dublin, Cairo.
- One city shall be selected by default.

### REQ-04: Find Flights
- The home page shall have a "Find Flights" button.
- Clicking it shall open the flight results page for the selected departure and destination cities.

### REQ-05: Flight results page
- The results page shall show a heading naming the selected route, for example "Flights from Paris to Buenos Aires:".
- It shall show a table of available flights.
- Each row shall show the flight number, airline, departure time, arrival time and price.
- Each row shall have a "Choose This Flight" button.

### REQ-06: Choose a flight
- Clicking "Choose This Flight" shall open the purchase page.
- The purchase page shall show a summary of the chosen flight (airline, flight number, price, fees and total cost).
- The purchase page shall show the passenger and payment form fields (name, address, city, state, zip code, card type, card number, name on card) and a "Purchase Flight" button.

### REQ-07: Destination of the week
- The home page shall have a "destination of the week" link.
- Clicking it shall open the vacation page, which shows a destination image.

### REQ-08: Navigation back to home
- From the results, purchase and vacation pages, the header link shall return the user to the home page.

---

## 3. Business Rules

| ID | Rule |
|----|------|
| BR-01 | A search always needs one departure city and one destination city. |
| BR-02 | The results heading must match the cities the user selected. |
| BR-03 | Every listed flight must show a price. |
| BR-04 | The purchase page must show the flight the user chose. |

---

## 4. Edge Cases to Cover

- Searching with the default cities, without changing either dropdown.
- Searching with the last city in each dropdown (São Paolo → Cairo), including the special character "ã".
- Choosing the first and the last flight in the results table.
- Using the browser back button from the results page to return to the search form.
- Opening the results page twice with different routes and checking the heading changes.

---

## 5. Test Constraints (for automated exploration)

- Tests must **not** submit the "Purchase Flight" form.
- No login, no account creation.
- If a CAPTCHA or bot-check appears, the run stops and reports it; it must not be bypassed.
