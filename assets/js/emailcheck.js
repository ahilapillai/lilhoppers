/* Email typo check for the booking page: "Did you mean renuka@yahoo.com?" (in the spirit of Mailcheck).
 *
 *   LH_EMAIL_CHECK.suggest('renuka@gmial.com')    → { options: ['renuka@gmail.com'], sure: false }
 *   LH_EMAIL_CHECK.suggest('renuka@gmail.vom')    → { options: ['renuka@gmail.com'], sure: true }
 *   LH_EMAIL_CHECK.suggest('renuka@yahoo.co.com') → { options: ['renuka@yahoo.com', 'renuka@yahoo.co.in'], sure: true }
 *   LH_EMAIL_CHECK.suggest('renuka@school.edu.in') → null (looks fine)
 *
 * sure: the address can't work as typed (gmail.vom, .con, a comma for a dot), so it has to be changed.
 * Otherwise it's very likely a typo, and the parent can keep it ("No, mine is right").
 * It only looks at the part after @: the name before @ can't be checked.
 */
(function (root) {
  // Email providers parents use, and the endings each really has.
  var PROVIDERS = {
    gmail: ['com'], googlemail: ['com'],
    yahoo: ['com', 'co.in', 'in', 'co.uk'], ymail: ['com'], rocketmail: ['com'],
    hotmail: ['com', 'co.in', 'in', 'co.uk'], outlook: ['com', 'in'],
    icloud: ['com'], rediffmail: ['com']
  };
  // Only one ending exists for these, so any other ending is a typo.
  var ONLY_COM = { gmail: 1, googlemail: 1, ymail: 1, rocketmail: 1, icloud: 1, rediffmail: 1 };
  // Real mail domains that look like a provider's name: left alone.
  var REAL = { email: 1, mail: 1, gmx: 1, zoho: 1, proton: 1, protonmail: 1, yandex: 1, aol: 1, msn: 1, live: 1, me: 1, mac: 1,
    inbox: 1, fastmail: 1, hey: 1, cloud: 1, tutanota: 1, sify: 1, vsnl: 1, bsnl: 1 };
  // Endings that are real (so a company or school address is left alone).
  var TLDS = ('com net org in co.in co io me edu ac.in gov.in org.in net.in edu.in res.in nic.in firm.in gen.in ind.in info biz ' +
    'ai app dev uk co.uk ac.uk org.uk us ca au com.au ae sg com.sg de fr it es nl be eu jp xyz online tech store live email ' +
    'cloud global world life family school academy club today site space co.za ch se no dk ie nz co.nz hk my com.my ph lk pk ' +
    'bd np qa sa kw bh mu').split(' ');
  // Endings that are always a typo, and what was meant. cm and om are real (Cameroon, Oman) but here they're nearly always .com.
  var TLD_TYPOS = { con: 'com', cpm: 'com', vom: 'com', xom: 'com', cim: 'com', clm: 'com', cmo: 'com', ocm: 'com', comm: 'com',
    coom: 'com', cmm: 'com', c0m: 'com', 'co.com': 'com', 'com.com': 'com', cm: 'com', om: 'com',
    'co.ni': 'co.in', 'co.im': 'co.in', 'co.inn': 'co.in', 'co.n': 'co.in', 'co.i': 'co.in' };
  var MAYBE_TLD = { cm: 1, om: 1 };

  /** Edit distance where swapping two neighbouring letters counts as one (gmial → gmail = 1). */
  function distance(a, b) {
    var d = [], i, j;
    for (i = 0; i <= a.length; i++) { d[i] = [i]; }
    for (j = 0; j <= b.length; j++) d[0][j] = j;
    for (i = 1; i <= a.length; i++) {
      for (j = 1; j <= b.length; j++) {
        var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        if (i > 1 && j > 1 && a.charAt(i - 1) === b.charAt(j - 2) && a.charAt(i - 2) === b.charAt(j - 1)) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
    return d[a.length][b.length];
  }

  /** The provider a misspelled name was meant to be (gmial → gmail), or ''. */
  function closeProvider(name) {
    if (name.length < 4 || REAL[name]) return '';
    var best = '', bestD = 99;
    Object.keys(PROVIDERS).forEach(function (p) {
      var d = distance(name, p), allowed = p.length >= 7 ? 2 : 1;
      if (d <= allowed && d < bestD) { best = p; bestD = d; }
    });
    return best;
  }

  /** The closest endings among `list` (all of them when tied). */
  function closest(tld, list) {
    var bestD = 99, out = [];
    list.forEach(function (t) {
      var d = distance(tld, t);
      if (d < bestD) { bestD = d; out = [t]; } else if (d === bestD) out.push(t);
    });
    return out.slice(0, 2);
  }

  function suggest(email) {
    var m = /^([^\s@]+)@([^\s@]+)$/.exec(String(email || '').trim());
    if (!m) return null;
    var local = m[1], typed = m[2].toLowerCase();
    // A comma or doubled dot for a dot, or a dot at the end: gmail,com → gmail.com
    var domain = typed.replace(/,/g, '.').replace(/\.{2,}/g, '.').replace(/^\.+|\.+$/g, '');
    var fixedDots = domain !== typed;
    var dot = domain.indexOf('.');
    var out = function (domains, sure) {
      domains = domains.filter(function (d) { return d !== typed; });
      return domains.length ? { options: domains.map(function (d) { return local + '@' + d; }), sure: !!sure } : null;
    };
    // No ending at all: a@gmail → a@gmail.com
    if (dot < 0) {
      var p0 = PROVIDERS[domain] ? domain : closeProvider(domain);
      return p0 ? out([p0 + '.' + PROVIDERS[p0][0]], true) : null;
    }
    var name = domain.slice(0, dot), tld = domain.slice(dot + 1);
    // A provider's name, spelled right or nearly right
    var p = PROVIDERS[name] ? name : closeProvider(name);
    if (p) {
      var ends = PROVIDERS[p];
      var good = ends.indexOf(tld) >= 0 ? [tld]
        : tld === 'co.com' ? ends.filter(function (t) { return t === 'com' || t === 'co.in'; }) // yahoo.co.com: .com or .co.in?
        : TLD_TYPOS[tld] && ends.indexOf(TLD_TYPOS[tld]) >= 0 ? [TLD_TYPOS[tld]] : closest(tld, ends);
      if (p === name && ends.indexOf(tld) >= 0) return fixedDots ? out([domain], true) : null;
      // gmail.vom, yahoo.co.com, gmail.co.in can't work; yahoo.fr might be real (rare here), hotmial.com is very likely a typo
      var sure = fixedDots || (p === name && (ONLY_COM[p] || TLDS.indexOf(tld) < 0 || TLD_TYPOS[tld]));
      return out(good.map(function (t) { return p + '.' + t; }), sure);
    }
    // Any other address (school, office): only the ending is checked (company.con → company.com)
    var labels = domain.split('.');
    var last2 = labels.slice(-2).join('.'), last = labels[labels.length - 1];
    if (labels.length > 2 && TLD_TYPOS[last2]) return out([labels.slice(0, -2).join('.') + '.' + TLD_TYPOS[last2]], true);
    if (labels.length > 1 && TLD_TYPOS[last]) return out([labels.slice(0, -1).join('.') + '.' + TLD_TYPOS[last]], !MAYBE_TLD[last]);
    return fixedDots ? out([domain], true) : null;
  }

  root.LH_EMAIL_CHECK = { suggest: suggest, distance: distance };
})(typeof window !== 'undefined' ? window : this);
