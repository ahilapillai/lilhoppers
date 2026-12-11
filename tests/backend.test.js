// Backend tests: runs apps-script/Code.gs against in-memory stand-ins for Google services.
// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

/* A stand-in for the Razorpay API: orders, payments and capture, with Basic auth checked against the Script properties. */
function fakeRazorpay(props) {
  const rzp = { orders: {}, payments: {}, calls: [], failOrders: false, n: 0 };
  const reply = (code, body) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(body) });
  rzp.pay = (orderId, extra = {}) => {
    const id = 'pay_T' + (++rzp.n);
    rzp.payments[id] = { id, order_id: orderId, amount: rzp.orders[orderId].amount, currency: 'INR', status: 'captured', method: 'upi', acquirer_data: { rrn: '6123456789' + rzp.n }, ...extra };
    return rzp.payments[id];
  };
  // The real account's keys (set by withKeys); the Script properties may hold wrong ones.
  rzp.account = null;
  rzp.sign = (orderId, paymentId, secret = rzp.account.RAZORPAY_KEY_SECRET) => crypto.createHmac('sha256', secret).update(orderId + '|' + paymentId).digest('hex');
  rzp.fetch = (url, opts) => {
    const method = (opts.method || 'get').toUpperCase();
    const path = url.replace('https://api.razorpay.com/v1', '').split('?')[0];
    const body = opts.payload ? JSON.parse(opts.payload) : null;
    rzp.calls.push({ method, path, body });
    const auth = 'Basic ' + Buffer.from(rzp.account.RAZORPAY_KEY_ID + ':' + rzp.account.RAZORPAY_KEY_SECRET).toString('base64');
    if (opts.headers.Authorization !== auth) return reply(401, { error: { description: 'Authentication failed' } });
    let m;
    if (method === 'POST' && path === '/orders') {
      if (rzp.failOrders) return reply(500, { error: { description: 'Server error' } });
      const id = 'order_T' + (++rzp.n);
      rzp.orders[id] = { id, status: 'created', ...body };
      return reply(200, rzp.orders[id]);
    }
    if (method === 'GET' && path === '/orders') return reply(200, { items: [] });
    if (method === 'GET' && (m = path.match(/^\/orders\/([^/]+)\/payments$/))) return reply(200, { items: Object.values(rzp.payments).filter((x) => x.order_id === m[1]) });
    if (method === 'GET' && (m = path.match(/^\/orders\/([^/]+)$/))) return rzp.orders[m[1]] ? reply(200, rzp.orders[m[1]]) : reply(400, { error: { description: 'The id provided does not exist' } });
    if (method === 'GET' && (m = path.match(/^\/payments\/([^/]+)$/))) return rzp.payments[m[1]] ? reply(200, rzp.payments[m[1]]) : reply(400, { error: { description: 'The id provided does not exist' } });
    if (method === 'POST' && (m = path.match(/^\/payments\/([^/]+)\/capture$/))) { rzp.payments[m[1]].status = 'captured'; return reply(200, rzp.payments[m[1]]); }
    return reply(404, { error: { description: 'Not found' } });
  };
  return rzp;
}

function makeSheet(name) {
  const data = [];
  const sheet = {
    name, data,
    getName: () => name,
    getDataRange: () => ({ getValues: () => data.map((r) => r.slice()) }),
    appendRow: (row) => { data.push(row.slice()); },
    getLastRow: () => data.length,
    getLastColumn: () => data.reduce((m, r) => Math.max(m, r.length), 0),
    getRange: (r, c, nr = 1, nc = 1) => {
      const api = {
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => ((data[r - 1 + i] || [])[c - 1 + j]))),
        setValue: (v) => { while (data.length < r) data.push([]); data[r - 1][c - 1] = v; return api; },
        setFontWeight: () => api,
        setBackground: () => api,
        setNumberFormat: (f) => { sheet.formats = (sheet.formats || []).concat([{ r, c, nr, nc, f }]); return api; },
        setValues: (vals) => { vals.forEach((row, i) => { while (data.length < r + i) data.push([]); row.forEach((v, j) => { data[r - 1 + i][c - 1 + j] = v; }); }); return api; },
        setDataValidation: (rule) => { sheet.validation = { col: c, rule }; return api; }
      };
      return api;
    },
    getMaxRows: () => 1000,
    deleteColumn: (c) => { data.forEach((r) => r.splice(c - 1, 1)); },
    setFrozenRows: () => {}
  };
  return sheet;
}

function load() {
  const sheets = {};
  const ss = {
    getId: () => 'sheet-id',
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => (sheets[n] = makeSheet(n)),
    getSheets: () => Object.values(sheets),
    deleteSheet: (s) => { delete sheets[s.name]; }
  };
  const props = {};
  const cache = {};
  const mails = []; // emails to parents
  const alerts = []; // booking alerts to Lil' Hoppers
  const quota = { left: 100 };
  const files = [];
  let lockHeld = false;
  const triggers = [];
  let uuidN = 1;
  const rzp = fakeRazorpay(props);
  const ctx = {
    console: { log() {}, warn() {}, error() {} },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss, openById: () => ss, flush() {},
      newDataValidation: () => { const r = {}; const b = { requireValueInList: (v) => { r.list = v; return b; }, setAllowInvalid: () => b, build: () => r }; return b; }
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    CacheService: { getScriptCache: () => ({ get: (k) => cache[k] ?? null, put: (k, v) => { cache[k] = v; } }) },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => { assert.equal(lockHeld, false, 'lock must not be re-entered'); lockHeld = true; return true; },
        releaseLock: () => { lockHeld = false; }
      })
    },
    DriveApp: {
      createFolder: () => ({ getId: () => 'folder-1' }),
      getFolderById: () => ({ createFile: (blob) => { files.push(blob); return { getUrl: () => 'https://drive.google.com/file/d/' + files.length }; } })
    },
    Utilities: {
      base64Decode: (s) => Array.from(Buffer.from(s, 'base64')),
      newBlob: (bytes, type, name) => ({ bytes, type, name }),
      getUuid: () => (uuidN++) + 'bcdef12-3456-7890-abcd-ef1234567890',
      base64Encode: (s) => Buffer.from(s).toString('base64'),
      // Apps Script returns signed bytes (-128..127)
      computeHmacSha256Signature: (value, key) => Array.from(crypto.createHmac('sha256', key).update(value).digest()).map((b) => (b > 127 ? b - 256 : b))
    },
    UrlFetchApp: { fetch: (url, opts) => rzp.fetch(url, opts) },
    MailApp: { sendEmail: (m) => (m.to === 'hello.lilhoppers@gmail.com' ? alerts : mails).push(m), getRemainingDailyQuota: () => quota.left },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'hello.lilhoppers@gmail.com' }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ body: s, setMimeType() { return this; } }) },
    ScriptApp: {
      getProjectTriggers: () => [],
      deleteTrigger() {},
      newTrigger: (h) => ({
        timeBased: () => ({ everyMinutes: () => ({ create() { triggers.push(h); } }) }),
        forSpreadsheet: () => ({ onEdit: () => ({ create() { triggers.push(h); } }) })
      })
    }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/Code.gs'), 'utf8'), ctx);
  // The slot discount is off in tests unless a test turns it on (most tests' prices assume normal prices).
  ctx.SHIPPED_SLOT_DEALS = ctx.CONFIG.SLOT_DEALS;
  ctx.CONFIG.SLOT_DEALS = {};
  ctx.setup();
  // The booking page sends email and phone with every hold; tests that leave the keys out get them filled in.
  // (Pass email: undefined to send a hold without contact, like a page loaded before that change.)
  const call = (body) => {
    if (body.action === 'createHold' && !('email' in body) && !('phone' in body)) body = { ...body, email: 'meera@example.com', phone: '98450 12345' };
    return JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).body);
  };
  return { ctx, call, sheets, props, mails, alerts, quota, files, triggers, rzp };
}

const details = (n = 1, extra = {}) => ({
  parentName: 'Meera Iyer', email: 'meera@example.com', phone: '98450 12345',
  childNames: Array.from({ length: n }, (_, i) => 'Kid ' + (i + 1)),
  screenshot: { name: 'pay.png', mimeType: 'image/png', data: Buffer.from('fake-png').toString('base64') }, ...extra
});

function bookingRow(env, id) {
  const sh = env.sheets.Bookings.data;
  const head = sh[0];
  const row = sh.find((r) => r[0] === id);
  return Object.fromEntries(head.map((h, i) => [h, row[i]]));
}

test('price examples from the PRD', () => {
  const { ctx } = load();
  // Every booking adds the flat ₹39 booking & support fee.
  assert.equal(ctx.computeAmounts(1, false, 1).total, 1237);
  assert.equal(ctx.computeAmounts(1, false, 0).total, 938);
  assert.equal(ctx.computeAmounts(1, true, 1).total, 1436);
  // Group deals apply by themselves: LILHOP2 (₹799 each) from 2 kids, LILHOP5 (₹749 each) from 5.
  const three = ctx.computeAmounts(3, true, 2);
  assert.deepEqual([three.ticketsAtFull, three.discount, three.ticketSubtotal, three.extraParentCharge, three.giftSubtotal, three.bookingFee, three.total], [2697, 300, 2397, 199, 598, 39, 3233]);
  const deal = (n) => { const a = ctx.computeAmounts(n, false, 0); return [a.childPrice, a.couponCode, a.discount]; };
  assert.deepEqual(deal(1), [899, '', 0]);
  assert.deepEqual(deal(2), [799, 'LILHOP2', 200]);
  assert.deepEqual(deal(4), [799, 'LILHOP2', 400]);
  assert.deepEqual(deal(5), [749, 'LILHOP5', 750]);
  assert.deepEqual(deal(10), [749, 'LILHOP5', 1500]);
  assert.equal(ctx.computeAmounts(2, false, 0).total, 2 * 799 + 39);
  assert.equal(ctx.computeAmounts(5, true, 5).total, 5 * 749 + 199 + 5 * 299 + 39);
});

test('setup creates three slots of 40 kids (120 in all) and an admin passcode', () => {
  const env = load();
  const caps = env.sheets.Slots.data.slice(1).map((r) => r[3]);
  assert.deepEqual(caps, [40, 40, 40]);
  assert.equal(caps.reduce((a, b) => a + b), 120);
  assert.ok(env.props.ADMIN_PASSCODE && env.props.ADMIN_PASSCODE.length >= 8);
});

test('availability shows only sold-out flags, never counts or capacity', () => {
  const env = load();
  const res = env.call({ action: 'availability' });
  assert.equal(res.ok, true);
  for (const s of res.slots) assert.deepEqual(Object.keys(s).sort(), ['id', 'label', 'soldOut', 'time']);
  assert.ok(!JSON.stringify(res).includes('capacity'));
});

test('server computes the amount and the UPI link, ignoring anything the browser claims', () => {
  const env = load();
  const res = env.call({ action: 'createHold', slotId: 'S1', children: 1, extraParent: true, giftQty: 1, total: 5 });
  assert.equal(res.ok, true);
  assert.equal(res.amounts.total, 1436);
  assert.equal(res.amounts.bookingFee, 39);
  assert.match(res.upi.uri, /^upi:\/\/pay\?pa=ahilapil\.26-1@okicici&pn=Lil%20Hoppers&am=1436\.00&cu=INR&tn=LH-/);
  const row = bookingRow(env, res.bookingId);
  assert.equal(row['Status'], 'Awaiting Payment');
  assert.equal(row['Expected Total'], 1436);
  assert.equal(row['Extra Parent'], 'Yes');
  assert.equal(row['Santa Gift Qty'], 1);
});

test('selection rules: gift quantity up to the number of children, max one extra parent, 1–10 children', () => {
  const env = load();
  assert.equal(env.call({ action: 'createHold', slotId: 'S1', children: 2, giftQty: 3 }).code, 'BAD_GIFTS');
  assert.equal(env.call({ action: 'createHold', slotId: 'S1', children: 0, giftQty: 0 }).code, 'BAD_CHILDREN');
  assert.equal(env.call({ action: 'createHold', slotId: 'S1', children: 11, giftQty: 0 }).code, 'BAD_CHILDREN');
  assert.equal(env.call({ action: 'createHold', slotId: 'S1', children: 1, extraParent: 2 }).code, 'BAD_EXTRA_PARENT');
  assert.equal(env.call({ action: 'createHold', slotId: 'S9', children: 1 }).code, 'BAD_SLOT');
  assert.equal(env.call({ action: 'createHold', slotId: 'S1', children: 2, giftQty: 2 }).ok, true);
});

test('capacity counts children: slot 1 takes exactly 40, then Sold Out', () => {
  const env = load();
  const results = [];
  for (let i = 0; i < 45; i++) results.push(env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 0 }));
  assert.equal(results.filter((r) => r.ok).length, 40);
  assert.equal(results[40].code, 'SOLD_OUT');
  assert.equal(env.call({ action: 'availability' }).slots.find((s) => s.id === 'S1').soldOut, true);
  assert.equal(env.call({ action: 'availability' }).slots.find((s) => s.id === 'S2').soldOut, false);
});

