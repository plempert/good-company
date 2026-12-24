// Pure logic: dates, scheduling, contact links and file formats. No DOM, no storage.

// ---------- Dates (local calendar days as 'YYYY-MM-DD') ----------

const pad = (n) => String(n).padStart(2, '0');
export const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => toISO(new Date());

const parts = (iso) => iso.split('-').map(Number);
export const toDate = (iso) => {
  const [y, m, d] = parts(iso);
  return new Date(y, m - 1, d);
};

export function isDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value || '') && toISO(toDate(value)) === value;
}

export function addDays(iso, n) {
  const [y, m, d] = parts(iso);
  return toISO(new Date(y, m - 1, d + n));
}

// Clamps to the end of the month: 31 Jan + 1 month = 28 Feb.
export function addMonths(iso, n) {
  const [y, m, d] = parts(iso);
  const lastDay = new Date(y, m + n, 0).getDate();
  return toISO(new Date(y, m - 1 + n, Math.min(d, lastDay)));
}

export function daysBetween(from, to) {
  const utc = (iso) => { const [y, m, d] = parts(iso); return Date.UTC(y, m - 1, d); };
  return Math.round((utc(to) - utc(from)) / 86400000);
}

const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;

export function roughSpan(days) {
  if (days < 14) return plural(days, 'day');
  if (days < 60) return plural(Math.floor(days / 7), 'week');
  if (days < 365) return plural(Math.floor(days / 30.44), 'month');
  return plural(Math.floor(days / 365.25) || 1, 'year');
}

export function describeLast(last, now = today()) {
  if (!last) return 'Not invited yet';
  const days = daysBetween(last, now);
  if (days <= 0) return 'Invited today';
  if (days === 1) return 'Last invited yesterday';
  return `Last invited ${roughSpan(days)} ago`;
}

// ---------- Scheduling ----------

export const FREQUENCIES = [
  ['weekly', 'Weekly'],
  ['biweekly', 'Every two weeks'],
  ['monthly', 'Monthly'],
  ['bimonthly', 'Every two months'],
  ['semiannual', 'Every six months'],
  ['annual', 'Annually'],
  ['custom', 'Custom'],
  ['paused', 'Paused'],
];
export const UNITS = ['days', 'weeks', 'months'];
export const POSTPONE_DAYS = 3;

export function addInterval(iso, { frequency, customEvery, customUnit }) {
  switch (frequency) {
    case 'weekly': return addDays(iso, 7);
    case 'biweekly': return addDays(iso, 14);
    case 'monthly': return addMonths(iso, 1);
    case 'bimonthly': return addMonths(iso, 2);
    case 'semiannual': return addMonths(iso, 6);
    case 'annual': return addMonths(iso, 12);
    case 'custom':
      if (customUnit === 'months') return addMonths(iso, customEvery);
      return addDays(iso, customEvery * (customUnit === 'weeks' ? 7 : 1));
    default: return null; // paused
  }
}

// Someone never invited is due straight away.
export function computeNext(person, now = today()) {
  if (person.frequency === 'paused') return null;
  return person.lastInvite ? addInterval(person.lastInvite, person) : now;
}

// The day this person next appears in the deck, or null while paused.
export function appearsOn(person) {
  if (person.frequency === 'paused' || !person.nextInvite) return null;
  const { nextInvite, postponedUntil } = person;
  return postponedUntil && postponedUntil > nextInvite ? postponedUntil : nextInvite;
}

export const isDue = (person, now = today()) => {
  const day = appearsOn(person);
  return day !== null && day <= now;
};

export const dueDeck = (people, now = today()) => people
  .filter((p) => isDue(p, now))
  .sort((a, b) => a.nextInvite.localeCompare(b.nextInvite) || a.name.localeCompare(b.name));

export const invitedOn = (people, day = today()) => people.filter((p) => p.lastInvite === day).length;

// Postponing leaves nextInvite, and so the interval, untouched.
export const postpone = (person, now = today()) =>
  ({ ...person, postponedUntil: addDays(now, POSTPONE_DAYS) });

