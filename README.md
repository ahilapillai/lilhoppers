# Lil' Hoppers Christmas Carnival

Booking site for the Lil' Hoppers Christmas Carnival (Sat 12 Dec 2026, Vata Vriksha, Indiranagar).

- **`index.html`**: the landing page, with the 3D tree that turns with the visitor's hand, snow and fairy lights.
- **`book.html`**: the booking flow. Parents pick a slot and add-ons and pay by UPI QR on one page (they can still change things while paying), then share proof of payment and get a ticket.
- **Tab icon:** `assets/js/favicon.js` animates it on the homepage and booking page: the four coloured lines hop, then each turns into its part of the logo (blue → plane, yellow → "hoppers", white → "lil'", coral → car) and it ends on `assets/img/favicon-64.png`. Safari, and anyone who prefers reduced motion, just see the logo.
- **`checkin.html`**: the volunteer door check-in page (`https://lilhoppers.co/checkin`). Volunteers scan the entry QR from the confirmation email and see who is allowed in.
- **`admin.html`**: the admin page (`https://lilhoppers.co/admin`). Shows slot counts and capacity, and every booking with the parent's details, itemized payment, screenshot and screenshot check. Admins verify or reject payments here.
- **`apps-script/`**: the backend, a Google Apps Script web app. It stores bookings in Google Sheets, saves screenshots to Google Drive, and sends email from hello.lilhoppers@gmail.com.
- **`docs/PRD.md`**: the product requirements.

Until the backend is connected, the site runs in **demo mode**. Everything works, but bookings are only kept in your own browser. The admin passcode in demo mode is `demo`.

## 1. Put the site online (GitHub Pages)

1. In this repo on GitHub, open **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to *Deploy from a branch*, then choose the **main** branch and the **/ (root)** folder, and click **Save**.
3. After a minute the site is live at `https://lilhoppers.co` (the `CNAME` file sets the custom domain; DNS at Namecheap has four A records for `@` pointing to 185.199.108.153 / 109 / 110 / 111 and a CNAME `www` → `ahilapillai.github.io`). The admin page is at `https://lilhoppers.co/admin`.

## 2. Set up the backend (once, as hello.lilhoppers@gmail.com)

Do every step signed in to Google as **hello.lilhoppers@gmail.com**. Emails are sent from whichever account deploys the backend.