test('a booking larger than the places left is refused without revealing numbers', () => {
  const env = load();
  for (let i = 0; i < 12; i++) env.call({ action: 'createHold', slotId: 'S2', children: 3, giftQty: 0 }); // 36 of 40
  const res = env.call({ action: 'createHold', slotId: 'S2', children: 5, giftQty: 0 });
  assert.equal(res.code, 'NOT_ENOUGH_PLACES');
  assert.doesNotMatch(res.error, /\b4\b|\b40\b|left:/);
  assert.equal(env.call({ action: 'createHold', slotId: 'S2', children: 4, giftQty: 0 }).ok, true);
});

test('abandoned (expired hold) and rejected bookings free their places; pending and verified keep them', () => {
  const env = load();
  const holds = [];
  for (let i = 0; i < 40; i++) holds.push(env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 0 }));
  // 1: submitted (pending) 2: verified 3: rejected 4: hold expires
  env.call({ action: 'submitBooking', bookingId: holds[0].bookingId, ...details() });
  env.call({ action: 'submitBooking', bookingId: holds[1].bookingId, ...details() });
  env.call({ action: 'adminVerify', passcode: env.props.ADMIN_PASSCODE, bookingId: holds[1].bookingId, verifiedAmount: 899 });
  env.call({ action: 'submitBooking', bookingId: holds[2].bookingId, ...details() });
  env.call({ action: 'adminReject', passcode: env.props.ADMIN_PASSCODE, bookingId: holds[2].bookingId, reason: 'Payment not received' });
  const sh = env.sheets.Bookings.data;
  const col = sh[0].indexOf('Hold Expires At');
  sh.find((r) => r[0] === holds[3].bookingId)[col] = new Date(Date.now() - 1000);

  const list = env.call({ action: 'adminList', passcode: env.props.ADMIN_PASSCODE });
  const s1 = list.slots.find((s) => s.id === 'S1');
  assert.deepEqual([s1.verified, s1.pending, s1.total], [1, 1, 38]);
  assert.equal(env.call({ action: 'createHold', slotId: 'S1', children: 2, giftQty: 0 }).ok, true);
  assert.equal(env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 0 }).code, 'SOLD_OUT');
  assert.equal(bookingRow(env, holds[3].bookingId)['Status'], 'Abandoned');
});

test('changing the selection releases the previous hold', () => {
  const env = load();
  const first = env.call({ action: 'createHold', slotId: 'S3', children: 2, giftQty: 2 });
  const second = env.call({ action: 'createHold', slotId: 'S3', children: 1, giftQty: 1, previousBookingId: first.bookingId });
  assert.equal(second.ok, true);
  assert.equal(second.bookingId, first.bookingId, 'editing keeps the same booking');
  const row = bookingRow(env, first.bookingId);
  assert.deepEqual([row['Status'], row['Children'], row['Expected Total']], ['Awaiting Payment', 1, 1237]);
  assert.equal(env.sheets.Bookings.data.filter((r) => r[0] === first.bookingId).length, 1, 'no extra row');
});

test('editing a hold counts its own places only once, and a change that does not fit keeps the old hold', () => {
  const env = load();
  env.call({ action: 'adminUpdateCapacity', passcode: env.props.ADMIN_PASSCODE, slotId: 'S1', capacity: 3 });
  const mine = env.call({ action: 'createHold', slotId: 'S1', children: 3, giftQty: 0 });
  assert.equal(mine.ok, true);
  // Same 3 places, now with gifts: fits, because its own places aren't counted twice.
  const edited = env.call({ action: 'createHold', slotId: 'S1', children: 3, giftQty: 3, previousBookingId: mine.bookingId });
  assert.equal(edited.ok, true);
  assert.equal(edited.amounts.total, 3 * 799 + 3 * 299 + 39);
  // 4 children won't fit: refused, and the 3-child hold is still there.
  const tooMany = env.call({ action: 'createHold', slotId: 'S1', children: 4, giftQty: 0, previousBookingId: mine.bookingId });
  assert.equal(tooMany.code, 'NOT_ENOUGH_PLACES');
  const row = bookingRow(env, mine.bookingId);
  assert.deepEqual([row['Status'], row['Children']], ['Awaiting Payment', 3]);
  // Moving it to another slot frees Slot 1.
  const moved = env.call({ action: 'createHold', slotId: 'S2', children: 3, giftQty: 0, previousBookingId: mine.bookingId });
  assert.equal(moved.bookingId, mine.bookingId);
  assert.equal(bookingRow(env, mine.bookingId)['Slot Time'], '4:00 PM – 5:30 PM');
  assert.equal(env.call({ action: 'createHold', slotId: 'S1', children: 3, giftQty: 0 }).ok, true);
});

test('editing a hold that has already run out starts a new booking', () => {
  const env = load();
  const first = env.call({ action: 'createHold', slotId: 'S3', children: 1, giftQty: 0 });
  const sh = env.sheets.Bookings.data;
  sh.find((r) => r[0] === first.bookingId)[sh[0].indexOf('Hold Expires At')] = new Date(Date.now() - 1000);
  const again = env.call({ action: 'createHold', slotId: 'S3', children: 2, giftQty: 0, previousBookingId: first.bookingId });
  assert.equal(again.ok, true);
  assert.notEqual(again.bookingId, first.bookingId);
  assert.equal(bookingRow(env, first.bookingId)['Status'], 'Abandoned');
});

test('submitting proof: saves details, screenshot to Drive, sets Pending, sends the pending email from hello.lilhoppers', () => {
  const env = load();
  const hold = env.call({ action: 'createHold', slotId: 'S2', children: 2, extraParent: false, giftQty: 1 });
  const res = env.call({
    action: 'submitBooking', bookingId: hold.bookingId, ...details(2, { utr: '' }),
    screenshot: { name: 'pay.png', mimeType: 'image/png', data: Buffer.from('fake-png').toString('base64') }
  });
  assert.equal(res.ok, true);
  assert.equal(res.status, 'Pending Verification');
  const row = bookingRow(env, hold.bookingId);
  assert.equal(row['Payment Status'], 'Pending');
  assert.equal(row['Child Names'], 'Kid 1, Kid 2');
  assert.equal(row['Phone'], '9845012345');
  assert.match(row['Screenshot URL'], /^https:\/\/drive\.google\.com/);
  assert.equal(env.files[0].name, hold.bookingId + '-payment.png');
  assert.equal(Object.prototype.toString.call(row['Pending Email Sent At']), '[object Date]');
  assert.equal(env.mails.length, 1);
  assert.equal(env.mails[0].to, 'meera@example.com');
  assert.equal(env.mails[0].replyTo, 'hello.lilhoppers@gmail.com');
  assert.match(env.mails[0].subject, /payment being checked/);
  assert.match(env.mails[0].htmlBody, /not confirmed yet/);
  assert.match(env.mails[0].htmlBody, /Booking &amp; support fee<\/td><td[^>]*>₹39/);
  assert.match(env.mails[0].htmlBody, /Code LILHOP2 applied \(₹799 per child\)/);
  assert.match(env.mails[0].htmlBody, /−₹200/);
  assert.match(env.mails[0].htmlBody, /₹1,936/);
});

test('screenshot check result is saved to the sheet and shown to admin; a failed check is refused', () => {
  const env = load();
  const shot = { name: 'pay.png', mimeType: 'image/png', data: Buffer.from('fake-png').toString('base64') };
  const hold = env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 1 });
  const bad = env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details(1, { utr: '' }), screenshot: shot,
    screenshotCheck: { status: 'fail', shows: '16 Nov 2026, 8:53 AM', summary: 'This screenshot is from 16 Nov 2026, 8:53 AM, not today.' } });
  assert.equal(bad.code, 'SCREENSHOT_MISMATCH');
  assert.equal(bookingRow(env, hold.bookingId)['Status'], 'Awaiting Payment');
  assert.equal(env.files.length, 0);

  const ok = env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details(1, { utr: '' }), screenshot: shot,
    screenshotCheck: { status: 'pass', shows: '17 Nov 2026, 1:42 PM', summary: 'Paid to AHILA PICHAIPILLAI · paid today 1:42 PM (3 min before upload) · amount ₹1,198 seen' } });
  assert.equal(ok.ok, true);
  const row = bookingRow(env, hold.bookingId);
  assert.equal(row['Screenshot Check'], 'Passed');
  assert.equal(row['Screenshot Shows'], '17 Nov 2026, 1:42 PM');
  assert.match(row['Screenshot Check Note'], /3 min before upload/);
  const listed = env.call({ action: 'adminList', passcode: env.props.ADMIN_PASSCODE }).bookings.find((b) => b.bookingId === hold.bookingId);
  assert.equal(listed.screenshotCheck, 'Passed');
  assert.equal(listed.screenshotShows, '17 Nov 2026, 1:42 PM');

  const hold2 = env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 0 });
  env.call({ action: 'submitBooking', bookingId: hold2.bookingId, ...details(1, { utr: '' }), screenshot: shot });
  assert.equal(bookingRow(env, hold2.bookingId)['Screenshot Check'], 'Not checked');
});

test('proof is required: the payment screenshot (a transaction ID alone is not enough)', () => {
  const env = load();
  const hold = env.call({ action: 'createHold', slotId: 'S2', children: 1, giftQty: 1 });
  const noShot = env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details(1, { screenshot: undefined, utr: '412345678901' }) });
  assert.equal(noShot.code, 'NO_PROOF');
  assert.equal(noShot.error, 'Upload the screenshot of your payment.');
  assert.equal(env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details(1, { phone: '12345' }) }).code, 'BAD_PHONE');
  assert.equal(env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details(1, { email: 'nope' }) }).code, 'BAD_EMAIL');
  assert.equal(env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details(2) }).code, 'BAD_CHILD_NAMES');
});

test('confirmation email only after admin verification; verified amount saved', () => {
  const env = load();
  const hold = env.call({ action: 'createHold', slotId: 'S3', children: 1, giftQty: 1 });
  env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details() });
  assert.equal(env.mails.length, 1);
  assert.equal(bookingRow(env, hold.bookingId)['Payment Status'], 'Pending');
  const bad = env.call({ action: 'adminVerify', passcode: 'wrong', bookingId: hold.bookingId, verifiedAmount: 1198 });
  assert.equal(bad.code, 'UNAUTHORISED');
  assert.equal(env.mails.length, 1);
  const ok = env.call({ action: 'adminVerify', passcode: env.props.ADMIN_PASSCODE, bookingId: hold.bookingId, verifiedAmount: 1198, note: 'Matched GPay' });
  assert.equal(ok.ok, true);
  assert.equal(ok.emailSent, true);
  const row = bookingRow(env, hold.bookingId);
  assert.deepEqual([row['Status'], row['Payment Status'], row['Verified Amount'], row['Admin Notes']], ['Verified', 'Verified', 1198, 'Matched GPay']);
  assert.equal(env.mails.length, 2);
  assert.match(env.mails[1].subject, /You're booked/);
  assert.match(env.mails[1].htmlBody, /Amount received/);
  assert.equal(env.call({ action: 'adminVerify', passcode: env.props.ADMIN_PASSCODE, bookingId: hold.bookingId, verifiedAmount: 1198 }).code, 'BAD_STATE');
});

test('expired hold + slot now full: the submission is kept as Rejected for Lil\' Hoppers to sort out', () => {
  const env = load();
  const mine = env.call({ action: 'createHold', slotId: 'S1', children: 2, giftQty: 0 });
  const sh = env.sheets.Bookings.data;
  sh.find((r) => r[0] === mine.bookingId)[sh[0].indexOf('Hold Expires At')] = new Date(Date.now() - 1000);
  for (let i = 0; i < 39; i++) env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 0 });
  const res = env.call({ action: 'submitBooking', bookingId: mine.bookingId, ...details(2) });
  assert.equal(res.code, 'FULL_AFTER_EXPIRY');
  const row = bookingRow(env, mine.bookingId);
  assert.equal(row['Status'], 'Rejected');
  assert.match(row['Rejection Reason'], /contact the parent/);
  assert.ok(row['Screenshot URL'], 'the screenshot is kept so the payment can be checked');
});

test('expired hold but places still free: the booking goes through', () => {
  const env = load();
  const mine = env.call({ action: 'createHold', slotId: 'S3', children: 1, giftQty: 1 });
  const sh = env.sheets.Bookings.data;
  sh.find((r) => r[0] === mine.bookingId)[sh[0].indexOf('Hold Expires At')] = new Date(Date.now() - 1000);
  const res = env.call({ action: 'submitBooking', bookingId: mine.bookingId, ...details() });
  assert.equal(res.status, 'Pending Verification');
});

test('a double submit does not create a second booking or a second email', () => {
  const env = load();
  const hold = env.call({ action: 'createHold', slotId: 'S2', children: 1, giftQty: 1 });
  env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details() });
  const again = env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details() });
  assert.equal(again.status, 'Pending Verification');
  assert.equal(env.mails.length, 1);
});

test('admin can change capacity; lower than the count makes the slot sold out', () => {
  const env = load();
  for (let i = 0; i < 5; i++) env.call({ action: 'createHold', slotId: 'S3', children: 1, giftQty: 0 });
  assert.equal(env.call({ action: 'adminUpdateCapacity', passcode: env.props.ADMIN_PASSCODE, slotId: 'S3', capacity: 4 }).ok, true);
  assert.equal(env.call({ action: 'availability' }).slots.find((s) => s.id === 'S3').soldOut, true);
  assert.equal(env.call({ action: 'adminUpdateCapacity', passcode: env.props.ADMIN_PASSCODE, slotId: 'S3', capacity: 40 }).ok, true);
  const list = env.call({ action: 'adminList', passcode: env.props.ADMIN_PASSCODE });
  assert.equal(list.totals.capacity, 40 + 40 + 40);
  assert.equal(env.call({ action: 'adminUpdateCapacity', passcode: env.props.ADMIN_PASSCODE, slotId: 'S3', capacity: -1 }).code, 'BAD_CAPACITY');
});

