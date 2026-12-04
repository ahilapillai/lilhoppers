/* Admin: slot counts + capacity, bookings with itemized payments, verify / reject. */
(function () {
  var P = window.LH_PRICING;
  var API = window.LH_API;
  var cfg = window.LH_CONFIG || {};
  var $ = function (id) { return document.getElementById(id); };
  var KEY = 'lh_admin_pass';
  // Staff browsers aren't counted in analytics or recorded (see assets/js/analytics.js).
  try { localStorage.setItem('lh_notrack', '1'); } catch (e) { /* private mode */ }
  var data = null;
  var current = null;

  if (API.demo) $('demoBanner').hidden = false;

  function pass() { try { return sessionStorage.getItem(KEY) || ''; } catch (e) { return ''; } }
  function setPass(v) { try { if (v) sessionStorage.setItem(KEY, v); else sessionStorage.removeItem(KEY); } catch (e) { /* ignore */ } }
  function show(el, msg) { el.textContent = msg || ''; el.hidden = !msg; }
  function esc(s) { return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(v) { return v === '' || v === null || v === undefined ? '—' : P.rupees(v); }
  function when(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    return isNaN(d) ? String(iso) : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  }
  function toast(msg) {
    var t = document.createElement('div'); t.className = 'ad-toast'; t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t); setTimeout(function () { t.remove(); }, 3800);
  }
  function badgeClass(status) {
    if (/^Pending/.test(status)) return 'ad-b-pending';
    if (/^Verified/.test(status)) return 'ad-b-verified';
    if (/^Awaiting/.test(status)) return 'ad-b-awaiting';
    if (/^Rejected/.test(status)) return 'ad-b-rejected';
    return 'ad-b-abandoned';
  }

  /* ---------------- login ---------------- */
  $('login').addEventListener('submit', function (e) {
    e.preventDefault();
    setPass($('passcode').value.trim());
    load(true);
  });
  $('logout').addEventListener('click', function () { setPass(''); data = null; $('dash').hidden = true; $('topActions').hidden = true; $('login').hidden = false; $('passcode').value = ''; });
  $('refresh').addEventListener('click', function () { load(false); });

  function load(fromLogin) {
    if (!pass()) { $('login').hidden = false; return; }
    API.call('adminList', { passcode: pass() }).then(function (res) {
      if (!res.ok) {
        if (res.code === 'UNAUTHORISED' || res.code === 'LOCKED') setPass('');
        $('login').hidden = false; $('dash').hidden = true; $('topActions').hidden = true;
        show($('loginError'), res.error);
        return;
      }
      show($('loginError'), '');
      data = res;
      $('login').hidden = true; $('dash').hidden = false; $('topActions').hidden = false;
      renderSlots();
      renderCoupons();
      renderSlotFilter();
      renderRows();
      if (!fromLogin) toast('Updated');
    });
  }

  /* ---------------- slots ---------------- */
  function renderDoor() {
    var c = data.checkin;
    $('door').hidden = !c;
    if (!c) return;
    var arrived = data.slots.reduce(function (n, s) { return n + (s.arrived || 0); }, 0);
    $('door').innerHTML = '<span>Door check-in for volunteers: <a href="' + esc(c.url) + '" target="_blank" rel="noopener">' + esc(c.url.replace(/^https?:\/\//, '')) + '</a></span>' +
      '<span>Volunteer passcode: <strong>' + (esc(c.passcode) || 'run setup to create one') + '</strong></span>' +
      '<span>Arrived so far: <strong>' + arrived + '</strong> ' + (arrived === 1 ? 'child' : 'children') + '</span>';
  }

  /* Bookings that came through a partner's link (lilhoppers.co/bhuvya), paid ones only. */
  function partnerTotals() {
    var by = {};
    data.bookings.forEach(function (b) {
      if (!b.ref || b.status !== 'Verified') return;
      var x = by[b.ref] || (by[b.ref] = { bookings: 0, kids: 0, total: 0 });
      x.bookings++; x.kids += Number(b.children) || 0; x.total += Number(b.verifiedAmount || b.expectedTotal) || 0;
    });
    return Object.keys(by).map(function (name) {
      var x = by[name];
      return ' · <span class="ad-ref">Via ' + esc(name) + ': <strong>' + x.bookings + '</strong> ' + (x.bookings === 1 ? 'booking' : 'bookings') + ', ' + x.kids + (x.kids === 1 ? ' kid' : ' kids') + ', ' + P.rupees(x.total) + '</span>';
    }).join('');
  }

  function renderSlots() {
    renderDoor();
    var t = data.totals;
    $('totals').innerHTML = 'Children counted: <strong>' + t.counted + '</strong> of <strong>' + t.capacity + '</strong>' + partnerTotals();
    var box = $('slots');
    box.innerHTML = '';
    data.slots.forEach(function (s) {
      var cap = Math.max(s.capacity, s.total, 1);
      var card = document.createElement('div');
      card.className = 'ad-slot';
      card.innerHTML =
        '<div class="ad-slot-head"><div><strong>' + esc(s.label) + '</strong><span>' + esc(s.time) + '</span></div>' +
        '<span class="ad-badge ' + (s.soldOut ? 'ad-b-sold">Sold Out' : 'ad-b-open">Open') + '</span></div>' +
        '<div class="ad-bar" aria-hidden="true"><i class="v" style="width:' + (s.verified / cap * 100) + '%"></i><i class="p" style="width:' + (s.pending / cap * 100) + '%"></i><i class="h" style="width:' + (s.holds / cap * 100) + '%"></i></div>' +
        '<dl class="ad-nums"><div><dt>Verified</dt><dd>' + s.verified + '</dd></div><div><dt>Pending</dt><dd>' + s.pending + '</dd></div>' +
        '<div><dt>On hold</dt><dd>' + s.holds + '</dd></div><div><dt>Counted</dt><dd>' + s.total + '<small style="font-size:13px;color:#6E6482"> / ' + s.capacity + '</small></dd></div></dl>' +
        (s.arrived ? '<p class="ad-arrived">' + s.arrived + ' of ' + s.verified + ' verified children checked in</p>' : '') +
        '<form class="ad-cap"><label for="cap-' + esc(s.id) + '">Capacity</label><input id="cap-' + esc(s.id) + '" type="number" min="0" max="1000" step="1" value="' + s.capacity + '" required>' +
        '<button type="submit" class="ad-btn ad-btn-sm">Save</button></form>';
      card.querySelector('form').addEventListener('submit', function (e) {
        e.preventDefault();
        var v = Number(card.querySelector('input').value);
        var btn = card.querySelector('button');
        if (v < s.total && !confirm(s.label + ' already has ' + s.total + ' children counted. Set capacity to ' + v + ' anyway? Existing bookings stay; the slot will show Sold Out.')) return;
        btn.disabled = true;
        API.call('adminUpdateCapacity', { passcode: pass(), slotId: s.id, capacity: v }).then(function (res) {
          btn.disabled = false;
          if (!res.ok) { alert(res.error); return; }
          toast(s.label + ' capacity set to ' + v);
          load(true);
        });
      });
      box.appendChild(card);
    });
  }

  /* ---------------- coupon codes ---------------- */
  function renderCoupons() {
    var list = data.coupons || [];
    // Paid coupon bookings: how many, kids and money.
    var paid = data.bookings.filter(function (b) { return b.coupon && b.status === 'Verified'; });
    var kids = paid.reduce(function (n, b) { return n + (Number(b.children) || 0); }, 0);
    var money = paid.reduce(function (n, b) { return n + (Number(b.verifiedAmount || b.expectedTotal) || 0); }, 0);
    $('couponTotals').innerHTML = list.length
      ? 'Used: <strong>' + paid.length + '</strong> ' + (paid.length === 1 ? 'booking' : 'bookings') + ', ' + kids + (kids === 1 ? ' kid' : ' kids') + ', ' + P.rupees(money)
      : '';
    $('couponList').hidden = !list.length;
    var usedUp = list.filter(function (c) { return c.usesAllowed !== null && c.paid + c.held >= c.usesAllowed; }).length;
    $('couponListHead').textContent = 'All codes (' + list.length + (usedUp ? ', ' + usedUp + ' used up' : '') + ')';
    $('couponRows').innerHTML = list.slice().reverse().map(function (c) {
      var limit = c.usesAllowed === null ? 'no limit' : c.usesAllowed === 0 ? 'switched off' : String(c.usesAllowed);
      var full = c.usesAllowed !== null && c.paid + c.held >= c.usesAllowed;
      return '<tr' + (full ? ' class="ad-used-up"' : '') + '><td><span class="ad-id">' + esc(c.code) + '</span></td>' +
        '<td>' + (isFinite(c.childPrice) && c.childPrice !== null ? P.rupees(c.childPrice) : '—') + '</td>' +
        '<td>' + c.paid + ' of ' + limit + (c.held ? '<small>+ ' + c.held + ' on hold</small>' : '') + '</td>' +
        '<td>' + (esc(c.note) || '<small>—</small>') + '</td><td><small>' + esc(when(c.createdAt)) + '</small></td></tr>';
    }).join('');
  }
  $('couponForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('cGo'), code = $('cCode').value.trim();
    var body = { passcode: pass(), count: Number($('cCount').value), childPrice: Number($('cPrice').value), usesAllowed: $('cUses').value === '' ? '' : Number($('cUses').value), note: $('cNote').value.trim() };
    if (code) body.code = code;
    btn.disabled = true; show($('cError'), '');
    API.call('adminGenerateCoupons', body).then(function (res) {
      btn.disabled = false;
      if (!res.ok) { show($('cError'), res.error); return; }
      var n = res.codes.length;
      $('newCodesHead').textContent = n + (n === 1 ? ' new code' : ' new codes') + ' · ' + P.rupees(res.childPrice) + ' per child · ' +
        (res.usesAllowed === null ? 'no limit' : res.usesAllowed === 1 ? 'one booking each' : res.usesAllowed + ' bookings each') + (res.note ? ' · ' + res.note : '');
      $('newCodesList').value = res.codes.join('\n');
      $('newCodesList').rows = Math.min(10, Math.max(2, n));
      $('newCodes').hidden = false;
      $('cCode').value = '';
      toast(n === 1 ? 'Code ' + res.codes[0] + ' made' : n + ' codes made');
      load(true);
    });
  });
  $('copyCodes').addEventListener('click', function () {
    var ta = $('newCodesList'), btn = this;
    var done = function () { btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = 'Copy all'; }, 1800); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(ta.value).then(done, function () { ta.select(); document.execCommand('copy'); done(); });
    else { ta.select(); document.execCommand('copy'); done(); }
  });

  function renderSlotFilter() {
    var sel = $('fSlot');
    var keep = sel.value;
    sel.innerHTML = '<option value="all">All slots</option>' + data.slots.map(function (s) { return '<option value="' + esc(s.id) + '">' + esc(s.label + ' · ' + s.time) + '</option>'; }).join('');
    sel.value = keep || 'all';
    if (sel.value === '') sel.value = 'all';
  }

  /* ---------------- bookings ---------------- */
  ['fStatus', 'fSlot', 'fSearch'].forEach(function (id) { $(id).addEventListener('input', renderRows); });

  function filtered() {
    var st = $('fStatus').value, sl = $('fSlot').value, q = $('fSearch').value.trim().toLowerCase();
    return data.bookings.filter(function (b) {
      var status = String(b.status);
      if (st === 'active' && !(status === 'Pending Verification' || status === 'Verified')) return false;
      if (st !== 'active' && st !== 'all' && status.indexOf(st) !== 0) return false;
      if (sl !== 'all' && b.slotId !== sl) return false;
      if (q) {
        var hay = [b.bookingId, b.parentName, b.email, b.phone, b.childNames, b.utr, b.ref, b.coupon].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function checkBadge(b) {
    if (!b.screenshotUrl) return '';
    var map = { 'Passed': ['ad-c-pass', '✓ Screenshot OK'], "Couldn't read": ['ad-c-unread', "? Couldn't read"], 'Failed': ['ad-c-fail', '✗ Didn\'t match'] };
    var m = map[b.screenshotCheck] || ['ad-c-none', 'Not checked'];
    return '<span class="ad-check ' + m[0] + '">' + m[1] + '</span>' +
      (b.screenshotShows ? '<small>Shows: ' + esc(b.screenshotShows) + '</small>' : '') +
      (b.screenshotCheckNote ? '<small>' + esc(b.screenshotCheckNote) + '</small>' : '');
  }
  function shotLink(b, i) {
    if (!b.screenshotUrl) return '';
    if (/^data:image\//.test(b.screenshotUrl)) return '<button type="button" class="ad-linkbtn" data-act="shot" data-i="' + i + '">View screenshot</button>';
    if (/^https?:/.test(b.screenshotUrl)) return '<a href="' + esc(b.screenshotUrl) + '" target="_blank" rel="noopener">View screenshot</a>';
    return '<small>Screenshot (not kept in demo)</small>';
  }

  function breakdown(b) {
    var each = Number(b.children) ? Number(b.ticketSubtotal) / Number(b.children) : data.prices.CHILD_TICKET;
    var pa = b.ref && (cfg.PARTNERS || {})[String(b.ref).toLowerCase()];
    var deal = b.coupon ? { code: b.coupon } : pa && pa.childPrice === each ? pa : (data.prices.GROUP_DEALS || []).filter(function (d) { return d.childPrice === each; })[0];
    var rows = '<dt>Tickets ' + b.children + ' × ' + P.rupees(each) + (deal ? ' (' + esc(deal.code) + ')' : '') + '</dt><dd>' + money(b.ticketSubtotal) + '</dd>' +
      '<dt>Extra parent</dt><dd>' + (b.extraParent === 'Yes' ? money(b.extraParentCharge) : '—') + '</dd>' +
      '<dt>Santa gift × ' + (Number(b.giftQty) || 0) + (b.giftNames ? ' (for ' + esc(b.giftNames) + ')' : '') + '</dt><dd>' + money(b.giftSubtotal) + '</dd>';
    // The booking & support fee is whatever the saved total includes beyond the items (none on bookings made before the fee).
    var fee = Number(b.expectedTotal) - (Number(b.ticketSubtotal) || 0) - (Number(b.extraParentCharge) || 0) - (Number(b.giftSubtotal) || 0);
    if (fee > 0) rows += '<dt>Booking &amp; support fee</dt><dd>' + money(fee) + '</dd>';
    return '<dl class="ad-break">' + rows + '</dl>';
  }

  function renderRows() {
    var list = filtered();
    $('count').textContent = list.length + (list.length === 1 ? ' booking' : ' bookings') + ' · ' +
      list.reduce(function (n, b) { return n + (Number(b.children) || 0); }, 0) + ' children';
    var body = $('rows');
    if (!list.length) { body.innerHTML = '<tr><td colspan="10" class="ad-empty">No bookings match.</td></tr>'; return; }
    body.innerHTML = list.map(function (b, i) {
      var slot = data.slots.filter(function (s) { return s.id === b.slotId; })[0];
      var verified = b.verifiedAmount !== '' && b.verifiedAmount !== null && b.verifiedAmount !== undefined;
      var mismatch = verified && Number(b.verifiedAmount) !== Number(b.expectedTotal);
      // Paid online (Razorpay): the payment ID; nothing to check by hand.
      var paidOnline = b.rzpPaymentId ? '<span class="ad-check ad-c-pass">✓ Paid online</span><span class="ad-id">' + esc(b.rzpPaymentId) + '</span><small>' + esc(b.paymentMethod || 'Razorpay') + '</small>' : '';
      var proof = paidOnline + (b.utr ? '<span class="ad-id">' + esc(b.utr) + '</span>' : '') + shotLink(b, i) + checkBadge(b) ||
        '<small>—</small>';
      var actions = '';
      if (b.status === 'Pending Verification') actions = '<button class="ad-btn ad-btn-sm" data-act="verify" data-i="' + i + '">Send confirmation</button>';
      if (b.status === 'Pending Verification' || b.status === 'Verified' || /^Awaiting/.test(b.status)) actions += '<button class="ad-btn ad-btn-sm ad-btn-ghost" data-act="reject" data-i="' + i + '">Reject</button>';
      return '<tr>' +
        '<td><span class="ad-id">' + esc(b.bookingId) + '</span><small>' + esc(when(b.createdAt)) + '</small>' + (b.ref ? '<span class="ad-check ad-c-ref">via ' + esc(b.ref) + '</span>' : '') + (b.coupon ? '<span class="ad-check ad-c-coupon">coupon ' + esc(b.coupon) + '</span>' : '') + '</td>' +
        '<td>' + esc(slot ? slot.label : b.slotId) + '<small>' + esc(b.slotTime) + '</small></td>' +
        '<td>' + (esc(b.parentName) || '<small>Not given yet</small>') + (b.email ? '<small><a href="mailto:' + esc(b.email) + '">' + esc(b.email) + '</a></small>' : '') + (b.phone ? '<small>' + esc(b.phone) + '</small>' : '') + '</td>' +
        '<td><strong>' + esc(b.children) + '</strong><small>' + esc(b.childNames) + '</small></td>' +
        '<td>' + breakdown(b) + '</td>' +
        '<td><span class="ad-money">' + money(b.expectedTotal) + '</span></td>' +
        '<td><span class="ad-money' + (mismatch ? ' ad-mismatch' : '') + '">' + money(verified ? b.verifiedAmount : '') + '</span>' + (b.verifiedAt ? '<small>' + esc(when(b.verifiedAt)) + '</small>' : '') + '</td>' +
        '<td class="ad-proof">' + proof + '</td>' +
        '<td><span class="ad-badge ' + badgeClass(b.status) + '">' + esc(b.status) + '</span><small>Payment: ' + esc(b.paymentStatus) + '</small>' +
        (b.checkedInAt && b.status === 'Verified' ? '<span class="ad-badge ad-b-in">Checked in ' + esc(when(b.checkedInAt)) + '</span>' : '') +
        (b.rejectionReason ? '<small>' + esc(b.rejectionReason) + '</small>' : '') + (b.adminNotes ? '<small>Note: ' + esc(b.adminNotes) + '</small>' : '') + '</td>' +
        '<td><div class="ad-actions">' + actions + '</div></td>' +
        '</tr>';
    }).join('');
    body.querySelectorAll('button[data-act]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var b = list[Number(btn.dataset.i)];
        if (btn.dataset.act === 'verify') openVerify(b);
        else if (btn.dataset.act === 'shot') openShot(b);
        else openReject(b);
      });
    });
  }

  /* ---------------- screenshot viewer (demo bookings keep the image in this browser) ---------------- */
  function openShot(b) {
    $('shotWho').textContent = b.bookingId + ' · ' + (b.parentName || '') + ' · expected ' + money(b.expectedTotal);
    $('shotView').src = b.screenshotUrl;
    $('shotInfo').innerHTML = checkBadge(b);
    $('shotDlg').showModal();
  }
  $('shotClose').addEventListener('click', function () { $('shotDlg').close(); });

  /* ---------------- verify ---------------- */
  function openVerify(b) {
    current = b;
    $('verifyWho').textContent = b.bookingId + ' · ' + b.parentName + ' · ' + (b.utr ? 'UTR ' + b.utr : 'screenshot');
    $('verifyCheck').innerHTML = checkBadge(b);
    $('verifyCheck').hidden = !b.screenshotUrl;
    $('verifyBreak').innerHTML = breakdown(b).replace(/^<dl class="ad-break">|<\/dl>$/g, '') +
      '<dt><strong>Total expected</strong></dt><dd><strong>' + money(b.expectedTotal) + '</strong></dd>';
    $('verifyAmount').value = b.expectedTotal;
    $('verifyNote').value = '';
    show($('verifyWarn'), '');
    show($('verifyError'), '');
    $('verifyDlg').showModal();
  }
  $('verifyAmount').addEventListener('input', function () {
    var v = Number($('verifyAmount').value);
    show($('verifyWarn'), current && $('verifyAmount').value !== '' && v !== Number(current.expectedTotal)
      ? 'This is ' + (v > current.expectedTotal ? 'more' : 'less') + ' than the expected ' + P.rupees(current.expectedTotal) + '. Check before verifying.' : '');
  });
  $('verifyCancel').addEventListener('click', function () { $('verifyDlg').close(); });
  $('verifyForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var amt = $('verifyAmount').value;
    if (amt === '' || Number(amt) < 0) { show($('verifyError'), 'Enter the amount received.'); return; }
    var btn = $('verifyGo');
    btn.disabled = true;
    API.call('adminVerify', { passcode: pass(), bookingId: current.bookingId, verifiedAmount: Number(amt), note: $('verifyNote').value }).then(function (res) {
      btn.disabled = false;
      if (!res.ok) { show($('verifyError'), res.error); return; }
      $('verifyDlg').close();
      toast(res.warning || (current.bookingId + ' verified · confirmation emailed'));
      load(true);
    });
  });

  /* ---------------- reject ---------------- */
  function openReject(b) {
    current = b;
    $('rejectWho').textContent = b.bookingId + ' · ' + (b.parentName || 'not submitted') + ' · ' + b.children + (b.children === 1 ? ' child' : ' children');
    $('rejectReason').value = '';
    show($('rejectError'), '');
    $('rejectDlg').showModal();
  }
  $('rejectCancel').addEventListener('click', function () { $('rejectDlg').close(); });
  $('rejectForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var reason = $('rejectReason').value.trim();
    if (!reason) { show($('rejectError'), 'Add a reason.'); return; }
    var btn = $('rejectGo');
    btn.disabled = true;
    API.call('adminReject', { passcode: pass(), bookingId: current.bookingId, reason: reason }).then(function (res) {
      btn.disabled = false;
      if (!res.ok) { show($('rejectError'), res.error); return; }
      $('rejectDlg').close();
      toast(current.bookingId + ' rejected' + (res.emailSent ? ', email sent' : '') + (res.warning ? '. ' + res.warning : ''));
      load(true);
    });
  });

  if (pass()) load(true);
})();