1. **Create the sheet.** Go to [sheets.new](https://sheets.new) and name the sheet "Lil Hoppers – Christmas Carnival bookings".
2. **Add the code.** Open **Extensions → Apps Script**, delete the sample code, and paste in everything from `apps-script/Code.gs`.
3. **Add the manifest.** Click **Project Settings** (gear icon), tick **Show "appsscript.json" manifest file in editor**, go back to the editor, and replace that file's contents with `apps-script/appsscript.json`.
4. **Run setup.** Click **Save**, choose **setup** in the function dropdown and click **Run**.
   - Allow the permissions it asks for. Google warns that the app isn't verified: click **Advanced → Go to (project name)**.
   - `setup` creates the **Bookings** and **Slots** tabs (40 kids per slot), the Drive folder "Lil Hoppers – Payment screenshots", a 10-minute job that releases expired holds, and the **admin passcode**.
5. **Note the passcode.** Open **Executions** (left bar) and click the latest `setup` run to see the admin passcode. You can change it any time under **Project Settings → Script properties → ADMIN_PASSCODE**.
6. **Deploy.** Click **Deploy → New deployment**, choose **Web app**, set **Execute as: Me** and **Who has access: Anyone**, then click **Deploy**. Copy the **Web app URL** (it ends in `/exec`).
7. **Connect the site.** Paste that URL into `assets/js/config.js` as `API_URL`, then commit. Demo mode switches off automatically.
8. **Test it.** Make one real booking with a real UPI payment, then verify it on the admin page. Check that both emails arrive and that the payment links work in GPay, PhonePe and Paytm.

**Changing the code later:** edit it in Apps Script, then go to **Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy**. The URL stays the same.

## 2a. Online payments with Razorpay (optional)

With Razorpay keys, parents pay in Razorpay's payment window (UPI apps, cards, netbanking) and the booking is confirmed automatically: no QR, no screenshot, nothing to check by hand. Without keys, the site uses the UPI QR as before. The price is the same either way (₹938 for one kid); Razorpay's fee (2% + GST) comes out of what Lil' Hoppers receives.

1. **Paste the latest `apps-script/Code.gs` and `apps-script/appsscript.json`** into Apps Script and save (the manifest now allows calls to Razorpay).
2. **Add the keys as Script properties** (never in the code or on the website): **Project Settings → Script properties → Add script property**: `RAZORPAY_KEY_ID` = `rzp_test_…` (or `rzp_live_…`) and `RAZORPAY_KEY_SECRET` = its secret, from the Razorpay dashboard (**Account & Settings → API keys**). Save.
3. **Run `connectRazorpay`** once from the editor (pick it in the function list, click **Run**, and allow access when Google asks). The log should say "Razorpay keys work".
4. **Deploy a new version** (Deploy → Manage deployments → pencil → New version → Deploy).

**Test keys** (`rzp_test_…`): only `https://lilhoppers.co/book.html?pay=razorpay` uses Razorpay, so you can try it while parents still see the QR. In the test window, pay with the UPI ID `success@razorpay` (or `failure@razorpay` to see a failed payment). Test bookings are marked "Razorpay (test)" and "[TEST]" in the alert: delete those rows afterwards. **Live keys** (`rzp_live_…`, after Razorpay activates the account): every booking pays with Razorpay. `book.html?pay=upi` always shows the QR. To switch Razorpay off, delete the two Script properties.

How it works: each hold creates a Razorpay order for the exact total, tagged with the booking ID. After payment the page sends Razorpay's signature to the backend, which checks it with the secret (HMAC-SHA256), fetches the payment to make sure it was captured, marks the booking **Verified**, emails the confirmation with the entry QR, and sends you the "New booking · paid online" alert. The page then shows "We've received your payment… See you at the carnival!" and that's the end: no names or ticket step. If a parent closes the tab right after paying, the 10-minute timer finds the payment on Razorpay and confirms it anyway. A payment that arrives after the slot filled up is saved as Rejected with an "Action needed" alert naming the payment ID; the parent is told the team will contact them (no automatic refund).

## 3. Analytics and recordings (optional)

1. **Google Analytics:** at [analytics.google.com](https://analytics.google.com), signed in as hello.lilhoppers@gmail.com, create an account and a property ("Lil' Hoppers", India, INR), then a **Web** data stream for `https://lilhoppers.co`. Copy its **Measurement ID** (`G-…`).
2. **Recordings:** create a free project at [clarity.microsoft.com](https://clarity.microsoft.com) for `https://lilhoppers.co` and copy the **project ID** from **Settings → Overview** (or the ID in the tracking code). Clarity records every visit. Hotjar or Contentsquare work too (`HOTJAR_ID` / `CONTENTSQUARE_ID`), but new Hotjar sign-ups now get Contentsquare's free plan, which records only about 5% of visits.
3. **Meta Pixel (Facebook/Instagram ads):** `META_PIXEL_ID` is the Lil Hoppers ad account's dataset (`658855029194081`, listed in **Events Manager → Data sources**; it was created as "Halloween" and can be renamed there). It sends the booking steps as Meta standard events: `PageView`, `ViewContent` → `AddToCart` → `InitiateCheckout` → `AddPaymentInfo` → `Purchase` (with the booking ID, total and INR), plus `Contact`, `FindLocation` and a custom `BookTicketsClick`. To see bookings against an ad, tick **Tracking → Website events** on the ad in Ads Manager and pick this dataset. Check it's firing with **Events Manager → Test events** or the Meta Pixel Helper extension.
4. Paste the IDs into `assets/js/config.js` under `ANALYTICS` and commit.
5. **Watch the drop-off:** in GA4, **Reports → Monetization → Purchase journey** (or **Explore → Funnel exploration**: `view_item → add_to_cart → begin_checkout → add_payment_info → purchase`). In Clarity, filter recordings by the same event names. Every event is listed in `docs/PRD.md` section 9a.
6. **Your own visits** aren't counted once you've opened the admin page on that browser. To see yourself in a recording (to test), open `https://lilhoppers.co/?notrack=0`.
7. **Search:** add `https://lilhoppers.co` to [Google Search Console](https://search.google.com/search-console) (the Analytics tag can verify it) and submit `https://lilhoppers.co/sitemap.xml`.

## How it works

- **Places are counted per child.** Pending Verification and Verified bookings count toward capacity, and so does a 20-minute hold while a parent is paying. Abandoned and Rejected bookings never count.
- **No overbooking.** Every capacity check and save happens inside a single Apps Script lock, so simultaneous bookings can't take the same last place.
- **No numbers shown to parents.** The public site only ever learns whether a slot is sold out.
- **Payment screenshots are checked on upload.** The booking page reads the screenshot and only accepts it if it shows AHILA PICHAIPILLAI (or the UPI ID), today's date and a time within 15 minutes of now. Unreadable screenshots are accepted but flagged "Couldn't read" for the admin. Change the names or the window in `assets/js/config.js` (`PAYEE_NAMES`, `SCREENSHOT_TOLERANCE_MINUTES`). See `docs/PRD.md` section 5.2.
- **Payment status stays Pending** until an admin verifies it.
  - On submission the parent automatically gets the "payment being checked" email.
  - At the same time hello.lilhoppers@gmail.com gets a **"New booking LH-XXXXX · slot · N kids · ₹total"** alert with the parent's phone (and a WhatsApp link), children, add-ons and links to the screenshot, admin page and sheet. A "Refund needed" alert comes if someone pays after their hold ran out and the slot filled. To send alerts somewhere else too, edit `ALERT_EMAIL` in `apps-script/Code.gs` (commas between addresses; empty switches them off).
  - When an admin verifies the payment, the parent gets the confirmation email.
- **Changing prices, the ₹39 booking & support fee (`BOOKING_FEE`) or the group deals (`GROUP_DEALS`: LILHOP2 ₹799 from 2 kids, LILHOP5 ₹749 from 5):** update both `CONFIG.PRICES` in `apps-script/Code.gs` and `PRICES` in `assets/js/config.js`, and the line under "₹899 a ticket." on the homepage. The booking page takes the prices from the backend, so its summary always matches the QR amount.
- **Changing capacities:** use the admin page, or edit the **Slots** tab.
- **Rejecting a booking, even a verified one:** click **Reject** on the admin page, or pick **Rejected** in the booking's **Status** dropdown in the sheet. Its places go back on sale straight away, and the parent gets an email saying the payment couldn't be verified, asking them to email the payment screenshot to hello.lilhoppers@gmail.com (sent once per booking).
- **Confirming a booking:** click **Send confirmation** on the admin page, or pick **Verified** in its **Status** dropdown in the sheet. Either way the parent gets the confirmation email (only once), and the amount received is filled in as the expected total unless you've typed one. Every booking has the parent's email and phone from the moment the QR is shown, so you can pick **Verified** as soon as the money arrives, even if the parent hasn't sent their details yet: the confirmation goes out straight away and their details are added when they submit.
- **Door check-in:** the confirmation email has an entry QR, a link to `lilhoppers.co/checkin.html?b=<booking ID>`.
  - Volunteers open **lilhoppers.co/checkin** on their phone and enter the **volunteer passcode** (setup creates it; it's shown at the top of the admin page and only opens the check-in page). The phone remembers it.
  - They scan the QR with the page's camera (or with the phone's own camera app, which opens the page) or type the booking ID.
  - They see a green **Valid ticket**, an amber **Already checked in**, or a red **Payment not verified yet / Booking rejected / Not paid**, with how many kids and grown-ups to let in (one parent per child, plus the extra parent if booked), the names, the slot and the Santa gifts.
  - **Check in** records the time in the **Checked In At** column; scanning the same ticket again shows "Already checked in". **Undo check-in** fixes a mistake. The admin page shows arrivals per slot.
- **Slots in the Bookings tab** are recorded by their time (the **Slot Time** column). If you change a slot's time in the **Slots** tab after bookings exist, change it in those bookings too.

## Tests

```bash
node --test tests/*.test.js  # backend logic (pricing, capacity, holds, emails, admin) and the screenshot reader rules
python3 tests/e2e.py         # browser tests of every page in demo mode, including real OCR on sample screenshots and a fake camera scanning the entry QR (needs Playwright, Chrome and ffmpeg)
```



## Partner links (influencers)

There are no partner links now. Bhuvya's (`lilhoppers.co/bhuvya`, ₹799 per child) was taken down on 11 Dec: that
address now just forwards to `book.html` at the normal price (`bhuvya/index.html` is a small forwarding page). Her entry
is still in `PARTNERS` in `apps-script/Code.gs`, but nothing on the site sends it, so it has no effect.

A partner link is the booking page with the partner's price; every booking made through it is tagged with their name
(Referral column in the Sheet, "via <name>" on the admin page and in alerts).

- Partners are listed in `PARTNERS` in `assets/js/config.js` and in `apps-script/Code.gs` (which charges the price).
- Each `<slug>/index.html` is a copy of `book.html` made by `tools/partner_pages.py`. After changing `book.html`, run
  `python3 tools/partner_pages.py` (the browser tests fail if a copy is out of date).
- To add a partner: add them to both `PARTNERS` lists, run the script, publish, and update Apps Script (New version).

## Coupon codes

Parents tap "Have a coupon code?" under the total on the booking page, type a code and tap Apply. A link like
`lilhoppers.co/book.html?coupon=XMAS-7KQ2A` fills it in and applies it.

- Codes are made on the admin page (Coupon codes → Make codes), at a price per child (₹799 = ₹100 off):
  - **Influencer codes:** type the names, one per line. Each gets a code made from the name (Priya → PRIYA100) that all
    her followers can use (no limit), plus a link that applies it. Names that already have a code are skipped.
  - **One-time codes:** random codes like XMAS-7KQ2A, each good for one booking (giveaways).
- The codes list shows each code's paid bookings, kids and amount, most bookings first.
- **Min kids** (admin form, or the Min kids column in the Coupons tab): the code's price only applies from that many
  kids, e.g. MOMHOP = ₹699 each from 7 kids. With fewer kids the code is accepted, the page says
  "MOMHOP: ₹699 each when you book 7+ kids", and the normal price applies.
- **Slots** (the Slots column in the Coupons tab, e.g. `S1, S3`; blank = any slot): the code only applies at those
  slots, e.g. LILHOP = ₹699 at 2:00 PM and 5:30 PM. When it's applied, those slot buttons show its price; at another
  slot the page says "LILHOP: ₹699 each at 2:00 PM and 5:30 PM" and the normal price applies. `adminUpdateCoupon`
  ({code, slots}) changes it for an existing code.
- They're kept in the **Coupons** tab of the Sheet (made the first time): Code, Price per child, Uses allowed, Note,
  Created At. You can also type codes in there by hand. To switch a code off, set Uses allowed to 0 or delete the row.
- The add-ons (extra parent, Santa gift) and the booking fee are charged as usual.
- With the kids deals, the lower price wins: 2–4 kids pay ₹799 either way, 5+ kids get LILHOP5 (₹749) and the code
  isn't used up.
- A code counts as used while its booking is paid, being checked or held. An unpaid hold frees it after 20 minutes.
- Bookings show the code in the Coupon column, on the admin page ("coupon XMAS-…", searchable) and in the alert subject.

## Email typo check

On the booking page, a likely typo in the email gets "Did you mean renuka@gmail.com?" under the field, with a one-tap
fix (`assets/js/emailcheck.js`, tested in `tests/emailcheck.test.js`). Addresses that can't work (gmail.vom, yahoo.co.com,
company.con, a comma for a dot, no ".com") must be changed before Pay; a likely typo (gmial.com, hotmial.com) can be
kept with "No, mine is right". School and office addresses are left alone.

## Children's names

"Your details" on the booking page asks each child's name (one field per child, required before Pay). They're saved in
the Child Names column (and Gift Names when the Santa gift is ticked: one gift per child, so the same names) and shown
in the confirmation email, the admin page and at check-in. Online bookings made before 8 Dec only have Gift Names (when
they took the gift); the admin page and check-in show those instead.

## Slots tab totals

The Slots tab has two more columns after Capacity: **Kids booked (paid)** and **Places left** (Capacity − kids paid). They're formulas over the Bookings tab (columns found by header name, slots matched by start
time), so they update by themselves. They're added when the admin page opens (`ensureSlotTotals_` in Code.gs). Parents in
the middle of paying aren't counted there; the booking page and the admin page do count them.

## Slot discount

**On since 11 Dec.** 2:00 PM and 5:30 PM tickets cost ₹699 per child (`SLOT_DEALS: { S1: 699, S3: 699 }` in apps-script/Code.gs; `{}` switches it off). The slot
buttons show "₹699", and choosing one shows "Slot discount: ₹699 per child" and "Slot discount −₹200" in the summary;
emails say "Slot discount (₹699 per child)". It's one of the deals, so the lowest price wins: it beats LILHOP2/LILHOP5,
Bhuvya's link and the ₹799 codes; a cheaper code (SCHOOLHOP, BACHPANHOP) still wins, and a ₹699 code wins the tie.
The booking page only shows it when the backend offers it (`slotDeals` in the availability answer).