test('admin list carries the itemized payment breakdown for every booking', () => {
  const env = load();
  const hold = env.call({ action: 'createHold', slotId: 'S1', children: 3, extraParent: true, giftQty: 2 });
  env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details(3) });
  const b = env.call({ action: 'adminList', passcode: env.props.ADMIN_PASSCODE }).bookings[0];
  assert.deepEqual(
    [b.ticketSubtotal, b.extraParentCharge, b.giftQty, b.giftSubtotal, b.expectedTotal, b.verifiedAmount],
    [2397, 199, 2, 598, 3233, '']
  );
});

test('wrong passcodes lock the admin out after 10 tries', () => {
  const env = load();
  for (let i = 0; i < 10; i++) env.call({ action: 'adminList', passcode: 'x' });
  assert.equal(env.call({ action: 'adminList', passcode: env.props.ADMIN_PASSCODE }).code, 'LOCKED');
});

test('browser price maths (assets/js/pricing.js) matches the backend for every combination', () => {
  const { ctx } = load();
  const P = require('../assets/js/pricing.js');
  // The site's prices (assets/js/config.js) must be the backend's prices.
  const win = {}; new Function('window', require('fs').readFileSync(require('path').join(__dirname, '..', 'assets', 'js', 'config.js'), 'utf8'))(win);
  const prices = win.LH_CONFIG.PRICES;
  assert.deepEqual({ ...prices }, JSON.parse(JSON.stringify(ctx.CONFIG.PRICES)));
  for (let n = 1; n <= 10; n++) for (const x of [false, true]) for (let g = 0; g <= n; g++) {
    assert.deepEqual(JSON.parse(JSON.stringify(P.computeAmounts(prices, n, x, g))), JSON.parse(JSON.stringify(ctx.computeAmounts(n, x, g))));
  }
  assert.equal(P.rupees(1198), '₹1,198');
  assert.equal(P.rupees(123456), '₹1,23,456');
  assert.equal(P.upiUri('ahilapil.26-1@okicici', 'Lil Hoppers', 1198, 'LH-AB123'), ctx.upiUri(1198, 'LH-AB123'));
});

test('the slots the booking page shows straight away (config.js) are the backend\'s slots', () => {
  const { ctx } = load();
  const win = {}; new Function('window', fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'config.js'), 'utf8'))(win);
  assert.deepEqual(win.LH_CONFIG.SLOTS.map((s) => [s.id, s.label, s.time]), JSON.parse(JSON.stringify(ctx.DEFAULT_SLOTS)).map((s) => [s.id, s.label, s.time]));
});

test('bookings sheet has no Slot ID column; an older sheet loses it on setup and counting still works', () => {
  const env = load();
  assert.equal(env.sheets.Bookings.data[0].includes('Slot ID'), false);
  assert.equal(env.sheets.Bookings.data[0].includes('Slot Time'), true);
  for (let i = 0; i < 40; i++) env.call({ action: 'createHold', slotId: 'S2', children: 1, giftQty: 0 });
  assert.equal(env.call({ action: 'createHold', slotId: 'S2', children: 1, giftQty: 0 }).code, 'SOLD_OUT');
  assert.equal(env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 0 }).ok, true);

  // An older sheet with a Slot ID column next to Slot Time:
  const sh = env.sheets.Bookings.data;
  const at = sh[0].indexOf('Slot Time');
  sh.forEach((r, i) => r.splice(at, 0, i === 0 ? 'Slot ID' : 'S2'));
  env.ctx.setup();
  assert.equal(sh[0].includes('Slot ID'), false);
  assert.equal(env.call({ action: 'createHold', slotId: 'S2', children: 1, giftQty: 0 }).code, 'SOLD_OUT');
  // Typed with a plain hyphen instead of an en dash still matches.
  sh.slice(1).forEach((r) => { if (/^4:00/.test(r[at])) r[at] = '4:00 PM - 5:30 PM'; });
  assert.equal(env.call({ action: 'createHold', slotId: 'S2', children: 1, giftQty: 0 }).code, 'SOLD_OUT');
});

test('Status column has a dropdown of the booking statuses', () => {
  const env = load();
  const v = env.sheets.Bookings.validation;
  assert.equal(v.col, env.sheets.Bookings.data[0].indexOf('Status') + 1);
  assert.deepEqual([...v.rule.list], ['Awaiting Payment', 'Pending Verification', 'Verified', 'Rejected', 'Abandoned']);
});

test('a verified booking can be rejected and its places go back on sale', () => {
  const env = load();
  const P = env.props.ADMIN_PASSCODE;
  env.call({ action: 'adminUpdateCapacity', passcode: P, slotId: 'S3', capacity: 2 });
  const hold = env.call({ action: 'createHold', slotId: 'S3', children: 2, giftQty: 0 });
  env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details(2) });
  assert.equal(env.call({ action: 'adminVerify', passcode: P, bookingId: hold.bookingId, verifiedAmount: 1798 }).ok, true);
  assert.equal(env.call({ action: 'createHold', slotId: 'S3', children: 1, giftQty: 0 }).code, 'SOLD_OUT');
  const res = env.call({ action: 'adminReject', passcode: P, bookingId: hold.bookingId, reason: 'Cancelled by parent' });
  assert.equal(res.ok, true);
  assert.equal(bookingRow(env, hold.bookingId)['Status'], 'Rejected');
  const s3 = env.call({ action: 'adminList', passcode: P }).slots.find((s) => s.id === 'S3');
  assert.equal(s3.verified, 0);
  assert.equal(env.call({ action: 'createHold', slotId: 'S3', children: 2, giftQty: 0 }).ok, true);
});

test('changing Status to Rejected straight in the sheet also frees the places', () => {
  const env = load();
  const P = env.props.ADMIN_PASSCODE;
  env.call({ action: 'adminUpdateCapacity', passcode: P, slotId: 'S1', capacity: 1 });
  const hold = env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 0 });
  env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details(1) });
  env.call({ action: 'adminVerify', passcode: P, bookingId: hold.bookingId, verifiedAmount: 899 });
  assert.equal(env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 0 }).code, 'SOLD_OUT');
  const sh = env.sheets.Bookings.data;
  sh.find((r) => r[0] === hold.bookingId)[sh[0].indexOf('Status')] = 'Rejected';
  assert.equal(env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 0 }).ok, true);
});

// Simulates a hand edit of one Status cell, as the sheet's edit trigger would see it.
function editStatus(env, bookingId, value) {
  const sh = env.sheets.Bookings;
  const col = sh.data[0].indexOf('Status');
  const r = sh.data.findIndex((row) => row[0] === bookingId);
  sh.data[r][col] = value;
  env.ctx.onBookingEdit({ range: { getSheet: () => sh, getRow: () => r + 1, getNumRows: () => 1, getColumn: () => col + 1, getNumColumns: () => 1 }, value });
}

test('setup installs the sheet edit trigger', () => {
  const env = load();
  assert.ok(env.triggers.includes('onBookingEdit'));
  assert.ok(env.triggers.includes('expireHoldsJob'));
});

test('setting Status to Verified in the sheet sends the confirmation email once', () => {
  const env = load();
  const hold = env.call({ action: 'createHold', slotId: 'S2', children: 1, giftQty: 1 });
  env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details() });
  assert.equal(env.mails.length, 1); // "we're checking your payment"
  editStatus(env, hold.bookingId, 'Verified');
  assert.equal(env.mails.length, 2);
  assert.match(env.mails[1].subject, /You're booked/);
  assert.equal(env.mails[1].to, 'meera@example.com');
  const row = bookingRow(env, hold.bookingId);
  assert.equal(row['Payment Status'], 'Verified');
  assert.equal(row['Verified Amount'], 1237);
  assert.ok(row['Verified At'] && typeof row['Verified At'].getTime === 'function');
  assert.ok(row['Confirmation Email Sent At'] && typeof row['Confirmation Email Sent At'].getTime === 'function');
  editStatus(env, hold.bookingId, 'Verified');
  assert.equal(env.mails.length, 2, 'no second email');
});

test('a booking already confirmed on the admin page gets no extra email from the sheet', () => {
  const env = load();
  const hold = env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 0 });
  env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details() });
  env.call({ action: 'adminVerify', passcode: env.props.ADMIN_PASSCODE, bookingId: hold.bookingId, verifiedAmount: 899 });
  assert.equal(env.mails.length, 2);
  editStatus(env, hold.bookingId, 'Verified');
  assert.equal(env.mails.length, 2);
});

test('setting Status to Rejected in the sheet marks the payment rejected and emails the parent once', () => {
  const env = load();
  const hold = env.call({ action: 'createHold', slotId: 'S3', children: 1, giftQty: 0 });
  env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details() });
  editStatus(env, hold.bookingId, 'Rejected');
  assert.equal(bookingRow(env, hold.bookingId)['Payment Status'], 'Rejected');
  assert.equal(env.mails.length, 2);
  assert.match(env.mails[1].subject, /couldn't verify your payment/);
  assert.match(env.mails[1].htmlBody, /hello\.lilhoppers@gmail\.com/);
  assert.equal(env.mails[1].to, 'meera@example.com');
  editStatus(env, hold.bookingId, 'Rejected');
  assert.equal(env.mails.length, 2, 'no second email');
});

test('rejecting on the admin page emails the parent; a hold with no details gets no email', () => {
  const env = load();
  const P = env.props.ADMIN_PASSCODE;
  const hold = env.call({ action: 'createHold', slotId: 'S2', children: 1, giftQty: 1 });
  env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details() });
  const res = env.call({ action: 'adminReject', passcode: P, bookingId: hold.bookingId, reason: 'No payment found' });
  assert.equal(res.emailSent, true);
  assert.equal(env.mails.length, 2);
  assert.match(env.mails[1].subject, /couldn't verify your payment \(LH-/);
  assert.match(env.mails[1].htmlBody, /email a screenshot of your payment/);
  assert.doesNotMatch(env.mails[1].htmlBody, /No payment found/, 'the internal reason is not shown to the parent');
  assert.ok(bookingRow(env, hold.bookingId)['Rejection Email Sent At']);
  const bare = env.call({ action: 'createHold', slotId: 'S2', children: 1, giftQty: 0 });
  const r2 = env.call({ action: 'adminReject', passcode: P, bookingId: bare.bookingId, reason: 'test' });
  assert.equal(r2.ok, true);
  assert.equal(r2.emailSent, false);
  assert.equal(r2.warning, undefined);
  assert.equal(env.mails.length, 2);
});

test('the automatic sold-out rejection does not send the "could not verify" email', () => {
  const env = load();
  const mine = env.call({ action: 'createHold', slotId: 'S1', children: 2, giftQty: 0 });
  const sh = env.sheets.Bookings.data;
  sh.find((r) => r[0] === mine.bookingId)[sh[0].indexOf('Hold Expires At')] = new Date(Date.now() - 1000);
  for (let i = 0; i < 39; i++) env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 0 });
  assert.equal(env.call({ action: 'submitBooking', bookingId: mine.bookingId, ...details(2) }).code, 'FULL_AFTER_EXPIRY');
  assert.equal(env.mails.filter((m) => /couldn't verify/.test(m.subject)).length, 0);
});

test('edits to other columns or other sheets are ignored', () => {
  const env = load();
  const hold = env.call({ action: 'createHold', slotId: 'S3', children: 1, giftQty: 0 });
  env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details() });
  const sh = env.sheets.Bookings;
  const col = sh.data[0].indexOf('Status');
  sh.data.find((r) => r[0] === hold.bookingId)[col] = 'Verified';
  env.ctx.onBookingEdit({ range: { getSheet: () => sh, getRow: () => 2, getNumRows: () => 1, getColumn: () => col, getNumColumns: () => 1 } });
  env.ctx.onBookingEdit({ range: { getSheet: () => env.sheets.Slots, getRow: () => 2, getNumRows: () => 1, getColumn: () => col + 1, getNumColumns: () => 1 } });
  assert.equal(env.mails.length, 1);
});

/* ---------------- entry QR and volunteer check-in ---------------- */

function verifiedBooking(env, opts = {}) {
  const hold = env.call({ action: 'createHold', slotId: opts.slotId || 'S2', children: opts.children || 2, extraParent: !!opts.extraParent, giftQty: opts.giftQty ?? 1 });
  env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details(opts.children || 2) });
  if (opts.verify !== false) env.call({ action: 'adminVerify', passcode: env.props.ADMIN_PASSCODE, bookingId: hold.bookingId, verifiedAmount: hold.amounts.total });
  return hold.bookingId;
}

