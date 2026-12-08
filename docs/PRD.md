# Lil' Hoppers Christmas Carnival — Product Requirements

Version 2.0 · 17 November 2026 · Owner: Ahila (design) for Lil' Hoppers

This version adds the final slot, add-on, payment and admin requirements to the booking site already designed (the "Lil' Hoppers Christmas Party" canvas). Everything not changed below stays as designed.

---

## 1. Event

| | |
|---|---|
| Event | Lil' Hoppers Christmas Carnival |
| Date | Saturday, 12 December 2026 |
| Venue | Vata Vriksha, Indiranagar — [Google Maps](https://share.google/GE3sdUk4LarPOcGPW) |
| Activities | Face painting, cookie decoration, magnet painting, DIY activity, meet Santa & photobooth, freeze dance, stalls, and more |
| Contact | hello.lilhoppers@gmail.com · Call or WhatsApp +91 96864 53295 · Instagram [@lil.hoppers](https://instagram.com/lil.hoppers) |

## 2. Users

- **Parents** book and pay on the public site (mostly on phones).
- **Admins** (the Lil' Hoppers team) check payments, confirm bookings and manage slot capacity.

## 3. Slots and capacity

| Slot | Time | Maximum children |
|---|---|---|
| Slot 1 | 2:00 PM – 3:30 PM | 40 |
| Slot 2 | 4:00 PM – 5:30 PM | 40 |
| Slot 3 | 5:30 PM – 7:00 PM | 40 |
| **Total** | | **100** |

Rules:

1. Capacity counts **children**, not bookings. A booking for 3 children uses 3 places.
2. Bookings that count toward capacity: **Pending Verification** and **Verified**.
3. Bookings that never count: **Abandoned** and **Rejected**.
4. Customers never see counts, capacity or remaining places.
5. When a slot is full it shows **"Sold Out"** and can't be selected.
6. If a slot has some places left but fewer than the children in a booking, the parent sees: "There aren't enough places left in this slot for N children. Try another slot or fewer children." No numbers are shown.
7. **No overbooking, including simultaneous submissions.** Every check-and-save runs inside a single server-side lock, so two parents can't take the last places at the same time.
8. **Payment hold (implementation decision).** When a parent moves to the payment step, their places are held for **20 minutes** so nobody else can take them while they pay. An active hold counts toward capacity. If proof of payment isn't submitted within 20 minutes, the booking becomes **Abandoned** and the places are released. This is what makes "Abandoned" a real state. Without a hold, a parent could pay for a place that someone else took in the meantime.
9. If a hold has expired and the slot filled up before the parent submits proof, the submission is still saved, but as **Rejected** with the reason "Slot full after hold expired — contact the parent". An "Action needed" alert goes to hello.lilhoppers; the parent is told on screen that the team will contact them (no automatic refund).
10. Admins can see registration counts per slot and change each slot's capacity. Capacities below the current count are allowed (the slot simply shows Sold Out). Existing bookings are never removed automatically.
11. Maximum 10 children per booking.

## 4. Tickets and add-ons

| Item | Price | Rules |
|---|---|---|
| Child ticket | ₹899 per child | Includes entry for one parent. At least 1, at most 10 per booking. |
| Extra Parent | ₹199 | Optional. **Unchecked** by default. Maximum one per booking. |
| Personalised Gift from Santa | ₹299 per child | Labelled **"Optional"**. **Unchecked** by default. Parents tick it to add it. With more than one child, the parent picks the gift quantity from 1 up to the number of children (default: one per child). |
| Booking & support fee | ₹39 per booking | **Always added**, once per booking (not per child). Shown as its own line in the order summary from the start, next to the ticket price on the homepage ("Inclusive of all event activities, plus a ₹39 booking & support fee per booking."), and in the emails. Bookings made before the fee keep their original totals. |
| Group deal **LILHOP2** | ₹799 per child | **Applied automatically** when booking 2–4 children (no code to type). Child tickets only. |
| Group deal **LILHOP5** | ₹749 per child | **Applied automatically** when booking 5 or more children. Child tickets only. |

- The price is shown beside every add-on.
- The total recalculates immediately whenever the number of children or any add-on changes.
- The server recalculates every amount itself and never trusts the amount sent by the browser.

How the deals show on the booking page: under "N kids + N parents" (e.g. "LILHOP2 applied: ₹799 per child · 5+ kids for ₹749 each", or "Book 2+ kids for ₹799 each (LILHOP2)" for one child), and in the order summary as a green line just above the total ("Code LILHOP2 auto-applied −₹300"), with the tickets shown at full price above it. Emails show the same line. Bookings saved before a price change keep their saved amounts.

Price checks (must always hold):

| Booking | Total |
|---|---|
| 1 child, no add-ons (default) | ₹899 + ₹39 fee = ₹938 |
| 1 child + Santa gift | ₹1,237 |
| 1 child + Santa gift + extra parent | ₹1,436 |
| 2 children (LILHOP2) | 2 × ₹799 + ₹39 = ₹1,637 |
| 5 children (LILHOP5) | 5 × ₹749 + ₹39 = ₹3,784 |

## 5. Customer journey

### 5.1 Landing page (unchanged from the design)

Dark purple-to-black background with very slow falling snow and twinkling fairy lights. Sections:

- **Hero:** "Christmas Carnival for kids", the date and venue on the left (no intro paragraph), a 3D Christmas tree in the centre that turns only with the visitor's hand (mouse, finger drag, or tilting an Android phone), and the activities on the right (titles and pictures only, no descriptions).
- **The party:** centred description.
- **What's inside:** the activities on a fairy-light arc.
- **Tickets and how booking works.** The When box shows the date and "From 2:00 PM onwards, 3 slots".
- **Footer:** "Call or WhatsApp +91 96864 53295" (tap to call) and an Instagram button linking to instagram.com/lil.hoppers.

Price and time copy is updated to ₹899 per ticket and the three slots. Every "Book tickets" button opens the booking flow (header, hero and tickets section).

### 5.2 Booking flow

1. **Choose & pay (one page):** ticking the **Personalised Gift from Santa** shows a required "Child's name for the gift" field (one per gift: "Gift 2: child's name"…). Pay stops with "Add your child's name for the Santa gift." until each is filled; the names (up to 40 characters) are saved in the **Gift Names** column and shown in the confirmation email, the alert, the admin page, the door check-in and the payment-received screen. Pick a slot (the three slots show straight away from config.js, or the last answer saved on the device; the backend's answer a few seconds later marks sold-out slots, and Pay checks the places again), the number of children, and add-ons, and fill in **Your contact: email and phone (10-digit Indian mobile, WhatsApp)**. Both are required before the QR appears and are saved with the hold, so a parent who pays and closes the page can still be confirmed or followed up. An itemized order summary updates live, with a deliberately quiet "I agree to the terms & conditions" tick (small, light text; ticked by default). "terms & conditions" opens them as a popup, or a bottom sheet on phones: no refunds (if the event is cancelled it moves to another day and tickets stay valid), photos & videos may be taken by anyone (brand collaborations), ages 2+ with one parent per child ticket and one extra grown-up, the ₹39 fee, and entry with the QR in the confirmation email. Tapping **Pay ₹total** checks the slot, then the email and phone, then the consent, then holds the places and shows the payment in the same summary card:
   - A **UPI QR code** generated from the total and the UPI ID `ahilapil.26-1@okicici`, the booking ID, and a countdown for the 20-minute hold.
   - The UPI ID with a Copy button on its right, an "Open UPI app" button on phones, and a **Payment done** button.
   - Parents can still change the slot, children or add-ons while paying. The total, the hold and the QR update in place (same booking ID); the QR is blurred with "Updating your total…" until the new one is ready. If the change doesn't fit (not enough places), the QR is hidden, the message says why, and the earlier hold is kept until they tap Pay again.
   - The QR uses `upi://pay?pa=ahilapil.26-1@okicici&pn=Lil Hoppers&am=<total>.00&cu=INR&tn=<booking ID>`, so the booking ID appears in the payment note.
2. **Details (ticket):** parent's name, each child's name, and proof of payment (email and phone were given on step 1 and are sent again with the details): the **payment screenshot**, which is required. There is no transaction-ID field: the screenshot is the only proof, so every booking gets the automatic date, time and payee check.
   - **Screenshot check.** As soon as a screenshot is chosen, the page reads its text and checks that it shows:
     1. the payee **AHILA PICHAIPILLAI** (or the UPI ID `ahilapil.26-1@okicici`), allowing for a couple of misread letters;
     2. **today's date**;
     3. a payment time within **15 minutes** of now (before or after).

     | Result | What the parent sees | Can they continue? |
     |---|---|---|
     | Passed | "Checked: paid to AHILA PICHAIPILLAI today at 1:42 PM." | Yes |
     | Failed: wrong date, time more than 15 minutes off, or a different payee | "This doesn't look like a payment to Lil' Hoppers. Please upload the screenshot of the payment you just made." (the details are kept for the admin) | No, not with that screenshot |
     | Couldn't read (blurry, cropped, or the reader didn't load) | "We couldn't read the date and time… we'll check it by hand" | Yes, flagged for the admin |

     Dates are read in common app formats (16 November 2026, 16 Nov, Nov 16 2026, 16/11/2026, Today), and times as 8:53am, 08:53 PM or 13:44:10. The phone's status-bar clock is ignored. The amount is also looked for and reported to the admin, but doesn't block the booking.
     The check runs in the parent's browser (Tesseract OCR, about 7 MB downloaded the first time someone uploads a screenshot), so it stops honest mistakes and reused old screenshots. A determined person could still fake one, so the admin still confirms the money arrived before verifying. The payee names and the 15-minute window are set in `assets/js/config.js`.
3. **Ticket:** the booking ID, the status "Payment being checked", the slot, the names and the itemized amount. It says the confirmation email will follow once the payment is verified.

The in-progress booking survives a page reload during payment.

**Paying online (Razorpay Standard Checkout).** When the backend has Razorpay keys (live keys: every booking; test keys: only `book.html?pay=razorpay`), the whole booking is step 1 plus a "payment received" screen. Prices are the same as with the QR; Razorpay's fee comes out of what Lil' Hoppers receives.
- **Pay ₹total** holds the places and opens Razorpay's payment window straight away, for an order of exactly the total, tagged with the booking ID, with the email and phone prefilled. The window closes when the 20-minute hold runs out.
- Closing the window leaves a **Pay ₹total** button with the booking ID and the countdown (no QR, UPI ID or "Payment done"). Changing the choices updates the hold and makes a new order for the new total. A failed payment shows Razorpay's reason and "You can try again". If Razorpay's script can't load, the page falls back to the UPI QR for that booking.
- After payment the backend checks the signature (HMAC-SHA256 of order ID | payment ID with the key secret), fetches the payment and captures it if needed, and only then marks the booking **Verified**, sends the confirmation email with the entry QR and the "paid online" alert. Wrong signature, another booking's order, or an unpaid payment: refused, nothing marked paid.
- **After paying, one screen and done:** "We've received your payment. Thank you! We'll send your confirmation to <email>. See you at the carnival!", with the booking ID, slot, tickets, amount paid, venue and directions, and a WhatsApp line for anyone without the email after an hour. There's no names step and no ticket step, and no 1-2-3 steps bar while paying online (`ONLINE_PAYMENTS` in config.js). Names aren't collected for online bookings; the confirmation email and the door check-in work from the booking ID and entry QR.
- Tab closed right after paying: the timer job (every 10 minutes) checks recent unpaid holds that have an order and confirms any that were paid. Paid after the hold ran out and the slot filled: Rejected, the parent is told the team will contact them, and an "Action needed" alert goes out with the payment ID. Paid twice: the first payment counts; the second is noted for a refund and alerted.

## 6. Statuses

| Booking status | Payment status | Counts toward capacity | How it gets there |
|---|---|---|---|
| Awaiting Payment | Not paid | Yes, while the 20-minute hold is active | Parent reached the payment step |
| Abandoned | Not paid | No | Hold expired without proof, or parent went back to change the booking |
| Pending Verification | **Pending** | Yes | Parent submitted proof of payment |
| Verified | Verified | Yes | Admin checked the payment and entered the amount received |
| Rejected | Rejected | No | Admin rejected it, or the hold expired and the slot was full |

Payment status stays **Pending** until an admin verifies it manually. Nothing is verified automatically.

## 7. Emails

All emails are sent from **hello.lilhoppers@gmail.com**. The backend runs under that Google account.

| Email | When | Contents |
|---|---|---|
| Pending verification | Automatically, as soon as proof is submitted | Booking ID, slot, children, itemized amount, the payment reference received, and a clear note that the booking is **not confirmed yet** |
| Booking confirmed | Only after an admin verifies the payment. If it was marked Verified in the sheet before the parent sent their details, it goes out the moment they submit (their details are saved, the ticket page shows "Confirmed", and no "payment being checked" email is sent) | Booking ID, slot, date, venue and map link, children, what each ticket admits, itemized amount, amount received, and the **entry QR** ("Show this QR at the entrance", with the booking ID and who it lets in) |
| Payment not verified | When an admin rejects the booking (admin page or sheet) | That the payment couldn't be verified, and a request to email the payment screenshot to hello.lilhoppers@gmail.com with the booking ID |
| **New booking alert** (to Lil' Hoppers, `CONFIG.ALERT_EMAIL`, default hello.lilhoppers@gmail.com) | Each booking submitted (once) | Subject "New booking LH-XXXXX · slot · N kids · ₹total"; parent, phone with a WhatsApp link, email, children, add-ons, total and deal code, the screenshot check, and links to the screenshot, the admin page and the sheet |
| **Action needed alert** (same address) | A payment that arrives after the hold ran out and the slot filled up | Same details; the parent was told the team will contact them (no automatic refund) |

Alerts are skipped when fewer than 25 of the day's ~100 Gmail script emails are left, so parents' emails always go first.

The entry QR is drawn by the backend (no outside service) and embedded in the email. It encodes `https://lilhoppers.co/checkin.html?b=<booking ID>`.

## 8. Admin

The admin page is protected by a passcode stored on the server. It shows:

- **Slots:** capacity (editable), verified children, pending children, active holds, total counted, and whether the slot is sold out. Also the overall total against the overall capacity (100).
- **Bookings:** every booking with an itemized breakdown:
  - Ticket subtotal (children × ₹899)
  - Extra parent charge
  - Santa gift quantity and subtotal
  - **Total expected**
  - **Actual verified amount**

  Each booking also shows the parent, contact details, children's names, a screenshot link (and the UTR on older bookings that gave one) (Google Drive), the **screenshot check** result (Screenshot OK / Couldn't read / Not checked, what date and time it shows, minutes before upload, and whether the amount was seen), statuses and timestamps. Bookings can be filtered by status and slot, and searched.
- **Actions:**
  - **Verify:** the admin enters the amount actually received (defaults to the expected amount, and warns if they differ). This sets the booking to Verified and sends the confirmation email.
  - **Reject:** requires a reason.

## 8a. Door check-in (volunteers)

- **Page:** `lilhoppers.co/checkin`, protected by a **volunteer passcode** (separate from the admin passcode, which also works). The passcode is created by setup and shown on the admin page. A phone remembers it until "Log out".
- **Scanning:** the page's own camera scanner (the phone's built-in QR reader where available, otherwise a bundled reader), or the phone's camera app (the QR opens the page with the booking), or typing the booking ID.
- **What the volunteer sees:**

  | Booking | Banner | Action |
  |---|---|---|
  | Verified, not checked in | Green "Valid ticket" | **Check in** |
  | Verified, checked in | Amber "Already checked in at 2:14 PM" | Undo check-in |
  | Pending Verification | Red "Payment not verified yet: don't let in yet" | — |
  | Rejected / Abandoned | Red "Booking rejected" / "Not paid" | — |

  Below the banner: **Let in N kids and M grown-ups** (one parent per child, plus "1 extra parent" when booked), the booking ID, parent, children's names, slot (flagged on the day if the slot hasn't started yet or has ended) and Santa gifts.
- **Records:** check-in time in the **Checked In At** column. The admin page shows arrivals per slot and a "Checked in" badge on each booking.

## 9. Data and integrations

- **Google Sheets is the system of record.** Every booking and payment detail is written to the "Bookings" sheet as it happens, and capacities live in the "Slots" sheet. Columns: Booking ID, Created At, Slot ID, Slot Time, Children, Child Names, Parent Name, Email, Phone, Extra Parent, Extra Parent Charge, Ticket Subtotal, Santa Gift Qty, Santa Gift Subtotal, Expected Total, UPI Transaction ID, Screenshot URL, Screenshot Check, Screenshot Shows, Screenshot Check Note, Status, Payment Status, Verified Amount, Verified At, Hold Expires At, Submitted At, Pending Email Sent At, Confirmation Email Sent At, Rejection Reason, Admin Notes, Rejection Email Sent At, Checked In At, Payment Method, Razorpay Order ID, Razorpay Payment ID, Gift Names (the last four are added by themselves the first time they're used).
- **Razorpay:** keys in the Apps Script **Script properties** `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` (never in the code or on the website). The site gets only the key ID, with each order.
- **Google Drive:** screenshots are saved to the "Lil Hoppers – Payment screenshots" folder, named with the booking ID, and linked from the booking row. They stay private to the hello.lilhoppers account.
- **Backend:** a Google Apps Script web app bound to the sheet, deployed as hello.lilhoppers@gmail.com. A timer job marks expired holds as Abandoned every 10 minutes. Capacity checks also do this on the spot.
- **Hosting:** the public site and admin page are static files on GitHub Pages.

## 9a. Analytics and search

- **Where it runs:** the homepage and booking page only (`assets/js/analytics.js`), never the admin or door check-in pages. IDs live in `config.js` under `ANALYTICS`. An empty ID means that tool is off.
- **Google Analytics 4: the booking funnel.** Events, in order:

  | Event | When |
  |---|---|
  | `section_view` (section: party / activities / tickets) | the homepage section comes into view |
  | `book_click` (cta_location: nav / hero / tickets) | a "Book tickets" button is tapped |
  | `view_item` | the booking page has loaded the slots |
  | `slot_select`, then `add_to_cart` (first slot only) | a slot is picked |
  | `kids_change`, `add_extra_parent`, `add_santa_gift` | choices change |
  | `begin_checkout` | the QR appears (the places are held) |
  | `update_order` | a change while paying updates the QR |
  | `save_qr`, `copy_upi_id`, `hold_expired`, `start_again` | on the payment panel |
  | `add_payment_info` | "Payment done" |
  | `screenshot_upload`, `screenshot_check` (result), `screenshot_remove` | on the details step |
  | `purchase` (booking ID, total, items, deal code) | the booking is received; payment is still to be verified, so rejected bookings are counted here too |
  | `booking_error` (step, reason) | anything that stops them: no slot, terms not ticked, sold out, a missing field, a screenshot that isn't a payment, a server error |
  | `contact_click` (phone / whatsapp / instagram), `directions_click` | contact and map links |

  Because these are GA4's standard e-commerce events, **Reports → Monetization → Purchase journey / Checkout journey** shows the drop-off with no setup. For one step-by-step funnel use **Explore → Funnel exploration** with `view_item → add_to_cart → begin_checkout → add_payment_info → purchase`.
- **Meta Pixel (Facebook/Instagram ads):** `META_PIXEL_ID` turns it on. Same moments as the GA4 events, as Meta standard events: `PageView` on load, `view_item` → `ViewContent`, `add_to_cart` → `AddToCart`, `begin_checkout` → `InitiateCheckout`, `add_payment_info` → `AddPaymentInfo`, `purchase` → `Purchase` (value, INR, ticket count, booking ID as the event ID), `contact_click` → `Contact`, `directions_click` → `FindLocation`, and `book_click` → custom `BookTicketsClick`. Automatic configuration is off, so the Pixel reads no button text or form fields, and no advanced matching data is sent.
- **Session recordings:** Microsoft Clarity, Hotjar or Contentsquare, whichever has an ID. Each recording is marked with the same event names (filter for `begin_checkout` without `purchase` to watch people who left at the QR), and Clarity also gets a `booking_step` tag.
- **Privacy:** events carry only step names, counts and amounts: never names, email, phone or the screenshot. The details fields, the screenshot preview and the ticket's personal details are masked in recordings (`data-clarity-mask`, `data-hj-suppress`, `data-cs-mask`).
- **Staff aren't counted:** opening the admin or check-in page marks that browser as "don't track". Any page with `?notrack=1` does the same; `?notrack=0` undoes it.
- **Search (SEO):** the homepage title and description target "Christmas Carnival for Kids in Bengaluru" and "Christmas events for kids in Bengaluru (Bangalore)", the page copy names Bengaluru, and there is `Event` + `Organization` structured data (date, venue, ₹899 offer), a canonical URL, a 1200×630 share image (`assets/img/og-card.jpg`), `sitemap.xml`, and `robots.txt` pointing to it. Staff pages are `noindex` and blocked in `robots.txt`.

## 10. Non-functional

- No counts or capacity in any public response from the server. The public API only returns sold-out flags.
- Mobile first. Touch targets are at least 44 px, and forms work with UPI apps on the same phone.
- Falling snow appears on the home page only, not in the booking flow.
- Visitors whose devices ask for reduced motion get no falling snow and still lights.
- If 3D isn't available, the tree falls back to an image.
- Screenshots up to 5 MB (images only). They are compressed in the browser before upload.

## 11. Open items

1. Confirm the 20-minute payment hold (section 3, rule 8).
2. Personal UPI IDs can hit app limits or warnings when a payment link includes the amount. Do one real test payment from GPay, PhonePe and Paytm before launch, and consider a merchant UPI ID.
3. Refunds: none (terms & conditions); a cancelled event moves to another day. Payments after a slot filled up, or paid twice, come to hello.lilhoppers as alerts to handle by hand.
4. Parental consent for the photos of children used on the site.


## Mobile layout and speed (Dec 2)

- **Homepage:** no "Book tickets" text link in the header; the yellow **Book tickets ₹899** button is fixed to the bottom of the screen on phones (≤720px) the whole way down (the second yellow button in the Tickets section is hidden on phones). Phones show the tree picture instead of the 3D tree, and don't download three.js: on a mid-range Android the 3D tree froze the page for several seconds while it built. Lighter images (logo 16 KB, Santa 31 KB, cookie 34 KB, phone tree 72 KB).
- **Booking page:** no lights; header is the logo and "‹ Home"; the intro is just "Book your tickets". Slots are three compact buttons in one row showing the start time (2:00 PM · 4:00 PM · 6:00 PM; the full time is in the summary). On phones (≤860px) the order summary folds to "Order summary ₹total ⌄" (tap to open; closed at first) and the terms line + Pay button stay at the bottom of the screen; "How many children?" and the stepper share one row. The Santa gift is per child: ticking it adds a gift and a required name field for every child (no "How many gifts?").