export const markInvited = (person, day = today()) => {
  const next = { ...person, lastInvite: day, postponedUntil: null };
  next.nextInvite = computeNext(next, day);
  return next;
};

// ---------- Contact methods ----------

export function cleanPhone(raw) {
  const text = String(raw || '').trim();
  const digits = text.replace(/\D/g, '');
  if (!digits) return '';
  if (text.startsWith('+')) return `+${digits}`;
  return digits.startsWith('00') ? `+${digits.slice(2)}` : digits;
}

// Accepts 'name', '@name', or a profile link on one of `hosts`. Returns '' if unusable.
function cleanHandle(raw, hosts, pattern) {
  let text = String(raw || '').trim();
  const link = text.match(/^(?:https?:\/\/)?(?:www\.|m\.)?([a-z0-9.-]+\.[a-z]+)\/(.+)$/i);
  if (link) {
    if (!hosts.includes(link[1].toLowerCase())) return '';
    let segments = link[2].split(/[?#]/)[0].split('/').filter(Boolean);
    if (['stories', '_u', 'm'].includes(segments[0])) segments = segments.slice(1);
    text = segments[0] || '';
    if (['p', 'reel', 'reels', 'explore', 'tv', 'share', 'accounts'].includes(text)) return '';
  }
  text = text.replace(/^@/, '');
  return pattern.test(text) ? text : '';
}

export const cleanInstagram = (raw) =>
  cleanHandle(raw, ['instagram.com', 'ig.me'], /^[a-z0-9._]{1,30}$/i).toLowerCase();

const international = (phone) => (/^\+\d{7,15}$/.test(phone) ? phone : '');
const NEEDS_CODE = 'Include the country code, like +44 7700 900123.';

// `field` is where the address lives on a person; `link` returns '' when it can't be opened.
export const METHODS = {
  sms: {
    label: 'SMS / iMessage', field: 'phone', fieldLabel: 'Phone number', type: 'tel',
    clean: cleanPhone, link: (v) => (v.length >= 3 ? `sms:${v}` : ''), hint: 'Enter a phone number.',
  },
  whatsapp: {
    label: 'WhatsApp', field: 'phone', fieldLabel: 'Phone number', type: 'tel',
    clean: cleanPhone, link: (v) => (international(v) ? `https://wa.me/${v.slice(1)}` : ''), hint: NEEDS_CODE,
  },
  instagram: {
    label: 'Instagram', field: 'instagram', fieldLabel: 'Instagram username or link', type: 'text',
    clean: cleanInstagram, link: (v) => (v ? `https://ig.me/m/${v}` : ''),
    hint: 'Enter a username or a profile link.',
  },
  signal: {
    label: 'Signal', field: 'phone', fieldLabel: 'Phone number', type: 'tel',
    clean: cleanPhone, link: (v) => (international(v) ? `https://signal.me/#p/${v}` : ''), hint: NEEDS_CODE,
  },
  telegram: {
    label: 'Telegram', field: 'telegram', fieldLabel: 'Telegram username', type: 'text',
    clean: (v) => cleanHandle(v, ['t.me', 'telegram.me'], /^[a-z0-9_]{4,32}$/i),
    link: (v) => (v ? `https://t.me/${v}` : ''), hint: 'Enter a Telegram username.',
  },
  messenger: {
    label: 'Messenger', field: 'messenger', fieldLabel: 'Facebook username', type: 'text',
    clean: (v) => cleanHandle(v, ['facebook.com', 'm.me', 'messenger.com'], /^[a-z0-9.]{3,80}$/i),
    link: (v) => (v ? `https://m.me/${v}` : ''), hint: 'Enter a Facebook username.',
  },
  email: {
    label: 'Email', field: 'email', fieldLabel: 'Email address', type: 'email',
    clean: (v) => { const t = String(v || '').trim(); return /^[^\s@?&]+@[^\s@?&]+\.[^\s@?&]+$/.test(t) ? t : ''; },
    link: (v) => (v ? `mailto:${encodeURIComponent(v).replace('%40', '@')}` : ''), hint: 'Enter an email address.',
  },
};
const ADDRESS_FIELDS = ['phone', 'instagram', 'telegram', 'messenger', 'email'];

export function contactLink(person) {
  const method = METHODS[person.method];
  return method ? method.link(person[method.field] || '') : '';
}

// ---------- People ----------

export const splitActivities = (text) =>
  String(text || '').split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);

export function makePerson(raw = {}, defaultFrequency = 'bimonthly') {
  const person = {
    id: raw.id || crypto.randomUUID(),
    name: String(raw.name || '').trim(),
    photo: raw.photo || '',
    bio: String(raw.bio || '').trim(),
    activities: Array.isArray(raw.activities) ? raw.activities : splitActivities(raw.activities),
    frequency: FREQUENCIES.some(([key]) => key === raw.frequency) ? raw.frequency : defaultFrequency,
    customEvery: Math.min(999, Math.max(1, Math.round(Number(raw.customEvery)) || 3)),
    customUnit: UNITS.includes(raw.customUnit) ? raw.customUnit : 'months',
    lastInvite: isDate(raw.lastInvite) ? raw.lastInvite : null,
    nextInvite: isDate(raw.nextInvite) ? raw.nextInvite : null,
    postponedUntil: isDate(raw.postponedUntil) ? raw.postponedUntil : null,
  };
  for (const field of ADDRESS_FIELDS) {
    const { clean } = Object.values(METHODS).find((m) => m.field === field);
    person[field] = clean(raw[field]);
  }
  person.method = METHODS[raw.method] ? raw.method
    : person.phone ? 'sms'
      : ADDRESS_FIELDS.slice(1).find((field) => person[field]) || 'sms';
  if (person.frequency === 'paused') person.nextInvite = null;
  else person.nextInvite ||= computeNext(person);
  return person;
}

export const samePerson = (a, b) =>
  a.name.toLowerCase() === b.name.toLowerCase() && ADDRESS_FIELDS.every((f) => a[f] === b[f]);

// ---------- CSV ----------

const COLUMNS = [
  ['id', 'id'], ['name', 'name'], ['biography', 'bio'], ['activities', 'activities'],
  ['contact_method', 'method'], ['phone', 'phone'], ['instagram', 'instagram'],
  ['telegram', 'telegram'], ['messenger', 'messenger'], ['email', 'email'],
  ['frequency', 'frequency'], ['custom_every', 'customEvery'], ['custom_unit', 'customUnit'],
  ['last_invitation', 'lastInvite'], ['next_invitation', 'nextInvite'], ['postponed_until', 'postponedUntil'],
];
const ALIASES = {
  full_name: 'name', bio: 'bio', notes: 'bio', interests: 'activities', method: 'method',
  phone_number: 'phone', mobile: 'phone', phone_1_value: 'phone',
  email_address: 'email', e_mail: 'email', e_mail_1_value: 'email',
  first_name: 'first', given_name: 'first', last_name: 'last', family_name: 'last',
};

export function toCSV(people) {
  const cell = (value) => {
    const text = value == null ? '' : Array.isArray(value) ? value.join('; ') : String(value);
    return /[",;\r\n]|^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const rows = people.map((p) => COLUMNS.map(([, key]) => cell(p[key])).join(','));
  return `\uFEFF${[COLUMNS.map(([head]) => head).join(','), ...rows].join('\r\n')}\r\n`;
}

export function parseRows(text) {
  const src = text.replace(/^\uFEFF/, '');
  const head = src.split(/\r?\n/, 1)[0];
  const sep = [',', ';', '\t'].reduce((a, b) => (head.split(b).length > head.split(a).length ? b : a));
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (src[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

// Returns { people, unnamed, badDates }. Throws if there is no usable name column.
export function fromCSV(text, defaultFrequency) {
  const [head = [], ...rows] = parseRows(text);
  const keys = head.map((h) => {
    const slug = h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    return COLUMNS.find(([column]) => column === slug)?.[1] || ALIASES[slug];
  });
  if (!keys.includes('name') && !keys.includes('first')) throw new Error('This file has no “name” column.');
  const result = { people: [], unnamed: 0, badDates: 0 };
  for (const row of rows) {
    const raw = {};
    keys.forEach((key, i) => { if (key && !raw[key]) raw[key] = (row[i] || '').trim(); });
    raw.name ||= [raw.first, raw.last].filter(Boolean).join(' ');
    if (!raw.name) { result.unnamed++; continue; }
    const wanted = (raw.frequency || '').toLowerCase();
    raw.frequency = FREQUENCIES.find(([key, label]) => key === wanted || label.toLowerCase() === wanted)?.[0];
    raw.method = (raw.method || '').toLowerCase();
    for (const key of ['lastInvite', 'nextInvite', 'postponedUntil']) {
      if (raw[key] && !isDate(raw[key])) result.badDates++;
    }
    result.people.push(makePerson(raw, defaultFrequency));
  }
  return result;
}

// ---------- vCard (.vcf), as shared by phone and desktop contact apps ----------

export function fromVCard(text) {
  const lines = [];
  for (const line of text.split(/\r?\n/)) {
    const last = lines.length - 1;
    if (last >= 0 && lines[last].endsWith('=') && /^[^:]*QUOTED-PRINTABLE/i.test(lines[last])) {
      lines[last] = lines[last].slice(0, -1) + line; // quoted-printable soft break
    } else if (last >= 0 && /^[ \t]/.test(line)) lines[last] += line.slice(1);
    else lines.push(line);
  }
  const unescape = (s) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1').trim();
  const cards = [];
  let card = null;
  for (const line of lines) {
    if (/^BEGIN:VCARD/i.test(line)) { card = {}; continue; }
    if (!card) continue;
    if (/^END:VCARD/i.test(line)) {
      card.name ||= card.fallback;
      if (card.name) cards.push(card);
      card = null;
      continue;
    }
    const match = line.match(/^(?:[\w-]+\.)?([\w-]+)((?:;(?:"[^"]*"|[^":])*)?):(.*)$/s);
    if (!match) continue;
    const [, rawKey, params] = match;
    let value = match[3];
    if (/QUOTED-PRINTABLE/i.test(params)) {
      const bytes = value.replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
      try { value = new TextDecoder().decode(Uint8Array.from(bytes, (c) => c.charCodeAt(0))); } catch { /* keep raw */ }
    }
    switch (rawKey.toUpperCase()) {
      case 'FN': card.name = unescape(value); break;
      case 'N': {
        const [last = '', first = ''] = value.split(/(?<!\\);/);
        card.fallback = unescape(`${first} ${last}`);
        break;
      }
      case 'TEL':
        if (!card.phone || /CELL|MOBILE|IPHONE/i.test(params)) card.phone = value.replace(/^tel:/i, '');
        break;
      case 'EMAIL': card.email ||= unescape(value); break;
      case 'X-SOCIALPROFILE':
        if (/instagram/i.test(params + value)) card.instagram = value.replace(/^x-apple:/i, '');
        break;
      case 'PHOTO':
        if (/^data:image\/(jpeg|png|webp|gif)/i.test(value)) card.photo = value;
        else if (/ENCODING=(b|base64)/i.test(params)) {
          card.photo = `data:image/${/PNG/i.test(params) ? 'png' : 'jpeg'};base64,${value.replace(/\s/g, '')}`;
        }
        break;
      default:
    }
  }
  return cards;
}

// ---------- Calendar reminder (.ics) ----------

export function reminderCalendar(time, url, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Good Company//EN', 'BEGIN:VEVENT',
    'UID:daily-reminder@good-company', `DTSTAMP:${stamp}`,
    `DTSTART:${toISO(now).replaceAll('-', '')}T${time.replace(':', '')}00`, 'DURATION:PT5M',
    'RRULE:FREQ=DAILY', 'TRANSP:TRANSPARENT', 'SUMMARY:Invite someone',
    'DESCRIPTION:Open Good Company and extend an invitation.', `URL:${url}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Invite someone', 'TRIGGER:PT0M', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n');
}