test('the confirmation email carries the entry QR', () => {
  const env = load();
  const id = verifiedBooking(env, { children: 2, extraParent: true });
  const mail = env.mails.find((m) => /You're booked/.test(m.subject));
  assert.ok(mail.inlineImages && mail.inlineImages.entryqr, 'QR attached inline');
  const qr = mail.inlineImages.entryqr;
  assert.equal(qr.type, 'image/gif');
  assert.equal(qr.name, 'entry-' + id + '.gif');
  assert.equal(Buffer.from(qr.bytes).subarray(0, 6).toString(), 'GIF87a');
  assert.match(mail.htmlBody, /src="cid:entryqr"/);
  assert.match(mail.htmlBody, /Show this QR at the entrance/);
  assert.match(mail.htmlBody, /lets in 2 kids \+ 2 parents \+ 1 extra parent/);
  assert.doesNotMatch(mail.htmlBody, /Show this email at the entrance/);
  assert.equal(env.ctx.entryUrl_(id), 'https://lilhoppers.co/checkin.html?b=' + id);
});

test('setup creates a separate volunteer passcode; it opens check-in but not admin', () => {
  const env = load();
  const V = env.props.VOLUNTEER_PASSCODE, A = env.props.ADMIN_PASSCODE;
  assert.ok(V && V.length === 6 && V !== A);
  assert.equal(env.call({ action: 'staffCheck', passcode: V }).ok, true);
  assert.equal(env.call({ action: 'staffCheck', passcode: A }).ok, true, 'admin passcode works at the door too');
  assert.equal(env.call({ action: 'staffCheck', passcode: 'nope' }).code, 'UNAUTHORISED');
  assert.equal(env.call({ action: 'adminList', passcode: V }).code, 'UNAUTHORISED', 'volunteers cannot open admin');
  const list = env.call({ action: 'adminList', passcode: A });
  assert.deepEqual({ ...list.checkin }, { url: 'https://lilhoppers.co/checkin', passcode: V });
});

test('check-in: valid ticket shows who is allowed in, checks in once, can be undone', () => {
  const env = load();
  const V = env.props.VOLUNTEER_PASSCODE;
  const id = verifiedBooking(env, { children: 2, extraParent: true, giftQty: 2 });
  const look = env.call({ action: 'checkinLookup', passcode: V, bookingId: 'https://lilhoppers.co/checkin.html?b=' + id });
  assert.equal(look.ok, true);
  const p = look.pass;
  assert.deepEqual([p.verdict, p.children, p.parentsIncluded, p.extraParent, p.grownUps, p.giftQty, p.slotLabel, p.slotTime],
    ['valid', 2, 2, true, 3, 2, 'Slot 2', '4:00 PM – 5:30 PM']);
  assert.equal(p.parentName, 'Meera Iyer');

  const first = env.call({ action: 'checkin', passcode: V, bookingId: id.toLowerCase() });
  assert.equal(first.ok, true);
  assert.equal(first.pass.verdict, 'checkedIn');
  assert.ok(first.pass.checkedInAt);
  assert.ok(bookingRow(env, id)['Checked In At']);
  assert.equal(env.call({ action: 'adminList', passcode: env.props.ADMIN_PASSCODE }).slots.find((s) => s.id === 'S2').arrived, 2);

  const again = env.call({ action: 'checkin', passcode: V, bookingId: id });
  assert.equal(again.already, true, 'a second scan does not let them in twice');
  assert.equal(env.call({ action: 'checkinLookup', passcode: V, bookingId: id }).pass.verdict, 'already');

  const undo = env.call({ action: 'checkinUndo', passcode: V, bookingId: id });
  assert.equal(undo.pass.verdict, 'valid');
  assert.equal(bookingRow(env, id)['Checked In At'], '');
});

test('check-in: single parent, unconfirmed, rejected, unknown and bad codes', () => {
  const env = load();
  const V = env.props.VOLUNTEER_PASSCODE;
  const solo = verifiedBooking(env, { children: 1, extraParent: false, giftQty: 0 });
  const p = env.call({ action: 'checkinLookup', passcode: V, bookingId: solo }).pass;
  assert.deepEqual([p.children, p.grownUps, p.extraParent, p.giftQty], [1, 1, false, 0]);

  const pending = verifiedBooking(env, { verify: false });
  assert.equal(env.call({ action: 'checkinLookup', passcode: V, bookingId: pending }).pass.verdict, 'pending');
  const refused = env.call({ action: 'checkin', passcode: V, bookingId: pending });
  assert.equal(refused.code, 'NOT_CONFIRMED');
  assert.equal(bookingRow(env, pending)['Checked In At'], '');

  env.call({ action: 'adminReject', passcode: env.props.ADMIN_PASSCODE, bookingId: pending, reason: 'x' });
  assert.equal(env.call({ action: 'checkinLookup', passcode: V, bookingId: pending }).pass.verdict, 'rejected');

  assert.equal(env.call({ action: 'checkinLookup', passcode: V, bookingId: 'LH-ZZZZZ' }).code, 'NOT_FOUND');
  assert.equal(env.call({ action: 'checkinLookup', passcode: V, bookingId: 'hello' }).code, 'BAD_ID');
  assert.equal(env.call({ action: 'checkinLookup', passcode: 'wrong', bookingId: solo }).code, 'UNAUTHORISED');
});

test('bookings made before the booking & support fee keep their old totals in emails', () => {
  const env = load();
  const hold = env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 1 });
  const sh = env.sheets.Bookings.data;
  sh.find((r) => r[0] === hold.bookingId)[sh[0].indexOf('Expected Total')] = 1198; // saved before the fee existed
  env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details(1) });
  const body = env.mails[0].htmlBody;
  assert.match(body, /₹1,198/);
  assert.doesNotMatch(body, /support fee/);
  assert.equal(env.call({ action: 'adminVerify', passcode: env.props.ADMIN_PASSCODE, bookingId: hold.bookingId, verifiedAmount: 1198 }).ok, true);
});

test('a booking saved before the group deals keeps its full-price total', () => {
  const env = load();
  const hold = env.call({ action: 'createHold', slotId: 'S1', children: 2, giftQty: 0 });
  const sh = env.sheets.Bookings.data, H = sh[0], row = sh.find((r) => r[0] === hold.bookingId);
  row[H.indexOf('Ticket Subtotal')] = 1798; row[H.indexOf('Expected Total')] = 1798; // saved at ₹899 each, before the fee and deals
  env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details(2) });
  const body = env.mails[0].htmlBody;
  assert.match(body, /<strong>₹1,798<\/strong>/);
  assert.doesNotMatch(body, /LILHOP|support fee/);
});

test('every booking submitted sends Lil\' Hoppers a "new booking" alert, once', () => {
  const env = load();
  const hold = env.call({ action: 'createHold', slotId: 'S2', children: 2, extraParent: true, giftQty: 1 });
  assert.equal(env.alerts.length, 0, 'no alert for a hold');
  env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details(2) });
  assert.equal(env.alerts.length, 1);
  const m = env.alerts[0];
  assert.equal(m.to, 'hello.lilhoppers@gmail.com');
  assert.equal(m.subject, 'New booking ' + hold.bookingId + ' · 4:00 PM – 5:30 PM · 2 kids · ₹2,135');
  assert.match(m.htmlBody, /Meera Iyer/);
  assert.match(m.htmlBody, /https:\/\/wa\.me\/919845012345/);
  assert.match(m.htmlBody, /Kid 1, Kid 2/);
  assert.match(m.htmlBody, /extra parent, 1 Santa gift/);
  assert.match(m.htmlBody, /LILHOP2/);
  assert.match(m.htmlBody, /href="https:\/\/drive\.google\.com\/file\/d\/1">Payment screenshot/);
  assert.match(m.htmlBody, /https:\/\/lilhoppers\.co\/admin/);
  assert.match(m.htmlBody, /docs\.google\.com\/spreadsheets\/d\/sheet-id/);
  assert.equal(env.mails.length, 1, 'the parent still gets their email');
  env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details(2) });
  assert.equal(env.alerts.length, 1, 'a double submit sends no second alert');
});

test('a payment that arrives after the slot filled up sends an "action needed" alert (no refund promised)', () => {
  const env = load();
  const mine = env.call({ action: 'createHold', slotId: 'S1', children: 2, giftQty: 0 });
  const sh = env.sheets.Bookings.data;
  sh.find((r) => r[0] === mine.bookingId)[sh[0].indexOf('Hold Expires At')] = new Date(Date.now() - 1000);
  for (let i = 0; i < 39; i++) env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 0 });
  const res = env.call({ action: 'submitBooking', bookingId: mine.bookingId, ...details(2) });
  assert.equal(res.code, 'FULL_AFTER_EXPIRY');
  assert.equal(res.alertFor, undefined, 'booking details are not sent back to the page');
  assert.equal(env.alerts.length, 1);
  assert.match(env.alerts[0].subject, new RegExp('^Action needed: ' + mine.bookingId));
  assert.match(env.alerts[0].htmlBody, /Please get in touch with them/);
  assert.ok(!/refund/i.test(env.alerts[0].htmlBody));
});

test('alerts stop before parents\' emails when the daily email quota runs low, and can be switched off', () => {
  const env = load();
  env.quota.left = 20;
  const a = env.call({ action: 'createHold', slotId: 'S3', children: 1, giftQty: 0 });
  env.call({ action: 'submitBooking', bookingId: a.bookingId, ...details() });
  assert.equal(env.alerts.length, 0);
  assert.equal(env.mails.length, 1, 'the parent still gets their email');
  env.quota.left = 100;
  env.ctx.CONFIG.ALERT_EMAIL = '';
  const b = env.call({ action: 'createHold', slotId: 'S3', children: 1, giftQty: 0 });
  env.call({ action: 'submitBooking', bookingId: b.bookingId, ...details() });
  assert.equal(env.alerts.length, 0);
});

test('a hold without contact (page from before the change) marked Verified early: the confirmation goes out when the details arrive', () => {
  const env = load();
  const hold = env.call({ action: 'createHold', slotId: 'S3', children: 1, giftQty: 1, email: undefined, phone: undefined });
  editStatus(env, hold.bookingId, 'Verified'); // admin saw the payment arrive and marked it straight away
  assert.equal(env.mails.length, 0, 'no email address yet, so nothing is sent');
  assert.match(bookingRow(env, hold.bookingId)['Admin Notes'], /Waiting for the parent's details/);

  const res = env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details() });
  assert.equal(res.ok, true);
  assert.equal(res.status, 'Verified');
  const row = bookingRow(env, hold.bookingId);
  assert.deepEqual([row['Status'], row['Payment Status'], row['Parent Name'], row['Email'], row['Child Names']], ['Verified', 'Verified', 'Meera Iyer', 'meera@example.com', 'Kid 1']);
  assert.match(row['Screenshot URL'], /^https:\/\/drive\.google\.com/);
  assert.ok(row['Confirmation Email Sent At'], 'confirmation recorded');
  assert.equal(env.mails.length, 1);
  assert.match(env.mails[0].subject, /You're booked/);
  assert.equal(env.mails[0].to, 'meera@example.com');
  assert.ok(env.mails[0].inlineImages && env.mails[0].inlineImages.entryqr, 'with the entry QR');
  assert.equal(env.alerts.length, 1);
  assert.match(env.alerts[0].htmlBody, /Already verified/);

  env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details() });
  assert.equal(env.mails.length, 1, 'a second submit sends nothing more');
  assert.equal(env.alerts.length, 1);
});

test('email and phone are required: a booking without them is refused and nothing is saved', () => {
  const env = load();
  const hold = env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 0 });
  assert.equal(env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details(1, { email: '' }) }).code, 'BAD_EMAIL');
  assert.equal(env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details(1, { email: '   ' }) }).code, 'BAD_EMAIL');
  assert.equal(env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details(1, { phone: '' }) }).code, 'BAD_PHONE');
  const p = details(1); delete p.email; delete p.phone;
  assert.equal(env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...p }).code, 'BAD_EMAIL');
  const row = bookingRow(env, hold.bookingId);
  assert.deepEqual([row['Status'], row['Parent Name'], row['Submitted At']], ['Awaiting Payment', '', '']);
  assert.equal(env.mails.length + env.alerts.length, 0);
});

test('email and phone are asked for before the QR: saved on the hold, and a hold without valid ones is refused', () => {
  const env = load();
  const hold = env.call({ action: 'createHold', slotId: 'S2', children: 1, giftQty: 0, email: ' divya@example.com ', phone: '+91 95913 00331' });
  assert.equal(hold.ok, true);
  let row = bookingRow(env, hold.bookingId);
  assert.deepEqual([row['Status'], row['Email'], row['Phone']], ['Awaiting Payment', 'divya@example.com', '9591300331']);
  const n = env.sheets.Bookings.data.length;
  assert.equal(env.call({ action: 'createHold', slotId: 'S2', children: 1, giftQty: 0, email: '', phone: '9591300331' }).code, 'BAD_EMAIL');
  assert.equal(env.call({ action: 'createHold', slotId: 'S2', children: 1, giftQty: 0, email: 'divya@example.com', phone: '' }).code, 'BAD_PHONE');
  assert.equal(env.call({ action: 'createHold', slotId: 'S2', children: 1, giftQty: 0, email: 'divya@example.com', phone: '12345' }).code, 'BAD_PHONE');
  assert.equal(env.sheets.Bookings.data.length, n, 'no hold was created');
  // Changing the selection while paying keeps (or updates) the contact on the same row.
  const edited = env.call({ action: 'createHold', slotId: 'S2', children: 2, giftQty: 0, email: 'divya.c@example.com', phone: '9591300331', previousBookingId: hold.bookingId });
  assert.equal(edited.bookingId, hold.bookingId);
  row = bookingRow(env, hold.bookingId);
  assert.equal(row['Email'], 'divya.c@example.com');
  assert.equal(env.mails.length + env.alerts.length, 0, 'no emails for a hold');
});

