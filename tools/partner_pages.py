#!/usr/bin/env python3
"""Partner links: lilhoppers.co/<slug> opens the booking page straight away, with the partner's price per child and
their name on every booking (the Referral column). One page per partner listed in PARTNERS in assets/js/config.js
(the price is also enforced by PARTNERS in apps-script/Code.gs).

Each <slug>/index.html is a copy of book.html, made by this script. Don't edit the copies: change book.html, then run

    python3 tools/partner_pages.py            # writes the copies
    python3 tools/partner_pages.py --check    # exits 1 if a copy is out of date (the browser tests run this)
"""
import hashlib, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = 'https://lilhoppers.co'


def partners():
    cfg = open(os.path.join(ROOT, 'assets/js/config.js'), encoding='utf-8').read()
    cfg = re.sub(r'^\s*//.*$', '', cfg, flags=re.M)  # skip commented-out examples
    block = re.search(r'PARTNERS:\s*\{((?:[^{}]|\{[^{}]*\})*)\}', cfg).group(1)
    return [dict(slug=m[0], name=m[1], code=m[2], price=int(m[3])) for m in
            re.findall(r"(\w+):\s*\{\s*name:\s*'([^']+)',\s*code:\s*'([^']+)',\s*childPrice:\s*(\d+)\s*\}", block)]


def swap(html, old, new, count=1):
    found = html.count(old)
    if found != count:
        sys.exit('partner_pages: expected %d of %r in book.html, found %d. Update tools/partner_pages.py.' % (count, old[:70], found))
    return html.replace(old, new)


def tag(html, pattern, new):
    out, n = re.subn(pattern, new, html, count=1)
    if n != 1:
        sys.exit('partner_pages: no match for %r in book.html. Update tools/partner_pages.py.' % pattern)
    return out


def page(p):
    h = open(os.path.join(ROOT, 'book.html'), encoding='utf-8').read()
    name, price, slug = p['name'], p['price'], p['slug']
    og = 'og-card-%s.jpg' % slug if os.path.exists(os.path.join(ROOT, 'assets/img/og-card-%s.jpg' % slug)) else 'og-card.jpg'
    title = "Book tickets · ₹%d with %s · Christmas Carnival for Kids | Lil' Hoppers" % (price, name)
    desc = "%s's special price for Lil' Hoppers' Christmas Carnival for kids, Sat 12 Dec at Vata Vriksha, Indiranagar: ₹%d per child, one parent included." % (name, price)

    h = swap(h, '<!doctype html>\n<html lang="en-IN">',
             '<!doctype html>\n<!-- %s\'s link (lilhoppers.co/%s): made from book.html by tools/partner_pages.py. Don\'t edit this copy. -->\n'
             '<html lang="en-IN" data-partner="%s">' % (name, slug, slug))
    # Same files as the booking page, one folder up.
    h = re.sub(r'(?<=["\s,])assets/', '../assets/', h)
    h = tag(h, r'<title>[^<]*</title>', '<title>%s</title>' % title)
    h = tag(h, r'<meta name="description" content="[^"]*">', '<meta name="description" content="%s">\n<meta name="robots" content="noindex">' % desc)
    h = tag(h, r'<link rel="canonical" href="[^"]*">\n', '')
    h = tag(h, r'<meta property="og:url" content="[^"]*">', '<meta property="og:url" content="%s/%s/">' % (SITE, slug))
    h = tag(h, r'<meta property="og:title" content="[^"]*">', '<meta property="og:title" content="Lil\' Hoppers Christmas Carnival for Kids · ₹%d with %s">' % (price, name))
    h = tag(h, r'<meta property="og:description" content="[^"]*">', '<meta property="og:description" content="Sat 12 Dec · Vata Vriksha, Indiranagar · Santa, face painting, cookie decorating, crafts and more. %s\'s special price: ₹%d per child, one parent included.">' % (name, price))
    # ?v= changes whenever the picture does, so WhatsApp and Instagram fetch the new one.
    ver = hashlib.sha1(open(os.path.join(ROOT, 'assets/img', og), 'rb').read()).hexdigest()[:8]
    h = tag(h, r'<meta property="og:image" content="[^"]*">', '<meta property="og:image" content="%s/assets/img/%s?v=%s">\n<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">' % (SITE, og, ver))
    # No homepage on this link: the logo stays, "‹ Home" and "Back to the carnival" go.
    h = tag(h, r'<a href="index.html" aria-label="Lil\' Hoppers home">(<img [^>]*>)</a>\n<a href="index.html" class="bk-back">.*?</a>', r'\1')
    h = swap(h, '<a class="bk-btn" href="index.html">Back to the carnival</a>', '', count=2)
    if 'index.html' in h:
        sys.exit('partner_pages: book.html has another link to the homepage. Update tools/partner_pages.py.')
    return h


def main():
    check = '--check' in sys.argv
    stale = []
    for p in partners():
        path = os.path.join(ROOT, p['slug'], 'index.html')
        new = page(p)
        old = open(path, encoding='utf-8').read() if os.path.exists(path) else None
        if old == new:
            continue
        if check:
            stale.append(p['slug'])
        else:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            open(path, 'w', encoding='utf-8').write(new)
            print('wrote', os.path.relpath(path, ROOT))
    if stale:
        sys.exit('partner_pages: out of date: %s. Run python3 tools/partner_pages.py' % ', '.join(stale))


if __name__ == '__main__':
    main()
