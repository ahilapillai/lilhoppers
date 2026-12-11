"""Browser tests for the site in demo mode (no backend). Run: python3 tests/e2e.py
Needs: pip install playwright opencv-python-headless && a Chrome/Chromium."""
import http.server, socketserver, threading, os, sys, re, functools, json
import cv2, numpy as np
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright, expect

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SAMPLE = os.path.join(ROOT, 'tests', 'fixtures', 'gpay-16-nov-2026.png')  # a copy of the GPay screenshot Ahila shared (16 Nov 2026, 8:53am)
OUT = os.environ.get('E2E_SHOTS', '/tmp/lh-shots')
os.makedirs(OUT, exist_ok=True)

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        # Always test in demo mode: serve config.js with API_URL emptied, so tests never touch the real bookings.
        if self.path.split('?')[0] == '/assets/js/config.js':
            src = open(os.path.join(ROOT, 'assets', 'js', 'config.js'), encoding='utf-8').read()
            # The analytics tests switch on test IDs with a cookie (the scripts themselves can't load offline).
            # The slot discount is tested with it switched on (2:00 PM and 5:30 PM at ₹699), and kept off elsewhere.
            src = re.sub(r"SLOT_DEALS:\s*\{[^}]*\}", "SLOT_DEALS: { S1: 699, S3: 699 }" if 'lh_slotdeals_test=1' in (self.headers.get('Cookie') or '') else "SLOT_DEALS: {}", src)
            # A slot closed in config.js (soldOut: true) stays open in the other tests, which book every slot.
            if 'lh_closed_test=1' not in (self.headers.get('Cookie') or ''):
                src = re.sub(r",\s*soldOut:\s*true", "", src)
            if 'lh_analytics_test=1' in (self.headers.get('Cookie') or ''):
                src = re.sub(r"ANALYTICS:\s*\{[^}]*\}", "ANALYTICS: { GA4_ID: 'G-TEST123', CLARITY_ID: 'clartest1', HOTJAR_ID: '', CONTENTSQUARE_ID: '', META_PIXEL_ID: '123456789012345' }", src)
            else:
                # demo mode: the live Meta Pixel and Clarity project stay off in other tests
                src = re.sub(r"(META_PIXEL_ID|CLARITY_ID|GA4_ID):\s*'[^']*'", r"\1: ''", src)
            body = re.sub(r"API_URL:\s*'[^']*'", "API_URL: ''", src).encode('utf-8')
            self.send_response(200); self.send_header('Content-Type', 'application/javascript'); self.send_header('Content-Length', str(len(body))); self.end_headers()
            self.wfile.write(body); return
        return super().do_GET()