test('paid and marked Verified before the details: the confirmation goes out straight away, then the details are saved', () => {
  const env = load();
  const hold = env.call({ action: 'createHold', slotId: 'S3', children: 1, giftQty: 1, email: 'divya@example.com', phone: '9591300331' });
  editStatus(env, hold.bookingId, 'Verified');
  assert.equal(env.mails.length, 1);
  assert.equal(env.mails[0].to, 'divya@example.com');
  assert.match(env.mails[0].subject, /You're booked/);
  assert.match(env.mails[0].htmlBody, /You're booked!/, 'no name yet, so no name in the greeting');
  assert.doesNotMatch(env.mails[0].htmlBody, />Children</, 'no empty Children row');
  assert.ok(env.mails[0].inlineImages.entryqr, 'with the entry QR');

  const res = env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...details(1, { email: 'divya@example.com', phone: '9591300331' }) });
  assert.equal(res.status, 'Verified');
  const row = bookingRow(env, hold.bookingId);
  assert.deepEqual([row['Status'], row['Parent Name'], row['Child Names']], ['Verified', 'Meera Iyer', 'Kid 1']);
  assert.ok(row['Submitted At']);
  assert.equal(env.mails.length, 1, 'no second confirmation and no "payment being checked"');
  assert.equal(env.alerts.length, 1);
});

test('a hold that never sent proof gets no "couldn\'t verify" email when rejected, even though it has an email', () => {
  const env = load();
  const a = env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 0 });
  editStatus(env, a.bookingId, 'Rejected');
  const b = env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 0 });
  env.call({ action: 'adminReject', passcode: env.props.ADMIN_PASSCODE, bookingId: b.bookingId, reason: 'No payment' });
  assert.equal(env.mails.length, 0);
});

test('a hold without contact is still accepted from a page loaded before the change', () => {
  const env = load();
  const hold = env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 0, email: undefined, phone: undefined });
  assert.equal(hold.ok, true);
  assert.equal(bookingRow(env, hold.bookingId)['Email'], '');
});

/* ---------------- Online payments (Razorpay) ---------------- */

const TEST_KEYS = { RAZORPAY_KEY_ID: 'rzp_test_abc123', RAZORPAY_KEY_SECRET: 'test_secret_xyz' };
const LIVE_KEYS = { RAZORPAY_KEY_ID: 'rzp_live_abc123', RAZORPAY_KEY_SECRET: 'live_secret_xyz' };
function withKeys(keys) { const env = load(); Object.assign(env.props, keys); env.rzp.account = { ...keys }; return env; }
// What Razorpay's checkout hands the booking page after a successful payment.
function paidCheckout(env, hold, extra) {
  const pay = env.rzp.pay(hold.razorpay.orderId, extra);
  return { razorpay_order_id: hold.razorpay.orderId, razorpay_payment_id: pay.id, razorpay_signature: env.rzp.sign(hold.razorpay.orderId, pay.id) };
}

test('razorpay: no keys, or test keys without ?pay=razorpay, keep the UPI QR', () => {
  const env = load();
  const h1 = env.call({ action: 'createHold', slotId: 'S1', children: 1, pay: 'razorpay' });
  assert.equal(h1.razorpay, undefined);
  assert.ok(h1.upi.uri);
  assert.equal(env.call({ action: 'verifyPayment', bookingId: h1.bookingId, razorpay_order_id: 'x', razorpay_payment_id: 'y', razorpay_signature: 'z' }).code, 'NOT_SET_UP');
  Object.assign(env.props, TEST_KEYS); env.rzp.account = { ...TEST_KEYS };
  assert.equal(env.call({ action: 'createHold', slotId: 'S1', children: 1 }).razorpay, undefined, 'test keys: parents still get the QR');
  assert.equal(env.rzp.calls.length, 0);
});

test('razorpay: a hold creates an order for the exact total in paise, tagged with the booking ID; the secret never leaves the server', () => {
  const env = withKeys(TEST_KEYS);
  const hold = env.call({ action: 'createHold', slotId: 'S2', children: 2, extraParent: true, giftQty: 1, pay: 'razorpay' });
  assert.equal(hold.amounts.total, 2 * 799 + 199 + 299 + 39);
  const call = env.rzp.calls[0];
  assert.deepEqual([call.method, call.path], ['POST', '/orders']);
  assert.deepEqual(call.body, { amount: hold.amounts.total * 100, currency: 'INR', receipt: hold.bookingId, notes: { booking_id: hold.bookingId, slot: '4:00 PM – 5:30 PM' } });
  assert.deepEqual(hold.razorpay, { keyId: 'rzp_test_abc123', orderId: env.rzp.calls.length && Object.keys(env.rzp.orders)[0], amount: hold.amounts.total * 100, currency: 'INR', test: true });
  assert.ok(!JSON.stringify(hold).includes('test_secret_xyz'));
  const row = bookingRow(env, hold.bookingId);
  assert.equal(row['Razorpay Order ID'], hold.razorpay.orderId, 'new columns are added to the sheet by themselves');
  assert.equal(row['Payment Method'], 'Razorpay (test)');
  assert.ok(hold.upi.uri, 'the QR is still there as a fallback');
});

test('razorpay: live keys take every booking online; ?pay=upi still gets the QR', () => {
  const env = withKeys(LIVE_KEYS);
  assert.ok(env.call({ action: 'createHold', slotId: 'S1', children: 1 }).razorpay.orderId);
  assert.equal(env.call({ action: 'createHold', slotId: 'S1', children: 1, pay: 'upi' }).razorpay, undefined);
});

test('razorpay: if the order cannot be created the hold still stands with the QR', () => {
  const env = withKeys(LIVE_KEYS);
  env.rzp.failOrders = true;
  const hold = env.call({ action: 'createHold', slotId: 'S1', children: 1 });
  assert.equal(hold.ok, true);
  assert.equal(hold.razorpay, undefined);
  assert.equal(bookingRow(env, hold.bookingId)['Status'], 'Awaiting Payment');
  env.props.RAZORPAY_KEY_SECRET = 'wrong';
  env.rzp.failOrders = false;
  assert.equal(env.call({ action: 'createHold', slotId: 'S1', children: 1 }).razorpay, undefined, 'wrong keys: QR');
});

test('razorpay: changing the choices makes a new order for the new total', () => {
  const env = withKeys(LIVE_KEYS);
  const a = env.call({ action: 'createHold', slotId: 'S1', children: 1 });
  const b = env.call({ action: 'createHold', slotId: 'S1', children: 2, previousBookingId: a.bookingId });
  assert.equal(b.bookingId, a.bookingId);
  assert.notEqual(b.razorpay.orderId, a.razorpay.orderId);
  assert.equal(b.razorpay.amount, (2 * 799 + 39) * 100);
  assert.equal(bookingRow(env, a.bookingId)['Razorpay Order ID'], b.razorpay.orderId);
});

test('razorpay: a wrong or missing signature is refused and nothing is marked paid', () => {
  const env = withKeys(LIVE_KEYS);
  const hold = env.call({ action: 'createHold', slotId: 'S1', children: 1 });
  const good = paidCheckout(env, hold);
  assert.equal(env.call({ action: 'verifyPayment', bookingId: hold.bookingId, ...good, razorpay_signature: 'f'.repeat(64) }).code, 'BAD_SIGNATURE');
  assert.equal(env.call({ action: 'verifyPayment', bookingId: hold.bookingId, ...good, razorpay_signature: env.rzp.sign(good.razorpay_order_id, good.razorpay_payment_id, 'not-the-secret') }).code, 'BAD_SIGNATURE');
  assert.equal(env.call({ action: 'verifyPayment', bookingId: hold.bookingId, razorpay_order_id: good.razorpay_order_id, razorpay_payment_id: good.razorpay_payment_id }).code, 'MISSING_FIELDS');
  assert.equal(bookingRow(env, hold.bookingId)['Status'], 'Awaiting Payment');
  assert.equal(env.mails.length + env.alerts.length, 0);
});

test('razorpay: a paid order confirms the booking at once: Verified, amount, payment ID, confirmation with entry QR, one alert', () => {
  const env = withKeys(LIVE_KEYS);
  const hold = env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 1 });
  const res = env.call({ action: 'verifyPayment', bookingId: hold.bookingId, ...paidCheckout(env, hold) });
  assert.equal(res.ok, true);
  assert.equal(res.status, 'Verified');
  assert.match(res.paymentId, /^pay_/);
  const row = bookingRow(env, hold.bookingId);
  assert.equal(row['Status'], 'Verified');
  assert.equal(row['Payment Status'], 'Verified');
  assert.equal(row['Verified Amount'], 899 + 299 + 39);
  assert.equal(row['Razorpay Payment ID'], res.paymentId);
  assert.equal(row['Payment Method'], 'Razorpay · UPI');
  assert.match(String(row['UPI Transaction ID']), /^6123456789/);
  assert.ok(row['Confirmation Email Sent At']);
  assert.equal(env.mails.length, 1);
  assert.equal(env.mails[0].to, 'meera@example.com');
  assert.match(env.mails[0].subject, /^You're booked!/);
  assert.ok(env.mails[0].inlineImages.entryqr, 'entry QR attached');
  assert.equal(env.alerts.length, 1);
  assert.match(env.alerts[0].subject, /paid online$/);
  assert.match(env.alerts[0].htmlBody, /Confirmed automatically/);
  // The page retries, or the timer finds it too: nothing changes and nothing is sent again.
  const again = env.call({ action: 'verifyPayment', bookingId: hold.bookingId, razorpay_order_id: hold.razorpay.orderId, razorpay_payment_id: res.paymentId, razorpay_signature: env.rzp.sign(hold.razorpay.orderId, res.paymentId) });
  assert.equal(again.ok, true);
  env.ctx.expireHoldsJob();
  assert.equal(env.mails.length + env.alerts.length, 2);
});

test('razorpay: after paying, the names are added without a screenshot; no second email or alert', () => {
  const env = withKeys(LIVE_KEYS);
  const hold = env.call({ action: 'createHold', slotId: 'S1', children: 2 });
  env.call({ action: 'verifyPayment', bookingId: hold.bookingId, ...paidCheckout(env, hold) });
  const d = details(2); delete d.screenshot;
  const res = env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...d });
  assert.equal(res.ok, true);
  assert.equal(res.status, 'Verified');
  const row = bookingRow(env, hold.bookingId);
  assert.equal(row['Child Names'], 'Kid 1, Kid 2');
  assert.equal(row['Parent Name'], 'Meera Iyer');
  assert.match(String(row['UPI Transaction ID']), /^6123456789/, 'the UPI reference from Razorpay is kept');
  assert.ok(!/Details arrived/.test(row['Admin Notes']));
  assert.equal(env.mails.length, 1);
  assert.equal(env.alerts.length, 1);
  assert.equal(env.call({ action: 'submitBooking', bookingId: hold.bookingId, ...d }).ok, true, 'a double tap is fine');
  assert.equal(env.mails.length + env.alerts.length, 2);
  // A UPI booking still needs its screenshot.
  const upi = env.call({ action: 'createHold', slotId: 'S1', children: 1, pay: 'upi' });
  const d1 = details(1); delete d1.screenshot;
  assert.equal(env.call({ action: 'submitBooking', bookingId: upi.bookingId, ...d1 }).code, 'NO_PROOF');
});

test('razorpay: an authorized payment is captured; a payment for another order or booking is refused', () => {
  const env = withKeys(LIVE_KEYS);
  const hold = env.call({ action: 'createHold', slotId: 'S1', children: 1 });
  const res = env.call({ action: 'verifyPayment', bookingId: hold.bookingId, ...paidCheckout(env, hold, { status: 'authorized' }) });
  assert.equal(res.ok, true);
  assert.ok(env.rzp.calls.some((c) => c.method === 'POST' && /\/capture$/.test(c.path) && c.body.amount === 93800));
  // Someone else's paid order sent with this booking ID.
  const other = env.call({ action: 'createHold', slotId: 'S2', children: 1 });
  const mine = env.call({ action: 'createHold', slotId: 'S3', children: 1 });
  assert.equal(env.call({ action: 'verifyPayment', bookingId: mine.bookingId, ...paidCheckout(env, other) }).code, 'BAD_ORDER');
  assert.equal(bookingRow(env, mine.bookingId)['Status'], 'Awaiting Payment');
  // A failed payment is not a booking.
  const fail = env.call({ action: 'createHold', slotId: 'S3', children: 1 });
  assert.equal(env.call({ action: 'verifyPayment', bookingId: fail.bookingId, ...paidCheckout(env, fail, { status: 'failed' }) }).code, 'NOT_PAID');
});

