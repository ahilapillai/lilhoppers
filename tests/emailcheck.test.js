// Email typo check (assets/js/emailcheck.js): run with node --test tests/emailcheck.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'emailcheck.js'), 'utf8'), ctx);
const suggest = (e) => { const r = ctx.window.LH_EMAIL_CHECK.suggest(e); return r ? { options: [...r.options], sure: r.sure } : null; };
const sure = (...options) => ({ options, sure: true });
const maybe = (...options) => ({ options, sure: false });

test('good addresses are left alone', () => {
  ['renuka@gmail.com', 'Renuka.S@Gmail.com', 'a@yahoo.co.in', 'a@yahoo.in', 'a@yahoo.com', 'a@ymail.com', 'a@hotmail.co.in', 'a@outlook.in',
    'a@outlook.com', 'a@icloud.com', 'a@rediffmail.com', 'a@rediff.com', 'a@company.co.in', 'a@iitb.ac.in', 'a@students.iitb.ac.in',
    'a@mail.com', 'a@email.com', 'a@gmx.com', 'a@live.com', 'a@me.com', 'a@zoho.in', 'a@protonmail.com', 'a@proton.me', 'a@hcl.com',
    'a@infosys.com', 'a@tcs.com', 'a@wipro.com', 'a@example.com', 'fan@example.com', 'a@school.edu.in', 'a@startup.io', 'a@brand.co']
    .forEach((e) => assert.equal(suggest(e), null, e));
});

test('misspelled providers: very likely a typo (the parent can keep it)', () => {
  assert.deepEqual(suggest('a@gmial.com'), maybe('a@gmail.com'));
  assert.deepEqual(suggest('a@gamil.com'), maybe('a@gmail.com'));
  assert.deepEqual(suggest('a@gmai.com'), maybe('a@gmail.com'));
  assert.deepEqual(suggest('a@gmal.com'), maybe('a@gmail.com'));
  assert.deepEqual(suggest('a@gmaill.com'), maybe('a@gmail.com'));
  assert.deepEqual(suggest('a@yaho.com'), maybe('a@yahoo.com'));
  assert.deepEqual(suggest('a@yahooo.co.in'), maybe('a@yahoo.co.in'));
  assert.deepEqual(suggest('a@hotmial.com'), maybe('a@hotmail.com'));
  assert.deepEqual(suggest('a@hotmal.com'), maybe('a@hotmail.com'));
  assert.deepEqual(suggest('a@outlok.com'), maybe('a@outlook.com'));
  assert.deepEqual(suggest('a@iclod.com'), maybe('a@icloud.com'));
  assert.deepEqual(suggest('a@redifmail.com'), maybe('a@rediffmail.com'));
});

test("endings that can't work have to be changed", () => {
  assert.deepEqual(suggest('fuy@gmail.vom'), sure('fuy@gmail.com'));
  assert.deepEqual(suggest('a@gmail.con'), sure('a@gmail.com'));
  assert.deepEqual(suggest('a@gmail.co'), sure('a@gmail.com'));
  assert.deepEqual(suggest('a@gmail.co.in'), sure('a@gmail.com'));
  assert.deepEqual(suggest('a@gmail.in'), sure('a@gmail.com'));
  assert.deepEqual(suggest('a@gmail'), sure('a@gmail.com'));
  assert.deepEqual(suggest('a@gmail,com'), sure('a@gmail.com'));
  assert.deepEqual(suggest('a@gmail..com'), sure('a@gmail.com'));
  assert.deepEqual(suggest('a@gmail.com.'), sure('a@gmail.com'));
  assert.deepEqual(suggest('Renuka@GMAIL.CON'), sure('Renuka@gmail.com'));
  assert.deepEqual(suggest('renukasheshadri@yahoo.co.com'), sure('renukasheshadri@yahoo.com', 'renukasheshadri@yahoo.co.in'));
  assert.deepEqual(suggest('a@yahoo.con'), sure('a@yahoo.com'));
  assert.deepEqual(suggest('a@hotmail.co.ni'), sure('a@hotmail.co.in'));
  assert.deepEqual(suggest('a@company.con'), sure('a@company.com'));
  assert.deepEqual(suggest('a@company.co.com'), sure('a@company.com'));
  assert.deepEqual(suggest('a@abc.co.ni'), sure('a@abc.co.in'));
  assert.deepEqual(suggest('a@abc,co.in'), sure('a@abc.co.in'));
});

test('real but unlikely endings: a gentle "did you mean"', () => {
  assert.deepEqual(suggest('a@company.cm'), maybe('a@company.com'));
  assert.deepEqual(suggest('a@company.om'), maybe('a@company.com'));
  assert.equal(suggest('a@yahoo.fr').sure, false);
});

test('not an email yet: nothing to suggest', () => {
  ['', 'abc', 'a@', '@gmail.com', 'a b@gmail.com', null, undefined].forEach((e) => assert.equal(suggest(e), null, String(e)));
});
