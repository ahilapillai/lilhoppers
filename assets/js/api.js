/* Talks to the Apps Script backend. With no API_URL set, a demo backend in this browser stands in (nothing is saved). */
(function () {
  var cfg = window.LH_CONFIG;
  var P = window.LH_PRICING;
  var demo = !cfg.API_URL;

  function call(action, payload) {
    var body = Object.assign({ action: action }, payload || {});
    if (demo) return Promise.resolve(demoCall(body));
    return fetch(cfg.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); })
      .catch(function () { return { ok: false, code: 'NETWORK', error: "We couldn't reach the booking system. Check your connection and try again." }; });
  }

  /* ---------------- demo backend (same rules as the real one) ---------------- */
  var KEY = 'lh_demo_db_v1';
  var SLOTS = [
    { id: 'S1', label: 'Slot 1', time: '2:00 PM – 3:30 PM', capacity: 40 },
    { id: 'S2', label: 'Slot 2', time: '4:00 PM – 5:30 PM', capacity: 40 },
    { id: 'S3', label: 'Slot 3', time: '5:30 PM – 7:00 PM', capacity: 40 }
  ];
  function load() {
    try { var d = JSON.parse(localStorage.getItem(KEY)); if (d && d.slots) return d; } catch (e) {}
    return { slots: JSON.parse(JSON.stringify(SLOTS)), bookings: [], coupons: [] };
  }
  function save(db) {
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) {
      // Browser storage is small: keep the screenshots of the newest 3 bookings only.
      var withShots = db.bookings.filter(function (b) { return /^data:/.test(b.screenshotUrl); });
      withShots.slice(0, -3).forEach(function (b) { b.screenshotUrl = '#demo-screenshot-removed'; });
      try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e2) {}
    }
  }
  var CHECK_LABEL = { pass: 'Passed', unreadable: "Couldn't read", fail: 'Failed' };
  /* Same rules as checkFromPayload_() in Code.gs. */
  function checkFields(p) {
    if (!(p.screenshot && p.screenshot.data)) return { screenshotCheck: '', screenshotShows: '', screenshotCheckNote: '' };
    var c = p.screenshotCheck || {};
    return {
      screenshotCheck: CHECK_LABEL[c.status] || 'Not checked',
      screenshotShows: String(c.shows || '').slice(0, 60),
      screenshotCheckNote: String(c.summary || '').slice(0, 300)
    };
  }
  function live(b, now) { return b.status === 'Awaiting Payment' && new Date(b.holdExpiresAt).getTime() > now; }
  function usage(db, now) {
    var u = {};
    db.slots.forEach(function (s) { u[s.id] = { verified: 0, pending: 0, holds: 0, total: 0 }; });
    db.bookings.forEach(function (b) {
      var x = u[b.slotId]; if (!x) return;
      if (b.status === 'Verified') x.verified += b.children;
      else if (b.status === 'Pending Verification') x.pending += b.children;
      else if (live(b, now)) x.holds += b.children;
    });
    Object.keys(u).forEach(function (k) { u[k].total = u[k].verified + u[k].pending + u[k].holds; });
    return u;
  }
  function expire(db, now) { db.bookings.forEach(function (b) { if (b.status === 'Awaiting Payment' && !live(b, now)) b.status = 'Abandoned'; }); }
  function find(db, id) { return db.bookings.filter(function (b) { return b.bookingId === id; })[0]; }

  function entryPass(db, b) {
    var slot = db.slots.filter(function (x) { return x.id === b.slotId; })[0];
    var extra = b.extraParent === 'Yes';
    var verdict = b.status === 'Verified' ? (b.checkedInAt ? 'already' : 'valid') : b.status === 'Pending Verification' ? 'pending' : b.status === 'Rejected' ? 'rejected' : 'unpaid';
    return { bookingId: b.bookingId, verdict: verdict, status: b.status, parentName: b.parentName || '', childNames: b.childNames || b.giftNames || '',
      children: b.children, parentsIncluded: b.children, extraParent: extra, grownUps: b.children + (extra ? 1 : 0), giftQty: b.giftQty || 0, giftNames: b.giftNames || '',
      slotId: b.slotId, slotLabel: slot ? slot.label : '', slotTime: b.slotTime, checkedInAt: b.checkedInAt || '' };
  }

  function demoCall(p) {
    var db = load(), now = Date.now(), out;
    var isAdmin = /^admin/.test(p.action);
    var isStaff = /^(staffCheck|checkin)/.test(p.action);
    if ((isAdmin || isStaff) && p.passcode !== 'demo') return { ok: false, code: 'UNAUTHORISED', error: 'Wrong passcode. In demo mode the passcode is "demo".' };
    db.coupons = db.coupons || [];
    if (p.action === 'checkCoupon') {
      var ck = checkCoupon(db, p.coupon, now, p.previousBookingId);
      return ck.ok ? { ok: true, coupon: ck.value } : ck;
    } else if (p.action === 'availability') {
      var u0 = usage(db, now);
      var pa = partner(p.ref);
      out = { ok: true, prices: pricesFor(p.ref), partner: pa ? { name: pa.name, childPrice: pa.childPrice } : null, slotDeals: slotDeals(), maxChildren: cfg.MAX_CHILDREN, holdMinutes: cfg.HOLD_MINUTES,
        slots: db.slots.map(function (s) { return { id: s.id, label: s.label, time: s.time, soldOut: u0[s.id].total >= s.capacity }; }) };
    } else if (p.action === 'createHold') {
      var slot = db.slots.filter(function (s) { return s.id === p.slotId; })[0];
      var n = Number(p.children), g = Number(p.giftQty || 0);
      if (!slot) return { ok: false, code: 'BAD_SLOT', error: 'Please choose a slot.' };
      if (!(n >= 1 && n <= cfg.MAX_CHILDREN) || !(g >= 0 && g <= n)) return { ok: false, code: 'BAD_INPUT', error: 'Check the number of children and gifts.' };
      // Email and phone come before the QR (same rules as the backend).
      var em = String(p.email || '').trim(), ph = String(p.phone || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
      if (p.email !== undefined || p.phone !== undefined) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em)) return { ok: false, code: 'BAD_EMAIL', error: 'Add a valid email address.' };
        if (!/^[6-9]\d{9}$/.test(ph)) return { ok: false, code: 'BAD_PHONE', error: 'Add a 10-digit mobile number.' };
      }
      // Each child's name, and one name per Santa gift (same rules as validateSelection() in the backend).
      var cleanName = function (x) { return String(x || '').replace(/\s+/g, ' ').trim().slice(0, 40); };
      var cn = Array.isArray(p.childNames) ? p.childNames.slice(0, n).map(cleanName) : null;
      if (cn && (cn.length < n || cn.some(function (x) { return !x; }))) return { ok: false, code: 'NO_CHILD_NAME', error: n === 1 ? "Add your child's name." : "Add each child's name." };
      var gn = Array.isArray(p.giftNames) ? p.giftNames.slice(0, g).map(cleanName) : cn && g ? cn.slice(0, g) : null;
      if (gn && (gn.length < g || gn.some(function (x) { return !x; }))) return { ok: false, code: 'NO_GIFT_NAME', error: g === 1 ? "Add your child's name for the Santa gift." : "Add each child's name for the Santa gifts." };
      if (!cn && gn && gn.length === n) cn = gn.slice();
      expire(db, now);
      var prev = p.previousBookingId ? find(db, p.previousBookingId) : null;
      if (prev && prev.status !== 'Awaiting Payment') prev = null;
      if (prev) prev.status = 'Abandoned';
      var used = usage(db, now)[slot.id].total;
      if (prev) prev.status = 'Awaiting Payment';
      if (used >= slot.capacity) { save(db); return { ok: false, code: 'SOLD_OUT', error: slot.label + ' is sold out. Please choose another slot.' }; }
      if (used + n > slot.capacity) { save(db); return { ok: false, code: 'NOT_ENOUGH_PLACES', error: "There aren't enough places left in " + slot.label + ' for ' + n + ' children. Try another slot or fewer children.' }; }
      var refName = partner(p.ref) ? partner(p.ref).name : (prev && prev.ref) || '';
      var cp = null;
      if (p.coupon) {
        var ck2 = checkCoupon(db, p.coupon, now, prev ? prev.bookingId : '');
        if (!ck2.ok) { save(db); return ck2; }
        cp = ck2.value;
      }
      var a = P.computeAmounts(pricesFor(refName, cp, slot.id), n, p.extraParent === true, g);
      var usedCp = cp && a.couponCode === cp.code ? cp : null;
      if (prev) db.bookings.splice(db.bookings.indexOf(prev), 1);
      var id = prev ? prev.bookingId : 'LH-DEMO' + Math.floor(100 + Math.random() * 900);
      var b = { bookingId: id, createdAt: new Date(now).toISOString(), slotId: slot.id, slotTime: slot.time, children: n, childNames: cn ? cn.join(', ') : (prev && prev.childNames) || '', parentName: '', email: em, phone: ph,
        extraParent: a.extraParent ? 'Yes' : 'No', extraParentCharge: a.extraParentCharge, ticketSubtotal: a.ticketSubtotal, giftQty: a.giftQty, giftSubtotal: a.giftSubtotal,
        giftNames: gn ? gn.join(', ') : (prev && prev.giftNames) || '', ref: refName, coupon: usedCp ? usedCp.code : '', couponPrice: usedCp ? usedCp.childPrice : '', expectedTotal: a.total, utr: '', screenshotUrl: '', status: 'Awaiting Payment', paymentStatus: 'Not paid', verifiedAmount: '', verifiedAt: '',
        holdExpiresAt: new Date(now + cfg.HOLD_MINUTES * 60000).toISOString(), submittedAt: '', rejectionReason: '', adminNotes: '' };
      db.bookings.push(b);
      out = { ok: true, bookingId: id, slot: { id: slot.id, label: slot.label, time: slot.time }, amounts: a, holdExpiresAt: b.holdExpiresAt,
        upi: { id: cfg.UPI_ID, payee: cfg.UPI_PAYEE, uri: P.upiUri(cfg.UPI_ID, cfg.UPI_PAYEE, a.total, id) } };
      if (cp) out.coupon = { code: cp.code, childPrice: cp.childPrice, minKids: cp.minKids || 1, slots: cp.slots || null, applied: !!usedCp };
      // book.html?pay=razorpay: a stand-in Razorpay order (demoCheckout below plays the payment window).
      if (p.pay === 'razorpay') {
        b.paymentMethod = 'Razorpay (demo)'; b.rzpOrderId = 'order_DEMO' + Math.floor(100000 + Math.random() * 900000);
        out.razorpay = { keyId: 'rzp_test_demo', orderId: b.rzpOrderId, amount: a.total * 100, currency: 'INR', test: true };
      }
    } else if (p.action === 'cancelHold') {
      var c = find(db, p.bookingId); if (c && c.status === 'Awaiting Payment') c.status = 'Abandoned';
      out = { ok: true };
    } else if (p.action === 'verifyPayment') {
      // Same steps as apiVerifyPayment() in Code.gs, with 'demo' standing in for Razorpay's signature.
      var vp = find(db, p.bookingId);
      if (!vp || !p.razorpay_order_id || !p.razorpay_payment_id || !p.razorpay_signature) return { ok: false, code: 'MISSING_FIELDS', error: 'Payment details are missing.' };
      if (p.razorpay_signature !== 'demo' || p.razorpay_order_id !== vp.rzpOrderId) return { ok: false, code: 'BAD_SIGNATURE', error: "We couldn't confirm this payment. If money left your account, WhatsApp us on +91 96864 53295 with your booking ID and we'll sort it out." };
      if (vp.rzpPaymentId !== p.razorpay_payment_id) {
        vp.status = 'Verified'; vp.paymentStatus = 'Verified'; vp.verifiedAmount = vp.expectedTotal; vp.verifiedAt = new Date(now).toISOString();
        vp.rzpPaymentId = p.razorpay_payment_id; vp.paymentMethod = 'Razorpay (demo) · UPI';
      }
      out = { ok: true, bookingId: vp.bookingId, status: vp.status, paymentStatus: vp.paymentStatus, slot: { id: vp.slotId, time: vp.slotTime },
        amounts: P.computeAmounts(pricesFor(vp.ref, savedCoupon(vp), vp.slotId), vp.children, vp.extraParent === 'Yes', vp.giftQty), paymentId: vp.rzpPaymentId, paymentMethod: vp.paymentMethod };
    } else if (p.action === 'submitBooking') {
      var s = find(db, p.bookingId);
      if (!s) return { ok: false, code: 'NOT_FOUND', error: 'We could not find this booking. Please start again.' };
      if (s.rzpPaymentId && s.status === 'Verified' && !s.submittedAt) {
        // Paid online: just the names.
        s.parentName = p.parentName; s.childNames = (p.childNames || []).join(', '); s.submittedAt = new Date(now).toISOString();
      } else if (s.rzpPaymentId) {
        // already saved
      } else if (!(p.screenshot && p.screenshot.data)) return { ok: false, code: 'NO_PROOF', error: 'Upload the screenshot of your payment.' };
      if (p.screenshot && p.screenshot.data && p.screenshotCheck && p.screenshotCheck.status === 'fail') return { ok: false, code: 'SCREENSHOT_MISMATCH', error: "This doesn't look like a payment to Lil' Hoppers. Please upload the screenshot of the payment you just made." };
      if (s.status === 'Awaiting Payment' || s.status === 'Abandoned') {
        s.parentName = p.parentName; s.email = p.email; s.phone = String(p.phone).replace(/\D/g, '').slice(-10);
        s.childNames = (p.childNames || []).join(', '); s.utr = p.utr || ''; s.screenshotUrl = p.screenshot ? 'data:' + p.screenshot.mimeType + ';base64,' + p.screenshot.data : '';
        Object.assign(s, checkFields(p));
        s.status = 'Pending Verification'; s.paymentStatus = 'Pending'; s.submittedAt = new Date(now).toISOString();
      }
      out = { ok: true, bookingId: s.bookingId, status: s.status, paymentStatus: s.paymentStatus, slot: { id: s.slotId, time: s.slotTime },
        amounts: P.computeAmounts(pricesFor(s.ref, savedCoupon(s), s.slotId), s.children, s.extraParent === 'Yes', s.giftQty) };
    } else if (p.action === 'adminList') {
      var u1 = usage(db, now), tc = 0, tt = 0;
      out = { ok: true, prices: cfg.PRICES, slots: db.slots.map(function (sl) {
        var x = u1[sl.id]; tc += sl.capacity; tt += x.total;
        var arrived = db.bookings.reduce(function (n, bk) { return n + (bk.slotId === sl.id && bk.status === 'Verified' && bk.checkedInAt ? bk.children : 0); }, 0);
        return { id: sl.id, label: sl.label, time: sl.time, capacity: sl.capacity, verified: x.verified, pending: x.pending, holds: x.holds, total: x.total, arrived: arrived, soldOut: x.total >= sl.capacity };
      }), bookings: db.bookings.slice().reverse().map(function (bk) {
        var copy = Object.assign({}, bk); if (copy.status === 'Awaiting Payment' && !live(copy, now)) copy.status = 'Abandoned (hold expired)'; return copy;
      }) };
      out.totals = { capacity: tc, counted: tt };
      var cu = couponUses(db, now, '');
      out.checkin = { url: location.origin + '/checkin', passcode: 'demo' };
      out.slotDeals = slotDeals();
      out.coupons = db.coupons.map(function (c) { var x = cu[couponKey(c.code)] || { paid: 0, held: 0 }; return Object.assign({}, c, { paid: x.paid, held: x.held }); });
    } else if (p.action === 'adminGenerateCoupons') {
      // Same rules as apiAdminGenerateCoupons() in Code.gs.
      var nameCode = function (n, sfx) { return String(n || '').toUpperCase().replace(/[^A-Z0-9]/g, '') + sfx; };
      var names = Array.isArray(p.names) ? p.names.map(function (n) { return String(n || '').trim().slice(0, 60); }).filter(Boolean) : null;
      var sfx = String(p.suffix === undefined || p.suffix === null ? '100' : p.suffix).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      if (names) {
        if (!names.length) return { ok: false, code: 'NO_NAMES', error: 'Type at least one name.' };
        if (names.length > 50) return { ok: false, code: 'BAD_COUNT', error: 'Up to 50 names at a time.' };
        var badName = names.filter(function (n) { return !nameCode(n, '') || !/^[A-Z0-9]{3,24}$/.test(nameCode(n, sfx)); })[0];
        if (badName) return { ok: false, code: 'BAD_CODE', error: 'Can\'t make a code from "' + badName + '": use English letters or numbers (3 to 24 in all).' };
      }
      var custom = names ? '' : String(p.code || '').trim().toUpperCase().replace(/\s+/g, '');
      var cnt = names ? names.length : custom ? 1 : Number(p.count), price = Number(p.childPrice);
      var uses = p.usesAllowed === '' || p.usesAllowed === null || p.usesAllowed === undefined ? null : Number(p.usesAllowed);
      if (custom && !/^[A-Z0-9][A-Z0-9-]{2,23}$/.test(custom)) return { ok: false, code: 'BAD_CODE', error: 'A code is 3 to 24 letters or numbers (a dash is fine).' };
      if (!names && !(cnt >= 1 && cnt <= 200 && Math.floor(cnt) === cnt)) return { ok: false, code: 'BAD_COUNT', error: 'Make 1 to 200 codes at a time.' };
      if (!(price >= 0 && price < cfg.PRICES.CHILD_TICKET && Math.floor(price) === price)) return { ok: false, code: 'BAD_PRICE', error: 'The price per child must be less than ' + P.rupees(cfg.PRICES.CHILD_TICKET) + '.' };
      if (uses !== null && !(uses >= 1 && uses <= 10000 && Math.floor(uses) === uses)) return { ok: false, code: 'BAD_USES', error: 'Uses per code must be 1 or more (leave it empty for no limit).' };
      var minKids = p.minKids === '' || p.minKids === null || p.minKids === undefined ? 1 : Number(p.minKids);
      if (!(minKids >= 1 && minKids <= 40 && Math.floor(minKids) === minKids)) return { ok: false, code: 'BAD_MIN', error: 'Min kids must be 1 to 40.' };
      var slotIds = couponSlots(p.slots);
      var badSlot = slotIds && slotIds.filter(function (id) { return !db.slots.some(function (x) { return x.id === id; }); })[0];
      if (badSlot) return { ok: false, code: 'BAD_SLOT', error: 'There is no slot ' + badSlot + '.' };
      var taken = {};
      db.coupons.concat(cfg.PRICES.GROUP_DEALS || []).forEach(function (c) { taken[couponKey(c.code)] = true; });
      Object.keys(cfg.PARTNERS || {}).forEach(function (k) { taken[couponKey(cfg.PARTNERS[k].code)] = true; });
      if (custom && taken[couponKey(custom)]) return { ok: false, code: 'CODE_TAKEN', error: custom + ' already exists.' };
      var note = String(p.note || '').trim().slice(0, 80), made = [], skipped = [];
      if (names) {
        names.forEach(function (n) { var c = nameCode(n, sfx); if (taken[couponKey(c)]) { skipped.push(c); return; } taken[couponKey(c)] = true; made.push({ code: c, note: n }); });
      } else if (custom) {
        made.push({ code: custom, note: note });
      } else {
        var prefix = String(p.prefix || 'XMAS').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'XMAS';
        var CH = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
        while (made.length < cnt) {
          var nc = prefix + '-'; for (var q = 0; q < 5; q++) nc += CH.charAt(Math.floor(Math.random() * CH.length));
          if (!taken[couponKey(nc)]) { taken[couponKey(nc)] = true; made.push({ code: nc, note: note }); }
        }
      }
      made.forEach(function (m) { db.coupons.push({ code: m.code, childPrice: price, minKids: minKids, slots: slotIds, usesAllowed: uses, note: m.note, createdAt: new Date(now).toISOString() }); });
      out = { ok: true, codes: made.map(function (m) { return m.code; }), made: made, skipped: skipped, childPrice: price, usesAllowed: uses, minKids: minKids, slots: slotIds, note: note };
    } else if (p.action === 'adminUpdateCoupon') {
      var ids = couponSlots(p.slots), cu2 = db.coupons.filter(function (c) { return couponKey(c.code) === couponKey(p.code); })[0];
      if (ids && ids.some(function (id) { return !db.slots.some(function (x) { return x.id === id; }); })) return { ok: false, code: 'BAD_SLOT', error: 'There is no such slot.' };
      if (!cu2) return { ok: false, code: 'NOT_FOUND', error: 'No coupon code ' + String(p.code || '') + '.' };
      cu2.slots = ids;
      out = { ok: true, code: cu2.code, slots: ids };
    } else if (p.action === 'adminVerify') {
      var v = find(db, p.bookingId);
      if (!v || v.status !== 'Pending Verification') return { ok: false, code: 'BAD_STATE', error: 'Only bookings that are Pending Verification can be verified.' };
      v.status = 'Verified'; v.paymentStatus = 'Verified'; v.verifiedAmount = Number(p.verifiedAmount); v.verifiedAt = new Date(now).toISOString();
      if (p.note) v.adminNotes = (v.adminNotes ? v.adminNotes + '\n' : '') + p.note;
      out = { ok: true, emailSent: false, warning: 'Demo mode: no email was sent.' };
    } else if (p.action === 'adminReject') {
      var r = find(db, p.bookingId);
      if (!r) return { ok: false, code: 'NOT_FOUND', error: 'Booking not found.' };
      if (!String(p.reason || '').trim()) return { ok: false, code: 'NO_REASON', error: 'Add a reason for rejecting.' };
      r.status = 'Rejected'; r.paymentStatus = 'Rejected'; r.rejectionReason = p.reason;
      out = { ok: true };
    } else if (p.action === 'adminUpdateCapacity') {
      var cap = Number(p.capacity), sl2 = db.slots.filter(function (x) { return x.id === p.slotId; })[0];
      if (!sl2 || !(cap >= 0 && cap <= 1000 && Math.floor(cap) === cap)) return { ok: false, code: 'BAD_CAPACITY', error: 'Capacity must be a whole number from 0 to 1000.' };
      sl2.capacity = cap; out = { ok: true };
    } else if (p.action === 'staffCheck') {
      out = { ok: true };
    } else if (isStaff) {
      // Same rules as the check-in API in Code.gs.
      var m = String(p.bookingId || '').toUpperCase().match(/LH-[A-Z0-9]{3,12}/);
      if (!m) return { ok: false, code: 'BAD_ID', error: "That doesn't look like a booking ID. It starts with LH-." };
      var c = find(db, m[0]);
      if (!c) return { ok: false, code: 'NOT_FOUND', error: 'No booking found for ' + m[0] + '.' };
      if (p.action === 'checkin') {
        if (c.status !== 'Verified') return { ok: false, code: 'NOT_CONFIRMED', error: "This booking isn't confirmed, so it can't be checked in.", pass: entryPass(db, c) };
        if (c.checkedInAt) return { ok: true, already: true, pass: entryPass(db, c) };
        c.checkedInAt = new Date(now).toISOString();
        out = { ok: true, pass: Object.assign(entryPass(db, c), { verdict: 'checkedIn' }) };
      } else {
        if (p.action === 'checkinUndo') c.checkedInAt = '';
        out = { ok: true, pass: entryPass(db, c) };
      }
    } else {
      return { ok: false, code: 'BAD_ACTION', error: 'Unknown action.' };
    }
    save(db);
    return out;
  }

  /* Partners (config.js PARTNERS), as the backend does them: their price joins the deals; the booking keeps their name. */
  function partner(ref) {
    var key = String(ref || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    return (cfg.PARTNERS || {})[key] || null;
  }
  function slotDeals() {
    var out = {};
    Object.keys(cfg.SLOT_DEALS || {}).forEach(function (id) { var v = Number(cfg.SLOT_DEALS[id]); if (v > 0 && v < cfg.PRICES.CHILD_TICKET) out[id] = v; });
    return out;
  }
  function pricesFor(ref, coupon, slotId) {
    var pa = partner(ref), x = JSON.parse(JSON.stringify(cfg.PRICES));
    if (pa) x.GROUP_DEALS = [{ code: pa.code, minChildren: 1, childPrice: pa.childPrice }].concat(x.GROUP_DEALS || []);
    var sd = slotId && slotDeals()[slotId];
    if (sd) x.GROUP_DEALS = [{ code: 'SLOTDEAL', minChildren: 1, childPrice: sd }].concat(x.GROUP_DEALS || []);
    if (coupon && coupon.slots && coupon.slots.length && coupon.slots.indexOf(slotId) < 0) coupon = null; // not for this slot
    if (coupon) x.GROUP_DEALS = [{ code: coupon.code, minChildren: coupon.minKids || 1, childPrice: coupon.childPrice }].concat(x.GROUP_DEALS || []);
    return x;
  }

  /* Coupon codes, as the backend does them (checkCoupon_() in Code.gs). Generated on the admin page in demo mode too. */
  function couponKey(code) { return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
  function couponSlots(v) {
    var ids = (Array.isArray(v) ? v : String(v === null || v === undefined ? '' : v).split(/[,\s]+/)).map(function (x) { return String(x || '').trim().toUpperCase(); }).filter(Boolean);
    return ids.length ? ids : null;
  }
  function savedCoupon(b) { return b.coupon ? { code: b.coupon, childPrice: Number(b.couponPrice) } : null; }
  function couponUses(db, now, skipId) {
    var u = {};
    db.bookings.forEach(function (b) {
      if (!b.coupon || (skipId && b.bookingId === skipId)) return;
      var held = live(b, now);
      if (!(held || b.status === 'Verified' || b.status === 'Pending Verification')) return;
      var x = u[couponKey(b.coupon)] || (u[couponKey(b.coupon)] = { paid: 0, held: 0, total: 0 });
      if (held) x.held++; else x.paid++;
      x.total++;
    });
    return u;
  }
  function checkCoupon(db, raw, now, skipId) {
    var key = couponKey(raw);
    if (!key) return { ok: false, code: 'NO_COUPON', error: 'Enter your coupon code.' };
    var deal = (cfg.PRICES.GROUP_DEALS || []).filter(function (d) { return couponKey(d.code) === key; })[0];
    if (deal) return { ok: false, code: 'COUPON_AUTO', error: deal.code + ' is added by itself when you book ' + deal.minChildren + ' or more kids.' };
    var c = (db.coupons || []).filter(function (x) { return couponKey(x.code) === key; })[0];
    if (!c || !(c.childPrice >= 0 && c.childPrice < cfg.PRICES.CHILD_TICKET)) return { ok: false, code: 'COUPON_UNKNOWN', error: "This coupon code isn't valid. Check it and try again." };
    if (c.usesAllowed !== null && !(c.usesAllowed > 0)) return { ok: false, code: 'COUPON_OFF', error: 'This coupon code is no longer valid.' };
    var x = couponUses(db, now, skipId)[key];
    if (c.usesAllowed !== null && x && x.total >= c.usesAllowed) return { ok: false, code: 'COUPON_USED', error: c.usesAllowed === 1 ? 'This coupon code has already been used.' : 'This coupon code has been used up.' };
    return { ok: true, value: { code: c.code, childPrice: c.childPrice, minKids: c.minKids || 1, slots: c.slots || null } };
  }

  /* Demo mode's stand-in for Razorpay's checkout: "pays" straight away. For tests, window.LH_DEMO_PAY = 'fail' or 'dismiss'. */
  function DemoCheckout(opts) {
    var events = {};
    window.LH_DEMO_LAST_CHECKOUT = opts;
    this.on = function (name, fn) { events[name] = fn; };
    this.open = function () {
      setTimeout(function () {
        var mode = window.LH_DEMO_PAY || 'pay';
        if (mode === 'dismiss') { if (opts.modal && opts.modal.ondismiss) opts.modal.ondismiss(); return; }
        if (mode === 'fail') {
          // Razorpay keeps its window open after a failure (to retry); then the parent closes it.
          if (events['payment.failed']) events['payment.failed']({ error: { code: 'BAD_REQUEST_ERROR', reason: 'payment_failed', description: 'Demo: your bank declined the payment.' } });
          if (opts.modal && opts.modal.ondismiss) opts.modal.ondismiss();
          return;
        }
        opts.handler({ razorpay_payment_id: 'pay_DEMO' + Math.floor(100000 + Math.random() * 900000), razorpay_order_id: opts.order_id, razorpay_signature: 'demo' });
      }, 300);
    };
  }

  window.LH_API = { call: call, demo: demo, demoCheckout: DemoCheckout };
})();