test('razorpay: paid after the hold ran out and the slot filled: Rejected, parent told we\'ll contact them, alert naming the payment', () => {
  const env = withKeys(LIVE_KEYS);
  const mine = env.call({ action: 'createHold', slotId: 'S1', children: 2 });
  const checkout = paidCheckout(env, mine);
  const sh = env.sheets.Bookings.data;
  sh.find((r) => r[0] === mine.bookingId)[sh[0].indexOf('Hold Expires At')] = new Date(Date.now() - 1000);
  for (let i = 0; i < 39; i++) env.call({ action: 'createHold', slotId: 'S1', children: 1, pay: 'upi' });
  const res = env.call({ action: 'verifyPayment', bookingId: mine.bookingId, ...checkout });
  assert.equal(res.code, 'FULL_AFTER_EXPIRY');
  assert.equal(res.alertFor, undefined);
  const row = bookingRow(env, mine.bookingId);
  assert.equal(row['Status'], 'Rejected');
  assert.equal(row['Razorpay Payment ID'], checkout.razorpay_payment_id);
  assert.equal(env.mails.length, 0);
  assert.match(env.alerts[0].subject, /^Action needed/);
  assert.match(res.error, /team will contact you at meera@example.com/);
  assert.ok(!/refund/i.test(res.error));
  assert.ok(env.alerts[0].htmlBody.includes(checkout.razorpay_payment_id));
});

test('razorpay: the timer confirms a payment the page never reported (tab closed right after paying)', () => {
  const env = withKeys(LIVE_KEYS);
  const hold = env.call({ action: 'createHold', slotId: 'S1', children: 1 });
  const unpaid = env.call({ action: 'createHold', slotId: 'S1', children: 1 });
  env.rzp.pay(hold.razorpay.orderId);
  env.ctx.expireHoldsJob();
  assert.equal(bookingRow(env, hold.bookingId)['Status'], 'Verified');
  assert.equal(bookingRow(env, unpaid.bookingId)['Status'], 'Awaiting Payment');
  assert.equal(env.mails.length, 1);
  env.ctx.expireHoldsJob();
  assert.equal(env.mails.length, 1, 'once');
});

test('razorpay: test payments are flagged in the sheet and the alert', () => {
  const env = withKeys(TEST_KEYS);
  const hold = env.call({ action: 'createHold', slotId: 'S1', children: 1, pay: 'razorpay' });
  env.call({ action: 'verifyPayment', bookingId: hold.bookingId, ...paidCheckout(env, hold) });
  const row = bookingRow(env, hold.bookingId);
  assert.equal(row['Payment Method'], 'Razorpay (test) · UPI');
  assert.match(row['Admin Notes'], /TEST payment/);
  assert.match(env.alerts[0].subject, /^\[TEST\] New booking/);
});

test('razorpay: paying twice keeps the first payment and flags the second', () => {
  const env = withKeys(LIVE_KEYS);
  const hold = env.call({ action: 'createHold', slotId: 'S1', children: 1 });
  const first = env.call({ action: 'verifyPayment', bookingId: hold.bookingId, ...paidCheckout(env, hold) });
  const second = paidCheckout(env, hold);
  assert.equal(env.call({ action: 'verifyPayment', bookingId: hold.bookingId, ...second }).ok, true);
  const row = bookingRow(env, hold.bookingId);
  assert.equal(row['Razorpay Payment ID'], first.paymentId);
  assert.ok(row['Admin Notes'].includes('Second payment received: ' + second.razorpay_payment_id));
  assert.equal(env.mails.length, 1);
  assert.match(env.alerts[1].subject, /paid twice/);
});

test('razorpay: connectRazorpay() checks the keys from the editor', () => {
  const env = withKeys(TEST_KEYS);
  const logs = [];
  env.ctx.console.log = (m) => logs.push(m);
  env.ctx.connectRazorpay();
  assert.match(logs[0], /keys work\. TEST mode/);
  env.props.RAZORPAY_KEY_SECRET = 'wrong';
  assert.throws(() => env.ctx.connectRazorpay(), /401/);
});

test('the manifest allows calls to Razorpay', () => {
  const m = JSON.parse(fs.readFileSync(path.join(__dirname, '../apps-script/appsscript.json'), 'utf8'));
  assert.ok(m.oauthScopes.includes('https://www.googleapis.com/auth/script.external_request'));
});

/* ---------------- Santa gift names ---------------- */

test('gift names: one child\'s name per Santa gift is required, tidied and saved', () => {
  const env = load();
  const err = env.call({ action: 'createHold', slotId: 'S1', children: 2, giftQty: 1, giftNames: [] });
  assert.equal(err.code, 'NO_GIFT_NAME');
  assert.equal(err.error, "Add your child's name for the Santa gift.");
  assert.equal(env.call({ action: 'createHold', slotId: 'S1', children: 2, giftQty: 2, giftNames: ['Kavi', '  '] }).error, "Add each child's name for the Santa gifts.");
  const ok = env.call({ action: 'createHold', slotId: 'S1', children: 2, giftQty: 2, giftNames: ['  Kavi  Rao ', 'Ira<b>', 'extra'] });
  assert.equal(ok.ok, true);
  assert.equal(bookingRow(env, ok.bookingId)['Gift Names'], 'Kavi Rao, Irab', 'trimmed, tags stripped, extra names ignored');
  // fewer gifts on a change: the names follow
  const edit = env.call({ action: 'createHold', slotId: 'S1', children: 2, giftQty: 1, giftNames: ['Kavi'], previousBookingId: ok.bookingId });
  assert.equal(bookingRow(env, edit.bookingId)['Gift Names'], 'Kavi');
  // no gift: no names needed
  assert.equal(env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 0, giftNames: [] }).ok, true);
  // a page from before this change (sends no names) still works
  assert.equal(env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 1 }).ok, true);
});

test('gift names: in the confirmation email, the alert and at the door', () => {
  const env = withKeys(LIVE_KEYS);
  const hold = env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 1, giftNames: ['Kavi'] });
  env.call({ action: 'verifyPayment', bookingId: hold.bookingId, ...paidCheckout(env, hold) });
  assert.match(env.mails[0].htmlBody, /Gift from Santa \(1 × ₹299\)<br><span[^>]*>For Kavi<\/span>/);
  assert.match(env.alerts[0].htmlBody, /1 Santa gift \(for Kavi\)/);
  const door = env.call({ action: 'checkinLookup', bookingId: hold.bookingId, passcode: env.props.VOLUNTEER_PASSCODE });
  assert.equal(door.pass.giftNames, 'Kavi');
});

/* ---------------- Partner links (lilhoppers.co/bhuvya) ---------------- */

test('partner: ?ref=bhuvya gets ₹799 per child, tagged "Bhuvya"; group deals still win when lower', () => {
  const env = load();
  const av = env.call({ action: 'availability', ref: 'bhuvya' });
  assert.deepEqual(av.partner, { name: 'Bhuvya', childPrice: 799 });
  assert.deepEqual(av.prices.GROUP_DEALS[0], { code: 'BHUVYA', minChildren: 1, childPrice: 799 });
  assert.equal(env.call({ action: 'availability' }).partner, null);
  assert.equal(env.call({ action: 'availability' }).prices.GROUP_DEALS.length, 2);

  const one = env.call({ action: 'createHold', slotId: 'S1', children: 1, ref: 'Bhuvya' });
  assert.equal(one.amounts.total, 799 + 39);
  assert.equal(one.amounts.couponCode, 'BHUVYA');
  assert.equal(one.amounts.discount, 100);
  assert.equal(bookingRow(env, one.bookingId)['Referral'], 'Bhuvya');
  const two = env.call({ action: 'createHold', slotId: 'S1', children: 2, ref: 'bhuvya' });
  assert.equal(two.amounts.couponCode, 'BHUVYA', 'a tie with LILHOP2 shows her code');
  assert.equal(two.amounts.total, 2 * 799 + 39);
  const five = env.call({ action: 'createHold', slotId: 'S2', children: 5, ref: 'bhuvya' });
  assert.equal(five.amounts.couponCode, 'LILHOP5');
  assert.equal(five.amounts.total, 5 * 749 + 39);
  assert.equal(bookingRow(env, five.bookingId)['Referral'], 'Bhuvya', 'still counted as hers');
  // a change of choices keeps the partner, even if the page doesn't send ref again
  const edit = env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 1, previousBookingId: one.bookingId });
  assert.equal(edit.amounts.total, 799 + 299 + 39);
  // an unknown ref: normal prices, no tag
  const other = env.call({ action: 'createHold', slotId: 'S3', children: 1, ref: 'someone' });
  assert.equal(other.amounts.total, 938);
  assert.equal(bookingRow(env, other.bookingId)['Referral'], '');
});

