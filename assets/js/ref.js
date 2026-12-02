/* Partner links. lilhoppers.co/bhuvya (bhuvya/index.html, <html data-partner="bhuvya">) is the booking page with that
   partner's price per child and their name on the booking (the Referral column). Only that page: the main site is
   always the normal price, even for someone who opened the partner's link before. Partners are listed in config.js. */
(function () {
  try { localStorage.removeItem('lh_ref'); } catch (e) { /* an earlier version remembered the partner across the site */ }
  var cfg = window.LH_CONFIG || {};
  var slug = (document.documentElement.getAttribute('data-partner') || '').toLowerCase();
  var p = (cfg.PARTNERS || {})[slug];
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
