/* Partner links. lilhoppers.co/bhuvya is the booking page with that partner's price per child, and their name on
   the booking (the Referral column); /?ref=bhuvya does the same on the main site. The partner is remembered on this device for 30 days, so a visitor who comes back
   later still gets the price and still counts for them. /?ref=none forgets it. Partners are listed in config.js. */
(function () {
  var cfg = window.LH_CONFIG || {};
  var PARTNERS = cfg.PARTNERS || {};
  var KEY = 'lh_ref', DAYS = 30;
  // A partner's own page (lilhoppers.co/bhuvya, <html data-partner="bhuvya">) is always theirs; elsewhere ?ref= decides.
  var q = (document.documentElement.getAttribute('data-partner') ||
    (location.search.match(/[?&]ref=([a-z0-9]+)/i) || [])[1] || '').toLowerCase();
  var slug = null;
  try {
    if (q === 'none') localStorage.removeItem(KEY);
    else if (PARTNERS[q]) { slug = q; localStorage.setItem(KEY, JSON.stringify({ slug: q, at: Date.now() })); }
    if (!slug && q !== 'none') {
      var saved = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (saved && PARTNERS[saved.slug] && Date.now() - saved.at < DAYS * 86400000) slug = saved.slug;
    }
  } catch (e) {
    if (PARTNERS[q]) slug = q; // no storage: the link itself still works
  }
  var p = slug ? PARTNERS[slug] : null;
  window.LH_REF = p ? {
    slug: slug, name: p.name, code: p.code, childPrice: p.childPrice,
    // Prices with the partner's price first among the deals (the lowest price that applies wins; theirs wins a tie).
    prices: function (base) {
      var x = JSON.parse(JSON.stringify(base));
      x.GROUP_DEALS = [{ code: p.code, minChildren: 1, childPrice: p.childPrice }].concat(x.GROUP_DEALS || []);
      return x;
    }
  } : null;
})();