test('partner: the confirmation, the alert and the admin list show it', () => {
  const env = withKeys(LIVE_KEYS);
  const hold = env.call({ action: 'createHold', slotId: 'S1', children: 1, ref: 'bhuvya' });
  env.call({ action: 'verifyPayment', bookingId: hold.bookingId, ...paidCheckout(env, hold) });
  assert.equal(bookingRow(env, hold.bookingId)['Verified Amount'], 838);
  assert.match(env.mails[0].htmlBody, /Code BHUVYA applied \(₹799 per child\)/);
  assert.match(env.alerts[0].subject, / · via Bhuvya$/);
  assert.match(env.alerts[0].htmlBody, /Bhuvya's link/);
  const list = env.call({ action: 'adminList', passcode: env.props.ADMIN_PASSCODE });
  assert.equal(list.bookings.find((b) => b.bookingId === hold.bookingId).ref, 'Bhuvya');
});

/* ---------------- Coupon codes ---------------- */

const ADMIN = (env) => env.props.ADMIN_PASSCODE;
const gen = (env, extra) => env.call({ action: 'adminGenerateCoupons', passcode: ADMIN(env), childPrice: 799, count: 3, usesAllowed: 1, note: 'Giveaway', ...extra });

test('coupons: the admin page makes one-time codes in a Coupons tab (made the first time)', () => {
  const env = load();
  assert.equal(env.sheets.Coupons, undefined, 'no tab until codes are made');
  assert.equal(env.call({ action: 'adminGenerateCoupons', passcode: 'wrong', childPrice: 799, count: 1 }).code, 'UNAUTHORISED');
  const res = gen(env, { count: 5 });
  assert.equal(res.ok, true);
  assert.equal(res.codes.length, 5);
  res.codes.forEach((c) => assert.match(c, /^XMAS-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{5}$/));
  assert.equal(new Set(res.codes).size, 5);
  const sh = env.sheets.Coupons.data;
  assert.deepEqual([...sh[0]], ['Code', 'Price per child', 'Uses allowed', 'Note', 'Created At', 'Min kids', 'Slots']);
  assert.deepEqual(sh.slice(1).map((r) => [...r.slice(0, 4)]), res.codes.map((c) => [c, 799, 1, 'Giveaway']));
  assert.ok(env.sheets.Coupons.formats.some((f) => f.c === 1 && f.f === '@'), 'codes are stored as text');
  // a code with its own name, shared (no limit)
  const named = env.call({ action: 'adminGenerateCoupons', passcode: ADMIN(env), code: 'school100', childPrice: 799, usesAllowed: '', note: 'School WhatsApp group' });
  assert.deepEqual(named.codes, ['SCHOOL100']);
  assert.equal(env.sheets.Coupons.data[6][2], '');
  assert.equal(env.call({ action: 'adminGenerateCoupons', passcode: ADMIN(env), code: 'SCHOOL100', childPrice: 799 }).code, 'CODE_TAKEN');
  assert.equal(env.call({ action: 'adminGenerateCoupons', passcode: ADMIN(env), code: 'lilhop2', childPrice: 799 }).code, 'CODE_TAKEN');
  assert.equal(env.call({ action: 'adminGenerateCoupons', passcode: ADMIN(env), count: 1, childPrice: 899 }).code, 'BAD_PRICE');
  assert.equal(env.call({ action: 'adminGenerateCoupons', passcode: ADMIN(env), count: 0, childPrice: 799 }).code, 'BAD_COUNT');
  assert.equal(env.call({ action: 'adminGenerateCoupons', passcode: ADMIN(env), count: 1, childPrice: 799, usesAllowed: 0 }).code, 'BAD_USES');
  const list = env.call({ action: 'adminList', passcode: ADMIN(env) });
  assert.equal(list.coupons.length, 6);
  assert.deepEqual(list.coupons[0], { code: res.codes[0], childPrice: 799, minKids: 1, slots: null, usesAllowed: 1, note: 'Giveaway', createdAt: list.coupons[0].createdAt, paid: 0, held: 0 });
  assert.equal(list.coupons[5].usesAllowed, null);
});

test('coupons: Apply checks the code; it gives ₹799 per child with add-ons as usual', () => {
  const env = load();
  const [code] = gen(env, { count: 1 }).codes;
  assert.deepEqual(env.call({ action: 'checkCoupon', coupon: ' ' + code.toLowerCase().replace('-', '') + ' ' }), { ok: true, coupon: { code, childPrice: 799, minKids: 1, slots: null } });
  assert.equal(env.call({ action: 'checkCoupon', coupon: 'NOPE-12345' }).code, 'COUPON_UNKNOWN');
  assert.equal(env.call({ action: 'checkCoupon', coupon: '' }).code, 'NO_COUPON');
  const auto = env.call({ action: 'checkCoupon', coupon: 'lilhop2' });
  assert.equal(auto.code, 'COUPON_AUTO');
  assert.match(auto.error, /LILHOP2 is added by itself when you book 2 or more kids/);
  assert.equal(env.call({ action: 'checkCoupon', coupon: 'BHUVYA' }).code, 'COUPON_UNKNOWN', 'her price only comes with her link');

  const hold = env.call({ action: 'createHold', slotId: 'S1', children: 1, extraParent: true, giftQty: 1, giftNames: ['Anya'], coupon: code });
  assert.equal(hold.amounts.couponCode, code);
  assert.equal(hold.amounts.childPrice, 799);
  assert.equal(hold.amounts.discount, 100);
  assert.equal(hold.amounts.total, 799 + 199 + 299 + 39);
  assert.deepEqual(hold.coupon, { code, childPrice: 799, minKids: 1, slots: null, applied: true });
  assert.equal(bookingRow(env, hold.bookingId)['Coupon'], code);
});

test('coupons: a one-time code works once; an unpaid hold frees it again; changing the hold keeps it', () => {
  const env = load();
  const [code] = gen(env, { count: 1 }).codes;
  const first = env.call({ action: 'createHold', slotId: 'S1', children: 1, coupon: code });
  assert.equal(first.amounts.total, 838);
  // held by that booking: nobody else can use it
  assert.equal(env.call({ action: 'checkCoupon', coupon: code }).code, 'COUPON_USED');
  const other = env.call({ action: 'createHold', slotId: 'S2', children: 1, coupon: code, email: 'b@example.com', phone: '9845011111' });
  assert.equal(other.code, 'COUPON_USED');
  assert.match(other.error, /already been used/);
  // ...but the same booking can still change its choices (and Apply again)
  assert.equal(env.call({ action: 'checkCoupon', coupon: code, previousBookingId: first.bookingId }).ok, true);
  const edit = env.call({ action: 'createHold', slotId: 'S1', children: 1, giftQty: 1, giftNames: ['Anya'], coupon: code, previousBookingId: first.bookingId });
  assert.equal(edit.amounts.total, 799 + 299 + 39);
  // removing the code while paying clears it from the booking
  const off = env.call({ action: 'createHold', slotId: 'S1', children: 1, previousBookingId: first.bookingId });
  assert.equal(off.amounts.total, 938);
  assert.equal(bookingRow(env, first.bookingId)['Coupon'], '');
  assert.equal(env.call({ action: 'checkCoupon', coupon: code }).ok, true, 'free again');
  // the hold runs out unpaid: the code is free again
  const again = env.call({ action: 'createHold', slotId: 'S1', children: 1, coupon: code, previousBookingId: first.bookingId });
  assert.equal(again.amounts.total, 838);
  const sh = env.sheets.Bookings.data;
  sh.find((r) => r[0] === first.bookingId)[sh[0].indexOf('Hold Expires At')] = new Date(Date.now() - 1000);
  const later = env.call({ action: 'createHold', slotId: 'S2', children: 1, coupon: code, email: 'b@example.com', phone: '9845011111' });
  assert.equal(later.amounts.total, 838);
  assert.equal(bookingRow(env, later.bookingId)['Coupon'], code);
});

test('coupons: the better price wins with the kids deals; the coupon only counts when it is the price applied', () => {
  const env = load();
  const [code] = gen(env, { count: 1 }).codes;
  const five = env.call({ action: 'createHold', slotId: 'S1', children: 5, coupon: code });
  assert.equal(five.amounts.couponCode, 'LILHOP5');
  assert.equal(five.amounts.total, 5 * 749 + 39);
  assert.deepEqual(five.coupon, { code, childPrice: 799, minKids: 1, slots: null, applied: false });
  assert.ok(!bookingRow(env, five.bookingId)['Coupon'], 'not saved on the booking');
  assert.equal(env.call({ action: 'checkCoupon', coupon: code }).ok, true, 'not used up');
  const two = env.call({ action: 'createHold', slotId: 'S2', children: 2, coupon: code, email: 'b@example.com', phone: '9845011111' });
  assert.equal(two.amounts.couponCode, code, 'a tie with LILHOP2 shows the coupon');
  assert.equal(two.amounts.total, 2 * 799 + 39);
  // a cheaper coupon beats LILHOP5
  const [vip] = gen(env, { count: 1, childPrice: 699 }).codes;
  const vip5 = env.call({ action: 'createHold', slotId: 'S3', children: 5, coupon: vip, email: 'c@example.com', phone: '9845022222' });
  assert.equal(vip5.amounts.total, 5 * 699 + 39);
  // on Bhuvya's page a coupon ties with her price: the coupon shows, and it's still her booking
  const [c2] = gen(env, { count: 1 }).codes;
  const bh = env.call({ action: 'createHold', slotId: 'S3', children: 1, ref: 'bhuvya', coupon: c2, email: 'd@example.com', phone: '9845033333' });
  assert.equal(bh.amounts.total, 838);
  assert.equal(bookingRow(env, bh.bookingId)['Referral'], 'Bhuvya');
});

test('coupons: shared codes, limits and codes typed into the sheet by hand', () => {
  const env = load();
  gen(env, { count: 1 });
  const sh = env.sheets.Coupons.data;
  sh.push(['FAMILY', 799, 2, 'Typed by hand', '']);
  sh.push(['  friends-50 ', '849', 'unlimited', '', '']);
  sh.push(['OFF1', 799, 0, 'switched off', '']);
  sh.push(['TOOMUCH', 950, '', '', '']);
  sh.push(['', 799, 1, 'no code', '']);
  const hold = (coupon, i) => env.call({ action: 'createHold', slotId: 'S1', children: 1, coupon, email: 'p' + i + '@example.com', phone: '98450' + String(10000 + i) });
  assert.equal(hold('family', 1).amounts.total, 838);
  assert.equal(hold('family', 2).amounts.total, 838);
  const third = hold('family', 3);
  assert.equal(third.code, 'COUPON_USED');
  assert.match(third.error, /used up/);
  for (let i = 10; i < 14; i++) assert.equal(hold('FRIENDS-50', i).amounts.total, 849 + 39);
  assert.equal(env.call({ action: 'checkCoupon', coupon: 'off1' }).code, 'COUPON_OFF');
  assert.equal(env.call({ action: 'checkCoupon', coupon: 'toomuch' }).code, 'COUPON_UNKNOWN', 'a price at or above ₹899 is ignored');
  const list = env.call({ action: 'adminList', passcode: ADMIN(env) });
  const fam = list.coupons.find((c) => c.code === 'FAMILY');
  assert.equal(fam.held, 2);
  assert.equal(list.coupons.find((c) => c.code === 'FRIENDS-50').usesAllowed, null);
});

test('coupons: paid with the code: the confirmation, the alert and the admin list show it', () => {
  const env = withKeys(LIVE_KEYS);
  const [code] = gen(env, { count: 1 }).codes;
  const hold = env.call({ action: 'createHold', slotId: 'S1', children: 1, coupon: code });
  assert.equal(env.rzp.orders[hold.razorpay.orderId].amount, 83800);
  env.call({ action: 'verifyPayment', bookingId: hold.bookingId, ...paidCheckout(env, hold) });
  assert.equal(bookingRow(env, hold.bookingId)['Verified Amount'], 838);
  assert.match(env.mails[0].htmlBody, new RegExp('Code ' + code + ' applied \\(₹799 per child\\)'));
  assert.match(env.alerts[0].subject, new RegExp(' · coupon ' + code + '$'));
  assert.match(env.alerts[0].htmlBody, new RegExp('₹838</strong> \\(' + code + '\\)'));
  const list = env.call({ action: 'adminList', passcode: ADMIN(env) });
  assert.equal(list.bookings.find((b) => b.bookingId === hold.bookingId).coupon, code);
  assert.deepEqual([list.coupons[0].paid, list.coupons[0].held], [1, 0]);
  assert.equal(env.call({ action: 'checkCoupon', coupon: code }).code, 'COUPON_USED');
});

test('coupons: influencer codes, one per name (Priya → PRIYA100), kept with the name; the same list can be run again', () => {
  const env = load();
  const res = env.call({ action: 'adminGenerateCoupons', passcode: ADMIN(env), names: ['Priya', ' Nidhi Rao ', '', 'mom.of.2'], suffix: '100', childPrice: 799, usesAllowed: '' });
  assert.equal(res.ok, true);
  assert.deepEqual(res.made, [{ code: 'PRIYA100', note: 'Priya' }, { code: 'NIDHIRAO100', note: 'Nidhi Rao' }, { code: 'MOMOF2100', note: 'mom.of.2' }]);
  assert.deepEqual(res.skipped, []);
  assert.deepEqual(env.sheets.Coupons.data.slice(1).map((r) => [...r.slice(0, 4)]), [['PRIYA100', 799, '', 'Priya'], ['NIDHIRAO100', 799, '', 'Nidhi Rao'], ['MOMOF2100', 799, '', 'mom.of.2']]);
  // run again with one more name: the existing ones are skipped, not doubled
  const again = env.call({ action: 'adminGenerateCoupons', passcode: ADMIN(env), names: ['Priya', 'Kavya'], suffix: '100', childPrice: 799, usesAllowed: '' });
  assert.deepEqual(again.made, [{ code: 'KAVYA100', note: 'Kavya' }]);
  assert.deepEqual(again.skipped, ['PRIYA100']);
  assert.equal(env.sheets.Coupons.data.length, 5);
  // all skipped: nothing written
  const none = env.call({ action: 'adminGenerateCoupons', passcode: ADMIN(env), names: ['priya'], suffix: '100', childPrice: 799 });
  assert.deepEqual([none.made.length, none.skipped], [0, ['PRIYA100']]);
  // an ending of your choice, or none; Bhuvya's link code and the kids deals are taken
  assert.deepEqual(env.call({ action: 'adminGenerateCoupons', passcode: ADMIN(env), names: ['Priya'], suffix: 'xmas', childPrice: 799 }).made, [{ code: 'PRIYAXMAS', note: 'Priya' }]);
  assert.deepEqual(env.call({ action: 'adminGenerateCoupons', passcode: ADMIN(env), names: ['Bhuvya', 'Lilhop2'], suffix: '', childPrice: 799 }).skipped, ['BHUVYA', 'LILHOP2']);
  assert.equal(env.call({ action: 'adminGenerateCoupons', passcode: ADMIN(env), names: ['பிரியா'], suffix: '100', childPrice: 799 }).code, 'BAD_CODE');
  assert.equal(env.call({ action: 'adminGenerateCoupons', passcode: ADMIN(env), names: [' '], childPrice: 799 }).code, 'NO_NAMES');
  // followers use it as many times as they like; each booking is tagged with her code
  const hold = (i) => env.call({ action: 'createHold', slotId: 'S1', children: 1, coupon: 'priya100', email: 'f' + i + '@example.com', phone: '98450' + String(20000 + i) });
  for (let i = 0; i < 3; i++) assert.equal(hold(i).amounts.total, 838);
  const list = env.call({ action: 'adminList', passcode: ADMIN(env) });
  assert.equal(list.coupons.find((c) => c.code === 'PRIYA100').held, 3);
  assert.equal(list.coupons.find((c) => c.code === 'PRIYA100').note, 'Priya');
});

test('coupons: Min kids: MOMHOP gives ₹699 each from 7 kids; with fewer it is accepted but not used', () => {
  const env = load();
  // an older Coupons tab without the Min kids column gets it when codes are made
  gen(env, { count: 1 });
  env.sheets.Coupons.data[0] = env.sheets.Coupons.data[0].slice(0, 5);
  const res = env.call({ action: 'adminGenerateCoupons', passcode: ADMIN(env), code: 'momhop', childPrice: 699, usesAllowed: '', minKids: 7, note: 'Moms group' });
  assert.deepEqual([res.codes[0], res.minKids], ['MOMHOP', 7]);
  assert.equal(env.sheets.Coupons.data[0][5], 'Min kids');
  assert.deepEqual([...env.sheets.Coupons.data[2]].filter((v, i) => i !== 4), ['MOMHOP', 699, '', 'Moms group', 7, '']);
  assert.equal(env.call({ action: 'adminGenerateCoupons', passcode: ADMIN(env), code: 'X100', childPrice: 699, minKids: 0 }).code, 'BAD_MIN');
  assert.deepEqual(env.call({ action: 'checkCoupon', coupon: 'MomHop' }), { ok: true, coupon: { code: 'MOMHOP', childPrice: 699, minKids: 7, slots: null } });
  const hold = (n, i) => env.call({ action: 'createHold', slotId: 'S1', children: n, coupon: 'MOMHOP', email: 'm' + i + '@example.com', phone: '98450' + String(30000 + i) });
  const one = hold(1, 1);
  assert.deepEqual([one.amounts.total, one.amounts.couponCode, one.coupon.applied], [938, '', false]);
  assert.ok(!bookingRow(env, one.bookingId)['Coupon'], 'not saved on the booking');
  const six = hold(6, 2);
  assert.deepEqual([six.amounts.couponCode, six.amounts.total], ['LILHOP5', 6 * 749 + 39]);
  const seven = hold(7, 3);
  assert.deepEqual([seven.amounts.couponCode, seven.amounts.childPrice, seven.amounts.total, seven.coupon.applied], ['MOMHOP', 699, 7 * 699 + 39, true]);
  assert.equal(bookingRow(env, seven.bookingId)['Coupon'], 'MOMHOP');
  // a code typed by hand with Min kids in the sheet works the same
  env.sheets.Coupons.data.push(['BIGFAM', 650, '', '', '', '10']);
  assert.equal(env.call({ action: 'createHold', slotId: 'S2', children: 9, coupon: 'bigfam', email: 'z@example.com', phone: '9845039999' }).amounts.couponCode, 'LILHOP5');
  assert.equal(env.call({ action: 'adminList', passcode: ADMIN(env) }).coupons.find((c) => c.code === 'MOMHOP').minKids, 7);
});

test("child names: each child's name is saved; the Santa gifts use them; older pages' gift names fill in the children's names", () => {
  const env = load();
  const miss = env.call({ action: 'createHold', slotId: 'S1', children: 2, childNames: ['Kavi', ' '] });
  assert.equal(miss.code, 'NO_CHILD_NAME');
  assert.equal(miss.error, "Add each child's name.");
  assert.equal(env.call({ action: 'createHold', slotId: 'S1', children: 1, childNames: [] }).error, "Add your child's name.");
  const h = env.call({ action: 'createHold', slotId: 'S1', children: 2, giftQty: 2, childNames: [' Kavi  R ', 'Ira<b>'] });
  assert.equal(h.ok, true);
  assert.equal(bookingRow(env, h.bookingId)['Child Names'], 'Kavi R, Irab');
  assert.equal(bookingRow(env, h.bookingId)['Gift Names'], 'Kavi R, Irab', 'gift names = the children\'s names');
  // changing the hold without names (a new child not named yet) keeps the names saved before
  const more = env.call({ action: 'createHold', slotId: 'S1', children: 3, giftQty: 3, previousBookingId: h.bookingId });
  assert.equal(more.ok, true);
  assert.equal(bookingRow(env, h.bookingId)['Child Names'], 'Kavi R, Irab');
  env.call({ action: 'createHold', slotId: 'S1', children: 3, giftQty: 3, childNames: ['Kavi', 'Ira', 'Kabir'], previousBookingId: h.bookingId });
  assert.equal(bookingRow(env, h.bookingId)['Child Names'], 'Kavi, Ira, Kabir');
  // a page from before: gift names only
  const old = env.call({ action: 'createHold', slotId: 'S2', children: 1, giftQty: 1, giftNames: ['Meera'], email: 'o@example.com', phone: '9845040000' });
  assert.equal(bookingRow(env, old.bookingId)['Child Names'], 'Meera');
  // check-in shows gift names for older online bookings that have no child names
  const sh = env.sheets.Bookings.data;
  sh.find((r) => r[0] === old.bookingId)[sh[0].indexOf('Child Names')] = '';
  assert.equal(env.call({ action: 'adminList', passcode: env.props.ADMIN_PASSCODE }).bookings.find((b) => b.bookingId === old.bookingId).giftNames, 'Meera');
});

test('Slots tab: kids paid and places left, as formulas added when the admin page opens', () => {
  const env = load();
  const sh = env.sheets.Slots.data;
  assert.equal(sh[0].length, 6, 'a new spreadsheet gets them from setup()');
  // a Slots tab from before (4 columns) gets them when the admin page opens
  for (let i = 0; i < sh.length; i++) sh[i] = sh[i].slice(0, 4);
  env.call({ action: 'adminList', passcode: env.props.ADMIN_PASSCODE });
  assert.deepEqual([...sh[0]], ['Slot ID', 'Label', 'Time', 'Capacity', 'Kids booked (paid)', 'Places left']);
  const [kids, left] = sh[1].slice(4);
  assert.equal(kids, '=IFERROR(SUMIFS(INDEX(Bookings!$A:$BZ,0,MATCH("Children",Bookings!$1:$1,0)),INDEX(Bookings!$A:$BZ,0,MATCH("Slot Time",Bookings!$1:$1,0)),REGEXEXTRACT($C2,"^\\d{1,2}:\\d{2}\\s*[AaPp][Mm]")&"*",INDEX(Bookings!$A:$BZ,0,MATCH("Status",Bookings!$1:$1,0)),"Verified"),0)');
  assert.equal(left, '=$D2-$E2');
  assert.equal(sh[3][5], '=$D4-$E4', 'every slot row');
  sh.slice(1).forEach((r) => assert.match(String(r[2]), /^\d{1,2}:\d{2}\s*[AP]M/));
  // opening the admin page again changes nothing; a slot added later gets its formulas
  const before = JSON.stringify(sh);
  env.call({ action: 'adminList', passcode: env.props.ADMIN_PASSCODE });
  assert.equal(JSON.stringify(sh), before);
  sh.push(['S4', 'Late slot', '8:00 PM – 9:00 PM', 20]);
  env.call({ action: 'adminList', passcode: env.props.ADMIN_PASSCODE });
  assert.equal(sh[4][5], '=$D5-$E5');
  assert.equal(env.call({ action: 'availability' }).slots.length, 4, 'the booking page still reads the slots');
});

test('Slots tab: the earlier Bookings (paid) column is removed', () => {
  const env = load();
  const sh = env.sheets.Slots.data;
  sh[0] = ['Slot ID', 'Label', 'Time', 'Capacity', 'Kids booked (paid)', 'Bookings (paid)', 'Places left'];
  for (let i = 1; i < sh.length; i++) sh[i] = [...sh[i].slice(0, 4), '=old kids', '=old bookings', '=old left'];
  env.call({ action: 'adminList', passcode: env.props.ADMIN_PASSCODE });
  assert.deepEqual([...sh[0]], ['Slot ID', 'Label', 'Time', 'Capacity', 'Kids booked (paid)', 'Places left', '']);
  assert.match(sh[1][4], /^=IFERROR\(SUMIFS\(/);
  assert.deepEqual([sh[1][5], sh[1][6]], ['=$D2-$E2', '']);
});

test('slot discount: 2:00 PM and 5:30 PM cost ₹699 per child ("Slot discount"); the lowest price that applies still wins', () => {
  const env = load();
  assert.deepEqual({ ...env.ctx.SHIPPED_SLOT_DEALS }, { S1: 699, S3: 699 }, 'on: 2:00 PM and 5:30 PM at ₹699');
  env.ctx.CONFIG.SLOT_DEALS = { S1: 699, S3: 699 };
  const av = env.call({ action: 'availability' });
  assert.deepEqual(av.slotDeals, { S1: 699, S3: 699 });
  const hold = (slotId, n, extra, i) => env.call({ action: 'createHold', slotId, children: n, email: 's' + i + '@example.com', phone: '98450' + String(50000 + i), ...extra });
  const two = hold('S1', 1, {}, 1);
  assert.deepEqual([two.amounts.childPrice, two.amounts.couponCode, two.amounts.discount, two.amounts.total], [699, 'SLOTDEAL', 200, 738]);
  assert.equal(hold('S2', 1, {}, 2).amounts.total, 938, '4:00 PM: normal price');
  const half5 = hold('S3', 2, { extraParent: true, giftQty: 2 }, 3);
  assert.equal(half5.amounts.total, 2 * 699 + 199 + 2 * 299 + 39, '5:30 PM, 2 kids: ₹699 beats LILHOP2; add-ons as usual');
  assert.equal(hold('S3', 6, {}, 4).amounts.couponCode, 'SLOTDEAL', 'beats LILHOP5 too');
  assert.equal(hold('S2', 6, {}, 5).amounts.couponCode, 'LILHOP5');
  // coupons: a ₹799 code isn't needed at 2:00 PM; a cheaper one wins; a ₹699 one wins the tie (and counts as used)
  for (const [code, price] of [['TANHOP', 799], ['SCHOOLHOP', 399], ['LILHOP', 699]]) env.call({ action: 'adminGenerateCoupons', passcode: env.props.ADMIN_PASSCODE, code, childPrice: price, usesAllowed: '' });
  const tan = hold('S1', 1, { coupon: 'TANHOP' }, 6);
  assert.deepEqual([tan.amounts.couponCode, tan.amounts.total, tan.coupon.applied], ['SLOTDEAL', 738, false]);
  assert.equal(hold('S1', 1, { coupon: 'SCHOOLHOP' }, 7).amounts.total, 399 + 39);
  const lil = hold('S3', 1, { coupon: 'LILHOP' }, 8);
  assert.deepEqual([lil.amounts.couponCode, lil.coupon.applied], ['LILHOP', true]);
  assert.equal(bookingRow(env, lil.bookingId)['Coupon'], 'LILHOP');
  // Bhuvya's link: the slot discount is lower than her ₹799
  assert.equal(hold('S1', 1, { ref: 'bhuvya' }, 9).amounts.total, 738);
  // paid: the confirmation says "Slot discount", the alert's total too
  const env2 = withKeys(LIVE_KEYS);
  env2.ctx.CONFIG.SLOT_DEALS = { S1: 699, S3: 699 };
  const h = env2.call({ action: 'createHold', slotId: 'S1', children: 1 });
  assert.equal(env2.rzp.orders[h.razorpay.orderId].amount, 73800);
  env2.call({ action: 'verifyPayment', bookingId: h.bookingId, ...paidCheckout(env2, h) });
  assert.match(env2.mails[0].htmlBody, /Slot discount \(₹699 per child\)/);
  assert.match(env2.alerts[0].htmlBody, /₹738<\/strong> \(Slot discount\)/);
  assert.equal(env2.call({ action: 'adminList', passcode: env2.props.ADMIN_PASSCODE }).slotDeals.S3, 699);
  // switched off: normal prices
  env.ctx.CONFIG.SLOT_DEALS = {};
  assert.equal(hold('S1', 1, {}, 10).amounts.total, 938);
  assert.deepEqual({ ...env.call({ action: 'availability' }).slotDeals }, {});
});

test('coupons: Slots: LILHOP (₹699) only at 2:00 PM and 5:30 PM; at 4:00 PM it is accepted but not used', () => {
  const env = load();
  const A = env.props.ADMIN_PASSCODE;
  // made before Slots existed: any slot; then limited with adminUpdateCoupon (the tab gets the Slots header)
  env.call({ action: 'adminGenerateCoupons', passcode: A, code: 'LILHOP', childPrice: 699, usesAllowed: '' });
  env.sheets.Coupons.data.forEach((r, i) => { env.sheets.Coupons.data[i] = r.slice(0, 6); });
  assert.equal(env.call({ action: 'adminUpdateCoupon', passcode: 'nope', code: 'LILHOP', slots: ['S1'] }).code, 'UNAUTHORISED');
  assert.equal(env.call({ action: 'adminUpdateCoupon', passcode: A, code: 'LILHOP', slots: ['S9'] }).code, 'BAD_SLOT');
  assert.equal(env.call({ action: 'adminUpdateCoupon', passcode: A, code: 'NOPE', slots: ['S1'] }).code, 'NOT_FOUND');
  const up = env.call({ action: 'adminUpdateCoupon', passcode: A, code: 'lilhop', slots: 's1, S3' });
  assert.deepEqual([up.ok, up.code, [...up.slots]], [true, 'LILHOP', ['S1', 'S3']]);
  assert.equal(env.sheets.Coupons.data[0][6], 'Slots');
  assert.equal(env.sheets.Coupons.data[1][6], 'S1, S3');
  assert.deepEqual(env.call({ action: 'checkCoupon', coupon: 'lilhop' }), { ok: true, coupon: { code: 'LILHOP', childPrice: 699, minKids: 1, slots: ['S1', 'S3'] } });
  const hold = (slotId, i, extra) => env.call({ action: 'createHold', slotId, children: 1, coupon: 'LILHOP', email: 'l' + i + '@example.com', phone: '98450' + String(60000 + i), ...extra });
  const at2 = hold('S1', 1);
  assert.deepEqual([at2.amounts.couponCode, at2.amounts.total, at2.coupon.applied], ['LILHOP', 738, true]);
  assert.equal(bookingRow(env, at2.bookingId)['Coupon'], 'LILHOP');
  const at4 = hold('S2', 2);
  assert.deepEqual([at4.amounts.couponCode, at4.amounts.total, at4.coupon.applied, [...at4.coupon.slots]], ['', 938, false, ['S1', 'S3']]);
  assert.ok(!bookingRow(env, at4.bookingId)['Coupon'], 'not saved at 4:00 PM');
  assert.equal(hold('S2', 3, { children: 2 }).amounts.couponCode, 'LILHOP2', '4:00 PM, 2 kids: the kids deal');
  assert.equal(hold('S3', 4).amounts.total, 738);
  // moving a 2:00 PM hold to 4:00 PM takes the code off
  const moved = env.call({ action: 'createHold', slotId: 'S2', children: 1, coupon: 'LILHOP', previousBookingId: at2.bookingId });
  assert.equal(moved.amounts.total, 938);
  assert.equal(bookingRow(env, at2.bookingId)['Coupon'], '');
  // made with slots from the start; and "any slot" again
  const gen = env.call({ action: 'adminGenerateCoupons', passcode: A, code: 'EVE699', childPrice: 699, usesAllowed: '', slots: ['S3'] });
  assert.deepEqual([...gen.slots], ['S3']);
  assert.equal(env.sheets.Coupons.data.find((r) => r[0] === 'EVE699')[6], 'S3');
  assert.equal(env.call({ action: 'adminGenerateCoupons', passcode: A, code: 'BAD699', childPrice: 699, slots: ['S7'] }).code, 'BAD_SLOT');
  env.call({ action: 'adminUpdateCoupon', passcode: A, code: 'LILHOP', slots: [] });
  assert.equal(hold('S2', 5).amounts.total, 738, 'any slot again');
  assert.equal(env.call({ action: 'adminList', passcode: A }).coupons.find((c) => c.code === 'EVE699').slots[0], 'S3');
});
