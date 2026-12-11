/* Booking flow: choose & pay (choices + UPI QR, or Razorpay's checkout, on one page) → details (+ proof for UPI) → ticket. */
(function () {
  var cfg = window.LH_CONFIG;
  var P = window.LH_PRICING;
  var API = window.LH_API;
  var $ = function (id) { return document.getElementById(id); };
  // A partner's page (lilhoppers.co/bhuvya) keeps its own booking-in-progress, so her price never carries over to book.html.
  var SLOT_CODE = 'SLOTDEAL'; // the slot discount's code in the amounts; shown as "Slot discount"
  var KEY = 'lh_booking_v1' + (window.LH_REF ? '_' + window.LH_REF.slug : '');
  var STEPS = ['choose', 'details', 'done', 'paid']; // 'paid': paid online, the end (the steps bar isn't shown)
  // Analytics (assets/js/analytics.js): booking steps as GA4 events, and markers in session recordings.
  var T = window.LH_TRACK || { track: function () {}, once: function () {}, tag: function () {}, order: function () { return {}; } };

  if (API.demo) $('demoBanner').hidden = false;

  var state = {
    step: 'choose', slots: [], slotId: null, children: 1, extraParent: false,
    giftOn: false, photoOk: true, hold: null, holdStale: false, result: null, shot: null,
    email: '', phone: '', pay: '', childNames: [], coupon: null
  };
  try {
    var saved = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    if (saved && (saved.hold || saved.result)) Object.assign(state, saved);
    else if (saved) { // keep the details typed so far (contact, children's names, coupon)
      state.email = saved.email || ''; state.phone = saved.phone || ''; state.coupon = saved.coupon || null;
      state.childNames = saved.childNames || saved.giftNames || [];
    }
  } catch (e) { /* ignore */ }
  state.email = state.email || ''; state.phone = state.phone || '';
  state.childNames = state.childNames || state.giftNames || []; delete state.giftNames; // saved before child names were asked
  // book.html?pay=razorpay tries online payment while Razorpay has test keys; ?pay=upi forces the QR. (Live keys: everyone pays online.)
  var payParam = (location.search.match(/[?&]pay=(razorpay|upi)\b/) || [])[1];
  if (payParam) state.pay = payParam;

  function persist() {
    try {
      sessionStorage.setItem(KEY, JSON.stringify({
        step: state.step, slotId: state.slotId, children: state.children, extraParent: state.extraParent,
        giftOn: state.giftOn, hold: state.hold, holdStale: state.holdStale, result: state.result,
        email: state.email, phone: state.phone, pay: state.pay, childNames: state.childNames, coupon: state.coupon
      }));
    } catch (e) { /* private mode */ }
  }

  /* ---------------- helpers ---------------- */
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function admitLabel(children, extraParent) {
    return plural(children, 'kid', 'kids') + ' + ' + plural(children + (extraParent ? 1 : 0), 'parent', 'parents');
  }
  // The Santa gift is per child: ticking it gives every child a gift (each with their name).
  function giftQty() { return state.giftOn ? state.children : 0; }
  // Santa gift bookings closed (config.js GIFTS_OPEN: false): the add-on is greyed out with "too late to book". A booking
  // already paid with gifts keeps them.
  var GIFTS_CLOSED = cfg.GIFTS_OPEN === false;
  function giftsClosed() { return GIFTS_CLOSED && !locked(); }
  // The server's prices win (from 'availability'), so the summary always matches the amount in the QR.
  // On a partner's page (lilhoppers.co/bhuvya, see ref.js): their price joins the deals; the backend charges it too.
  var REF = window.LH_REF;
  if (REF) T.tag('ref', REF.slug);
  var PARTNER_CODES = Object.keys(cfg.PARTNERS || {}).map(function (k) { return cfg.PARTNERS[k].code; });
  function couponFitsSlot(id) { var sl = state.coupon && state.coupon.slots; return !sl || !sl.length || (!!id && sl.indexOf(id) >= 0); }
  // The coupon's price on the buttons of the slots it's limited to (when it's lower than their slot discount).
  function couponSlotPrice(id) {
    var c = state.coupon, sl = c && c.slots;
    if (!sl || !sl.length || sl.indexOf(id) < 0) return 0;
    var sd = slotDealPrice(id);
    return !sd || c.childPrice < sd ? c.childPrice : 0;
  }
  function slotStarts(ids) {
    return state.slots.filter(function (s) { return ids.indexOf(s.id) >= 0; }).map(function (s) { return String(s.time).split(' – ')[0]; });
  }
  function slotDealPrice(id) { var v = Number(id && state.slotDeals && state.slotDeals[id]); return v > 0 ? v : 0; }
  function priceList() {
    var p = state.prices || cfg.PRICES;
    var has = (p.GROUP_DEALS || []).some(function (d) { return REF && d.code === REF.code; });
    p = REF && !has ? REF.prices(p) : p;
    // The slot discount for the chosen slot (2:00 PM, 5:30 PM) joins the deals, after a coupon.
    var sd = slotDealPrice(state.slotId);
    if (sd) {
      p = JSON.parse(JSON.stringify(p));
      p.GROUP_DEALS = [{ code: SLOT_CODE, minChildren: 1, childPrice: sd }].concat(p.GROUP_DEALS || []);
    }
    // A coupon code's price joins the deals too (first, so it wins a tie); the lowest price that applies wins.
    // A code for some slots only (LILHOP: 2:00 PM and 5:30 PM) counts only when one of them is chosen.
    if (state.coupon && couponFitsSlot(state.slotId)) {
      p = JSON.parse(JSON.stringify(p));
      p.GROUP_DEALS = [{ code: state.coupon.code, minChildren: state.coupon.minKids || 1, childPrice: state.coupon.childPrice }].concat(p.GROUP_DEALS || []);
    }
    return p;
  }
  function localAmounts() { return P.computeAmounts(priceList(), state.children, state.extraParent, giftQty()); }
  function slotById(id) { return state.slots.filter(function (s) { return s.id === id; })[0]; }
  function showError(el, msg) { el.textContent = msg || ''; el.hidden = !msg; }

  function renderLines(dl, a) {
    var rows = [[plural(a.children, 'kid', 'kids') + ' + ' + plural(a.children, 'parent', 'parents'), P.rupees(a.discount ? a.ticketsAtFull : a.ticketSubtotal)]];
    if (a.extraParent) rows.push(['Extra parent', P.rupees(a.extraParentCharge)]);
    if (a.giftQty) rows.push(['Gift from Santa × ' + a.giftQty, P.rupees(a.giftSubtotal)]);
    if (a.bookingFee) rows.push(['Booking & support fee', P.rupees(a.bookingFee)]);
    // Group deal, applied automatically: shown last, just above the total.
    var isCoupon = state.coupon && a.couponCode === state.coupon.code;
    if (a.discount) rows.push([isCoupon ? 'Coupon ' + a.couponCode : a.couponCode === SLOT_CODE ? 'Slot discount' : 'Code ' + a.couponCode + ' auto-applied', '−' + P.rupees(a.discount), 'bk-line-deal']);
    dl.innerHTML = '';
    rows.forEach(function (r) {
      var d = document.createElement('div');
      if (r[2]) d.className = r[2];
      var dt = document.createElement('dt'); dt.textContent = r[0];
      var dd = document.createElement('dd'); dd.textContent = r[1];
      d.appendChild(dt); d.appendChild(dd); dl.appendChild(d);
    });
  }

  function fill(name, value) {
    document.querySelectorAll('[data-fill="' + name + '"]').forEach(function (el) { el.textContent = value; });
  }

  /* ---------------- step switching ---------------- */
  function go(step, opts) {
    state.step = step;
    persist();
    T.tag('booking_step', step);
    STEPS.forEach(function (s) { $('step-' + s).hidden = s !== step; });
    var idx = STEPS.indexOf(step);
    // Paying online is one step (choose & pay, then "payment received"), so the 1-2-3 bar is only for the UPI QR route.
    document.querySelector('.bk-steps').hidden = step === 'paid' || (state.hold ? !!state.hold.razorpay : expectOnline());
    document.querySelectorAll('.bk-steps li').forEach(function (li, i) {
      li.classList.toggle('is-current', i === idx);
      li.classList.toggle('is-done', i < idx);
      if (i === idx) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
    if (step === 'details') renderDetails();
    if (step === 'done') renderDone();
    if (step === 'paid') renderPaid();
    if (step === 'choose') renderChoose();
    if (!(opts && opts.quiet)) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      var h = $('step-' + step).querySelector('h1');
      if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
    }
  }

  /* ---------------- step 1: choose & pay ---------------- */
  // A live hold is one the server is holding for the current choices. After a change that couldn't be
  // held (e.g. not enough places), the hold is "stale": the QR is hidden until they tap Pay again.
  function live() { return !!(state.hold && !state.holdStale); }
  // Before the first hold: will this booking pay online? (config.js ONLINE_PAYMENTS; ?pay=upi forces the QR; demo mode only with ?pay=razorpay)
  function expectOnline() { return API.demo ? state.pay === 'razorpay' : !!cfg.ONLINE_PAYMENTS && state.pay !== 'upi'; }
  // Paying online: the hold came with a Razorpay order, so the panel shows a Pay button instead of the QR.
  function online() { return live() && !!state.hold.razorpay; }
  // Once Razorpay says it's paid (or while we confirm it), the choices can't change any more.
  function locked() { return !!(state.hold && (state.hold.paid || state.hold.paying)); }
  function mySlot(id) { return live() && state.hold.slot.id === id; }

  /* The slots show straight away: the last answer from the backend saved on this device (so sold-out slots show
     as sold out), or the slot list in config.js. The live answer, a few seconds later, updates them. The places are
     checked again when they tap Pay, so a slot that sold out in the meantime can't be overbooked. */
  var SLOT_CACHE = 'lh_slots_v1';
  function cachedSlots() {
    try {
      var c = JSON.parse(localStorage.getItem(SLOT_CACHE));
      if (c && c.slots && c.slots.length && Date.now() - c.at < 6 * 3600000) return c;
    } catch (e) { /* no storage */ }
    return null;
  }
  var cached = cachedSlots();
  state.slots = cached ? cached.slots : (cfg.SLOTS || []).map(function (s) { return { id: s.id, label: s.label, time: s.time, soldOut: !!s.soldOut }; });
  (cfg.SLOTS || []).forEach(function (c) { // a slot closed in config.js shows Sold Out at once, even over an older saved answer
    if (!c.soldOut) return;
    state.slots.forEach(function (s) { if (s.id === c.id) s.soldOut = true; });
    if (state.slotId === c.id && !(state.hold && !state.holdStale && state.hold.slot && state.hold.slot.id === c.id)) state.slotId = null;
  });
  // Slot discount ({ S1: 699, S3: 699 }): shown straight away from config.js (kept in step with Code.gs), so the ₹699
  // tags are there as the page opens; the backend's answer then replaces it, and Pay always charges the backend's price.
  state.slotDeals = cfg.SLOT_DEALS || {};
  if (couponRedundant(state.coupon) && !locked()) state.coupon = null; // e.g. LILHOP saved from before the slot discount
  if (cached && cached.prices) {
    // Saved prices never carry a partner's price over to a visit without their link.
    state.prices = JSON.parse(JSON.stringify(cached.prices));
    state.prices.GROUP_DEALS = (state.prices.GROUP_DEALS || []).filter(function (d) { return PARTNER_CODES.indexOf(d.code) < 0; });
  }

  function loadAvailability() {
    if (!state.slots.length) $('slotList').innerHTML = '<p class="bk-muted">Loading slots…</p>';
    API.call('availability', { ref: REF ? REF.slug : undefined }).then(function (res) {
      if (!res.ok && state.slots.length) return; // keep showing the slots; Pay checks the places anyway
      if (!res.ok) {
        $('slotList').innerHTML = '';
        var p = document.createElement('p'); p.className = 'bk-error'; p.textContent = res.error || 'Could not load the slots.';
        var b = document.createElement('button'); b.type = 'button'; b.className = 'bk-link'; b.textContent = 'Try again'; b.onclick = loadAvailability;
        $('slotList').appendChild(p); $('slotList').appendChild(b);
        return;
      }
      state.slots = res.slots;
      if (res.prices) state.prices = res.prices;
      state.slotDeals = res.slotDeals || {};
      if (couponRedundant(state.coupon) && !locked()) { state.coupon = null; persist(); }
      try { localStorage.setItem(SLOT_CACHE, JSON.stringify({ at: Date.now(), slots: res.slots, prices: res.prices, slotDeals: state.slotDeals })); } catch (e) { /* no storage */ }
      var sel = slotById(state.slotId);
      if (sel && sel.soldOut && !mySlot(sel.id)) state.slotId = null;
      renderChoose();
      if (state.step === 'choose') T.once('view_item', T.order(localAmounts(), {}));
    });
  }

  function renderSlots() {
    var box = $('slotList');
    if (!state.slots.length) return;
    box.innerHTML = '';
    box.setAttribute('role', 'radiogroup');
    box.setAttribute('aria-label', 'Time slots');
    state.slots.forEach(function (s) {
      var sold = s.soldOut && !mySlot(s.id); // the places they're holding don't count against them
      var label = document.createElement('label');
      label.className = 'bk-slot' + (sold ? ' is-sold' : '');
      var input = document.createElement('input');
      input.type = 'radio'; input.name = 'slot'; input.value = s.id;
      input.disabled = !!sold;
      input.checked = state.slotId === s.id;
      input.addEventListener('change', function () {
        state.slotId = s.id; showError($('chooseError'), ''); changed(true);
        T.track('slot_select', { slot: s.label });
        T.once('add_to_cart', T.order(localAmounts(), { slot: s.label }));
      });
      // Just the start time on the button ("2:00 PM"); the full slot is in its label for screen readers and in the summary.
      var time = document.createElement('span'); time.className = 'bk-slot-time'; time.textContent = String(s.time).split(' – ')[0];
      var deal = !sold && (couponSlotPrice(s.id) || slotDealPrice(s.id));
      input.setAttribute('aria-label', s.label + ', ' + s.time + (deal ? ', slot discount ' + P.rupees(deal) + ' per child' : ''));
      label.appendChild(input); label.appendChild(time);
      if (deal) { var tag = document.createElement('span'); tag.className = 'bk-slot-deal'; tag.textContent = P.rupees(deal); label.appendChild(tag); }
      if (sold) {
        var badge = document.createElement('span'); badge.className = 'bk-slot-badge'; badge.textContent = 'Sold Out';
        label.appendChild(badge);
        label.setAttribute('aria-disabled', 'true');
      }
      box.appendChild(label);
    });
  }

  function renderChoose() {
    renderSlots();
    var n = state.children;
    $('kidsCount').textContent = n;
    $('kidsMinus').disabled = n <= 1;
    $('kidsPlus').disabled = n >= cfg.MAX_CHILDREN;
    $('kidsNote').textContent = admitLabel(n, state.extraParent);
    renderDeal(n);
    $('extraParent').checked = state.extraParent;
    if (giftsClosed()) state.giftOn = false;
    $('giftOn').checked = state.giftOn;
    $('giftOn').disabled = giftsClosed();
    $('giftClosed').hidden = !giftsClosed();
    document.querySelector('.bk-addon-gift').classList.toggle('is-closed', giftsClosed());
    $('photoOk').checked = !!state.photoOk;
    renderChildNames();
    renderSummary();
  }

  /* Each child's name, asked in "Your details" before Pay: for check-in and for Santa (one gift per child, so the
     Gift Names column gets the same names when the gift is ticked). */
  var NAME_MSG_ONE = "Add your child's name.", NAME_MSG_MANY = "Add each child's name.";
  function childNameList() { return state.childNames.slice(0, state.children).map(function (n) { return String(n || '').trim(); }); }
  function giftNameList() { return childNameList().slice(0, giftQty()); }
  // Sent with a hold only when every child has a name: adding a child while paying still updates the total, and
  // Pay asks for the new name (and saves it) before taking the payment.
  function childNamesReady() { var n = childNameList(); return n.length === state.children && n.every(Boolean) ? n : undefined; }
  function renderChildNames() {
    var box = $('childNames'), q = state.children;
    if (box.children.length !== q) {
      box.innerHTML = '';
      for (var i = 0; i < q; i++) {
        var f = document.createElement('div'); f.className = 'bk-field';
        var l = document.createElement('label'); l.htmlFor = 'childName' + i;
        l.textContent = q === 1 ? "Child's name" : 'Child ' + (i + 1) + "'s name";
        var inp = document.createElement('input');
        inp.id = 'childName' + i; inp.type = 'text'; inp.maxLength = 40; inp.required = true;
        inp.autocomplete = 'off'; inp.autocapitalize = 'words'; inp.placeholder = 'First name is fine';
        inp.value = state.childNames[i] || '';
        (function (idx) {
          inp.addEventListener('input', function (e) {
            state.childNames[idx] = e.target.value;
            e.target.removeAttribute('aria-invalid');
            var msg = $('chooseError').textContent;
            if ((msg === NAME_MSG_ONE || msg === NAME_MSG_MANY) && childNamesReady()) showError($('chooseError'), '');
            persist();
          });
        })(i);
        f.appendChild(l); f.appendChild(inp); box.appendChild(f);
      }
    }
  }
  function needChildNames() {
    var names = childNameList();
    var empty = names.indexOf('');
    if (empty < 0 && names.length === state.children) return false;
    if (empty < 0) empty = names.length;
    T.track('booking_error', { step: state.step, reason: 'no_child_name' });
    var inp = $('childName' + empty);
    if (inp) { inp.setAttribute('aria-invalid', 'true'); inp.focus(); }
    showError($('chooseError'), state.children === 1 ? NAME_MSG_ONE : NAME_MSG_MANY);
    return true;
  }
  // What the hold was saved with: the confirmation email and the children's names go from there.
  function holdKey() { return state.email + '|' + state.phone + '|' + childNameList().join('\u0001'); }
  // The same key for what a createHold call actually sends. Gift names go only when every one is filled in, so a hold
  // sent without them never matches holdKey(): Pay saves the names before taking the payment.
  function sentKey(names) { return state.email + '|' + state.phone + '|' + (names ? names.join('\u0001') : '\u0000'); }

  /* Group deals, under "1 kid + 1 parent": what's applied now, and what the next one is. */
  function renderDeal(n) {
    var prices = priceList();
    var deals = (prices.GROUP_DEALS || []).slice().sort(function (a, b) { return a.minChildren - b.minChildren; });
    var box = $('kidsDeal');
    if (!deals.length) { box.hidden = true; return; }
    var now = P.groupDeal(prices, n);
    var next = deals.filter(function (d) { return d.minChildren > n && (!now || d.childPrice < now.childPrice); })[0];
    var parts = [];
    if (now) parts.push(now.code === SLOT_CODE ? '<strong>Slot discount</strong>: ' + P.rupees(now.childPrice) + ' per child'
      : '<strong>' + esc(now.code) + '</strong> applied: ' + P.rupees(now.childPrice) + ' per child');
    if (next) parts.push((now ? '' : 'Book ') + next.minChildren + '+ kids for ' + P.rupees(next.childPrice) + ' each' + (now ? '' : ' (' + esc(next.code) + ')'));
    box.innerHTML = parts.join(' · ');
    box.classList.toggle('is-on', !!now);
    box.hidden = !parts.length;
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function renderSummary() {
    var a = localAmounts();
    renderLines($('chooseLines'), a);
    $('chooseTotal').textContent = P.rupees(a.total);
    $('sumPeek').textContent = P.rupees(a.total);
    $('toPayAmount').textContent = P.rupees(a.total);
    var s = slotById(state.slotId);
    $('chooseSlotLine').hidden = !s;
    if (s) $('chooseSlotLine').textContent = s.label + ' · ' + s.time + ' · ' + cfg.EVENT_DATE;
    renderPayPanel();
    renderCoupon();
  }

  /* ---------------- coupon code ---------------- */
  // "Have a coupon code?" opens the field; Apply checks the code (checkCoupon) and its price joins the deals.
  // The code goes with the hold, and the backend checks it again when they tap Pay. book.html?coupon=CODE applies it.
  var couponOpen = false, couponNote = '';
  // A code that only works at slots the slot discount already prices as low adds nothing (LILHOP: ₹699 at 2:00 PM and
  // 5:30 PM, which are ₹699 for everyone): it's dropped quietly, and typing it says so in grey instead of a red error.
  function couponRedundant(c) {
    var sl = c && c.slots;
    return !!(sl && sl.length) && sl.every(function (id) { var d = slotDealPrice(id); return d && d <= c.childPrice; });
  }
  function couponError(msg) { showError($('couponError'), msg); $('couponInput').setAttribute('aria-invalid', msg ? 'true' : 'false'); }
  function nb(t) { return esc(t).replace(/ /g, '&nbsp;'); } // keeps "4:00 PM" on one line
  function renderCoupon() {
    var c = state.coupon, lock = locked(), note = !c && !lock && couponNote;
    $('couponOpen').hidden = !!c || !!note || lock || couponOpen;
    $('couponOpen').setAttribute('aria-expanded', String(couponOpen));
    $('couponForm').hidden = !!c || !!note || lock || !couponOpen;
    $('couponOn').hidden = !c && !note;
    $('couponRemove').hidden = lock;
    $('couponRemove').textContent = note ? 'OK' : 'Remove';
    if (note) { // e.g. LILHOP isn't needed: 2:00 PM and 5:30 PM are already ₹699.
      $('couponOn').classList.add('is-idle'); $('couponOn').classList.remove('is-bad');
      $('couponOnText').innerHTML = note;
      return;
    }
    if (!c) return;
    var a = localAmounts();
    var used = a.couponCode === c.code;
    var min = c.minKids || 1;
    var fits = couponFitsSlot(state.slotId), wrongSlot = !used && !fits && !!state.slotId;
    $('couponOn').classList.toggle('is-idle', !used && !wrongSlot);
    $('couponOn').classList.toggle('is-bad', wrongSlot);
    $('couponOnText').innerHTML = used
      ? '✓ <strong>' + esc(c.code) + '</strong> applied'
      : wrongSlot // in red: LILHOP is not valid for the 4:00 PM slot. Use it at 2:00 PM or 5:30 PM.
        ? '<strong>' + esc(c.code) + '</strong> is not valid for the ' + nb(slotStarts([state.slotId])[0] || 'chosen') + ' slot.'
          + (slotStarts(c.slots).length ? ' Use it at ' + slotStarts(c.slots).map(nb).join(' or ') + '.' : '')
      : !fits // before a slot is picked: LILHOP: ₹699 each at 2:00 PM and 5:30 PM
        ? '<strong>' + esc(c.code) + '</strong>: ' + P.rupees(c.childPrice) + ' each at ' + esc(slotStarts(c.slots).join(' and ') || 'some slots')
      : state.children < min // e.g. MOMHOP: ₹699 each from 7 kids
        ? '<strong>' + esc(c.code) + '</strong>: ' + P.rupees(c.childPrice) + ' each when you book ' + min + '+ kids'
        : '<strong>' + esc(c.code) + '</strong> not needed: ' + (a.couponCode === SLOT_CODE ? 'the slot discount is lower' : esc(a.couponCode) + ' is lower');
  }
  function applyCoupon(code) {
    code = String(code || '').trim();
    if (!code) { couponError('Enter your coupon code.'); $('couponInput').focus(); return; }
    var btn = $('couponApply');
    btn.disabled = true; btn.textContent = 'Checking…';
    API.call('checkCoupon', { coupon: code, previousBookingId: live() ? state.hold.bookingId : undefined }).then(function (res) {
      btn.disabled = false; btn.textContent = 'Apply';
      if (!res.ok) { couponError(res.error || "We couldn't check this code. Please try again."); T.track('coupon_error', { reason: res.code || 'error' }); return; }
      couponOpen = false; couponError(''); $('couponInput').value = '';
      if (couponRedundant(res.coupon)) {
        var sl = res.coupon.slots;
        couponNote = '<strong>' + esc(res.coupon.code) + '</strong> isn\u2019t needed: ' + slotStarts(sl).map(nb).join(' and ')
          + (sl.length > 1 ? ' are' : ' is') + ' already ' + P.rupees(Math.max.apply(null, sl.map(slotDealPrice))) + '.';
        state.coupon = null; T.track('coupon_not_needed', { coupon: res.coupon.code }); changed();
        return;
      }
      state.coupon = res.coupon; couponNote = '';
      if ($('chooseError').getAttribute('data-coupon')) { showError($('chooseError'), ''); $('chooseError').removeAttribute('data-coupon'); }
      T.track('coupon_applied', { coupon: res.coupon.code });
      changed();
    });
  }
  $('couponOpen').addEventListener('click', function () {
    couponOpen = true; couponNote = ''; renderCoupon(); $('couponInput').focus(); T.track('coupon_open');
  });
  $('couponApply').addEventListener('click', function () { applyCoupon($('couponInput').value); });
  $('couponInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); applyCoupon(this.value); } });
  $('couponInput').addEventListener('input', function () { if (!$('couponError').hidden) couponError(''); });
  $('couponRemove').addEventListener('click', function () {
    if (couponNote && !state.coupon) { couponNote = ''; renderCoupon(); return; } // "OK" on the grey note
    state.coupon = null; T.track('coupon_removed'); changed();
  });

  /* Any change to the choices. Once they're paying, the hold (and the QR) follows the change. */
  function changed(slotOnly) {
    if (locked()) return;
    persist();
    if (slotOnly) { renderDeal(state.children); renderSummary(); } else renderChoose(); // the slot can change the price (slot discount)
    if (live()) scheduleRehold();
  }

  function setChildren(n) {
    n = Math.max(1, Math.min(cfg.MAX_CHILDREN, n));
    state.children = n;
    changed();
  }

  // Order summary: folded to its total on phones (the arrow opens it); always open on wider screens (CSS).
  $('sumToggle').addEventListener('click', function () {
    var open = !$('chooseCard').classList.contains('is-open');
    $('chooseCard').classList.toggle('is-open', open);
    this.setAttribute('aria-expanded', String(open));
    if (open) T.track('summary_open');
  });

  $('kidsMinus').addEventListener('click', function () { setChildren(state.children - 1); T.track('kids_change', { children: state.children }); });
  $('kidsPlus').addEventListener('click', function () { setChildren(state.children + 1); T.track('kids_change', { children: state.children }); });
  $('extraParent').addEventListener('change', function (e) { state.extraParent = e.target.checked; changed(); if (e.target.checked) T.track('add_extra_parent'); });
  $('giftOn').addEventListener('change', function (e) { state.giftOn = e.target.checked; changed(); if (e.target.checked) T.track('add_santa_gift'); });

  $('photoOk').addEventListener('change', function (e) {
    state.photoOk = e.target.checked;
    if (!state.photoOk) T.track('consent_unticked');
    $('consentRow').classList.remove('bk-nudge');
    if (state.photoOk && $('chooseError').textContent === CONSENT_MSG) showError($('chooseError'), '');
  });
  var CONSENT_MSG = 'Tick the box above to agree to the terms & conditions.';
  function needConsent() {
    if (state.photoOk) return false;
    T.track('booking_error', { step: state.step, reason: 'no_consent' });
    $('consentRow').classList.add('bk-nudge'); $('photoOk').focus(); showError($('chooseError'), CONSENT_MSG);
    return true;
  }

  // "terms & conditions" opens the details: a popup on desktop, a bottom sheet on phones (CSS decides).
  var consentDlg = $('consentDlg');
  $('consentInfo').addEventListener('click', function (e) {
    e.preventDefault(); // don't tick the box just by opening the details
    T.track('consent_info_open');
    if (consentDlg.showModal) consentDlg.showModal(); else consentDlg.setAttribute('open', '');
  });
  function closeConsent() { if (consentDlg.close) consentDlg.close(); else consentDlg.removeAttribute('open'); }
  $('consentClose').addEventListener('click', closeConsent);
  consentDlg.addEventListener('click', function (e) { if (e.target === consentDlg) closeConsent(); }); // tap outside
  $('consentAgree').addEventListener('click', function () {
    $('photoOk').checked = true;
    $('photoOk').dispatchEvent(new Event('change'));
    closeConsent();
  });

  /* Contact: email and phone are needed before the QR, so every booking that might get paid can be
     confirmed (or followed up) even if the parent closes the page after paying. */
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  function phoneDigits(v) { var d = String(v || '').replace(/\D/g, ''); return d.length === 12 && d.indexOf('91') === 0 ? d.slice(2) : d; }
  function prettyPhone(d) { return d.length > 5 ? d.slice(0, 5) + ' ' + d.slice(5) : d; }
  var CONTACT_MSGS = { email: 'Add a valid email address.', phone: 'Add a 10-digit mobile number.', emailTypo: 'Please check your email address.' };
  function contactProblem() {
    if (emailTypo()) return 'emailTypo';
    if (!EMAIL_RE.test(state.email) || state.email.length > 120) return 'email';
    if (!/^[6-9]\d{9}$/.test(state.phone)) return 'phone';
    return '';
  }
  function needContact() {
    var id = contactProblem();
    if (!id) return false;
    T.track('booking_error', { step: state.step, reason: id });
    var field = $(id === 'phone' ? 'phone' : 'email');
    field.setAttribute('aria-invalid', 'true'); field.focus();
    if (id === 'emailTypo') { renderEmailHint(true); $('emailHint').scrollIntoView({ block: 'center', behavior: 'smooth' }); }
    showError($('chooseError'), CONTACT_MSGS[id]);
    return true;
  }

  /* Email typos (see emailcheck.js): "Did you mean renuka@gmail.com?" under the field, with a one-tap fix.
     An address that can't work (gmail.vom, yahoo.co.com) has to be changed; a likely typo (gmial.com) can be kept
     with "No, mine is right". Pay waits until it's sorted, so the confirmation and entry QR reach the parent. */
  var EC = window.LH_EMAIL_CHECK, emailKept = '', emailHintTimer = null;
  function emailTypo() {
    var s = EC && EC.suggest(state.email);
    return s && !(s.sure === false && emailKept === state.email) ? s : null;
  }
  function renderEmailHint(force) {
    var box = $('emailHint'), s = emailTypo();
    if (!s) { box.hidden = true; box.innerHTML = ''; return; }
    if (!force && box.getAttribute('data-for') === state.email && !box.hidden) return;
    var at = function (e) { return '@' + e.split('@')[1]; };
    var opts = s.options;
    box.innerHTML = '<p>Did you mean ' + opts.map(function (o) { return '<strong>' + esc(o) + '</strong>'; }).join(' or ') + '?</p>' +
      '<div class="bk-email-hint-btns">' +
      opts.map(function (o) { return '<button type="button" class="bk-hint-use" data-email="' + esc(o) + '">' + (opts.length > 1 ? 'Use ' + esc(at(o)) : 'Yes, use it') + '</button>'; }).join('') +
      (s.sure ? '' : '<button type="button" class="bk-hint-keep">No, mine is right</button>') + '</div>';
    box.setAttribute('data-for', state.email);
    box.classList.toggle('is-sure', !!s.sure);
    if (box.hidden) T.track('email_suggest', { sure: s.sure ? 'yes' : 'no' });
    box.hidden = false;
  }
  $('emailHint').addEventListener('click', function (e) {
    var use = e.target.closest('.bk-hint-use'), keep = e.target.closest('.bk-hint-keep');
    if (use) {
      $('email').value = use.getAttribute('data-email'); state.email = $('email').value;
      T.track('email_suggest_used');
    } else if (keep) {
      emailKept = state.email; T.track('email_suggest_kept');
    } else return;
    contactEdited($('email'));
    renderEmailHint();
    if (use || keep) $('email').removeAttribute('aria-invalid');
  });
  // Checked when they leave the field, and after a pause in typing once the address looks complete.
  $('email').addEventListener('change', function () { renderEmailHint(); });
  $('email').addEventListener('blur', function () { renderEmailHint(); });
  $('email').value = state.email;
  $('phone').value = prettyPhone(state.phone);
  $('email').addEventListener('input', function (e) {
    state.email = e.target.value.trim(); contactEdited(e.target);
    var box = $('emailHint');
    if (!box.hidden && box.getAttribute('data-for') !== state.email) box.hidden = true;
    clearTimeout(emailHintTimer);
    emailHintTimer = setTimeout(function () { if (EMAIL_RE.test(state.email) || /@.+,/.test(state.email)) renderEmailHint(); }, 1200);
  });
  if (state.email) renderEmailHint(); // a typo saved from before
  $('phone').addEventListener('input', function (e) {
    e.target.value = e.target.value.replace(/[^\d +]/g, '').slice(0, 16);
    state.phone = phoneDigits(e.target.value); contactEdited(e.target);
  });
  function contactEdited(el) {
    el.removeAttribute('aria-invalid');
    var err = $('chooseError');
    if (err.textContent === CONTACT_MSGS.email || err.textContent === CONTACT_MSGS.phone || (err.textContent === CONTACT_MSGS.emailTypo && !emailTypo())) showError(err, '');
    persist();
  }

  /* Holding places: "Pay" asks for a hold; later changes update the same booking. */
  var holdSeq = 0, reholdTimer = null;
  function setUpdating(on) {
    $('payPanel').classList.toggle('is-updating', on);
    $('payUpdating').hidden = !on;
    $('paid').disabled = on;
    $('payOnline').disabled = on || payBusy;
    if (online()) setPayStatus(on ? 'Updating your total…' : '');
  }
  function scheduleRehold() {
    setUpdating(true);
    clearTimeout(reholdTimer);
    reholdTimer = setTimeout(requestHold, 450);
  }
  function requestHold(openAfter) {
    var err = $('chooseError');
    var seq = ++holdSeq;
    var first = !live();
    if (first) $('toPay').disabled = true;
    var names = childNamesReady();
    var sent = sentKey(names); // taken now: names or contact typed while this is on its way are not in it
    API.call('createHold', {
      slotId: state.slotId, children: state.children, extraParent: state.extraParent, giftQty: giftQty(),
      email: state.email, phone: state.phone, pay: state.pay || undefined, ref: REF ? REF.slug : undefined,
      childNames: names, giftNames: names && giftQty() ? names.slice(0, giftQty()) : undefined,
      coupon: state.coupon ? state.coupon.code : undefined,
      previousBookingId: state.hold ? state.hold.bookingId : undefined
    }).then(function (res) {
      if (seq !== holdSeq) return; // a newer change has been sent since
      $('toPay').disabled = false;
      setUpdating(false);
      if (!res.ok) {
        T.track('booking_error', { step: first ? 'hold' : 'update', reason: res.code || 'error' });
        if (res.code === 'BAD_EMAIL' || res.code === 'BAD_PHONE') { var f = $(res.code === 'BAD_EMAIL' ? 'email' : 'phone'); f.setAttribute('aria-invalid', 'true'); f.focus(); }
        if (res.code === 'SOLD_OUT') { var s = slotById(state.slotId); if (s) s.soldOut = true; state.slotId = null; }
        // The coupon stopped working (used meanwhile): it's taken off, and the price shown goes back.
        var couponGone = /^COUPON_|^NO_COUPON$/.test(res.code || '');
        if (couponGone) state.coupon = null;
        if (state.hold) state.holdStale = true;
        persist();
        renderChoose();
        showError(err, couponGone ? res.error + ' It has been taken off, so your total is now ' + P.rupees(localAmounts().total) + '.' : res.error);
        if (couponGone) err.setAttribute('data-coupon', '1'); else err.removeAttribute('data-coupon');
        return;
      }
      res.contact = sent; // what the booking was saved with (the confirmation email and the children's names)
      state.hold = res;
      state.holdStale = false;
      state.result = null;
      // First hold = the QR is on screen: 'begin_checkout'. Later changes while paying: 'update_order'.
      if (first) T.track('begin_checkout', T.order(res.amounts, { slot: res.slot.label }));
      else T.track('update_order', { currency: 'INR', value: res.amounts.total });
      showError(err, '');
      persist();
      renderSummary();
      if (first) $('payPanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      // Paying online: Razorpay's payment window opens straight away after "Pay".
      if (res.razorpay && (first || openAfter)) openCheckout();
    });
  }

  $('toPay').addEventListener('click', function () {
    if (!state.slotId) { showError($('chooseError'), 'Pick a time first.'); T.track('booking_error', { step: 'choose', reason: 'no_slot' }); return; }
    if (needChildNames()) return;
    if (needContact()) return;
    if (needConsent()) return;
    showError($('chooseError'), '');
    requestHold();
  });

  var timer = null, shownUri = null;
  function renderPayPanel() {
    var on = live();
    $('payPanel').hidden = !on;
    // The pay bar (sticky on phones) shows one button: Pay (no hold yet), Pay online (Razorpay), or Payment done (UPI QR).
    $('toPay').hidden = on;
    $('payOnline').hidden = !online();
    $('paid').hidden = !(on && !online());
    $('chooseCard').classList.toggle('has-pay', on);
    if (!on) { clearInterval(timer); shownUri = null; return; }
    var h = state.hold;
    fill('bookingId', h.bookingId);
    $('payPanel').classList.toggle('is-online', online());
    if (online()) {
      $('payOnlineAmount').textContent = P.rupees(h.amounts.total);
      if (shownUri !== h.razorpay.orderId) { shownUri = h.razorpay.orderId; startCountdown(); }
      return;
    }
    $('upiId').textContent = h.upi.id;
    $('qr').dataset.uri = h.upi.uri;
    $('payTotalNote').textContent = P.rupees(h.amounts.total);
    if (shownUri !== h.upi.uri) {
      shownUri = h.upi.uri;
      try {
        var qr = qrcode(0, 'M');
        qr.addData(h.upi.uri);
        qr.make();
        $('qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true, title: 'UPI QR code for ' + P.rupees(h.amounts.total) });
        $('qr').setAttribute('aria-label', 'UPI QR code to pay ' + P.rupees(h.amounts.total) + ' to ' + h.upi.id);
      } catch (e) {
        $('qr').textContent = 'QR code unavailable. Pay to the UPI ID instead.';
      }
      startCountdown();
    }
  }

  function startCountdown() {
    clearInterval(timer);
    var end = new Date(state.hold.holdExpiresAt).getTime();
    function tick() {
      var left = Math.max(0, end - Date.now());
      var m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
      $('countdown').textContent = m + ':' + (s < 10 ? '0' : '') + s;
      $('holdExpired').hidden = left > 0;
      if (left <= 0) { clearInterval(timer); T.once('hold_expired'); $('payOnline').disabled = true; }
    }
    tick();
    timer = setInterval(tick, 1000);
  }

  /* "Save QR image": UPI apps refuse payment links to a personal UPI ID, but scanning a saved QR from the
     gallery works. Phones get the share sheet (Save Image → Photos); others download a PNG. */
  function qrPng() {
    var h = state.hold, qr = qrcode(0, 'M');
    qr.addData(h.upi.uri); qr.make();
    var n = qr.getModuleCount(), cell = 14, quiet = 4 * cell, size = n * cell + quiet * 2;
    var c = document.createElement('canvas');
    c.width = size; c.height = size + 120;
    var x = c.getContext('2d');
    x.fillStyle = '#FFFFFF'; x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#000000';
    for (var r = 0; r < n; r++) for (var k = 0; k < n; k++) if (qr.isDark(r, k)) x.fillRect(quiet + k * cell, quiet + r * cell, cell, cell);
    x.fillStyle = '#2A1D45'; x.textAlign = 'center';
    x.font = '700 34px Nunito, Arial, sans-serif';
    x.fillText('Pay ' + P.rupees(h.amounts.total) + " to Lil' Hoppers", size / 2, size + 44);
    x.font = '600 26px Nunito, Arial, sans-serif'; x.fillStyle = '#5E5470';
    x.fillText('Booking ' + h.bookingId + ' · ' + h.upi.id, size / 2, size + 88);
    return new Promise(function (resolve) { c.toBlob(resolve, 'image/png'); });
  }
  $('saveQr').addEventListener('click', function () {
    var btn = this, name = state.hold.bookingId + '-pay.png';
    T.track('save_qr');
    qrPng().then(function (blob) {
      var file = window.File ? new File([blob], name, { type: 'image/png' }) : null;
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
        return navigator.share({ files: [file], title: "Lil' Hoppers payment QR" }).catch(function () {});
      }
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
      btn.textContent = 'Saved'; setTimeout(function () { btn.textContent = 'Save QR image'; }, 1800);
    });
  });

  $('copyUpi').addEventListener('click', function () {
    var btn = this;
    T.track('copy_upi_id');
    var done = function () { btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = 'Copy'; }, 1800); };
    if (navigator.clipboard) navigator.clipboard.writeText(state.hold.upi.id).then(done, done); else done();
  });
  $('paid').addEventListener('click', function () {
    if (needChildNames()) return; // edited after the QR appeared
    if (needContact()) return;
    if (needConsent()) return;
    if (state.hold.contact !== holdKey()) requestHold(); // save the edited names/contact with the booking (same total)
    T.track('add_payment_info', T.order(state.hold.amounts, { payment_type: 'UPI' }));
    go('details');
  });

  /* ---------------- paying online (Razorpay Standard Checkout) ---------------- */
  var payBusy = false; // the payment window is opening, open, or we're confirming the payment
  var PAY_HELP = "We couldn't confirm this payment. If money left your account, WhatsApp us on +91 96864 53295 with your booking ID and we'll sort it out.";
  function setPayStatus(msg, isError, retry) {
    var el = $('payStatus');
    el.textContent = msg || '';
    el.hidden = !msg;
    el.classList.toggle('is-error', !!isError);
    if (retry) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'bk-link bk-link-inline'; b.textContent = ' Try again';
      b.addEventListener('click', retry);
      el.appendChild(b);
    }
  }
  function setBusy(on) { payBusy = on; $('payOnline').disabled = on; }

  var checkoutLoading = null;
  function loadCheckout() {
    if (window.Razorpay) return Promise.resolve();
    if (API.demo) { window.Razorpay = API.demoCheckout; return Promise.resolve(); } // demo mode: a stand-in that "pays" at once
    if (!checkoutLoading) {
      checkoutLoading = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = 'https://checkout.razorpay.com/v1/checkout.js';
        s.onload = function () { if (window.Razorpay) resolve(); else reject(); };
        s.onerror = function () { checkoutLoading = null; s.remove(); reject(); };
        document.head.appendChild(s);
      });
    }
    return checkoutLoading;
  }

  function openCheckout() {
    var h = state.hold;
    if (!online() || payBusy || locked()) return;
    // Contact changed since the hold was made: save it first (the confirmation email goes to the saved one).
    if (h.contact !== holdKey()) { setUpdating(true); requestHold(true); return; }
    var left = Math.floor((new Date(h.holdExpiresAt).getTime() - Date.now()) / 1000);
    if (left < 30) { setPayStatus('Your hold is about to run out. Please start again.', true); return; }
    setBusy(true);
    setPayStatus('Opening the secure payment window…');
    T.track('add_payment_info', T.order(h.amounts, { payment_type: 'Razorpay' }));
    loadCheckout().then(function () {
      if (state.hold !== h) { setBusy(false); setPayStatus(''); return; } // changed while loading
      var rzp = new window.Razorpay({
        key: h.razorpay.keyId,
        order_id: h.razorpay.orderId,
        amount: h.razorpay.amount,
        currency: h.razorpay.currency,
        name: "Lil' Hoppers",
        description: 'Christmas Carnival · ' + h.slot.time + ' · ' + h.bookingId,
        image: new URL('../img/apple-touch-icon.png', document.querySelector('script[src*="js/book.js"]').src).href, // also right on lilhoppers.co/bhuvya
        prefill: { email: state.email, contact: '+91' + state.phone },
        notes: { booking_id: h.bookingId },
        theme: { color: '#4E2F92' },
        timeout: left, // the window closes when the hold runs out
        retry: { enabled: true },
        modal: {
          confirm_close: true,
          ondismiss: function () {
            if (h.paying) return;
            setBusy(false);
            if (!$('payStatus').classList.contains('is-error')) setPayStatus(''); // keep "the payment failed" showing
            T.track('payment_dismissed');
          }
        },
        handler: function (resp) { confirmPayment(resp); }
      });
      rzp.on('payment.failed', function (r) {
        var e = (r && r.error) || {};
        T.track('booking_error', { step: 'payment', reason: e.reason || e.code || 'failed' });
        setPayStatus((e.description ? e.description + ' ' : 'The payment failed. ') + 'You can try again, or use another UPI app or card.', true);
      });
      setPayStatus('');
      rzp.open();
    }, function () {
      // Razorpay didn't load (blocked or offline): this booking can still be paid with the UPI QR.
      T.track('booking_error', { step: 'payment', reason: 'checkout_load_failed' });
      setBusy(false);
      setPayStatus('');
      h.razorpay = null;
      persist();
      renderPayPanel();
      showError($('chooseError'), "Online payment didn't load, so please pay by UPI with the QR below.");
    });
  }
  $('payOnline').addEventListener('click', function () {
    if (needChildNames()) return;
    if (needContact()) return;
    if (needConsent()) return;
    openCheckout();
  });

  /* Razorpay says it's paid: check it with the booking system (signature + payment), then on to the names. */
  function confirmPayment(resp, tries) {
    tries = tries || 0;
    var h = state.hold;
    h.paying = { razorpay_payment_id: resp.razorpay_payment_id, razorpay_order_id: resp.razorpay_order_id, razorpay_signature: resp.razorpay_signature };
    persist();
    setBusy(true);
    setPayStatus('Payment received. Confirming your booking…');
    API.call('verifyPayment', Object.assign({ bookingId: h.bookingId }, h.paying)).then(function (res) {
      if (res.ok) {
        h.paid = { paymentId: res.paymentId || h.paying.razorpay_payment_id, status: res.status };
        delete h.paying;
        clearInterval(timer);
        T.track('purchase', T.order(res.amounts, { transaction_id: res.bookingId, payment_type: 'Razorpay' }));
        // That's it: no names or ticket step. The confirmation email (with the entry QR) has gone out.
        var a = res.amounts || h.amounts;
        state.result = { paid: true, bookingId: res.bookingId, email: state.email, slotTime: h.slot.time, admit: admitLabel(a.children, a.extraParent), total: a.total, gift: a.giftQty ? giftNameList().join(', ') : '' };
        persist();
        setBusy(false);
        setPayStatus('');
        go('paid');
        return;
      }
      var flaky = res.code === 'NETWORK' || res.code === 'BUSY' || res.code === 'SERVER_ERROR';
      if (flaky && tries < 3) { setTimeout(function () { confirmPayment(resp, tries + 1); }, 2000 * (tries + 1)); return; }
      T.track('booking_error', { step: 'payment', reason: res.code || 'error' });
      if (flaky) {
        // Paid, but the booking system can't be reached right now. It checks Razorpay every 10 minutes and emails the confirmation.
        setPayStatus('Your payment went through, but we couldn\'t reach the booking system. Your confirmation email will come within 15 minutes, or', true, function () { confirmPayment(resp); });
        return;
      }
      delete h.paying;
      persist();
      setBusy(false);
      setPayStatus(res.error || PAY_HELP, true);
    });
  }

  $('changeBooking').addEventListener('click', function () {
    T.track('start_again');
    if (state.hold) API.call('cancelHold', { bookingId: state.hold.bookingId });
    state.hold = null;
    state.holdStale = false;
    persist();
    renderChoose();
    loadAvailability();
  });

  /* ---------------- step 2: details ---------------- */
  function renderDetails() {
    var h = state.hold;
    if (!h) return go('choose');
    fill('total', P.rupees(h.amounts.total));
    fill('slotTime', h.slot.time);
    fill('admit', admitLabel(h.amounts.children, h.amounts.extraParent));
    var box = $('childFields');
    var n = h.amounts.children;
    if (box.children.length !== n) {
      var old = Array.prototype.map.call(box.querySelectorAll('input'), function (i) { return i.value; });
      box.innerHTML = '';
      for (var i = 0; i < n; i++) {
        var f = document.createElement('div'); f.className = 'bk-field';
        var lab = document.createElement('label'); lab.htmlFor = 'child' + i; lab.textContent = n === 1 ? "Child's name" : 'Child ' + (i + 1) + "'s name";
        var inp = document.createElement('input'); inp.id = 'child' + i; inp.maxLength = 60; inp.required = true; inp.autocomplete = 'off'; inp.value = old[i] || '';
        f.appendChild(lab); f.appendChild(inp); box.appendChild(f);
      }
    }
  }


  function readShot(file) {
    return new Promise(function (resolve, reject) {
      if (!/^image\//.test(file.type)) return reject('Please choose an image file.');
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var max = 1600, k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        var c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve({ name: file.name, mimeType: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.85).split(',')[1], previewUrl: url, img: img });
      };
      img.onerror = function () {
        if (file.size > 5 * 1024 * 1024) return reject('That image is too large. Please use one under 5 MB.');
        var fr = new FileReader();
        fr.onload = function () { resolve({ name: file.name, mimeType: file.type, data: String(fr.result).split(',')[1], previewUrl: '' }); };
        fr.onerror = function () { reject('We could not read that file.'); };
        fr.readAsDataURL(file);
      };
      img.src = url;
    });
  }

  /* Screenshot check: payee name, today's date, and a time close to now. */
  var checkSeq = 0;
  function showCheck(check) {
    var box = $('shotCheck');
    box.dataset.state = check.status;
    $('shotCheckText').textContent = check.message;
    $('shotPreview').classList.toggle('is-fail', check.status === 'fail');
  }
  function checkShot(shot) {
    var seq = ++checkSeq;
    shot.check = { status: 'checking', message: 'Checking the date and time on your screenshot…' };
    showCheck(shot.check);
    var opts = {
      payeeNames: cfg.PAYEE_NAMES || [], upiId: cfg.UPI_ID, toleranceMinutes: cfg.SCREENSHOT_TOLERANCE_MINUTES || 15,
      expectedAmount: state.hold && state.hold.amounts.total
    };
    var job = shot.img ? LH_SHOTCHECK.read(shot.img, opts) : Promise.resolve({
      status: 'unreadable', shows: '', minutesOff: null, problems: ['NOT_AN_IMAGE'], checkedAt: new Date().toISOString(),
      message: "We couldn't check this file automatically. You can still continue and we'll check it by hand.", summary: 'Not checked (file could not be read)'
    });
    job.then(function (res) {
      if (seq !== checkSeq || state.shot !== shot) return;
      T.track('screenshot_check', { result: res.status });
      shot.check = res;
      showCheck(res);
    });
  }
  ['pointerdown', 'focusin'].forEach(function (ev) { $('uploadBox').addEventListener(ev, function () { LH_SHOTCHECK.warmUp(); }, { once: true }); });

  $('shot').addEventListener('change', function (e) {
    var file = e.target.files && e.target.files[0];
    if (!file) return;
    readShot(file).then(function (shot) {
      state.shot = shot;
      $('shotImg').src = shot.previewUrl || '';
      $('shotName').textContent = file.name;
      $('shotPreview').hidden = false;
      $('uploadBox').hidden = true;
      $('uploadBox').classList.remove('is-missing');
      showError($('detailsError'), '');
      T.track('screenshot_upload');
      checkShot(shot);
    }, function (msg) { showError($('detailsError'), msg); T.track('booking_error', { step: 'details', reason: 'unreadable_file' }); });
    e.target.value = '';
  });
  function clearShot() {
    checkSeq++;
    state.shot = null;
    $('shotPreview').hidden = true;
    $('shotPreview').classList.remove('is-fail');
    $('uploadBox').hidden = false;
  }
  $('shotRemove').addEventListener('click', function () { T.track('screenshot_remove'); clearShot(); });

  var invalid = ''; // why the last validate() failed, for analytics: the field id or the screenshot problem
  function validate() {
    invalid = '';
    var name = $('parentName').value.trim();
    var kids = Array.prototype.map.call($('childFields').querySelectorAll('input'), function (i) { return i.value.trim(); });
    var bad = function (id, msg) { invalid = id; var el = $(id); if (el) { el.setAttribute('aria-invalid', 'true'); el.focus(); } return msg; };
    document.querySelectorAll('#detailsForm [aria-invalid]').forEach(function (el) { el.removeAttribute('aria-invalid'); });
    if (name.length < 2) return bad('parentName', "Add the parent's name.");
    for (var i = 0; i < kids.length; i++) if (!kids[i]) return bad('child' + i, kids.length === 1 ? "Add your child's name." : "Add each child's name.");
    if (contactProblem()) { invalid = 'contact'; return 'Add your email and phone number: tap "Back to payment" to fill them in.'; }
    if (!state.shot) { $('uploadBox').classList.add('is-missing'); return bad('shot', 'Upload the screenshot of your payment.'); }
    if (state.shot && state.shot.check && state.shot.check.status === 'checking') { invalid = 'screenshot_checking'; return "Hold on, we're still checking your screenshot."; }
    if (state.shot && state.shot.check && state.shot.check.status === 'fail') {
      $('shotRemove').focus();
      invalid = 'screenshot_not_payment';
      return "This doesn't look like a payment to Lil' Hoppers. Please upload the screenshot of the payment you just made.";
    }
    return { parentName: name, email: state.email, phone: state.phone, childNames: kids };
  }

  $('detailsForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var err = $('detailsError');
    var v = validate();
    if (typeof v === 'string') { showError(err, v); T.track('booking_error', { step: 'details', reason: invalid.replace(/^child\d+$/, 'child_name') }); return; }
    var btn = $('submitDetails');
    btn.disabled = true;
    btn.firstChild.textContent = 'Sending… ';
    showError(err, '');
    var payload = Object.assign({ bookingId: state.hold.bookingId }, v);
    if (state.shot) {
      payload.screenshot = { name: state.shot.name, mimeType: state.shot.mimeType, data: state.shot.data };
      var c = state.shot.check || {};
      payload.screenshotCheck = { status: c.status, shows: c.shows || '', summary: c.summary || '', minutesOff: c.minutesOff, checkedAt: c.checkedAt };
    }
    API.call('submitBooking', payload).then(function (res) {
      btn.disabled = false;
      btn.firstChild.textContent = 'Get my ticket';
      if (!res.ok) { showError(err, res.error); T.track('booking_error', { step: 'submit', reason: res.code || 'error' }); return; }
      // Booking received (payment still to be verified by an admin).
      T.track('purchase', T.order(res.amounts, { transaction_id: res.bookingId }));
      state.result = {
        bookingId: res.bookingId, amounts: res.amounts, slotTime: state.hold.slot.time,
        parentName: v.parentName, childNames: v.childNames.join(', '),
        phone: '+91 ' + v.phone.slice(0, 5) + ' ' + v.phone.slice(5),
        paymentRef: 'Screenshot uploaded',
        verified: res.status === 'Verified'
      };
      clearInterval(timer);
      go('done');
    });
  });
  $('backToPay').addEventListener('click', function () { T.track('back_to_payment'); go('choose'); });

  /* ---------------- step 3: done ---------------- */
  function renderDone() {
    var r = state.result;
    if (!r) return go('choose');
    fill('bookingId', r.bookingId);
    fill('admit', admitLabel(r.amounts.children, r.amounts.extraParent));
    fill('slotTime', r.slotTime);
    fill('parentName', r.parentName);
    fill('childNames', r.childNames);
    fill('phone', r.phone);
    fill('paymentRef', r.paymentRef);
    fill('total', P.rupees(r.amounts.total));
    // Already verified (the payment was matched before the details arrived): show it as confirmed.
    $('doneStatus').classList.toggle('is-ok', !!r.verified);
    $('doneStatusText').textContent = r.verified ? 'Confirmed' : 'Payment being checked';
    $('doneSub').textContent = r.verified
      ? "Your payment is verified and your booking is confirmed. Your confirmation email with the entry QR is on its way from hello.lilhoppers@gmail.com (check spam too)."
      : "We're checking your payment now. Your confirmation email will come from hello.lilhoppers@gmail.com once it's verified, so keep an eye on your inbox (and spam).";
    $('doneHelpText').textContent = r.verified ? 'Confirmed. Show the QR in your confirmation email at the entrance. ' : 'Not confirmed yet. Show your confirmation email at the entrance. ';
    document.querySelectorAll('#step-done [data-lines="server"]').forEach(function (dl) { renderLines(dl, r.amounts); });
  }
  function renderPaid() {
    var r = state.result;
    if (!r || !r.paid) return go('choose');
    fill('paidEmail', r.email);
    fill('paidId', r.bookingId);
    fill('paidSlot', String(r.slotTime).replace(/^(\d{1,2}:\d{2}) (AM|PM) – (.+ \2)$/, '$1 – $3'));
    fill('paidAdmit', r.admit);
    fill('paidTotal', P.rupees(r.total));
    fill('paidGift', r.gift || '');
    $('paidGiftLine').hidden = !r.gift;
  }
  $('bookAnotherPaid').addEventListener('click', function () { $('bookAnother').click(); });

  $('bookAnother').addEventListener('click', function () {
    T.track('book_another');
    state.hold = null; state.holdStale = false; state.result = null; state.shot = null; state.slotId = null;
    state.children = 1; state.extraParent = false; state.giftOn = false; state.childNames = []; state.coupon = null;
    $('detailsForm').reset();
    clearShot();
    go('choose');
    loadAvailability();
  });

  /* ---------------- start ---------------- */
  var start = state.result ? (state.result.paid ? 'paid' : 'done') : (live() && state.step === 'details') ? 'details' : 'choose';
  go(start, { quiet: true });
  // Reloaded while a payment was being confirmed: confirm it again.
  if (start === 'choose' && state.hold && state.hold.paying) confirmPayment(state.hold.paying);
  if (start === 'choose') loadAvailability();
  // A link with ?coupon=CODE fills in the code and applies it.
  var couponParam = (location.search.match(/[?&]coupon=([^&#]+)/) || [])[1];
  if (start === 'choose' && couponParam && !state.coupon && !locked()) {
    couponOpen = true; $('couponInput').value = decodeURIComponent(couponParam).slice(0, 24); renderCoupon(); applyCoupon($('couponInput').value);
  }
  if (start !== 'choose') API.call('availability', { ref: REF ? REF.slug : undefined }).then(function (res) { if (res.ok) state.slots = res.slots; });
})();
