/* Site settings. After deploying the Apps Script backend, paste its web app URL below. */
window.LH_CONFIG = {
  // The Apps Script web app URL (ends in /exec). Leave empty to run the site in demo mode (nothing is saved).
  API_URL: 'https://script.google.com/macros/s/AKfycbxpT8i_y2TjPHl-6cMQ4o7_Le266Rb6W945TDDivvx3KYQw7uHRS7YPDTIHNLcNycSs/exec',
  UPI_ID: 'ahilapil.26-1@okicici',
  UPI_PAYEE: 'Lil Hoppers',
  // BOOKING_FEE: the flat 'Booking & support fee' added once per booking.
  // GROUP_DEALS: codes applied automatically by the number of children (the lowest price that applies wins).
  PRICES: {
    CHILD_TICKET: 899, EXTRA_PARENT: 199, SANTA_GIFT: 299, BOOKING_FEE: 39,
    GROUP_DEALS: [{ code: 'LILHOP5', minChildren: 5, childPrice: 749 }, { code: 'LILHOP2', minChildren: 2, childPrice: 799 }]
  },
  // Partners (influencers): lilhoppers.co/<slug> opens the site with their price per child, and their bookings are tagged
  // with their name. Keep in step with PARTNERS in Code.gs (the backend charges this price). Add a /<slug>/index.html link page.
  // None now (Bhuvya's link was taken down on 11 Dec; lilhoppers.co/bhuvya forwards to book.html). Example:
  //   bhuvya: { name: 'Bhuvya', code: 'BHUVYA', childPrice: 799 }
  PARTNERS: {},
  // Santa gift add-on: false greys it out on the booking page with "too late to book" (closed 11 Dec, the night before).
  GIFTS_OPEN: false,
  // Slot discount ({ S1: 699, S3: 699 }: ₹699 per child at 2:00 PM and 5:30 PM; {} switches it off). The live price comes
  // from SLOT_DEALS in apps-script/Code.gs (the booking page shows it once the backend says so); this copy is for the
  // demo backend (assets/js/api.js).
  SLOT_DEALS: { S1: 699, S3: 699 },
  // Shown on the booking page straight away (the backend takes a few seconds to answer); which are sold out
  // comes from the backend a moment later. Keep in step with the Slots sheet (DEFAULT_SLOTS in Code.gs).
  // soldOut: true shows a slot as Sold Out (and can't be picked) from the moment the page opens; the backend's answer still decides.
  SLOTS: [
    { id: 'S1', label: 'Slot 1', time: '2:00 PM – 3:30 PM' },
    { id: 'S2', label: 'Slot 2', time: '4:00 PM – 5:30 PM' },
    { id: 'S3', label: 'Slot 3', time: '5:30 PM – 7:00 PM' }
  ],
  // true while the backend has live Razorpay keys: the page starts without the 1-2-3 steps bar (paying online is
  // one step). If Razorpay can't be used for a booking, the UPI QR route (with its steps) still works.
  ONLINE_PAYMENTS: true,
  MAX_CHILDREN: 10,
  HOLD_MINUTES: 20,
  EVENT_DATE: 'Sat, 12 Dec 2026',
  VENUE: 'Vata Vriksha, Indiranagar',
  MAPS_URL: 'https://share.google/GE3sdUk4LarPOcGPW',
  CONTACT_EMAIL: 'hello.lilhoppers@gmail.com',
  // Analytics (homepage and booking page only). Leave an ID empty to switch that tool off.
  //   GA4_ID: Google Analytics 4 measurement ID, e.g. 'G-AB12CD34EF' (Admin → Data streams → your web stream).
  //   CLARITY_ID: Microsoft Clarity project ID, e.g. 'abcd1234ef' (Settings → Overview). Free; records every visit.
  //   HOTJAR_ID: Hotjar site ID (numbers only), for an existing Hotjar account.
  //   CONTENTSQUARE_ID: Contentsquare tag ID (what new Hotjar sign-ups get), from the tag 't.contentsquare.net/uxa/<ID>.js'.
  //   META_PIXEL_ID: Meta Pixel (dataset) ID for Facebook/Instagram ads (Events Manager → Data sources), numbers only.
  ANALYTICS: { GA4_ID: '', CLARITY_ID: 'zmoba7mrzm', HOTJAR_ID: '', CONTENTSQUARE_ID: '', META_PIXEL_ID: '658855029194081' },
  // Payment screenshots must show one of these names (or the UPI ID), today's date, and a time within this many minutes of upload.
  PAYEE_NAMES: ['AHILA PICHAIPILLAI'],
  SCREENSHOT_TOLERANCE_MINUTES: 15
};