handler = functools.partial(Quiet, directory=ROOT)
socketserver.TCPServer.allow_reuse_address = True
httpd = socketserver.ThreadingTCPServer(('127.0.0.1', 0), handler)
httpd.daemon_threads = True
PORT = httpd.server_address[1]
threading.Thread(target=httpd.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{PORT}'

failures = []
FAIL_MSG = "This doesn't look like a payment to Lil' Hoppers. Please upload the screenshot of the payment you just made."
def check(cond, msg):
    print(('PASS ' if cond else 'FAIL ') + msg)
    if not cond: failures.append(msg)


def name_kids(p):
    """Every booking needs each child's name before Pay (or paying): fill in any that are empty."""
    p.evaluate("""() => document.querySelectorAll('#childNames input').forEach((el, i) => {
      if (!el.value.trim()) { el.value = 'Kid ' + (i + 1); el.dispatchEvent(new Event('input', { bubbles: true })); } })""")

def decode_qr(png_bytes):
    img = cv2.imdecode(np.frombuffer(png_bytes, np.uint8), cv2.IMREAD_COLOR)
    img = cv2.copyMakeBorder(img, 40, 40, 40, 40, cv2.BORDER_CONSTANT, value=(255, 255, 255))
    data, _, _ = cv2.QRCodeDetector().detectAndDecode(img)
    return data

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader',
        # keep the tests offline: anything other than the local test server fails fast
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])

    # ---------- landing ----------
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(BASE + '/index.html')
    page.wait_for_timeout(2500)
    check(not errors, 'landing: no script errors ' + str(errors[:2]))
    check(page.locator('.lh-bulb').count() == 18 + 18 + 7, 'landing: fairy lights rendered (%d)' % page.locator('.lh-bulb').count())
    check('Tote bag' not in page.inner_text('body') and page.locator('.lh-arc > li').count() == 6 and page.locator('[aria-label="Party activities"] > a').count() == 6, 'landing: six activities, no tote bag printing')
    check(page.inner_text('body').count('All activities included') == 2 and 'Seven stations' not in page.inner_text('body'), 'landing: "All activities included" instead of "Seven stations"')
    # each activity circle sits on the arc line (same curve as the SVG path)
    page.evaluate("document.getElementById('activities').scrollIntoView({behavior: 'instant'})"); page.wait_for_timeout(300)
    off = page.evaluate('''() => { const line = document.querySelector('.lh-arc-line').getBoundingClientRect();
      return [...document.querySelectorAll('.lh-arc > li > img')].map(im => { const r = im.getBoundingClientRect();
        const t = (r.left + r.width / 2 - line.left) / line.width; const y = (1 - t) ** 2 * 298.75 + 2 * t * (1 - t) * -151.25 + t * t * 298.75;
        return Math.round(r.top + r.height / 2 - line.top - y); }); }''')
    check(all(abs(o) <= 6 for o in off), 'landing: activity circles sit on the arc (%s px off)' % off)
    n = page.locator('.lh-flake').count(); check(60 < n < 150, 'landing: snowflakes rendered, fewer than before (%d)' % n)
    check(page.locator('template').count() == 0, 'landing: all templates expanded')
    body = page.inner_text('body')
    check('₹899' in body and '₹799' not in body, 'landing: shows ₹899, no old ₹799')
    check(page.inner_text('.lh-cta-stack').split('\n')[-1].strip() == 'Inclusive of all activities, 2+ years onwards', 'landing: "Inclusive of all activities, 2+ years onwards" under the hero Book button')
    check('Inclusive of all event activities, plus a ₹39 booking & support fee per booking.' in body, 'landing: the ₹39 booking & support fee is shown next to the ticket price')
    check('Christmas Carnival' in body, 'landing: says Christmas Carnival')
    # ---------- SEO ----------
    check(page.title() == "Christmas Carnival for Kids in Bengaluru · 12 Dec 2026 | Lil' Hoppers", 'seo: title "Christmas Carnival for Kids in Bengaluru · 12 Dec 2026" (%s)' % page.title())
    desc = page.get_attribute('meta[name=description]', 'content')
    check('Christmas events for kids in Bengaluru (Bangalore)' in desc and '₹39' in desc, 'seo: description says "Christmas events for kids in Bengaluru (Bangalore)"')
    check(page.get_attribute('link[rel=canonical]', 'href') == 'https://lilhoppers.co/' and page.get_attribute('meta[property="og:image"]', 'content') == 'https://lilhoppers.co/assets/img/og-card.jpg', 'seo: canonical URL and a full-URL share image')
    check(page.evaluate('document.documentElement.lang') == 'en-IN', 'seo: page language en-IN')
    ld = json.loads(page.evaluate("document.querySelector('script[type=\"application/ld+json\"]').textContent"))
    ev = [g for g in ld['@graph'] if g['@type'] == 'Event'][0]
    check(ev['startDate'] == '2026-12-12T14:00:00+05:30' and ev['location']['name'] == 'Vata Vriksha' and ev['offers']['price'] == '899' and ev['offers']['priceCurrency'] == 'INR' and ev.get('typicalAgeRange') == '2-', 'seo: Event structured data (date, venue, ₹899 ticket, ages 2+)')
    low = body.lower()
    check('vata vriksha, indiranagar, bengaluru' in low and 'christmas activities for kids' in low and 'christmas carnival for kids in bengaluru' in low and '12 december 2026' in low, 'seo: page copy mentions Bengaluru, "Christmas activities for kids" and the year')
    check('transaction ID' not in body and 'Upload your payment screenshot.' in body, 'landing: "How booking works" asks for the screenshot only')
    check('From 2:00 PM onwards, 3 slots' in body and 'Slot 1' not in body, 'landing: When box says "From 2:00 PM onwards, 3 slots"')
    check('An afternoon of art' not in body and 'Paint and glitter fun' not in body and 'Each ticket lets in' not in body, 'landing: removed copy is gone')
    check('+91 96864 53295' in body and page.locator('footer a[href="https://instagram.com/lil.hoppers"]').count() == 1 and page.locator('footer a[href="book.html"]').count() == 0, 'landing: footer has the phone number and Instagram, no Book tickets')
    check(page.locator('a[href="book.html"]').count() == 2 and page.locator('[data-cta=nav]').count() == 0, 'landing: the yellow Book tickets buttons go to book.html (no text link in the header)')
    canvas_ok = page.evaluate("() => { const c = document.getElementById('tree3d'); return !c.hidden && c.width > 0; }")
    fallback = page.evaluate("() => !document.getElementById('treeFallback').hidden")
    check(canvas_ok or fallback, 'landing: 3D tree drawn (or image fallback shown)')
    page.screenshot(path=f'{OUT}/landing-hero.png')
    page.mouse.move(1200, 400); page.wait_for_timeout(1200)
    page.screenshot(path=f'{OUT}/landing-hero-turned.png')
    page.screenshot(path=f'{OUT}/landing-full.png', full_page=True)
    page.close()  # one 3D tree at a time keeps the software renderer responsive
    m = browser.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
    m.goto(BASE + '/index.html', wait_until='domcontentloaded'); m.wait_for_timeout(2500)
    m.screenshot(path=f'{OUT}/landing-mobile.png')
    check(m.evaluate('document.documentElement.scrollWidth') <= 391, 'landing mobile: no sideways scrolling')
    m.close()

    # ---------- booking ----------
    ctx = browser.new_context(viewport={'width': 1280, 'height': 900})
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(BASE + '/book.html')
    page.wait_for_function("(document.getElementById('favicon').getAttribute('href') || '').startsWith('data:image/png')", timeout=5000)
    check(True, 'tab icon: animates (frames drawn into the tab icon)')
    page.wait_for_function("document.getElementById('favicon').getAttribute('href') === 'assets/img/favicon-64.png'", timeout=6000)
    check(True, 'tab icon: ends on the static logo icon')
    page.wait_for_selector('.bk-slot')
    check(page.locator('#demoBanner').is_visible(), 'book: demo banner shown when no API_URL')
    total = lambda: page.inner_text('#chooseTotal')
    check('Booking & support fee' in page.inner_text('#chooseLines') and '₹39' in page.inner_text('#chooseLines'), 'book: the ₹39 booking & support fee is a line in the order summary from the start')
    check(total() == '₹938', 'book: default 1 child, no add-ons = ₹938 (got %s)' % total())
    check(not page.is_checked('#giftOn') and not page.is_checked('#extraParent'), 'book: gift and extra parent unchecked by default')
    check(page.inner_text('#kidsDeal') == 'Book 2+ kids for ₹799 each (LILHOP2)', 'book: one child sees the 2+ kids deal (%s)' % page.inner_text('#kidsDeal'))
    kids_card = page.locator('.bk-card-groups')
    check(kids_card.count() == 1 and 'How many children?' in kids_card.inner_text() and 'Add-ons' in kids_card.inner_text(), 'book: add-ons sit in the same card as "How many children?"')
    check(page.evaluate("getComputedStyle(document.querySelector('.bk-group-sep')).borderTopStyle") == 'solid', 'book: a separator line above Add-ons')
    page.check('#giftOn')
    check(total() == '₹1,237', 'book: 1 child + Santa gift = ₹1,237 (got %s)' % total())
    check('optional' in page.inner_text('.bk-addon-gift').lower(), 'book: Santa gift labelled Optional')
    check(page.locator('.bk-addon .bk-price').count() == 2, 'book: price shown beside each add-on')
    page.uncheck('#giftOn')
    check(total() == '₹938', 'book: 1 child no add-ons = ₹938 (got %s)' % total())
    page.check('#giftOn'); page.check('#extraParent')
    check(total() == '₹1,436', 'book: 1 child + gift + extra parent = ₹1,436 (got %s)' % total())
    page.click('#kidsPlus'); page.click('#kidsPlus')
    check(page.locator('#giftQty').count() == 0 and page.locator('#childNames input').count() == 3 and page.locator('#giftNote').count() == 0, 'book: the gift is per child (no "How many gifts?"): 3 kids, 3 name fields, no note about names on the gift')
    check(total() == '₹3,532', 'book: 3 kids + 3 gifts + extra parent = ₹3,532 (got %s)' % total())
    check(page.inner_text('#kidsDeal') == 'LILHOP2 applied: ₹799 per child · 5+ kids for ₹749 each', 'book: deal line under the stepper (%s)' % page.inner_text('#kidsDeal'))
    deal_line = page.locator('#chooseLines .bk-line-deal')
    check(deal_line.count() == 1 and deal_line.inner_text().replace('\n', ' ').replace('\t', ' ') .split() == ['Code', 'LILHOP2', 'auto-applied', '−₹300'], 'book: "Code LILHOP2 auto-applied −₹300" just above the total (%s)' % deal_line.inner_text())
    check(page.evaluate("[...document.querySelectorAll('#chooseLines > div')].pop().className") == 'bk-line-deal', 'book: the deal is the last line before the total')
    page.screenshot(path=f'{OUT}/book-choose.png', full_page=True)
    page.click('#toPay')
    check('Pick a time first' in page.inner_text('#chooseError'), 'book: needs a slot before continuing')
    page.click('.bk-slot >> nth=1')
    page.click('#toPay')
    check(page.inner_text('#chooseError') == "Add each child's name." and page.locator('#payPanel').is_hidden(), 'book: every child\'s name is needed before paying')
    page.fill('#childName0', 'Kavi'); page.fill('#childName1', 'Diya'); page.fill('#childName2', 'Kabir')
    check(page.inner_text('#chooseError') == '', 'book: typing the names clears the message')
    check(page.locator('#consentRow').is_visible() and page.inner_text('#consentRow').strip() == 'I agree to the terms & conditions', 'book: "I agree to the terms & conditions" shown in the order summary')
    check(page.is_checked('#photoOk'), 'book: terms & conditions ticked by default')
    page.uncheck('#photoOk')
    page.click('#consentInfo')
    check(page.locator('#consentDlg').is_visible() and 'collaborating with various brands' in page.inner_text('#consentDlg') and 'No refunds' in page.inner_text('#consentDlg') and not page.is_checked('#photoOk'), 'book: "terms & conditions" (no refunds, photos) opens the popup without changing the box')
    page.click('#consentClose')
    check(page.locator('#consentDlg').is_hidden() and not page.is_checked('#photoOk'), 'book: closing the popup leaves the box as it was')
    check(page.evaluate("getComputedStyle(document.getElementById('consentRow')).fontWeight") == '400' and page.evaluate("parseFloat(getComputedStyle(document.getElementById('consentRow')).fontSize)") <= 13,
          'book: the terms line is small and light (subtle)')
    box = page.locator('#consentRow').bounding_box()
    check(box and box['height'] < 30, 'book: the terms line fits on one line (%s px tall)' % (box and round(box['height'])))
    # Email and phone come before the QR
    cbox, sbox = page.locator('.bk-contact').bounding_box(), page.locator('#chooseCard').bounding_box()
    check(page.locator('.bk-contact #email').count() == 1 and page.locator('.bk-contact #phone').count() == 1 and cbox['x'] < sbox['x'], 'book: "Your contact" (email, phone) is on the first step, beside the summary')
    name_kids(page); page.click('#toPay')
    check(page.inner_text('#chooseError') == 'Add a valid email address.' and page.get_attribute('#email', 'aria-invalid') == 'true' and page.locator('#payPanel').is_hidden(), 'book: no QR without an email')
    page.fill('#email', 'meera@example.com')
    check(page.locator('#chooseError').is_hidden() and page.get_attribute('#email', 'aria-invalid') is None, 'book: typing the email clears the message')
    name_kids(page); page.click('#toPay')
    check(page.inner_text('#chooseError') == 'Add a 10-digit mobile number.' and page.locator('#payPanel').is_hidden(), 'book: no QR without a phone number')
    page.fill('#phone', '12345'); name_kids(page); page.click('#toPay')
    check(page.inner_text('#chooseError') == 'Add a 10-digit mobile number.', 'book: the phone number must be 10 digits')
    page.fill('#phone', '98450 12345')
    name_kids(page); page.click('#toPay')
    check('Tick the box' in page.inner_text('#chooseError') and page.locator('#payPanel').is_hidden(), 'book: needs the terms tick before paying')
    page.click('#consentInfo'); page.click('#consentAgree')
    check(page.is_checked('#photoOk') and page.locator('#consentDlg').is_hidden(), 'book: "I agree" in the popup ticks the box')
    check(page.locator('#chooseError').is_hidden(), 'book: ticking the box clears the message')
    check(page.locator('.bk-steps li').count() == 3 and 'Choose & pay' in page.inner_text('.bk-steps'), 'book: three steps, the first is "Choose & pay"')
    check('Pay ₹3,532' in page.inner_text('#toPay'), 'book: Pay button shows the total')
    name_kids(page); page.click('#toPay')
    page.wait_for_selector('#payPanel:not([hidden])'); page.wait_for_timeout(900)
    check(page.locator('#step-choose').is_visible() and page.locator('#toPay').is_hidden(), 'book: QR appears on the same page, next to the choices')
    href = page.get_attribute('#qr', 'data-uri')
    check(href.startswith('upi://pay?pa=ahilapil.26-1@okicici&pn=Lil%20Hoppers&am=3532.00&cu=INR&tn=LH-'), 'book: UPI link uses the final total and UPI ID')
    qr = decode_qr(page.locator('#qr').screenshot())
    check(qr == href, 'book: QR code decodes to the same UPI payment link (%s)' % qr[:60])
    check(re.match(r'^\d{1,2}:\d\d$', page.inner_text('#countdown')) is not None, 'book: hold countdown running')
    first_id = page.inner_text('#payPanel [data-fill="bookingId"]')
    # Edit while paying: one more child and no extra parent. Same booking, new total, new QR.
    page.click('#kidsPlus'); page.uncheck('#extraParent')
    page.wait_for_function("() => !document.getElementById('payPanel').classList.contains('is-updating') && /am=4431\\.00/.test(document.getElementById('qr').dataset.uri)", timeout=8000)
    page.wait_for_timeout(500)  # QR un-blurs
    check(page.inner_text('#chooseTotal') == '₹4,431', 'book: editing while paying updates the total (got %s)' % page.inner_text('#chooseTotal'))
    href2 = page.get_attribute('#qr', 'data-uri')
    check('am=4431.00' in href2 and decode_qr(page.locator('#qr').screenshot()) == href2, 'book: QR follows the edit')
    check(page.inner_text('#payPanel [data-fill="bookingId"]') == first_id, 'book: editing keeps the same booking ID (%s)' % first_id)
    page.click('#kidsMinus'); page.check('#extraParent')
    page.wait_for_function("() => !document.getElementById('payPanel').classList.contains('is-updating') && /am=3532\\.00/.test(document.getElementById('qr').dataset.uri)", timeout=8000)
    page.screenshot(path=f'{OUT}/book-pay.png', full_page=True)
    page.reload(); page.wait_for_selector('#payPanel:not([hidden])')
    check(page.inner_text('#chooseTotal') == '₹3,532' and page.locator('#qr svg').count() == 1, 'book: payment survives a reload')
    check(page.input_value('#email') == 'meera@example.com' and page.input_value('#phone') == '98450 12345', 'book: email and phone survive a reload')
    name_kids(page); page.click('#paid')
    page.wait_for_selector('#step-details:not([hidden])')
    check(page.locator('#childFields input').count() == 3, 'book: one name field per child')
    page.click('#submitDetails')
    check("parent's name" in page.inner_text('#detailsError'), 'book: validates the form')
    check(page.locator('#step-details #email, #step-details #phone').count() == 0, 'book: the details step no longer asks for email and phone')
    page.fill('#parentName', 'Meera Iyer')
    for i in range(3): page.fill(f'#child{i}', ['Aarav', 'Diya', 'Kabir'][i])
    page.click('#submitDetails')
    check(page.inner_text('#detailsError') == 'Upload the screenshot of your payment.' and 'is-missing' in page.get_attribute('#uploadBox', 'class'), 'book: the payment screenshot is required')
    check(page.locator('#utr').count() == 0 and 'transaction ID' not in page.inner_text('#step-details'), 'book: no UPI transaction ID field; screenshot is the only proof')
    page.set_input_files('#shot', files=[{'name': 'pay.png', 'mimeType': 'image/png', 'buffer': cv2.imencode('.png', np.full((40, 40, 3), 200, np.uint8))[1].tobytes()}])
    page.wait_for_selector('#shotPreview:not([hidden])')
    page.wait_for_selector('#shotCheck[data-state=unreadable]', timeout=90000)
    check("couldn't read" in page.inner_text('#shotCheck').lower(), 'book: a screenshot with no text is "couldn\'t read", and can still be sent')
    page.screenshot(path=f'{OUT}/book-details.png', full_page=True)
    page.click('#submitDetails')
    page.wait_for_selector('#step-done:not([hidden])')
    done = page.inner_text('#step-done')
    check('Payment being checked' in done and 'LH-DEMO' in done and 'Aarav, Diya, Kabir' in done and '₹3,532' in done, 'book: ticket shows ID, pending status, names and total')
    check('3 kids + 4 parents' in done, 'book: ticket admits 3 kids + 4 parents')
    page.screenshot(path=f'{OUT}/book-done.png', full_page=True)
    check(not errors, 'book: no script errors ' + str(errors[:2]))

    mob = ctx.new_page(); mob.set_viewport_size({'width': 390, 'height': 844})
    mob.goto(BASE + '/book.html'); mob.click('text=Book another') if mob.locator('#step-done:not([hidden])').count() else None
    mob.wait_for_selector('.bk-slot'); mob.screenshot(path=f'{OUT}/book-mobile.png', full_page=True)
    check(mob.evaluate('document.documentElement.scrollWidth') <= 391, 'book mobile: no sideways scrolling')
    check(mob.locator('.bk-garland').count() == 0 and mob.inner_text('.bk-back').strip() == 'Home' and mob.locator('#step-choose .bk-intro .bk-eyebrow, #step-choose .bk-intro .bk-sub').count() == 0, 'book mobile: no lights; just the logo and "‹ Home"; no date line')
    check(mob.evaluate("getComputedStyle(document.getElementById('payBar')).position") == 'fixed' and mob.locator('#toPay').bounding_box()['y'] > 700, 'book mobile: the Pay button sits at the bottom of the screen')
    check(not mob.locator('#sumBody').is_visible() and mob.get_attribute('#sumToggle', 'aria-expanded') == 'false', 'book mobile: the order summary starts folded')
    mob.click('#sumToggle')
    check(mob.locator('#sumBody').is_visible() and mob.get_attribute('#sumToggle', 'aria-expanded') == 'true', 'book mobile: the arrow opens the order summary')
    lg = mob.locator('.bk-group-kids .bk-legend').bounding_box(); st = mob.locator('.bk-group-kids .bk-stepper').bounding_box()
    check(abs((lg['y'] + lg['height'] / 2) - (st['y'] + st['height'] / 2)) < 16, 'book mobile: "How many children?" and the stepper on one row')
    mob.close()

    # ---------- payment screenshot check (real OCR in the browser) ----------
    IST = ZoneInfo('Asia/Kolkata')
    now = datetime.now(IST)
    def receipt(payee, when, amount='₹1,237', dark=False):
        bg, fg, sub = ('#111318', '#F1F1F1', '#B5B5B5') if dark else ('#FFFFFF', '#1F1F1F', '#5F6368')
        stamp = when.strftime('%-d %B %Y, %-I:%M') + when.strftime('%p').lower()
        html = f'''<body style="margin:0;background:{bg};font-family:Roboto,Arial,sans-serif;color:{fg}">
        <div style="width:420px;padding:40px 24px;text-align:center">
        <div style="text-align:left;font-size:14px;color:{sub}">{now.strftime('%-I:%M')}</div>
        <div style="margin-top:60px;font-size:44px">{amount}</div>
        <div style="margin-top:30px;font-size:18px;color:{sub}">Paid to</div>
        <div style="margin-top:6px;font-size:28px">{payee}</div>
        <div style="margin-top:12px;font-size:16px">Banking name: {payee}</div>
        <div style="margin-top:14px;font-size:17px;color:{sub}">{stamp}</div>
        <div style="margin-top:40px;font-size:15px;color:{sub}">UPI transaction ID<br>412345678901</div></div></body>'''
        pg = browser.new_page(viewport={'width': 420, 'height': 640}, device_scale_factor=2)
        pg.set_content(html); png = pg.screenshot(); pg.close()
        return png
    fresh = receipt('AHILA PICHAIPILLAI', now - timedelta(minutes=3))
    old_dark = receipt('AHILA PICHAIPILLAI', now - timedelta(minutes=40), dark=True)
    stranger = receipt('RAVI KUMAR', now - timedelta(minutes=2))
    for name, png in [('fresh', fresh), ('old-dark', old_dark), ('stranger', stranger)]:
        open(f'{OUT}/receipt-{name}.png', 'wb').write(png)

    sc = browser.new_context(viewport={'width': 1280, 'height': 900}, timezone_id='Asia/Kolkata')
    pg = sc.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.goto(BASE + '/book.html'); pg.wait_for_selector('.bk-slot')
    check(pg.locator('.lh-flake').count() == 0, 'book: no snowflakes on the booking pages')
    pg.check('#giftOn'); pg.fill('#childName0', 'Meera')  # 1 kid + gift = ₹1,237, the amount on the sample receipts
    pg.click('.bk-slot >> nth=2'); pg.fill('#email', 'priya@example.com'); pg.fill('#phone', '9876543210'); name_kids(pg); pg.click('#toPay'); pg.wait_for_selector('#payPanel:not([hidden])'); pg.wait_for_timeout(900)  # let the panel scroll into view
    box = pg.locator('.bk-upi-row').bounding_box(); cp = pg.locator('#copyUpi').bounding_box(); code = pg.locator('#upiId').bounding_box()
    check(abs((cp['y'] + cp['height'] / 2) - (code['y'] + code['height'] / 2)) < 4 and cp['x'] > code['x'] + code['width'] - 2, 'book: Copy button sits to the right of the UPI ID')
    pg.locator('#chooseCard').screenshot(path=f'{OUT}/book-pay-card.png')
    check('1 kid + 1 parent' in pg.inner_text('#chooseCard') and 'Child tickets' not in pg.inner_text('#chooseCard') and 'Pay exactly' not in pg.inner_text('#chooseCard'), 'pay: summary says "1 kid + 1 parent"; no repeated exact-amount note')
    check(pg.locator('#changeBooking').is_visible() is False and 'Change my booking' not in pg.inner_text('#step-choose'), 'pay: no "Change my booking" button')
    name_kids(pg); pg.click('#paid'); pg.wait_for_selector('#step-details:not([hidden])')
    check('so that we can confirm your booking' in pg.inner_text('#step-details'), 'details: new subtitle')
    pg.fill('#parentName', 'Priya Nair'); pg.fill('#child0', 'Ira')
    def upload(name, data):
        if pg.locator('#shotPreview:not([hidden])').count(): pg.click('#shotRemove')
        pg.set_input_files('#shot', files=[{'name': name, 'mimeType': 'image/png', 'buffer': data}])
        pg.wait_for_selector('#shotCheck:not([data-state=checking])', timeout=90000)
        return pg.get_attribute('#shotCheck', 'data-state'), pg.inner_text('#shotCheck')
    st, msg = upload('gpay-16-nov.png', open(SAMPLE, 'rb').read())
    check(st == 'fail' and msg.strip() == FAIL_MSG, "check: the 16 Nov GPay screenshot is rejected with the one short message (%s: %s)" % (st, msg[:90]))
    pg.locator('#shotPreview').screenshot(path=f'{OUT}/check-fail-old-date.png')
    pg.click('#submitDetails')
    check(pg.inner_text('#detailsError') == FAIL_MSG, 'check: a rejected screenshot blocks "Get my ticket"')
    st, msg = upload('old-dark.png', old_dark)
    check(st == 'fail' and msg.strip() == FAIL_MSG, 'check: dark-mode screenshot from 40 min ago is rejected (%s: %s)' % (st, msg[:90]))
    st, msg = upload('stranger.png', stranger)
    check(st == 'fail' and msg.strip() == FAIL_MSG and 'AHILA' not in msg, 'check: payment to someone else is rejected (%s: %s)' % (st, msg[:90]))
    st, msg = upload('fresh.png', fresh)
    check(st == 'pass' and 'Checked: paid today at' in msg and 'AHILA' not in msg, 'check: fresh screenshot to Ahila passes (%s: %s)' % (st, msg[:90]))
    pg.locator('#shotPreview').screenshot(path=f'{OUT}/check-pass.png')
    pg.locator('.bk-proof').screenshot(path=f'{OUT}/check-proof-section.png')
    pg.click('#submitDetails'); pg.wait_for_selector('#step-done:not([hidden])')
    check('Screenshot uploaded' in pg.inner_text('#step-done'), 'check: booking goes through with a passing screenshot')
    check(pg.locator('#step-done a[href="https://wa.me/919686453295"]').count() == 1 and 'in 2 days' in pg.inner_text('#step-done'), 'ticket: WhatsApp line for missing confirmations')
    check(not errors, 'check: no script errors ' + str(errors[:2]))
    ad2 = sc.new_page(); ad2.goto(BASE + '/admin.html'); ad2.fill('#passcode', 'demo'); ad2.click('#login button'); ad2.wait_for_selector('#dash:not([hidden])')
    r0 = ad2.locator('#rows tr >> nth=0').inner_text()
    check('Priya Nair' in r0 and 'Screenshot OK' in r0 and 'amount ₹1,237 seen' in r0, 'admin: shows the screenshot check result (%s)' % r0.replace('\n', ' | ')[-160:])
    ad2.click('#rows button[data-act=shot]')
    check(ad2.locator('#shotView').evaluate('i => i.complete && i.naturalWidth > 100'), 'admin: screenshot opens in a viewer')
    ad2.screenshot(path=f'{OUT}/admin-shot-viewer.png')
    ad2.click('#shotClose')
    ad2.locator('.ad-table-wrap[aria-label="Bookings table"]').screenshot(path=f'{OUT}/admin-table.png')
    ad2.close(); sc.close()

    # ---------- admin ----------
    adm = ctx.new_page()
    errors = []
    adm.on('pageerror', lambda e: errors.append(str(e)))
    adm.goto(BASE + '/admin.html')
    adm.fill('#passcode', 'wrong'); adm.click('#login button')
    adm.wait_for_selector('#loginError:not([hidden])')
    check('Wrong passcode' in adm.inner_text('#loginError'), 'admin: wrong passcode refused')
    adm.fill('#passcode', 'demo'); adm.click('#login button')
    adm.wait_for_selector('#dash:not([hidden])')
    check('of 120' in adm.inner_text('#totals'), 'admin: overall capacity is 120 (40 kids per slot)')
    s2 = adm.locator('.ad-slot >> nth=1').inner_text()
    check('Pending\n3' in s2 or 'PENDING\n3' in s2.upper(), 'admin: slot 2 shows 3 pending children')
    row = adm.locator('#rows tr >> nth=0').inner_text()
    for frag in ['₹2,397', 'LILHOP2', '₹199', '₹897', '₹39', '₹3,532', 'Santa gift × 3', 'Meera Iyer', 'Pending Verification']:
        check(frag in row, 'admin: row shows ' + frag)
    adm.screenshot(path=f'{OUT}/admin.png', full_page=True)
    adm.click('#rows button[data-act=verify]')
    check(adm.input_value('#verifyAmount') == '3532', 'admin: verify defaults to the expected amount')
    adm.fill('#verifyAmount', '3000')
    check(adm.locator('#verifyWarn').is_visible(), 'admin: warns when amount differs')
    adm.fill('#verifyAmount', '3532'); adm.fill('#verifyNote', 'Matched in GPay')
    adm.click('#verifyGo')
    adm.wait_for_function("() => document.querySelector('#rows').innerText.includes('Verified')")
    row = adm.locator('#rows tr >> nth=0').inner_text()
    check('Verified' in row and row.count('₹3,532') >= 2, 'admin: booking verified with the verified amount')
    # capacity: set slot 1 to 0 -> sold out on the booking page
    adm.fill('#cap-S1', '0'); adm.click('.ad-slot >> nth=0 >> button')
    adm.wait_for_function("() => document.querySelector('.ad-slot').innerText.includes('Sold Out')")
    check(True, 'admin: capacity change makes slot 1 Sold Out')
    check(not errors, 'admin: no script errors ' + str(errors[:2]))
    adm.close()

    bk = ctx.new_page()
    bk.goto(BASE + '/book.html')
    if bk.locator('#step-done:not([hidden])').count(): bk.click('#bookAnother')
    bk.wait_for_selector('.bk-slot.is-sold')
    check(bk.locator('.bk-slot.is-sold input').is_disabled() and 'sold out' in bk.inner_text('.bk-slot.is-sold').lower(), 'book: sold-out slot shows "Sold Out" and is disabled')
    check(not re.search(r'\b(40|remaining|left:)\b', bk.inner_text('#slotList')), 'book: no counts or capacity shown')
    bk.screenshot(path=f'{OUT}/book-soldout.png', full_page=True)
    browser.close()

    # ---------- paying on the same phone: save the QR image (payment links to a personal UPI ID are refused by UPI apps) ----------
    mb = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
    mctx = mb.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True, accept_downloads=True)
    mp = mctx.new_page()
    mp.goto(BASE + '/book.html'); mp.wait_for_selector('.bk-slot')
    mp.click('.bk-slot >> nth=0'); mp.fill('#email', 'asha@example.com'); mp.fill('#phone', '9845011111'); name_kids(mp); mp.click('#toPay'); mp.wait_for_selector('#payPanel:not([hidden])'); mp.wait_for_timeout(900)
    check(mp.locator('#saveQr').is_visible() and 'Open a UPI app' not in mp.inner_text('#payPanel'), 'phone: "Save QR image" instead of the "Open a UPI app" link')
    check('pick it from your gallery' in mp.inner_text('.bk-onphone') and '₹938' in mp.inner_text('.bk-onphone'), 'phone: explains scanning the saved QR or copying the UPI ID, with the amount')
    with mp.expect_download() as dl:
        mp.click('#saveQr')
    saved = dl.value.path()
    uri = mp.get_attribute('#qr', 'data-uri')
    check(decode_qr(open(saved, 'rb').read()) == uri, 'phone: the saved QR image scans to the same UPI payment (%s)' % uri[:50])
    mp.locator('#chooseCard').screenshot(path=f'{OUT}/book-pay-phone.png')
    mb.close()

    # ---------- volunteer door check-in (fake camera plays the entry QR) ----------
    import subprocess
    from PIL import Image
    Y4M = '/tmp/lh-cam.y4m'
    if os.path.exists(Y4M): os.remove(Y4M)
    cam = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
        '--use-file-for-fake-video-capture=' + Y4M, '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
    cctx = cam.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    cctx.grant_permissions(['camera'], origin=BASE)
    v = cctx.new_page(); verrors = []
    v.on('pageerror', lambda e: verrors.append(str(e)))
    v.goto(BASE + '/book.html'); v.wait_for_selector('.bk-slot')
    ids = v.evaluate('''async () => {
      const A = window.LH_API, out = {};
      const mk = async (n, extra, verify) => {
        const h = await A.call('createHold', { slotId: 'S2', children: n, extraParent: extra, giftQty: n });
        await A.call('submitBooking', { bookingId: h.bookingId, parentName: 'Meera Iyer', email: 'm@example.com', phone: '9845012345', childNames: n === 2 ? ['Ira', 'Kabir'] : ['Zoya'], screenshot: { name: 'pay.png', mimeType: 'image/png', data: 'iVBORw0KGgo=' } });
        if (verify) await A.call('adminVerify', { passcode: 'demo', bookingId: h.bookingId, verifiedAmount: h.amounts.total });
        return h.bookingId; };
      out.family = await mk(2, true, true); out.solo = await mk(1, false, true); out.pending = await mk(1, false, false);
      return out; }''')
    subprocess.run(['node', os.path.join(ROOT, 'tests', 'make_qr.js'), 'https://lilhoppers.co/checkin.html?b=' + ids['family'], '/tmp/lh-cam-qr.gif'], check=True)
    Image.open('/tmp/lh-cam-qr.gif').convert('RGB').save('/tmp/lh-cam-qr.png')
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-loop', '1', '-i', '/tmp/lh-cam-qr.png', '-t', '4', '-r', '10',
        '-vf', 'scale=480:480,pad=640:480:80:0:white,format=yuv420p', '-f', 'yuv4mpegpipe', Y4M], check=True)

    v.goto(BASE + '/checkin.html'); v.wait_for_selector('#screenLogin:not([hidden])')
    v.fill('#passcode', 'nope'); v.click('#loginBtn'); v.wait_for_selector('#loginError:not([hidden])')
    check('Wrong passcode' in v.inner_text('#loginError'), 'checkin: wrong volunteer passcode refused')
    v.fill('#passcode', 'demo'); v.click('#loginBtn')
    v.wait_for_selector('#screenResult:not([hidden])', timeout=20000)
    check(v.inner_text('#verdictTitle') == 'Valid ticket' and v.inner_text('#factId') == ids['family'], 'checkin: camera scan of the entry QR finds the booking')
    check((v.inner_text('#kidsNum'), v.inner_text('#adultsNum')) == ('2', '3') and v.inner_text('#adultsNote') == '2 parents included + 1 extra parent', 'checkin: shows 2 kids, 3 grown-ups incl. the extra parent (%s)' % v.inner_text('#adultsNote'))
    check(v.inner_text('#factKids') == 'Ira, Kabir' and v.inner_text('#factGifts') == '2 gifts' and 'Slot 2' in v.inner_text('#factSlot'), 'checkin: names, gifts and slot shown')
    v.screenshot(path=f'{OUT}/checkin-valid.png', full_page=True)
    v.click('#checkinBtn'); v.wait_for_function("document.getElementById('verdictTitle').textContent === 'Checked in'")
    check(v.locator('#checkinBtn').is_hidden() and v.locator('#undoBtn').is_visible(), 'checkin: checked in; undo offered')
    v.click('#nextBtn'); v.wait_for_selector('#screenScan:not([hidden])'); v.wait_for_timeout(1500)
    check(v.locator('#screenScan').is_visible(), 'checkin: the same QR is ignored for a moment after "Scan next"')
    v.wait_for_selector('#screenResult:not([hidden])', timeout=15000)
    check(v.inner_text('#verdictTitle') == 'Already checked in', 'checkin: scanning a used ticket again says "Already checked in"')
    v.screenshot(path=f'{OUT}/checkin-already.png', full_page=True)
    v.click('#undoBtn'); v.wait_for_function("document.getElementById('verdictTitle').textContent === 'Valid ticket'")
    check(True, 'checkin: undo makes the ticket valid again')

    # typed booking ID, a single parent, and an unpaid one (camera blocked on this page)
    v.close(); v = cctx.new_page(); v.on('pageerror', lambda e: verrors.append(str(e)))
    v.add_init_script("navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error('NotAllowedError'))")
    v.goto(BASE + '/checkin.html'); v.wait_for_selector('#screenScan:not([hidden])')
    check(v.locator('#screenLogin').is_hidden(), 'checkin: the phone remembers the passcode')
    v.wait_for_selector('#cameraBtn:not([hidden])')
    check('Allow camera access' in v.inner_text('#cameraMsg'), 'checkin: blocked camera explains and offers typing the ID')
    v.screenshot(path=f'{OUT}/checkin-nocamera.png')
    v.fill('#manualId', ids['solo'].replace('LH-', '').lower()); v.click('#manualForm button')
    v.wait_for_function("document.getElementById('factId').textContent === %r" % ids['solo'], timeout=8000)
    check((v.inner_text('#kidsNum'), v.inner_text('#kidsWord'), v.inner_text('#adultsNum'), v.inner_text('#adultsWord')) == ('1', 'kid', '1', 'grown-up') and 'no extra parent' in v.inner_text('#adultsNote'), 'checkin: typed ID works; 1 kid + 1 grown-up, no extra parent')
    v.click('#nextBtn'); v.fill('#manualId', ids['pending']); v.click('#manualForm button')
    v.wait_for_function("document.getElementById('factId').textContent === %r" % ids['pending'], timeout=8000)
    check('not verified' in v.inner_text('#verdictTitle') and v.locator('#checkinBtn').is_hidden() and v.get_attribute('#verdict', 'data-tone') == 'stop', 'checkin: unverified booking is a red "Payment not verified yet" with no Check in button')
    v.screenshot(path=f'{OUT}/checkin-pending.png', full_page=True)
    v.click('#nextBtn'); v.fill('#manualId', 'LH-NOPE1'); v.click('#manualForm button')
    v.wait_for_selector('#manualError:not([hidden])')
    check('No booking found' in v.inner_text('#manualError'), 'checkin: unknown ID says no booking found')

    # opened from the phone's own camera app: the link goes straight to the pass
    v.close(); v = cctx.new_page(); v.on('pageerror', lambda e: verrors.append(str(e)))
    v.goto(BASE + '/checkin.html?b=' + ids['family']); v.wait_for_selector('#screenResult:not([hidden])', timeout=10000)
    check(v.inner_text('#factId') == ids['family'] and 'b=' not in v.url, 'checkin: the QR link opens the pass directly')
    v.screenshot(path=f'{OUT}/checkin-scan-link.png')
    v.click('#checkinBtn'); v.wait_for_function("document.getElementById('verdictTitle').textContent === 'Checked in'")

    # admin sees the door link, the passcode and who has arrived
    ad = cctx.new_page(); ad.goto(BASE + '/admin.html'); ad.fill('#passcode', 'demo'); ad.click('#login button'); ad.wait_for_selector('#dash:not([hidden])')
    door = ad.inner_text('#door')
    check('/checkin' in door and 'Volunteer passcode: demo' in door and 'Arrived so far: 2' in door, 'admin: shows the check-in link, volunteer passcode and arrivals (%s)' % door.replace('\n', ' '))
    check('Checked in' in ad.inner_text('#rows'), 'admin: booking shows "Checked in"')
    check(not verrors, 'checkin: no script errors ' + str(verrors[:2]))
    cam.close()

    # ---------- paying online with Razorpay (demo mode plays the payment window) ----------
    rb = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
    rc = rb.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    rp = rc.new_page(); rerr = []
    rp.on('pageerror', lambda e: rerr.append(str(e)))
    rp.goto(BASE + '/book.html?pay=razorpay'); rp.wait_for_selector('.bk-slot')
    check(rp.locator('.bk-steps').is_hidden(), 'razorpay: paying online, the page has no 1-2-3 steps bar')
    rp.evaluate("window.LH_DEMO_PAY = 'dismiss'")
    rp.click('.bk-slot >> nth=0'); rp.fill('#email', 'asha@example.com'); rp.fill('#phone', '98450 11111')
    name_kids(rp); rp.click('#toPay')
    rp.wait_for_function("window.LH_DEMO_LAST_CHECKOUT && !document.getElementById('payOnline').disabled", timeout=5000)
    o = rp.evaluate("(() => { const o = window.LH_DEMO_LAST_CHECKOUT; return { key: o.key, order: o.order_id, amount: o.amount, currency: o.currency, prefill: o.prefill, timeout: o.timeout, name: o.name, desc: o.description }; })()")
    check(o['key'] == 'rzp_test_demo' and o['order'].startswith('order_DEMO') and o['amount'] == 93800 and o['currency'] == 'INR', 'razorpay: Pay opens the payment window for the order, ₹938 in paise (%s)' % o)
    check(o['prefill'] == {'email': 'asha@example.com', 'contact': '+919845011111'} and 1100 < o['timeout'] <= 1200, 'razorpay: email and phone prefilled; the window closes when the 20-minute hold does')
    check("Lil' Hoppers" == o['name'] and 'LH-' in o['desc'], 'razorpay: shows Lil\' Hoppers and the booking ID')
    panel = rp.locator('#payPanel')
    check(panel.is_visible() and rp.locator('#payOnline').is_visible() and rp.inner_text('#payOnline').strip().startswith('Pay ₹938'), 'razorpay: after closing the window, a "Pay ₹938" button stays')
    check(not rp.locator('#qr').is_visible() and not rp.locator('#paid').is_visible() and not rp.locator('#upiId').is_visible(), 'razorpay: no QR, UPI ID or "Payment done" button')
    check('secure payment by Razorpay' in panel.inner_text() and 'Held for' in panel.inner_text(), 'razorpay: says UPI, cards & netbanking by Razorpay, and shows the hold countdown')
    panel.scroll_into_view_if_needed(); rp.screenshot(path=f'{OUT}/razorpay-pay-panel-mobile.png')
    # changing the choices: a new order for the new total
    first_order = o['order']
    rp.click('#kidsPlus'); rp.wait_for_function("document.getElementById('payOnline').textContent.includes('₹1,637')", timeout=5000)
    rp.evaluate("window.LH_DEMO_PAY = 'fail'"); name_kids(rp); rp.click('#payOnline')
    rp.wait_for_function("!document.getElementById('payStatus').hidden && document.getElementById('payStatus').classList.contains('is-error')", timeout=5000)
    check(rp.evaluate("window.LH_DEMO_LAST_CHECKOUT.order_id") != first_order and rp.evaluate("window.LH_DEMO_LAST_CHECKOUT.amount") == 163700, 'razorpay: a change of kids makes a new order (₹1,637)')
    check('declined' in rp.inner_text('#payStatus') and 'try again' in rp.inner_text('#payStatus'), 'razorpay: a failed payment says so and offers a retry (%s)' % rp.inner_text('#payStatus'))
    rp.evaluate("window.LH_DEMO_PAY = 'pay'"); name_kids(rp); rp.click('#payOnline')
    rp.wait_for_selector('#step-paid:not([hidden])', timeout=8000)
    paid_txt = rp.inner_text('#step-paid')
    check("We've received your payment" in paid_txt and 'asha@example.com' in paid_txt and 'See you at the carnival' in paid_txt,
          'razorpay: after paying, one screen: "We\'ve received your payment", the email the confirmation goes to, "See you at the carnival"')
    check('LH-' in paid_txt and '₹1,637' in paid_txt and '2 kids + 2 parents' in paid_txt and '2:00 – 3:30 PM' in paid_txt, 'razorpay: with the booking ID, slot, tickets and amount paid')
    check(rp.locator('#step-details').is_hidden() and rp.locator('#step-done').is_hidden() and rp.locator('.bk-steps').is_hidden(),
          'razorpay: no names step, no ticket step, no 1-2-3 bar')
    rp.screenshot(path=f'{OUT}/razorpay-paid-mobile.png', full_page=True)
    rp.reload(); rp.wait_for_selector('#step-paid:not([hidden])', timeout=5000)
    check('received your payment' in rp.inner_text('#step-paid'), 'razorpay: a reload stays on "payment received"')
    db = rp.evaluate("JSON.parse(localStorage.getItem('lh_demo_db_v1')).bookings.filter(b => b.email === 'asha@example.com').pop()")
    check(db['status'] == 'Verified' and db['rzpPaymentId'].startswith('pay_DEMO') and db['expectedTotal'] == 1637, 'razorpay: saved as Verified with the payment ID')
    # admin shows it as paid online
    adp = rc.new_page(); adp.goto(BASE + '/admin.html'); adp.fill('#passcode', 'demo'); adp.click('#login button'); adp.wait_for_selector('#dash:not([hidden])')
    check('Paid online' in adp.inner_text('#rows') and db['rzpPaymentId'] in adp.inner_text('#rows'), 'admin: an online payment shows "Paid online" and its payment ID')
    # Child names: asked in "Your details" for every child before Pay; the Santa gifts use them
    gp = rc.new_page(); gp.goto(BASE + '/book.html?pay=razorpay'); gp.wait_for_selector('.bk-slot')
    gp.click('.bk-slot >> nth=1'); gp.fill('#email', 'gift@example.com'); gp.fill('#phone', '9845033333')
    check(gp.locator('#childNames input').count() == 1 and gp.inner_text('#childNames label') == "Child's name" and 'Your details' in gp.inner_text('.bk-contact legend'),
          'child names: "Your details" asks "Child\'s name" (no gift needed)')
    gp.check('#giftOn')
    gift_txt = gp.inner_text('.bk-addon:has(#giftOn)')
    check('Book a gift from Santa' in gift_txt and 'Santa hands your child a gift' in gift_txt and 'name' not in gift_txt.lower() and gp.locator('#childNames input').count() == 1,
          'child names: "Book a gift from Santa" / "Santa hands your child a gift", nothing about names, no second name field')
    gp.click('#toPay'); gp.wait_for_timeout(400)
    check(gp.inner_text('#chooseError') == "Add your child's name." and gp.get_attribute('#childName0', 'aria-invalid') == 'true'
          and gp.evaluate("document.activeElement.id") == 'childName0' and gp.locator('#payPanel').is_hidden(), 'child names: Pay without the name stops with "Add your child\'s name." and focuses the field')
    gp.click('#kidsPlus'); gp.click('#kidsPlus')
    check(gp.locator('#childNames input').count() == 3 and "Child 3's name" in gp.inner_text('#childNames'), 'child names: 3 kids, 3 name fields')
    gp.click('#kidsMinus')
    check(gp.locator('#childNames input').count() == 2, 'child names: 2 kids, 2 name fields')
    gp.fill('#childName0', 'Kavi')
    gp.click('#toPay'); gp.wait_for_timeout(300)
    check(gp.inner_text('#chooseError') == "Add each child's name." and gp.evaluate("document.activeElement.id") == 'childName1', 'child names: the second empty name is pointed out')
    gp.fill('#childName1', 'Ira')
    check(gp.inner_text('#chooseError') == '', 'child names: the message clears once both are in')
    gp.locator('.bk-contact').scroll_into_view_if_needed(); gp.screenshot(path=f'{OUT}/child-names-mobile.png')
    gp.click('#toPay'); gp.wait_for_selector('#step-paid:not([hidden])', timeout=8000)
    check('Kavi, Ira' in gp.inner_text('#step-paid') and 'Santa gift for' in gp.inner_text('#step-paid'), 'child names: the payment-received screen shows who the gifts are for')
    gdb = gp.evaluate("JSON.parse(localStorage.getItem('lh_demo_db_v1')).bookings.filter(b => b.email === 'gift@example.com').pop()")
    check(gdb['childNames'] == 'Kavi, Ira' and gdb['giftNames'] == 'Kavi, Ira' and gdb['giftQty'] == 2, 'child names: saved with the booking, and on the gifts (%s / %s)' % (gdb.get('childNames'), gdb.get('giftNames')))
    # A child added while paying, named while that update is still on its way (the real backend takes a few seconds):
    # the name must still be saved before the payment.
    sp = rc.new_page(); sp.goto(BASE + '/book.html?pay=razorpay'); sp.wait_for_selector('.bk-slot')
    sp.evaluate("""() => { const orig = window.LH_API.call; window.LH_API.call = (a, p) => a === 'createHold' ? new Promise(r => setTimeout(() => r(orig(a, p)), 2500)) : orig(a, p); }""")
    sp.click('.bk-slot >> nth=1'); sp.fill('#email', 'slow@example.com'); sp.fill('#phone', '9845044444'); sp.fill('#childName0', 'Aarav')
    sp.evaluate("window.LH_DEMO_PAY = 'dismiss'"); sp.click('#toPay'); sp.wait_for_selector('#payOnline:not([hidden])', timeout=8000)
    sp.check('#giftOn'); sp.click('#kidsPlus'); sp.wait_for_timeout(1000); sp.fill('#childName1', 'Zoya'); sp.wait_for_timeout(2800)
    sp.evaluate("window.LH_DEMO_PAY = 'pay'"); sp.click('#payOnline'); sp.wait_for_selector('#step-paid:not([hidden])', timeout=12000)
    sdb = sp.evaluate("JSON.parse(localStorage.getItem('lh_demo_db_v1')).bookings.filter(b => b.email === 'slow@example.com').pop()")
    check(sdb['childNames'] == 'Aarav, Zoya' and sdb['giftNames'] == 'Aarav, Zoya' and sdb['children'] == 2 and sdb['paymentStatus'] == 'Verified',
          'child names: a name typed while a slow update is on its way is still saved before paying (%s)' % sdb.get('childNames'))
    # without ?pay=razorpay the page keeps the QR (test keys)
    q = rc.new_page(); q.goto(BASE + '/book.html'); q.wait_for_selector('.bk-slot')
    q.evaluate("sessionStorage.clear()"); q.goto(BASE + '/book.html'); q.wait_for_selector('.bk-slot')
    q.click('.bk-slot >> nth=2'); q.fill('#email', 'b@example.com'); q.fill('#phone', '9845022222'); name_kids(q); q.click('#toPay')
    q.wait_for_function("document.querySelector('#qr svg')", timeout=5000)
    check(q.locator('#qr').is_visible() and not q.locator('#payOnline').is_visible(), 'razorpay: without ?pay=razorpay the QR is shown as before')
    check(not rerr, 'razorpay: no script errors ' + str(rerr[:2]))

    # ---------- email typos: "Did you mean …@gmail.com?" under the field; Pay waits until it's sorted ----------
    for vp in ({'width': 390, 'height': 844}, {'width': 1280, 'height': 900}):
        ec = rb.new_context(viewport=vp, is_mobile=vp['width'] < 500, has_touch=vp['width'] < 500); ep = ec.new_page(); eerr = []
        ep.on('pageerror', lambda e: eerr.append(str(e)))
        ep.goto(BASE + '/book.html'); ep.wait_for_selector('.bk-slot'); ep.click('.bk-slot >> nth=0')
        ep.fill('#phone', '9845088888')
        ep.fill('#email', 'renukasheshadri@yahoo.co.com'); ep.locator('#phone').focus(); ep.wait_for_timeout(150)
        hint = ep.inner_text('#emailHint') if ep.is_visible('#emailHint') else ''
        check('renukasheshadri@yahoo.com' in hint and 'renukasheshadri@yahoo.co.in' in hint and ep.locator('.bk-hint-keep').count() == 0,
              'email (%dpx): yahoo.co.com → "Did you mean …@yahoo.com or …@yahoo.co.in?", no "keep" (it can\'t work)' % vp['width'])
        if vp['width'] < 500: ep.screenshot(path=f'{OUT}/email-hint-mobile.png')
        name_kids(ep); ep.click('#toPay'); ep.wait_for_timeout(200)
        check(ep.inner_text('#chooseError') == 'Please check your email address.' and ep.locator('#step-paid').is_hidden() and ep.get_attribute('#email', 'aria-invalid') == 'true',
              'email (%dpx): Pay waits: "Please check your email address."' % vp['width'])
        ep.click('.bk-hint-use >> nth=0'); ep.wait_for_timeout(100)
        check(ep.input_value('#email') == 'renukasheshadri@yahoo.com' and ep.locator('#emailHint').is_hidden() and ep.locator('#chooseError').is_hidden(),
              'email (%dpx): one tap fixes it; the hint and the error go away' % vp['width'])
        # a likely typo can be kept
        ep.fill('#email', 'mom@gmial.com'); ep.locator('#phone').focus(); ep.wait_for_timeout(150)
        check('mom@gmail.com' in ep.inner_text('#emailHint') and ep.is_visible('.bk-hint-keep'), 'email (%dpx): gmial.com → "Did you mean mom@gmail.com?" with "No, mine is right"' % vp['width'])
        ep.click('.bk-hint-keep'); ep.wait_for_timeout(100)
        check(ep.locator('#emailHint').is_hidden() and ep.input_value('#email') == 'mom@gmial.com', 'email (%dpx): "No, mine is right" keeps it' % vp['width'])
        # typing a fresh typo shows it after a pause, without leaving the field
        ep.fill('#email', ''); ep.type('#email', 'dad@gmail.con', delay=20); ep.wait_for_timeout(1500)
        check(ep.is_visible('#emailHint') and 'dad@gmail.com' in ep.inner_text('#emailHint'), 'email (%dpx): a typo shows after a pause in typing' % vp['width'])
        ep.fill('#email', 'dad@gmail.com'); ep.locator('#phone').focus(); ep.wait_for_timeout(150)
        check(ep.locator('#emailHint').is_hidden(), 'email (%dpx): a good address: no hint' % vp['width'])
        check(not eerr, 'email (%dpx): no script errors %s' % (vp['width'], eerr[:2]))
        ec.close()

    # ---------- partner link: lilhoppers.co/bhuvya is the booking page at ₹799 per child, bookings tagged "Bhuvya" ----------
    import subprocess
    gen = subprocess.run([sys.executable, os.path.join(ROOT, 'tools', 'partner_pages.py'), '--check'], capture_output=True, text=True)
    check(gen.returncode == 0, 'bhuvya: her page is up to date with book.html (else run python3 tools/partner_pages.py) ' + gen.stderr.strip())
    bc = rb.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    bp = bc.new_page(); berr = []; bad = []
    bp.on('pageerror', lambda e: berr.append(str(e)))
    bp.on('response', lambda r: bad.append(r.url) if r.url.startswith(BASE) and r.status >= 400 else None)
    bp.goto(BASE + '/bhuvya/?pay=razorpay'); bp.wait_for_selector('.bk-slot'); bp.evaluate("window.LH_DEMO_PAY = 'pay'")  # demo: ?pay=razorpay (live always pays online)
    check(bp.url.startswith(BASE + '/bhuvya/') and '₹799 with Bhuvya' in bp.title(), 'bhuvya: lilhoppers.co/bhuvya opens the booking page and stays on /bhuvya (%s)' % bp.url)
    check(bp.locator('.bk-back').count() == 0 and bp.locator('a[href*="index.html"]').count() == 0 and bp.locator('.bk-logo').is_visible(), 'bhuvya: logo only, no "‹ Home" or links to the homepage')
    og = open(os.path.join(ROOT, 'bhuvya', 'index.html'), encoding='utf-8').read()
    check('og-card-bhuvya.jpg?v=' in og and 'content="noindex"' in og and 'rel="canonical"' not in og, 'bhuvya: her own share preview (₹799), kept out of search')
    bp.click('.bk-slot >> nth=0'); bp.wait_for_timeout(200)
    check(bp.inner_text('#sumPeek') == '₹838' and bp.inner_text('#kidsDeal') == 'BHUVYA applied: ₹799 per child · 5+ kids for ₹749 each', 'bhuvya: 1 kid = ₹838 (₹799 + ₹39), "BHUVYA applied" (%s / %s)' % (bp.inner_text('#sumPeek'), bp.inner_text('#kidsDeal')))
    bp.click('#sumToggle')
    check('BHUVYA' in bp.inner_text('#chooseLines') and '−₹100' in bp.inner_text('#chooseLines'), 'bhuvya: the summary shows "Code BHUVYA auto-applied −₹100"')
    bp.screenshot(path=f'{OUT}/bhuvya-book-mobile.png')
    bp.fill('#email', 'fan@example.com'); bp.fill('#phone', '9845044444')
    name_kids(bp); bp.click('#toPay'); bp.wait_for_selector('#step-paid:not([hidden])', timeout=8000)
    fdb = bp.evaluate("JSON.parse(localStorage.getItem('lh_demo_db_v1')).bookings.filter(b => b.email === 'fan@example.com').pop()")
    check(fdb['ref'] == 'Bhuvya' and fdb['expectedTotal'] == 838 and fdb['status'] == 'Verified' and '₹838' in bp.inner_text('#step-paid'), 'bhuvya: the paid booking is ₹838 and tagged "Bhuvya" (%s)' % fdb.get('ref'))
    rz = bp.evaluate('window.LH_DEMO_LAST_CHECKOUT.image')
    check(rz == BASE + '/assets/img/apple-touch-icon.png' and bp.url.startswith(BASE + '/bhuvya/') and 'Back to the carnival' not in bp.inner_text('#step-paid'), 'bhuvya: payment window shows the logo; after paying she stays on /bhuvya with just "Book another" (%s)' % rz)
    check(not bad, 'bhuvya: every file on her page loads ' + str(bad[:3]))
    ad = bc.new_page(); ad.goto(BASE + '/admin.html'); ad.fill('#passcode', 'demo'); ad.click('#login button'); ad.wait_for_selector('#dash:not([hidden])')
    check('Via Bhuvya: 1 booking, 1 kid, ₹838' in ad.inner_text('#totals') and 'via Bhuvya' in ad.inner_text('#rows'), 'admin: "Via Bhuvya: 1 booking, 1 kid, ₹838" and a "via Bhuvya" tag on the row (%s)' % ad.inner_text('#totals'))
    bp.goto(BASE + '/book.html'); bp.wait_for_selector('.bk-slot'); bp.click('.bk-slot >> nth=0'); bp.wait_for_timeout(200)
    check(bp.inner_text('#sumPeek') == '₹938' and 'BHUVYA' not in bp.inner_text('#main'), 'bhuvya: after opening her link, the main booking page is still ₹938 (a fresh booking, not hers)')
    bp.goto(BASE + '/'); bp.wait_for_timeout(500)
    check(bp.inner_text('[data-cta=hero]').replace('\n', ' ').strip().startswith('Book tickets ₹899') and 'Bhuvya' not in bp.inner_text('body') and '₹799 per child' not in bp.inner_text('body'), 'bhuvya: after opening her link, the homepage is still ₹899 with no "Bhuvya’s special price" line')
    bp.goto(BASE + '/?ref=bhuvya'); bp.wait_for_timeout(500)
    check(bp.inner_text('[data-cta=hero]').replace('\n', ' ').strip().startswith('Book tickets ₹899'), 'bhuvya: /?ref=bhuvya does nothing on the main site (₹899)')
    bp.goto(BASE + '/bhuvya/'); bp.wait_for_selector('#step-paid:not([hidden])', timeout=5000)
    check(bp.inner_text('#step-paid').find('₹838') >= 0 and bp.is_visible('#step-paid'), 'bhuvya: her page still shows the booking made on it')
    plain = rb.new_context(viewport={'width': 390, 'height': 844}).new_page(); plain.goto(BASE + '/'); plain.wait_for_timeout(500)
    check(plain.inner_text('[data-cta=hero]').replace('\n', ' ').strip().startswith('Book tickets ₹899') and 'Bhuvya' not in plain.inner_text('body'), 'bhuvya: everyone else sees ₹899 on the homepage')
    plain.goto(BASE + '/book.html'); plain.wait_for_selector('.bk-slot'); plain.click('.bk-slot >> nth=0'); plain.wait_for_timeout(200)
    check(plain.inner_text('#sumPeek') == '₹938', 'bhuvya: the main booking page stays ₹938 for everyone else')
    check(not berr, 'bhuvya: no script errors ' + str(berr[:2]))
    bc.close()

    # ---------- coupon codes: made on the admin page, applied on the booking page (₹799 per child) ----------
    cc = rb.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    cerr = []
    ad = cc.new_page(); ad.on('pageerror', lambda e: cerr.append(str(e)))
    ad.goto(BASE + '/admin.html'); ad.fill('#passcode', 'demo'); ad.click('#login button'); ad.wait_for_selector('#dash:not([hidden])')
    check(ad.is_visible('#couponForm') and ad.locator('#couponList').is_hidden() and ad.is_visible('#cNames') and ad.locator('#cCount').is_hidden() and ad.input_value('#cUses') == '',
          'coupons: admin opens on "Influencer codes" (names, no limit); no list until there are codes')
    ad.fill('#cNames', 'School\nபிரியா')
    check('SCHOOL100' in ad.inner_text('#cPreview') and 'needs English letters' in ad.inner_text('#cPreview'), 'coupons: a live preview of each code, and which names can\'t make one (%s)' % ad.inner_text('#cPreview'))
    ad.click('#cGo'); ad.wait_for_selector('#cError:not([hidden])')
    check('English letters' in ad.inner_text('#cError'), 'coupons: a name without English letters is refused')
    ad.fill('#cNames', 'School\nPriya'); ad.click('#cGo'); ad.wait_for_selector('#newCodes:not([hidden])')
    lines = ad.input_value('#newCodesList').split('\n')
    check(ad.inner_text('#newCodesHead') == '2 influencer codes · ₹799 per child · no limit' and lines[0].startswith('School: SCHOOL100 · ') and lines[1].endswith('/book.html?coupon=PRIYA100') and ad.input_value('#cNames') == '',
          'coupons: one code per influencer, with the name and a link that applies it (%s)' % lines)
    ad.fill('#cNames', 'Priya\nNidhi'); ad.click('#cGo'); ad.wait_for_function("document.querySelector('#newCodesList').value.startsWith('Nidhi: NIDHI100')")
    check('1 influencer code' in ad.inner_text('#newCodesHead') and 'already made: PRIYA100' in ad.inner_text('#newCodesHead'), 'coupons: running a name again skips it (%s)' % ad.inner_text('#newCodesHead'))
    ad.click('.ad-seg label >> nth=1')
    check(ad.is_visible('#cCount') and ad.locator('#cNames').is_hidden() and ad.input_value('#cUses') == '1', 'coupons: "One-time codes" switches to how many, one booking each')
    ad.fill('#cCount', '2'); ad.fill('#cPrice', '799'); ad.fill('#cNote', 'Instagram giveaway'); ad.click('#cGo')
    ad.wait_for_function("/^XMAS-/.test(document.querySelector('#newCodesList').value)")
    codes = ad.input_value('#newCodesList').split('\n')
    check(len(codes) == 2 and all(re.match(r'^XMAS-[A-Z2-9]{5}$', c) for c in codes) and '2 new codes · ₹799 per child · one booking each · Instagram giveaway' == ad.inner_text('#newCodesHead'),
          'coupons: 2 one-time codes made (%s) with "Copy all"' % codes)
    ad.wait_for_timeout(300)
    check('All codes (5)' in ad.inner_text('#couponListHead'), 'coupons: the list shows all 5 codes (%s)' % ad.inner_text('#couponListHead'))
    ad.screenshot(path=f'{OUT}/coupons-admin-mobile.png', full_page=False)

    cp = cc.new_page(); cp.on('pageerror', lambda e: cerr.append(str(e)))
    cp.goto(BASE + '/book.html?pay=razorpay'); cp.wait_for_selector('.bk-slot'); cp.evaluate("window.LH_DEMO_PAY = 'pay'")
    cp.click('.bk-slot >> nth=0'); cp.wait_for_timeout(150)
    check(cp.is_visible('#couponOpen') and cp.locator('#couponForm').is_hidden() and cp.inner_text('#couponOpen') == 'Have a coupon code?', 'coupons: a quiet "Have a coupon code?" link; the field stays closed')
    cp.click('#couponOpen')
    check(cp.is_visible('#couponInput') and cp.evaluate('document.activeElement.id') == 'couponInput', 'coupons: tapping it opens the field, ready to type')
    cp.fill('#couponInput', 'NOPE1'); cp.click('#couponApply'); cp.wait_for_selector('#couponError:not([hidden])')
    check("isn't valid" in cp.inner_text('#couponError') and cp.inner_text('#sumPeek') == '₹938', 'coupons: a wrong code says so; price unchanged')
    cp.fill('#couponInput', 'lilhop2'); cp.press('#couponInput', 'Enter'); cp.wait_for_timeout(150)
    check('LILHOP2 is added by itself when you book 2 or more kids' in cp.inner_text('#couponError'), 'coupons: typing a kids deal explains it is automatic')
    cp.fill('#couponInput', codes[0].lower()); cp.click('#couponApply'); cp.wait_for_selector('#couponOn:not([hidden])')
    check(cp.inner_text('#sumPeek') == '₹838' and cp.inner_text('#couponOnText') == '✓ %s applied' % codes[0] and cp.locator('#couponForm').is_hidden() and cp.locator('#couponError').is_hidden(),
          'coupons: the code (typed in lowercase) is applied: 1 kid = ₹838 (%s)' % cp.inner_text('#sumPeek'))
    check(cp.inner_text('#kidsDeal').startswith(codes[0] + ' applied: ₹799 per child'), 'coupons: the kids line shows the coupon price (%s)' % cp.inner_text('#kidsDeal'))
    cp.click('#sumToggle')
    check(('Coupon ' + codes[0]) in cp.inner_text('#chooseLines') and '−₹100' in cp.inner_text('#chooseLines'), 'coupons: summary shows "Coupon %s −₹100"' % codes[0])
    cp.check('#giftOn'); cp.fill('#childName0', 'Anya'); cp.check('#extraParent'); cp.wait_for_timeout(150)
    check(cp.inner_text('#chooseTotal') == '₹1,336', 'coupons: add-ons are charged as usual: ₹799 + ₹199 + ₹299 + ₹39 = ₹1,336 (%s)' % cp.inner_text('#chooseTotal'))
    cp.click('#couponRemove'); cp.wait_for_timeout(150)
    check(cp.inner_text('#chooseTotal') == '₹1,436' and cp.is_visible('#couponOpen'), 'coupons: Remove takes it off (₹1,436)')
    cp.click('#couponOpen'); cp.fill('#couponInput', codes[0]); cp.click('#couponApply'); cp.wait_for_selector('#couponOn:not([hidden])')
    cp.uncheck('#extraParent'); cp.uncheck('#giftOn'); cp.wait_for_timeout(150)
    cp.screenshot(path=f'{OUT}/coupons-book-mobile.png')
    cp.fill('#email', 'coupon@example.com'); cp.fill('#phone', '9845055555')
    cp.reload(); cp.wait_for_selector('.bk-slot'); cp.evaluate("window.LH_DEMO_PAY = 'pay'"); cp.wait_for_timeout(200)
    check(cp.inner_text('#couponOnText') == '✓ %s applied' % codes[0], 'coupons: still applied after a reload')
    cp.click('.bk-slot >> nth=0'); name_kids(cp); cp.click('#toPay'); cp.wait_for_selector('#step-paid:not([hidden])', timeout=8000)
    cb = cp.evaluate("JSON.parse(localStorage.getItem('lh_demo_db_v1')).bookings.filter(b => b.email === 'coupon@example.com').pop()")
    check(cb['coupon'] == codes[0] and cb['expectedTotal'] == 838 and cb['status'] == 'Verified' and '₹838' in cp.inner_text('#step-paid'), 'coupons: paid ₹838, the booking keeps the code')
    check(cb['childNames'] == 'Anya' and not cb['giftNames'], 'child names: saved on a booking without the gift (%s)' % cb.get('childNames'))
    check(cp.evaluate('window.LH_DEMO_LAST_CHECKOUT.amount') == 83800, 'coupons: Razorpay is asked for ₹838')
    cp.click('#bookAnotherPaid'); cp.wait_for_selector('.bk-slot'); cp.click('.bk-slot >> nth=0'); cp.wait_for_timeout(150)
    check(cp.locator('#couponOn').is_hidden() and cp.inner_text('#sumPeek') == '₹938', 'coupons: "Book another" starts without the code')
    cp.click('#couponOpen'); cp.fill('#couponInput', codes[0]); cp.click('#couponApply'); cp.wait_for_selector('#couponError:not([hidden])')
    check('already been used' in cp.inner_text('#couponError'), 'coupons: a one-time code can\'t be used twice')

    ad.click('#refresh'); ad.wait_for_timeout(400)
    check('Used: 1 booking, 1 kid, ₹838' in ad.inner_text('#couponTotals'), 'admin: "Used: 1 booking, 1 kid, ₹838" (%s)' % ad.inner_text('#couponTotals'))
    ad.click('#couponListHead'); ad.wait_for_timeout(100)
    rowtxt = ad.inner_text('#couponRows')
    first = ad.inner_text('#couponRows tr >> nth=0')
    check(codes[0] in first and '₹838' in first and 'used up' in first and 'No limit' in rowtxt and 'Priya' in rowtxt and '1 used up' in ad.inner_text('#couponListHead'),
          'admin: codes list, most bookings first: bookings, kids, amount, who it\'s for, used up / no limit')
    ad.select_option('#fStatus', 'all'); ad.wait_for_timeout(100)
    check(('coupon ' + codes[0]) in ad.inner_text('#rows'), 'admin: the booking row is tagged with its coupon')
    ad.fill('#fSearch', codes[0].lower()); ad.wait_for_timeout(100)
    check(ad.inner_text('#count').startswith('1 booking'), 'admin: search finds bookings by coupon')
    ad.fill('#fSearch', '')

    # a link with ?coupon= applies it; a lower kids deal wins (and the code isn't used up)
    lp = cc.new_page(); lp.on('pageerror', lambda e: cerr.append(str(e)))
    lp.goto(BASE + '/book.html?coupon=school100'); lp.wait_for_selector('#couponOn:not([hidden])'); lp.click('.bk-slot >> nth=1'); lp.wait_for_timeout(150)
    check(lp.inner_text('#sumPeek') == '₹838' and 'SCHOOL100' in lp.inner_text('#couponOnText'), 'coupons: lilhoppers.co/book.html?coupon=SCHOOL100 applies it')
    for _ in range(4): lp.click('#kidsPlus')
    lp.wait_for_timeout(150)
    check(lp.inner_text('#sumPeek') == '₹3,784' and lp.inner_text('#couponOnText') == 'SCHOOL100 not needed: LILHOP5 is lower', 'coupons: 5 kids: LILHOP5 (₹749) wins, and it says so (%s)' % lp.inner_text('#couponOnText'))

    # Min kids: MOMHOP gives ₹699 each from 7 kids
    ad.click('.ad-seg label >> nth=0'); ad.fill('#cNames', 'Mom'); ad.fill('#cSuffix', 'HOP'); ad.fill('#cPrice', '699'); ad.fill('#cMin', '7'); ad.click('#cGo')
    ad.wait_for_function("document.querySelector('#newCodesList').value.startsWith('Mom: MOMHOP')")
    check('from 7 kids' in ad.inner_text('#newCodesHead'), 'coupons: a code can need a minimum of kids (%s)' % ad.inner_text('#newCodesHead'))
    mp = cc.new_page(); mp.on('pageerror', lambda e: cerr.append(str(e)))
    mp.goto(BASE + '/book.html?coupon=momhop'); mp.wait_for_selector('#couponOn:not([hidden])'); mp.click('.bk-slot >> nth=0'); mp.wait_for_timeout(150)
    check(mp.inner_text('#couponOnText') == 'MOMHOP: ₹699 each when you book 7+ kids' and mp.inner_text('#sumPeek') == '₹938', 'coupons: MOMHOP with 1 kid: accepted, says it applies from 7 kids, price unchanged (%s)' % mp.inner_text('#couponOnText'))
    for _ in range(4): mp.click('#kidsPlus')
    mp.wait_for_timeout(150)
    check(mp.inner_text('#kidsDeal') == 'LILHOP5 applied: ₹749 per child · 7+ kids for ₹699 each' and mp.inner_text('#sumPeek') == '₹3,784', 'coupons: 5 kids: LILHOP5, and the next step says 7+ kids for ₹699 (%s)' % mp.inner_text('#kidsDeal'))
    for _ in range(2): mp.click('#kidsPlus')
    mp.wait_for_timeout(150)
    check(mp.inner_text('#couponOnText') == '✓ MOMHOP applied' and mp.inner_text('#sumPeek') == '₹4,932', 'coupons: 7 kids with MOMHOP = 7 × ₹699 + ₹39 = ₹4,932 (%s)' % mp.inner_text('#sumPeek'))
    ad.click('#refresh'); ad.wait_for_timeout(300)
    check('from 7 kids' in ad.inner_text('#couponRows'), 'admin: the codes list shows "from 7 kids"')
    ad.click('.ad-seg label >> nth=1'); ad.fill('#cMin', '1'); ad.fill('#cPrice', '799')

    # the code gets used up between Apply and Pay: it's taken off with a clear message
    pa = cc.new_page(); pa.on('pageerror', lambda e: cerr.append(str(e)))
    pa.goto(BASE + '/book.html'); pa.wait_for_selector('.bk-slot'); pa.click('.bk-slot >> nth=2')
    pa.click('#couponOpen'); pa.fill('#couponInput', codes[1]); pa.click('#couponApply'); pa.wait_for_selector('#couponOn:not([hidden])')
    pb = cc.new_page(); pb.goto(BASE + '/book.html?pay=razorpay&coupon=' + codes[1]); pb.wait_for_selector('#couponOn:not([hidden])'); pb.evaluate("window.LH_DEMO_PAY = 'pay'")
    pb.click('.bk-slot >> nth=0'); pb.fill('#email', 'other@example.com'); pb.fill('#phone', '9845066666'); name_kids(pb); pb.click('#toPay'); pb.wait_for_selector('#step-paid:not([hidden])', timeout=8000)
    pa.fill('#email', 'late@example.com'); pa.fill('#phone', '9845077777'); name_kids(pa); pa.click('#toPay'); pa.wait_for_selector('#chooseError:not([hidden])')
    check('already been used' in pa.inner_text('#chooseError') and 'taken off' in pa.inner_text('#chooseError') and pa.inner_text('#sumPeek') == '₹938' and pa.locator('#couponOn').is_hidden(),
          'coupons: used by someone else before Pay: taken off, total back to ₹938, and it says why (%s)' % pa.inner_text('#chooseError'))

    # the link sits under "How many children?" and its deal line, with some space, above Add-ons (phone and desktop)
    for vp in ({'width': 390, 'height': 844}, {'width': 1280, 'height': 900}):
        dp = rb.new_context(viewport=vp).new_page(); dp.on('pageerror', lambda e: cerr.append(str(e)))
        dp.goto(BASE + '/book.html'); dp.wait_for_selector('.bk-slot'); dp.click('.bk-slot >> nth=0'); dp.wait_for_timeout(100)
        lg = dp.locator('.bk-group-kids .bk-legend').bounding_box(); st = dp.locator('.bk-group-kids .bk-stepper').bounding_box()
        nt = dp.locator('#kidsNote').bounding_box(); dl = dp.locator('#kidsDeal').bounding_box(); ln = dp.locator('#couponOpen').bounding_box()
        ao = dp.locator('.bk-group-sep .bk-legend >> nth=0').bounding_box()
        under = nt['y'] - (lg['y'] + lg['height'])
        check(0 <= under <= 6 and lg['y'] < st['y'] + st['height'] / 2 < nt['y'] + nt['height'] and abs(nt['x'] - lg['x']) < 2 and abs(dl['x'] - lg['x']) < 2,
              'kids (%dpx): "1 kid + 1 parent" right under the heading (%dpx), the stepper beside both, the deal line below on the left' % (vp['width'], under))
        gap = ln['y'] - (dl['y'] + dl['height'])
        check(abs(ln['x'] - lg['x']) < 2 and 14 <= gap <= 30 and ln['y'] + ln['height'] < ao['y'], 'kids (%dpx): "Have a coupon code?" under the deal line with some space (%dpx), above Add-ons' % (vp['width'], gap))
        if vp['width'] > 1000:
            dp.click('#couponOpen'); dp.wait_for_timeout(100)
            dp.locator('.bk-card-groups').screenshot(path=f'{OUT}/coupons-book-desktop.png')
    check(not cerr, 'coupons: no script errors ' + str(cerr[:2]))
    cc.close()

    # ---------- a coupon for some slots only: LILHOP (₹699) at 2:00 PM and 5:30 PM ----------
    lc = rb.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    lp2 = lc.new_page(); lerr = []; lp2.on('pageerror', lambda e: lerr.append(str(e)))
    lp2.goto(BASE + '/book.html?pay=razorpay'); lp2.wait_for_selector('.bk-slot')
    made = lp2.evaluate("window.LH_API.call('adminGenerateCoupons', { passcode: 'demo', code: 'LILHOP', childPrice: 699, usesAllowed: '', slots: ['S1', 'S3'] })")
    check(made.get('ok') and made.get('slots') == ['S1', 'S3'], 'slot coupon: LILHOP made for S1 and S3 (%s)' % made)
    sum_ = lambda: lp2.evaluate("document.getElementById('sumPeek').textContent")
    lp2.click('#couponOpen'); lp2.fill('#couponInput', 'lilhop'); lp2.click('#couponApply'); lp2.wait_for_selector('#couponOn:not([hidden])')
    tags = [lp2.inner_text('.bk-slot >> nth=%d' % i) for i in range(3)]
    check(lp2.inner_text('#couponOnText') == 'LILHOP: ₹699 each at 2:00 PM and 5:30 PM' and '₹699' in tags[0] and '₹699' not in tags[1] and '₹699' in tags[2],
          'slot coupon: before a slot is picked it says "₹699 each at 2:00 PM and 5:30 PM", and those buttons show ₹699 (%s)' % lp2.inner_text('#couponOnText'))
    lp2.locator('.bk-card').first.screenshot(path=f'{OUT}/slot-coupon-mobile.png')
    lp2.click('.bk-slot >> nth=1'); lp2.wait_for_timeout(150)
    bad = lp2.evaluate("(() => { const e = document.getElementById('couponOn'); return { cls: e.classList.contains('is-bad'), bg: getComputedStyle(e).backgroundColor }; })()")
    check(sum_() == '₹938' and lp2.inner_text('#couponOnText').replace('\xa0', ' ') == 'LILHOP is not valid for the 4:00 PM slot. Use it at 2:00 PM or 5:30 PM.' and bad['cls'] and bad['bg'] == 'rgb(209, 52, 56)',
          'slot coupon: at 4:00 PM it isn\'t used (₹938) and a red error says it isn\'t valid there (%s, %s)' % (lp2.inner_text('#couponOnText'), bad))
    lp2.locator('.bk-card').nth(1).screenshot(path=f'{OUT}/slot-coupon-4pm-mobile.png')
    lp2.click('.bk-slot >> nth=0'); lp2.wait_for_timeout(150)
    check(sum_() == '₹738' and lp2.inner_text('#couponOnText') == '✓ LILHOP applied' and lp2.inner_text('#kidsDeal').startswith('LILHOP applied: ₹699 per child')
          and not lp2.evaluate("document.getElementById('couponOn').classList.contains('is-bad')"), 'slot coupon: at 2:00 PM: "✓ LILHOP applied", ₹738, no red')
    lp2.click('.bk-slot >> nth=2'); lp2.wait_for_timeout(150)
    check(sum_() == '₹738', 'slot coupon: at 5:30 PM too')
    lp2.evaluate("window.LH_DEMO_PAY = 'pay'"); lp2.fill('#childName0', 'Ira'); lp2.fill('#email', 'lilhop@example.com'); lp2.fill('#phone', '9845070000')
    lp2.click('#toPay'); lp2.wait_for_selector('#step-paid:not([hidden])', timeout=8000)
    lb = lp2.evaluate("JSON.parse(localStorage.getItem('lh_demo_db_v1')).bookings.filter(b => b.email === 'lilhop@example.com').pop()")
    check(lb['coupon'] == 'LILHOP' and lb['expectedTotal'] == 738 and lb['slotId'] == 'S3', 'slot coupon: paid ₹738 at 5:30 PM with LILHOP')
    ad2 = lc.new_page(); ad2.goto(BASE + '/admin.html'); ad2.fill('#passcode', 'demo'); ad2.click('#login button'); ad2.wait_for_selector('#dash:not([hidden])')
    ad2.click('#couponListHead'); ad2.wait_for_timeout(100)
    check('2:00 PM, 5:30 PM only' in ad2.inner_text('#couponRows'), 'admin: the codes list says "2:00 PM, 5:30 PM only"')
    check(not lerr, 'slot coupon: no script errors ' + str(lerr[:2]))
    lc.close()

    # ---------- slot discount: 2:00 PM and 5:30 PM at ₹699 per child ("Slot discount") ----------
    for vp in ({'width': 390, 'height': 844}, {'width': 1280, 'height': 900}):
        mob = vp['width'] < 500
        dc = rb.new_context(viewport=vp, device_scale_factor=2 if mob else 1, is_mobile=mob, has_touch=mob)
        dc.add_cookies([{'name': 'lh_slotdeals_test', 'value': '1', 'url': BASE}])
        dp = dc.new_page(); derr = []; dp.on('pageerror', lambda e: derr.append(str(e)))
        dp.goto(BASE + '/book.html?pay=razorpay'); dp.wait_for_selector('.bk-slot-deal')
        tags = [dp.inner_text('.bk-slot >> nth=%d' % i) for i in range(3)]
        check('₹699' in tags[0] and '₹699' not in tags[1] and '₹699' in tags[2], 'slot discount (%dpx): "₹699" under 2:00 PM and 5:30 PM, not 4:00 PM (%s)' % (vp['width'], tags))
        if mob: dp.locator('.bk-card').first.screenshot(path=f'{OUT}/slot-discount-mobile.png')
        dp.click('.bk-slot >> nth=0'); dp.wait_for_timeout(150)
        check(dp.evaluate("document.getElementById('sumPeek').textContent") == '₹738' and dp.inner_text('#kidsDeal') == 'Slot discount: ₹699 per child', 'slot discount (%dpx): 2:00 PM, 1 kid = ₹699 + ₹39 = ₹738, "Slot discount: ₹699 per child" (%s)' % (vp['width'], dp.inner_text('#kidsDeal')))
        if mob: dp.click('#sumToggle')
        check('Slot discount' in dp.inner_text('#chooseLines') and '−₹200' in dp.inner_text('#chooseLines'), 'slot discount (%dpx): the summary shows "Slot discount −₹200"' % vp['width'])
        dp.click('.bk-slot >> nth=1'); dp.wait_for_timeout(150)
        check(dp.evaluate("document.getElementById('sumPeek').textContent") == '₹938' and 'Slot discount' not in dp.inner_text('#chooseLines'), 'slot discount (%dpx): 4:00 PM stays ₹938' % vp['width'])
        dp.click('.bk-slot >> nth=2'); dp.click('#kidsPlus'); dp.wait_for_timeout(150)
        check(dp.evaluate("document.getElementById('sumPeek').textContent") == '₹1,437', 'slot discount (%dpx): 5:30 PM, 2 kids = 2 × ₹699 + ₹39 (beats LILHOP2)' % vp['width'])
        if not mob:
            # a ₹799 coupon isn't needed at a discounted slot
            ad = dc.new_page(); ad.goto(BASE + '/admin.html'); ad.fill('#passcode', 'demo'); ad.click('#login button'); ad.wait_for_selector('#dash:not([hidden])')
            ad.fill('#cNames', 'Tan'); ad.fill('#cSuffix', 'HOP'); ad.click('#cGo'); ad.wait_for_selector('#newCodes:not([hidden])')
            dp.click('#couponOpen'); dp.fill('#couponInput', 'tanhop'); dp.click('#couponApply'); dp.wait_for_selector('#couponOn:not([hidden])')
            check(dp.inner_text('#couponOnText') == 'TANHOP not needed: the slot discount is lower' and dp.evaluate("document.getElementById('sumPeek').textContent") == '₹1,437', 'slot discount: TANHOP at 5:30 PM: "not needed: the slot discount is lower" (%s)' % dp.inner_text('#couponOnText'))
            dp.click('.bk-slot >> nth=1'); dp.wait_for_timeout(150)
            check(dp.inner_text('#couponOnText') == '✓ TANHOP applied' and dp.evaluate("document.getElementById('sumPeek').textContent") == '₹1,637', 'slot discount: at 4:00 PM the coupon applies again (₹799 × 2 + ₹39)')
            dp.click('#couponRemove'); dp.click('.bk-slot >> nth=2'); dp.wait_for_timeout(100)
            dp.evaluate("window.LH_DEMO_PAY = 'pay'"); dp.fill('#childName0', 'Ira'); dp.fill('#childName1', 'Kabir'); dp.fill('#email', 'slotdeal@example.com'); dp.fill('#phone', '9845099999')
            dp.click('#toPay'); dp.wait_for_selector('#step-paid:not([hidden])', timeout=8000)
            sb = dp.evaluate("JSON.parse(localStorage.getItem('lh_demo_db_v1')).bookings.filter(b => b.email === 'slotdeal@example.com').pop()")
            check(sb['expectedTotal'] == 1437 and sb['slotId'] == 'S3' and dp.evaluate('window.LH_DEMO_LAST_CHECKOUT.amount') == 143700 and '₹1,437' in dp.inner_text('#step-paid'),
                  'slot discount: paid ₹1,437 at 5:30 PM (Razorpay asked for ₹1,437)')
        check(not derr, 'slot discount (%dpx): no script errors %s' % (vp['width'], derr[:2]))
        dc.close()
    # without the backend saying so (an older backend), no slot discount is shown
    nc = rb.new_context(viewport={'width': 390, 'height': 844}); np_ = nc.new_page()
    np_.goto(BASE + '/book.html'); np_.wait_for_selector('.bk-slot'); np_.click('.bk-slot >> nth=0'); np_.wait_for_timeout(150)
    check(np_.locator('.bk-slot-deal').count() == 0 and np_.inner_text('#sumPeek') == '₹938', 'slot discount: off when the backend doesn\'t offer it (₹938, no tags)')
    nc.close()
    # LILHOP (₹699 at 2:00 PM and 5:30 PM) adds nothing once those slots are ₹699 for everyone: a saved LILHOP is dropped,
    # and typing it says so in grey; at 4:00 PM there's no red box
    rc = rb.new_context(viewport={'width': 1280, 'height': 900}); rp = rc.new_page(); rerr = []; rp.on('pageerror', lambda e: rerr.append(str(e)))
    rp.goto(BASE + '/book.html'); rp.wait_for_selector('.bk-slot')
    rp.evaluate("window.LH_API.call('adminGenerateCoupons', { passcode: 'demo', code: 'LILHOP', childPrice: 699, usesAllowed: '', slots: ['S1', 'S3'] })")
    rp.click('#couponOpen'); rp.fill('#couponInput', 'LILHOP'); rp.click('#couponApply'); rp.wait_for_selector('#couponOn:not([hidden])')
    check(rp.inner_text('#couponOnText').startswith('LILHOP: ₹699 each'), 'slot discount off: LILHOP applies as before (%s)' % rp.inner_text('#couponOnText'))
    rc.add_cookies([{'name': 'lh_slotdeals_test', 'value': '1', 'url': BASE}])
    rp.reload(); rp.wait_for_selector('.bk-slot-deal'); rp.click('.bk-slot >> nth=1'); rp.wait_for_timeout(150)
    check(rp.locator('#couponOn').is_hidden() and rp.locator('#couponOpen').is_visible() and rp.locator('.bk-coupon-on.is-bad').count() == 0 and rp.inner_text('#sumPeek') == '₹938',
          'slot discount on: the saved LILHOP is dropped; 4:00 PM shows no red box, ₹938')
    rp.click('#couponOpen'); rp.fill('#couponInput', 'lilhop'); rp.click('#couponApply'); rp.wait_for_selector('#couponOn:not([hidden])')
    note = rp.inner_text('#couponOnText').replace('\xa0', ' ')
    check(note == 'LILHOP isn’t needed: 2:00 PM and 5:30 PM are already ₹699.' and 'is-idle' in rp.get_attribute('#couponOn', 'class') and 'is-bad' not in rp.get_attribute('#couponOn', 'class')
          and rp.inner_text('#couponRemove') == 'OK' and rp.inner_text('#sumPeek') == '₹938', 'slot discount on: typing LILHOP says, in grey, it isn\'t needed (%s)' % note)
    rp.click('.bk-slot >> nth=0'); rp.wait_for_timeout(150)
    check(rp.inner_text('#sumPeek') == '₹738' and rp.inner_text('#kidsDeal') == 'Slot discount: ₹699 per child', 'slot discount on: 2:00 PM is ₹738 with the slot discount')
    rp.click('#couponRemove'); rp.wait_for_timeout(100)
    check(rp.locator('#couponOn').is_hidden() and rp.locator('#couponOpen').is_visible(), 'slot discount on: OK clears the note, "Have a coupon code?" is back')
    check(not rerr, 'slot discount on: no script errors %s' % rerr[:2])
    rc.close()
    # a slot closed in config.js (4:00 PM: soldOut: true) shows Sold Out and can't be picked from the moment the page opens
    cc = rb.new_context(viewport={'width': 390, 'height': 844}); cc.add_cookies([{'name': 'lh_closed_test', 'value': '1', 'url': BASE}, {'name': 'lh_slotdeals_test', 'value': '1', 'url': BASE}])
    cp = cc.new_page(); cheld = []
    def closed_cfg(route):
        resp = route.fetch(); route.fulfill(response=resp, body=resp.text().replace("API_URL: ''", "API_URL: 'https://api.test/exec'"))
    cp.route('**/assets/js/config.js', closed_cfg)
    cp.route('https://api.test/**', lambda route: cheld.append(route))  # the backend hasn't answered yet
    cp.goto(BASE + '/book.html'); cp.wait_for_selector('.bk-slot')
    check(len(cheld) == 1 and cp.locator('.bk-slot.is-sold').count() == 1 and 'sold out' in cp.inner_text('.bk-slot >> nth=1').lower()
          and cp.evaluate("document.querySelectorAll('.bk-slot input')[1].disabled") and '₹699' in cp.inner_text('.bk-slot >> nth=0') and '₹699' in cp.inner_text('.bk-slot >> nth=2'),
          'closed slot: 4:00 PM shows Sold Out and is disabled as the page opens, before the backend answers; 2:00 and 5:30 show ₹699')
    cp.click('.bk-slot >> nth=1', force=True); cp.wait_for_timeout(150)
    check(cp.evaluate("!document.querySelectorAll('.bk-slot input')[1].checked") and 'Slot 2' not in cp.inner_text('#chooseLines'), 'closed slot: tapping 4:00 PM does nothing')
    cc.close()
    # the "₹699" tags are there as the page opens (config.js), before the backend answers; its answer decides after that
    import json as _json
    tc = rb.new_context(viewport={'width': 390, 'height': 844}); tc.add_cookies([{'name': 'lh_slotdeals_test', 'value': '1', 'url': BASE}])
    tp = tc.new_page(); theld = []
    def live_cfg(route):
        resp = route.fetch(); route.fulfill(response=resp, body=resp.text().replace("API_URL: ''", "API_URL: 'https://api.test/exec'"))
    tp.route('**/assets/js/config.js', live_cfg)
    tp.route('https://api.test/**', lambda route: theld.append(route))
    tp.goto(BASE + '/book.html'); tp.wait_for_selector('.bk-slot')
    tt = [tp.inner_text('.bk-slot >> nth=%d' % i) for i in range(3)]
    check(len(theld) == 1 and '₹699' in tt[0] and '₹699' not in tt[1] and '₹699' in tt[2], 'slot discount: "₹699" under 2:00 PM and 5:30 PM as the page opens, before the backend answers (%s)' % tt)
    theld.pop().fulfill(status=200, headers={'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json'}, body=_json.dumps({
        'ok': True, 'prices': None, 'slotDeals': {}, 'maxChildren': 10, 'holdMinutes': 20,
        'slots': [{'id': 'S1', 'label': 'Slot 1', 'time': '2:00 PM – 3:30 PM', 'soldOut': False},
                  {'id': 'S2', 'label': 'Slot 2', 'time': '4:00 PM – 5:30 PM', 'soldOut': False},
                  {'id': 'S3', 'label': 'Slot 3', 'time': '5:30 PM – 7:00 PM', 'soldOut': False}]}))
    tp.wait_for_function("document.querySelectorAll('.bk-slot-deal').length === 0", timeout=5000)
    check(tp.locator('.bk-slot-deal').count() == 0, 'slot discount: a backend that doesn\'t offer it takes the tags away')
    tc.close()

    # ---------- slots show straight away; the backend's answer (seconds later) fills in "Sold Out" ----------
    import json as _json
    sc = rb.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
    sp = sc.new_page(); held = []
    def live_config(route):
        resp = route.fetch()
        route.fulfill(response=resp, body=resp.text().replace("API_URL: ''", "API_URL: 'https://api.test/exec'"))
    sp.route('**/assets/js/config.js', live_config)
    sp.route('https://api.test/**', lambda route: held.append(route))  # the backend "takes its time"
    sp.goto(BASE + '/book.html'); sp.wait_for_selector('.bk-slot')
    check(sp.locator('.bk-slot').count() == 3 and 'Loading' not in sp.inner_text('#slotList') and len(held) == 1,
          'slots: the three slots show before the backend answers')
    check([sp.inner_text(f'.bk-slot >> nth={i}').strip() for i in range(3)] == ['2:00 PM', '4:00 PM', '5:30 PM'], 'slots: just the start times, 2:00 PM · 4:00 PM · 5:30 PM')
    held.pop().fulfill(status=200, headers={'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json'}, body=_json.dumps({
        'ok': True, 'prices': None, 'maxChildren': 10, 'holdMinutes': 20,
        'slots': [{'id': 'S1', 'label': 'Slot 1', 'time': '2:00 PM – 3:30 PM', 'soldOut': False},
                  {'id': 'S2', 'label': 'Slot 2', 'time': '4:00 PM – 5:30 PM', 'soldOut': True},
                  {'id': 'S3', 'label': 'Slot 3', 'time': '5:30 PM – 7:00 PM', 'soldOut': False}]}))
    sp.wait_for_selector('.bk-slot.is-sold', timeout=5000)
    check(sp.locator('.bk-slot.is-sold').count() == 1 and 'sold out' in sp.inner_text('.bk-slot >> nth=1').lower(), 'slots: the answer marks Slot 2 Sold Out')
    # next visit: the saved answer shows Sold Out at once; if the backend can't be reached, the slots stay (no error)
    sp.unroute('https://api.test/**'); sp.route('https://api.test/**', lambda route: route.abort())
    sp.reload(); sp.wait_for_selector('.bk-slot')
    check(sp.locator('.bk-slot.is-sold').count() == 1, 'slots: a return visit shows the saved Sold Out straight away')
    sp.wait_for_timeout(500)
    check(sp.locator('.bk-slot').count() == 3 and not sp.locator('#slotList .bk-error').count(), 'slots: backend unreachable, the slots stay and no error shows')
    rb.close()

    # ---------- analytics: GA4 funnel events + session recordings ----------
    ab = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
    an = ab.new_context(viewport={'width': 1280, 'height': 900})
    # Keep third-party scripts from loading (a proxy can bypass the resolver rules), so their queues stay readable.
    an.route(re.compile(r'^https?://(?!127\.0\.0\.1[:/])'), lambda route: route.abort())
    an.add_cookies([{'name': 'lh_analytics_test', 'value': '1', 'url': BASE}])
    a = an.new_page(); aerrors = []
    a.on('pageerror', lambda e: aerrors.append(str(e)))
    events = lambda: a.evaluate("() => (window.dataLayer || []).map(x => Array.from(x)).filter(x => x[0] === 'event')")
    a.goto(BASE + '/index.html', wait_until='domcontentloaded'); a.wait_for_timeout(1500)
    cfgd = a.evaluate("() => (window.dataLayer || []).map(x => Array.from(x)).filter(x => x[0] === 'config').map(x => x[1])")
    check(cfgd == ['G-TEST123'], 'analytics: GA4 starts with the measurement ID from config.js (%s)' % cfgd)
    check(a.locator('script[src*="googletagmanager.com/gtag/js?id=G-TEST123"]').count() == 1 and a.locator('script[src*="clarity.ms/tag/clartest1"]').count() == 1, 'analytics: GA4 and Clarity scripts are added')
    fq = lambda: a.evaluate("() => (window.fbq && window.fbq.queue || []).map(x => Array.from(x))")
    check(a.locator('script[src*="connect.facebook.net/en_US/fbevents.js"]').count() == 1 and fq()[:3] == [['set', 'autoConfig', False, '123456789012345'], ['init', '123456789012345'], ['track', 'PageView']],
          'analytics: the Meta Pixel starts with the ID from config.js, automatic configuration off, and a PageView (%s)' % fq()[:3])
    a.evaluate("document.getElementById('tickets').scrollIntoView()")  # smooth scrolling: wait until it gets there
    try: a.wait_for_function("() => dataLayer.some(x => x[1] === 'section_view')", timeout=8000)
    except Exception: pass
    secs = [e[2]['section'] for e in events() if e[1] == 'section_view']
    check('tickets' in secs, 'analytics: the homepage records how far down visitors get (%s)' % secs)
    a.evaluate("window.addEventListener('click', e => e.preventDefault(), true)")  # stay on the page to read the click event
    a.click('a[data-cta="tickets"]')
    check([e[2]['cta_location'] for e in events() if e[1] == 'book_click'] == ['tickets'], 'analytics: "Book tickets" clicks say which button was used')
    check(['trackCustom', 'BookTicketsClick', {'cta_location': 'tickets'}] in fq(), 'analytics: "Book tickets" clicks reach the Meta Pixel too')
    a.close()

    a = an.new_page(); a.on('pageerror', lambda e: aerrors.append(str(e)))
    a.goto(BASE + '/book.html'); a.wait_for_selector('.bk-slot')
    a.click('#kidsPlus')  # 2 kids: LILHOP2
    a.click('.bk-slot >> nth=0'); a.fill('#email', 'meera@example.com'); a.fill('#phone', '98450 12345'); name_kids(a); a.click('#toPay'); a.wait_for_selector('#payPanel:not([hidden])')
    a.click('#copyUpi'); name_kids(a); a.click('#paid'); a.wait_for_selector('#step-details:not([hidden])')
    a.click('#submitDetails')
    a.fill('#parentName', 'Meera Iyer'); a.fill('#child0', 'Aarav'); a.fill('#child1', 'Diya')
    a.set_input_files('#shot', files=[{'name': 'pay.png', 'mimeType': 'image/png', 'buffer': cv2.imencode('.png', np.full((40, 40, 3), 200, np.uint8))[1].tobytes()}])
    a.wait_for_selector('#shotCheck[data-state=unreadable]', timeout=90000)
    a.click('#submitDetails'); a.wait_for_selector('#step-done:not([hidden])')
    ev = events(); names = [e[1] for e in ev]
    funnel = ['view_item', 'kids_change', 'slot_select', 'add_to_cart', 'begin_checkout', 'copy_upi_id', 'add_payment_info', 'booking_error', 'screenshot_upload', 'screenshot_check', 'purchase']
    it = iter(names)
    check(all(n in it for n in funnel), 'analytics: booking steps are sent in order (%s)' % names)
    buy = [e[2] for e in ev if e[1] == 'purchase']
    buy = buy[0] if buy else {}
    check(buy.get('value') == 1637 and buy.get('currency') == 'INR' and buy.get('coupon') == 'LILHOP2' and str(buy.get('transaction_id', '')).startswith('LH-'), 'analytics: purchase carries the booking ID, ₹1,637 and the LILHOP2 code (%s)' % {k: buy.get(k) for k in ('value', 'coupon', 'transaction_id')})
    check(sum(i['price'] * i['quantity'] for i in buy.get('items', [])) == 1637, 'analytics: purchase items add up to the total')
    check([e[2] for e in ev if e[1] == 'booking_error'][:1] == [{'step': 'details', 'reason': 'parentName'}], 'analytics: a form problem is recorded with the field that stopped them')
    mq = fq(); mnames = [x[1] for x in mq if x[0] == 'track']
    it = iter(mnames)
    check(all(n in it for n in ['PageView', 'ViewContent', 'AddToCart', 'InitiateCheckout', 'AddPaymentInfo', 'Purchase']), 'analytics: the Meta Pixel gets the booking steps in order (%s)' % mnames)
    mbuy = ([x for x in mq if x[0] == 'track' and x[1] == 'Purchase'] or [['track', 'Purchase', {}, {}]])[0] + [{}, {}]
    check(mbuy[2].get('value') == 1637 and mbuy[2].get('currency') == 'INR' and mbuy[2].get('num_items') == 2 and str(mbuy[3].get('eventID', '')).startswith('LH-'),
          'analytics: Meta Purchase carries ₹1,637 in INR, 2 tickets and the booking ID as event ID (%s)' % mbuy[2:4])
    dump = json.dumps(a.evaluate("() => (window.dataLayer || []).map(x => Array.from(x))"), ensure_ascii=False, default=str) + json.dumps(a.evaluate('() => window.clarity.q.map(x => Array.from(x))'), default=str) + json.dumps(mq, ensure_ascii=False, default=str)
    check(not any(x in dump for x in ['Meera', 'meera@', '98450', 'Aarav', 'Diya']), 'analytics: no names, email or phone are sent')
    check(not any('meera' in json.dumps(e, default=str) for e in ev if e[1] == 'begin_checkout'), 'analytics: the hold event carries no contact details')
    cq = a.evaluate('() => window.clarity.q.map(x => Array.from(x))')
    check(['event', 'purchase'] in cq and ['set', 'booking_step', 'done'] in cq, 'analytics: recordings are marked with the same events and the step reached')
    masked = a.evaluate('''() => ['#detailsForm .bk-fields', '#shotPreview', '.bk-done-grid'].map(s => [...document.querySelectorAll(s)].every(el =>
        el.getAttribute('data-clarity-mask') === 'true' && el.hasAttribute('data-hj-suppress') && el.hasAttribute('data-cs-mask')) && document.querySelectorAll(s).length > 0)''')
    check(all(masked), 'analytics: details, screenshot and ticket details are masked in recordings %s' % masked)

    a.goto(BASE + '/admin.html'); a.goto(BASE + '/book.html'); a.wait_for_timeout(800)
    check(a.evaluate('typeof window.gtag') == 'undefined' and a.evaluate('typeof window.fbq') == 'undefined' and a.locator('script[src*="clarity.ms"], script[src*="connect.facebook.net"]').count() == 0, 'analytics: once the admin page is opened, that browser is left out')
    a.goto(BASE + '/book.html?notrack=0'); a.wait_for_timeout(800)
    check(a.evaluate('typeof window.gtag') == 'function' and a.evaluate('typeof window.fbq') == 'function', 'analytics: ?notrack=0 counts that browser again')
    check(not aerrors, 'analytics: no script errors ' + str(aerrors[:2]))
    an.close()

    # ticket for a booking that was already verified when the details arrived: shown as confirmed
    v = ab.new_page(); v.goto(BASE + '/book.html'); v.wait_for_selector('.bk-slot')
    v.evaluate("() => { const c = window.LH_API.call; window.LH_API.call = (a, p) => c(a, p).then((r) => (a === 'submitBooking' && r.ok ? Object.assign(r, { status: 'Verified' }) : r)); }")
    v.click('.bk-slot >> nth=2'); name_kids(v); v.click('#toPay')
    check(v.inner_text('#chooseError') == 'Add a valid email address.' and v.locator('#payPanel').is_hidden(), 'book: email is required before paying')
    v.fill('#email', 'divya@example.com'); name_kids(v); v.click('#toPay')
    check(v.inner_text('#chooseError') == 'Add a 10-digit mobile number.' and v.locator('#payPanel').is_hidden(), 'book: phone number is required before paying')
    v.fill('#phone', '95913 00331'); name_kids(v); v.click('#toPay'); v.wait_for_selector('#payPanel:not([hidden])')
    v.fill('#email', ''); name_kids(v); v.click('#paid')
    check(v.inner_text('#chooseError') == 'Add a valid email address.' and v.locator('#step-details').is_hidden(), 'book: clearing the email after the QR blocks "Payment done"')
    v.fill('#email', 'divya@example.com'); name_kids(v); v.click('#paid')
    v.fill('#parentName', 'Divya C'); v.fill('#child0', 'Tanvi')
    v.set_input_files('#shot', files=[{'name': 'pay.png', 'mimeType': 'image/png', 'buffer': cv2.imencode('.png', np.full((40, 40, 3), 200, np.uint8))[1].tobytes()}])
    v.wait_for_selector('#shotCheck[data-state=unreadable]', timeout=90000)
    v.click('#submitDetails'); v.wait_for_selector('#step-done:not([hidden])')
    check(v.inner_text('#doneStatus') == 'Confirmed' and 'is-ok' in v.get_attribute('#doneStatus', 'class') and 'entry QR is on its way' in v.inner_text('#doneSub') and v.inner_text('#doneHelpText').startswith('Confirmed.'),
          'book: a booking already verified when the details arrive shows "Confirmed" on the ticket')
    v.close()

    # with no IDs in config.js nothing loads
    q = ab.new_page(); q.goto(BASE + '/book.html'); q.wait_for_selector('.bk-slot')
    check(q.evaluate('typeof window.gtag') == 'undefined' and q.evaluate('typeof window.fbq') == 'undefined' and q.locator('script[src*="clarity.ms"], script[src*="hotjar"], script[src*="contentsquare"], script[src*="connect.facebook.net"]').count() == 0, 'analytics: nothing loads while the IDs are empty')
    q.close(); ab.close()

httpd.shutdown()
print('\n%d failure(s)' % len(failures))
sys.exit(1 if failures else 0)
