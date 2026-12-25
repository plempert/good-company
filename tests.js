// Open tests.html through the local server to run these. They never touch saved data.
import * as c from './js/core.js';

const results = [];
const test = (name, fn) => {
  try { fn(); results.push(`ok    ${name}`); } catch (e) { results.push(`FAIL  ${name}: ${e.message}`); }
};
const eq = (actual, expected) => {
  const [a, b] = [actual, expected].map((v) => JSON.stringify(v));
  if (a !== b) throw new Error(`expected ${b}, got ${a}`);
};
const person = (extra) => c.makePerson({ name: 'Ada', phone: '+1 555 010 0100', ...extra });

test('month arithmetic clamps to month end', () => {
  eq(c.addMonths('2027-01-31', 1), '2027-02-28');
  eq(c.addMonths('2026-12-31', 2), '2027-02-28');
  eq(c.addMonths('2028-02-29', 12), '2029-02-28');
});
test('day arithmetic survives daylight saving', () => {
  eq(c.addDays('2027-03-13', 2), '2027-03-15');
  eq(c.daysBetween('2027-03-01', '2027-04-01'), 31);
});
test('invalid dates are rejected', () => {
  eq([c.isDate('2027-02-30'), c.isDate('1/2/2027'), c.isDate('2027-02-28')], [false, false, true]);
});
test('every interval', () => {
  const at = (frequency, extra) => c.addInterval('2027-01-10', { frequency, ...extra });
  eq(at('weekly'), '2027-01-17'); eq(at('biweekly'), '2027-01-24'); eq(at('monthly'), '2027-02-10');
  eq(at('bimonthly'), '2027-03-10'); eq(at('semiannual'), '2027-07-10'); eq(at('annual'), '2028-01-10');
  eq(at('custom', { customEvery: 3, customUnit: 'weeks' }), '2027-01-31'); eq(at('paused'), null);
});
test('new people default to two months and are due now', () => {
  const p = person();
  eq([p.frequency, p.nextInvite, c.isDue(p)], ['bimonthly', c.today(), true]);
});
test('postponing hides someone without moving their next date', () => {
  const p = c.postpone(person({ nextInvite: '2027-01-01' }), '2027-01-05');
  eq([p.nextInvite, c.isDue(p, '2027-01-07'), c.isDue(p, '2027-01-08')], ['2027-01-01', false, true]);
});
test('inviting restarts the interval and clears a postponement', () => {
  const p = c.markInvited(c.postpone(person(), '2027-01-05'), '2027-01-06');
  eq([p.lastInvite, p.nextInvite, p.postponedUntil], ['2027-01-06', '2027-03-06', null]);
});
test('paused people never appear', () => eq(c.dueDeck([person({ frequency: 'paused' })]).length, 0));
test('the deck shows the longest overdue first', () => {
  const deck = c.dueDeck([person({ nextInvite: '2026-02-01' }), person({ name: 'Bo', nextInvite: '2026-01-01' })], '2026-03-01');
  eq(deck.map((p) => p.name), ['Bo', 'Ada']);
});
test('Instagram names and links', () => {
  for (const s of ['@Ada.L', 'ada.l', 'https://www.instagram.com/ada.l/?igsh=x', 'instagram.com/ada.l', 'https://instagram.com/stories/ada.l/12']) eq(c.cleanInstagram(s), 'ada.l');
  for (const s of ['https://instagram.com/p/abc', 'https://evil.com/ada', 'a b', '']) eq(c.cleanInstagram(s), '');
});
test('contact links', () => {
  const link = (method, extra) => c.contactLink(person({ method, ...extra }));
  eq(link('sms'), 'sms:+15550100100');
  eq(link('whatsapp'), 'https://wa.me/15550100100');
  eq(link('whatsapp', { phone: '555 0100' }), '');
  eq(link('signal'), 'https://signal.me/#p/+15550100100');
  eq(link('instagram', { instagram: '@ada' }), 'https://ig.me/m/ada');
  eq(link('telegram', { telegram: 'https://t.me/ada_l' }), 'https://t.me/ada_l');
  eq(link('email', { email: 'ada@example.com' }), 'mailto:ada@example.com');
  eq(link('email', { email: 'javascript:alert(1)' }), '');
});
test('CSV round trip', () => {
  const people = [
    person({ bio: 'Says "hi",\nthen leaves', activities: 'tea, chess', lastInvite: '2026-11-30', postponedUntil: '2027-02-02' }),
    person({ name: 'Zoë', frequency: 'custom', customEvery: 5, customUnit: 'days', instagram: 'zoe' }),
  ];
  const back = c.fromCSV(c.toCSV(people));
  eq(back.people, people); eq([back.unnamed, back.badDates], [0, 0]);
});
test('CSV photos', () => {
  const photo = `data:image/jpeg;base64,${btoa(`\xFF\xD8\xFF\xE0${'photo'.repeat(40000)}\xFF\xD9`)}`;
  const people = [person({ photo }), person({ name: 'Zoë' })];
  const csv = c.toCSV(people);
  const back = c.fromCSV(csv);
  eq(back.people.map((p) => p.photo === photo), [true, false]); eq(back.badPhotos, 0);
  const cut = c.fromCSV(csv.replace(photo, photo.slice(0, 32767)));
  eq([cut.people.length, cut.people[0].photo, cut.badPhotos], [2, '', 1]);
  eq(c.fromCSV('name,photo\nAda,https://example.com/a.jpg').badPhotos, 1);
});
test('CSV from elsewhere', () => {
  const r = c.fromCSV('First Name;Last Name;Phone;last_invitation\r\nAda;Lovelace;+44 1;1/2/2026\r\n;;5;\r\n');
  eq([r.people[0].name, r.people[0].phone, r.unnamed, r.badDates], ['Ada Lovelace', '+441', 1, 1]);
  let threw = false; try { c.fromCSV('a,b\n1,2'); } catch { threw = true; } eq(threw, true);
});
test('vCards', () => {
  const cards = c.fromVCard([
    'BEGIN:VCARD', 'VERSION:3.0', 'N:Lovelace;Ada;;;', 'FN:Ada Lovelace', 'TEL;type=HOME:111', 'item1.TEL;type=CELL:+1 555 0100',
    'EMAIL;type=INTERNET:ada@example.com', 'PHOTO;ENCODING=b;TYPE=JPEG:AAAA', ' BB==', 'X-SOCIALPROFILE;type=instagram:https://instagram.com/ada', 'END:VCARD',
    'BEGIN:VCARD', 'VERSION:2.1', 'FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Zo=C3=', '=AB', 'TEL;CELL:222', 'END:VCARD', '',
  ].join('\r\n'));
  eq(cards.map((x) => [x.name, x.phone]), [['Ada Lovelace', '+1 555 0100'], ['Zoë', '222']]);
  eq([cards[0].photo, cards[0].instagram], ['data:image/jpeg;base64,AAAABB==', 'https://instagram.com/ada']);
});
const failed = results.filter((r) => r.startsWith('FAIL')).length;
document.getElementById('out').textContent = `${results.length - failed} passed, ${failed} failed\n\n${results.join('\n')}`;
