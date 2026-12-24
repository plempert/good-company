import {
  FREQUENCIES, METHODS, UNITS, appearsOn, computeNext, contactLink, cleanInstagram, daysBetween,
  describeLast, dueDeck, fromCSV, fromVCard, invitedOn, isDate, isDue, makePerson, markInvited,
  postpone, reminderCalendar, roughSpan, samePerson, splitActivities, toCSV, toDate, today,
} from './core.js';
import * as db from './db.js';
import { remindIfNeeded } from './reminder.js';

const screen = document.getElementById('screen');
const toastBox = document.getElementById('toast');

let people = [];
let settings = { ...db.DEFAULTS };
let keepGoingOn = null; // the day the user chose to continue past their goal
let registration = null;

// ---------- Small DOM helpers ----------

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key in el && key !== 'list') el[key] = value;
    else if (value !== false) el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

const button = (label, onclick, props = {}) => h('button', { type: 'button', onclick, ...props }, label);

const options = (pairs, selected) =>
  pairs.map(([value, label]) => h('option', { value, selected: value === selected }, label));

const field = (label, control, hint) =>
  h('label', { class: 'field' }, h('span', { class: 'label' }, label), control, hint && h('span', { class: 'hint' }, hint));

let toastTimer;
function toast(message, undo) {
  clearTimeout(toastTimer);
  const hide = () => toastBox.replaceChildren();
  toastBox.replaceChildren(h('div', {}, h('span', {}, message),
    undo && button('Undo', async () => { hide(); await undo(); })));
  toastTimer = setTimeout(hide, undo ? 8000 : 5000);
}

function sheet(label, content, { onclose } = {}) {
  const dialog = h('dialog', { 'aria-label': label }, content);
  dialog.addEventListener('close', () => { dialog.remove(); onclose?.(); });
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

// The input stays in the page until it's used: iOS can discard a detached one
// while the picker is open, and the chosen file is then silently lost.
function pickFile(accept) {
  document.getElementById('file-picker')?.remove();
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept, id: 'file-picker', hidden: true });
    input.addEventListener('change', () => { resolve(input.files[0]); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

function download(name, type, text) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// Phones get the share sheet, which offers "Save to Files"; elsewhere it's a plain download.
async function exportCSV() {
  const name = `good-company-${today()}.csv`;
  const text = toCSV(people);
  const file = new File([text], name, { type: 'text/csv' });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  download(name, 'text/csv;charset=utf-8', text);
}

// Shrinks any image to a modest JPEG so storage stays small.
async function shrinkPhoto(source) {
  const url = typeof source === 'string' ? source : URL.createObjectURL(source);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 900 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = h('canvas', {
      width: Math.round(img.naturalWidth * scale), height: Math.round(img.naturalHeight * scale),
    });
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.82);
  } finally {
    if (url !== source) URL.revokeObjectURL(url);
  }
}

const shortDate = (iso) => toDate(iso).toLocaleDateString(undefined, {
  day: 'numeric', month: 'long', ...(iso.slice(0, 4) !== today().slice(0, 4) && { year: 'numeric' }),
});
const weekday = (iso) => toDate(iso).toLocaleDateString(undefined, { weekday: 'long' });

const toneOf = (person) => `tone-${[...person.name].reduce((sum, c) => sum + c.codePointAt(0), 0) % 4}`;

function portrait(person, className) {
  if (person.photo) return h('img', { class: className, src: person.photo, alt: '', draggable: false });
  return h('div', { class: `${className} monogram ${toneOf(person)}`, 'aria-hidden': 'true' },
    ([...person.name][0] || '?').toUpperCase());
}

// ---------- Data changes ----------

async function save(...changed) {
  await db.putPeople(changed);
  for (const person of changed) {
    const i = people.findIndex((p) => p.id === person.id);
    if (i < 0) people.push(person); else people[i] = person;
  }
  navigator.storage?.persist?.().catch(() => {});
  render();
}

async function remove(person) {
  await db.deletePerson(person.id);
  people = people.filter((p) => p.id !== person.id);
  render();
  toast(`${person.name} was removed.`, () => save(person));
}

async function saveSettings(change) {
  settings = { ...settings, ...change };
  await db.setMeta('settings', settings);
}

// ---------- Today ----------

function renderToday() {
  const deck = dueDeck(people);
  const invited = invitedOn(people);
  const goalMet = invited >= settings.goal;

  if (!people.length) {
    return h('section', { class: 'quiet' },
      h('h1', {}, 'Who would you like to see more of?'),
      h('p', {}, 'Add a friend or acquaintance. When it’s time to invite them, they’ll appear here.'),
      button('Add someone', openAdd, { class: 'primary', id: 'add-first' }));
  }
  if (goalMet && deck.length && keepGoingOn !== today()) {
    return h('section', { class: 'quiet' },
      h('h1', {}, 'That’s enough for today.'),
      h('p', {}, invited === 1 ? 'You sent an invitation. Enjoy your day.' : `You sent ${invited} invitations. Enjoy your day.`),
      button('Invite someone else', () => { keepGoingOn = today(); render(); }, { class: 'secondary', id: 'keep-going' }));
  }
  if (!deck.length) {
    const next = people.map(appearsOn).filter(Boolean).sort()[0];
    return h('section', { class: 'quiet' },
      h('h1', {}, 'Nobody is due today.'),
      h('p', {}, next ? `Your next reminder is ${shortDate(next)}. Enjoy your day.` : 'Everyone is paused. You can change that in People.'));
  }

  const person = deck[0];
  const card = personCard(person);
  return h('section', { class: 'today' },
    h('h1', { class: 'visually-hidden' }, 'Today'),
    h('p', { class: 'progress' }, `${invited} of ${settings.goal} invitations today`),
    h('div', { class: 'deck' }, deck.length > 1 && h('div', { class: `${cardStyle(deck[1])} behind`, 'aria-hidden': 'true' }), card),
    h('div', { class: 'choices' },
      button('Not now', () => notNow(person, card), { class: 'secondary', id: 'not-now' }),
      button('Invite', () => invite(person), { class: 'primary', id: 'invite' })));
}

// Without a photo, the words fill a coloured card instead of leaving a gap where a picture would be.
const cardStyle = (person) => (person.photo ? 'card' : `card words ${toneOf(person)}`);

function personCard(person) {
  const card = h('article', { class: cardStyle(person) },
    person.photo && portrait(person, 'photo'),
    h('div', { class: 'about' },
      h('h2', { class: person.name.length > 18 ? 'long' : '' }, button(person.name, null, { id: 'card-name', title: 'Edit profile' })),
      h('p', { class: 'since' }, describeLast(person.lastInvite)),
      person.bio && h('p', { class: person.bio.length > 110 ? 'bio long' : 'bio' }, person.bio),
      person.activities.length > 0 && h('p', { class: 'activities' }, `Might enjoy ${person.activities.join(', ')}`)),
    h('span', { class: 'stamp left', 'aria-hidden': 'true' }, 'Not now'),
    h('span', { class: 'stamp right', 'aria-hidden': 'true' }, 'Invite'));

  let start = null;
  let dx = 0;
  let dragged = false;
  const place = (x) => {
    card.style.transform = x ? `translateX(${x}px) rotate(${x / 28}deg)` : '';
    card.style.setProperty('--left', Math.min(1, Math.max(0, -x / 90)));
    card.style.setProperty('--right', Math.min(1, Math.max(0, x / 90)));
  };
  card.addEventListener('pointerdown', (e) => {
    if (e.button || !e.isPrimary) return;
    start = { x: e.clientX, id: e.pointerId };
    dx = 0;
    dragged = false;
  });
  card.addEventListener('pointermove', (e) => {
    if (!start || e.pointerId !== start.id) return;
    dx = e.clientX - start.x;
    if (!dragged && Math.abs(dx) > 8) {
      dragged = true;
      card.setPointerCapture(e.pointerId);
      card.classList.add('dragging');
    }
    if (dragged) place(dx);
  });
  const end = (e) => {
    if (!start || e.pointerId !== start.id) return;
    start = null;
    card.classList.remove('dragging');
    if (!dragged) return;
    const distance = e.type === 'pointerup' ? dx : 0;
    if (distance < -90) { notNow(person, card); return; }
    place(0);
    // Opened inside the gesture so browsers allow the launch.
    if (distance > 90) invite(person);
  };
  card.addEventListener('pointerup', end);
  card.addEventListener('pointercancel', end);
  card.addEventListener('click', () => { if (!dragged) openEditor(person); dragged = false; });
  return card;
}

let leaving = false;
async function notNow(person, card) {
  if (leaving) return;
  leaving = true;
  try {
    card.classList.add('leaving');
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) await new Promise((r) => setTimeout(r, 220));
    const later = postpone(person);
    await save(later);
    toast(`${person.name} will be back on ${weekday(later.postponedUntil)}.`, () => save(person));
  } finally { leaving = false; }
}

// ---------- Inviting ----------

function invite(person) {
  const link = contactLink(person);
  if (!link) {
    openEditor(person, { showContactError: true });
    return;
  }
  const pending = { id: person.id, day: today() };
  db.setMeta('pending', pending); // survives the app being closed while they write
  h('a', link.startsWith('https:') ? { href: link, target: '_blank', rel: 'noopener noreferrer' } : { href: link }).click();
  askIfSent(pending);
}

let asking = false;
function askIfSent(pending) {
  const person = people.find((p) => p.id === pending?.id);
  if (!person || asking) return;
  asking = true;
  const dialog = sheet('Was the invitation sent?', h('div', { class: 'ask' },
    h('h2', {}, `Did you invite ${person.name}?`),
    h('p', {}, `If so, they’ll be back in your deck ${nextAfterInvite(person, pending.day)}.`),
    h('div', { class: 'choices' },
      button('Not yet', () => dialog.close(), { class: 'secondary' }),
      button('Yes, it’s sent', async () => {
        dialog.close();
        await save(markInvited(person, pending.day));
        toast(`Next invitation: ${shortDate(markInvited(person, pending.day).nextInvite)}.`, () => save(person));
      }, { class: 'primary' }))),
  { onclose: () => { asking = false; db.setMeta('pending', null); } });
}
const nextAfterInvite = (person, day) => {
  const next = markInvited(person, day).nextInvite;
  return next ? `on ${shortDate(next)}` : 'when you resume them';
};

// ---------- People ----------

function renderPeople() {
  const list = h('ul', { class: 'people' });
  const search = h('input', {
    type: 'search', id: 'search', placeholder: 'Search people', 'aria-label': 'Search people', value: peopleQuery,
    oninput: () => { peopleQuery = search.value; fill(); },
  });
  const fill = () => {
    const q = peopleQuery.trim().toLowerCase();
    const found = people
      .filter((p) => [p.name, p.bio, p.instagram, ...p.activities].some((t) => t.toLowerCase().includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name));
    list.replaceChildren(...found.map((p) => h('li', {},
      h('button', { type: 'button', id: `person-${p.id}`, onclick: () => openEditor(p) },
        portrait(p, 'thumb'),
        h('span', {}, h('strong', {}, p.name), h('small', {}, describeNext(p)))))));
    if (!found.length) list.append(h('li', { class: 'empty' }, q ? `No one matches “${peopleQuery.trim()}”.` : 'No one here yet.'));
  };
  fill();
  return h('section', {},
    h('header', {}, h('h1', {}, 'People'), button('Add someone', openAdd, { class: 'primary small', id: 'add' })),
    people.length > 0 && search, list);
}
let peopleQuery = '';

function describeNext(person) {
  const day = appearsOn(person);
  if (!day) return 'Paused';
  return isDue(person) ? 'Due for an invitation' : `Next in ${roughSpan(daysBetween(today(), day))}`;
}

function openAdd() {
  const error = h('p', { class: 'error', role: 'alert' });
  const username = h('input', { type: 'text', id: 'add-instagram', placeholder: '@username or link', autocapitalize: 'off', autocomplete: 'off', spellcheck: false });
  const go = (action) => async () => {
    try { await action(); } catch (e) { error.textContent = e.message; }
  };
  const canPick = 'contacts' in navigator && 'ContactsManager' in window;
  const dialog = sheet('Add someone', h('div', {},
    h('div', { class: 'sheet-head' }, h('h2', {}, 'Add someone'), button('Cancel', () => dialog.close(), { class: 'plain' })),
    button('Enter their details', () => { dialog.close(); openEditor(); }, { class: 'primary wide' }),
    h('form', {
      onsubmit: (e) => {
        e.preventDefault();
        const instagram = cleanInstagram(username.value);
        if (!instagram) { error.textContent = 'That doesn’t look like an Instagram username or profile link.'; return; }
        dialog.close();
        openEditor(null, { draft: { instagram, method: 'instagram' } });
      },
    }, field('From Instagram', h('span', { class: 'inline' }, username, h('button', { class: 'secondary' }, 'Continue')))),
    h('div', { class: 'field' }, h('span', { class: 'label' }, 'From your contacts'),
      canPick && button('Choose from phone contacts', go(async () => {
        const chosen = await navigator.contacts.select(['name', 'tel', 'email'], { multiple: true });
        if (!chosen.length) return;
        dialog.close();
        await addContacts(chosen.map((c) => ({ name: c.name?.[0], phone: c.tel?.[0], email: c.email?.[0] })));
      }), { class: 'secondary wide' }),
      button('Open a contact card (.vcf)', go(async () => {
        const file = await pickFile('.vcf,text/vcard');
        const cards = fromVCard(await file.text());
        if (!cards.length) throw new Error('No contacts were found in that file.');
        dialog.close();
        if (cards.length === 1) await addContacts(cards); else chooseContacts(cards);
      }), { class: 'secondary wide' }),
      h('span', { class: 'hint' }, canPick
        ? 'Only the people you choose are added.'
        : 'In your contacts app, share or export a contact as a vCard, then open it here.')),
    error));
}

function chooseContacts(cards) {
  const rows = cards.map((card) => {
    const box = h('input', { type: 'checkbox' });
    box.addEventListener('change', () => {
      const n = rows.filter((r) => r.box.checked).length;
      add.textContent = n ? `Add ${n}` : 'Add';
      add.disabled = !n;
    });
    return { card, box, el: h('label', { class: 'check' }, box, card.name) };
  }).sort((a, b) => a.card.name.localeCompare(b.card.name));
  const filter = h('input', {
    type: 'search', placeholder: 'Search contacts', 'aria-label': 'Search contacts',
    oninput: () => rows.forEach((r) => { r.el.hidden = !r.card.name.toLowerCase().includes(filter.value.trim().toLowerCase()); }),
  });
  const add = button('Add', async () => {
    dialog.close();
    await addContacts(rows.filter((r) => r.box.checked).map((r) => r.card));
  }, { class: 'primary small', disabled: true });
  const dialog = sheet('Choose people', h('div', {},
    h('div', { class: 'sheet-head' }, button('Cancel', () => dialog.close(), { class: 'plain' }), add),
    h('h2', {}, 'Who would you like to see?'), filter, h('div', { class: 'checks' }, rows.map((r) => r.el))));
}

async function addContacts(contacts) {
  const added = [];
  for (const contact of contacts) {
    const photo = contact.photo ? await shrinkPhoto(contact.photo).catch(() => '') : '';
    const person = makePerson({ ...contact, name: contact.name || 'Unnamed', photo }, settings.frequency);
    if (![...people, ...added].some((p) => samePerson(p, person))) added.push(person);
  }
  if (added.length === 1) { openEditor(null, { draft: added[0] }); return; }
  await save(...added);
  toast(added.length ? `Added ${added.length} people.` : 'They’re already in your people.');
}

// ---------- Profile editor ----------

function openEditor(existing, { draft = {}, showContactError = false } = {}) {
  const person = existing || makePerson(draft, settings.frequency);
  let photo = person.photo;
  const addresses = Object.fromEntries(Object.values(METHODS).map((m) => [m.field, person[m.field]]));

  const name = h('input', { type: 'text', required: true, value: person.name, autocomplete: 'off', id: 'edit-name' });
  const bio = h('textarea', { rows: 3, value: person.bio, placeholder: 'How you know them, what they’re like' });
  const activities = h('input', { type: 'text', value: person.activities.join(', '), placeholder: 'Coffee, hiking, live music' });

  const photoBox = h('div', { class: 'photo-edit' });
  const drawPhoto = () => photoBox.replaceChildren(
    portrait({ name: name.value, photo }, 'thumb large'),
    button(photo ? 'Change photo' : 'Add photo', async () => {
      const file = await pickFile('image/*');
      try { photo = await shrinkPhoto(file); drawPhoto(); } catch { error.textContent = 'That image couldn’t be opened.'; }
    }, { class: 'plain' }),
    photo ? button('Remove photo', () => { photo = ''; drawPhoto(); }, { class: 'plain' }) : '');
  name.addEventListener('change', drawPhoto);

  const method = h('select', {}, options(Object.entries(METHODS).map(([k, m]) => [k, m.label]), person.method));
  const address = h('input', { autocapitalize: 'off', autocomplete: 'off', spellcheck: false, id: 'edit-address' });
  const addressLabel = h('span', { class: 'label' });
  const addressError = h('span', { class: 'error', role: 'alert' });
  let shown = null;
  const drawAddress = () => {
    if (shown) addresses[shown] = address.value;
    const m = METHODS[method.value];
    shown = m.field;
    address.type = m.type;
    address.value = addresses[shown];
    addressLabel.textContent = m.fieldLabel;
    addressError.textContent = '';
  };
  method.addEventListener('change', drawAddress);
  drawAddress();

  const frequency = h('select', {}, options(FREQUENCIES, person.frequency));
  const every = h('input', { type: 'number', min: 1, max: 999, value: person.customEvery, 'aria-label': 'Number', required: true });
  const unit = h('select', { 'aria-label': 'Unit' }, options(UNITS.map((u) => [u, u]), person.customUnit));
  const custom = h('div', { class: 'inline custom' }, h('span', {}, 'Every'), every, unit);
  const last = h('input', { type: 'date', max: today(), value: person.lastInvite || '' });
  const next = h('input', { type: 'date', value: appearsOn(person) || '' });
  const nextField = field('Next invitation', next);
  let nextEdited = false;
  const schedule = () => ({
    frequency: frequency.value, customEvery: Math.max(1, Math.round(Number(every.value)) || 1),
    customUnit: unit.value, lastInvite: last.value || null,
  });
  const drawSchedule = () => {
    custom.hidden = frequency.value !== 'custom';
    every.disabled = custom.hidden;
    nextField.hidden = frequency.value === 'paused';
  };
  const reschedule = () => {
    drawSchedule();
    next.value = computeNext(schedule()) || '';
    nextEdited = true;
  };
  for (const control of [frequency, every, unit, last]) control.addEventListener('change', reschedule);
  next.addEventListener('change', () => { nextEdited = true; });
  drawSchedule();

  const error = h('p', { class: 'error', role: 'alert' });
  const checkAddress = () => {
    const m = METHODS[method.value];
    const ok = m.link(m.clean(address.value));
    addressError.textContent = ok ? '' : m.hint;
    return Boolean(ok);
  };

  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      if (!name.value.trim()) { name.value = ''; name.reportValidity(); return; }
      // An empty address is fine; they'll be asked for one when they invite.
      if (address.value.trim() && !checkAddress()) { address.focus(); return; }
      addresses[shown] = address.value;
      const when = schedule();
      const saved = makePerson({
        ...person, ...addresses, ...when, photo, name: name.value, bio: bio.value,
        activities: splitActivities(activities.value), method: method.value,
        nextInvite: nextEdited ? (isDate(next.value) ? next.value : computeNext(when)) : person.nextInvite,
        postponedUntil: nextEdited ? null : person.postponedUntil,
      });
      try {
        await save(saved);
        dialog.close();
        if (!existing) toast(`${saved.name} was added.`);
      } catch { error.textContent = 'This couldn’t be saved. Your device may be out of storage.'; }
    },
  },
  h('div', { class: 'sheet-head' },
    button('Cancel', () => dialog.close(), { class: 'plain' }),
    h('button', { class: 'primary small' }, 'Save')),
  photoBox,
  field('Name', name),
  field('Biography', bio),
  field('Activities they might enjoy', activities, 'Separate with commas'),
  field('Invite them by', method),
  h('label', { class: 'field' }, addressLabel, address, addressError),
  field('How often', frequency), custom,
  h('div', { class: 'pair' }, field('Last invitation', last), nextField),
  error,
  existing && button('Remove from Good Company', () => { dialog.close(); remove(existing); }, { class: 'plain danger' }));

  drawPhoto();
  const dialog = sheet(existing ? `Edit ${person.name}` : 'Add someone', form);
  if (showContactError) { checkAddress(); address.focus(); address.scrollIntoView({ block: 'center' }); } else if (!person.name) name.focus();
}

// ---------- Settings ----------

const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function renderSettings() {
  const frequency = h('select', { id: 'default-frequency', onchange: () => saveSettings({ frequency: frequency.value }) },
    options(FREQUENCIES.filter(([k]) => !['custom', 'paused'].includes(k)), settings.frequency));
  const goal = h('select', { id: 'goal', onchange: () => saveSettings({ goal: Number(goal.value) }) },
    options(Array.from({ length: 10 }, (_, i) => [i + 1, `${i + 1} invitation${i ? 's' : ''}`]), settings.goal));

  const note = h('p', { class: 'hint', role: 'status' });
  const toggle = h('input', { type: 'checkbox', role: 'switch', id: 'reminder', checked: settings.reminder });
  toggle.addEventListener('change', async () => {
    if (toggle.checked) {
      const problem = await enableReminder();
      if (problem) { toggle.checked = false; note.textContent = problem; return; }
    } else await disableReminder();
    render();
  });
  const time = h('input', {
    type: 'time', id: 'reminder-time', value: settings.reminderTime, required: true,
    onchange: () => { if (time.value) saveSettings({ reminderTime: time.value }); },
  });
  if (settings.reminder) {
    note.textContent = settings.background
      ? 'Your browser checks in the background, so the reminder may arrive a little after this time.'
      : 'This browser can only remind you while Good Company is open. For a reminder that always arrives, add it to your calendar.';
  }

  return h('section', { class: 'settings' },
    h('h1', {}, 'Settings'),
    field('Invite new people', frequency, 'You can change this for each person.'),
    field('Daily goal', goal),
    h('div', { class: 'group' },
      h('label', { class: 'switch' }, h('span', {}, 'Daily reminder'), toggle), note,
      field('Reminder time', time),
      button('Add reminder to calendar', () => download('good-company-reminder.ics', 'text/calendar',
        reminderCalendar(settings.reminderTime, location.href.split('#')[0])), { class: 'secondary wide', id: 'calendar' })),
    h('div', { class: 'group' },
      h('h2', {}, 'Your data'),
      h('p', {}, 'Everything stays on this device. Good Company has no accounts and never sends messages for you.'),
      !installed() && h('p', {}, 'Browsers can clear data for sites you rarely visit. Add Good Company to your home screen or dock, and export a copy now and then.'),
      h('div', { class: 'inline' },
        button('Export CSV', exportCSV,
          { class: 'secondary', id: 'export', disabled: !people.length }),
        button('Import CSV', importCSV, { class: 'secondary', id: 'import' })),
      h('p', { class: 'hint' }, 'Photos aren’t included in the CSV.')));
}

async function enableReminder() {
  if (!('Notification' in window) || !registration) {
    return /iPhone|iPad/.test(navigator.userAgent) && !installed()
      ? 'Add Good Company to your home screen first, then turn this on.'
      : 'This browser can’t show notifications. You can add the reminder to your calendar instead.';
  }
  if (await Notification.requestPermission() !== 'granted') {
    return 'Notifications are blocked. Allow them for this site in your browser settings, or use your calendar.';
  }
  let background = false;
  try {
    await registration.periodicSync.register('daily-reminder', { minInterval: 6 * 3600 * 1000 });
    background = true;
  } catch { /* unsupported, or the app isn't installed */ }
  await saveSettings({ reminder: true, background });
  return '';
}

async function disableReminder() {
  await saveSettings({ reminder: false, background: false });
  await registration?.periodicSync?.unregister('daily-reminder').catch(() => {});
}

async function importCSV() {
  const file = await pickFile('.csv,text/csv');
  let result;
  try { result = fromCSV(await file.text(), settings.frequency); } catch (e) { toast(e.message); return; }

  const changed = [];
  let updates = 0;
  for (const person of result.people) {
    const current = people.find((p) => p.id === person.id);
    if (current) { changed.push({ ...person, photo: current.photo }); updates++; }
    else if (![...people, ...changed].some((p) => samePerson(p, person))) changed.push(person);
  }
  if (!changed.length) { toast('There’s no one new in that file.'); return; }

  const adds = changed.length - updates;
  const count = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;
  const dialog = sheet('Import people', h('div', { class: 'ask' },
    h('h2', {}, adds ? `Add ${count(adds)}?` : `Update ${count(updates)}?`),
    adds > 0 && updates > 0 && h('p', {}, `${count(updates)} already here will be updated from the file.`),
    result.unnamed > 0 && h('p', {}, `Rows without a name, which will be skipped: ${result.unnamed}.`),
    result.badDates > 0 && h('p', {}, `Dates that couldn’t be read and will be left out: ${result.badDates}. Use the form 2027-01-31.`),
    h('div', { class: 'choices' },
      button('Cancel', () => dialog.close(), { class: 'secondary' }),
      button('Import', async () => {
        dialog.close();
        try { await save(...changed); toast('Import finished.'); } catch { toast('This couldn’t be saved. Your device may be out of storage.'); }
      }, { class: 'primary' }))));
}

// ---------- App ----------

const SCREENS = { today: renderToday, people: renderPeople, settings: renderSettings };
let current = null;

function render() {
  const name = SCREENS[location.hash.slice(1)] ? location.hash.slice(1) : 'today';
  const focused = screen.contains(document.activeElement) ? document.activeElement.id : '';
  screen.replaceChildren(SCREENS[name]());
  if (focused) document.getElementById(focused)?.focus();
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === `#${name}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (name !== current) scrollTo(0, 0);
  current = name;
}

async function load() {
  [people, settings] = await Promise.all([db.getPeople(), db.getSettings()]);
}

const remind = () => registration
  && remindIfNeeded(registration, { alreadyLooking: document.visibilityState === 'visible' }).catch(console.error);

addEventListener('hashchange', render);
document.addEventListener('visibilitychange', async () => {
  // Pick up a new day, or changes made in another window.
  if (document.visibilityState !== 'visible' || document.querySelector('dialog') || leaving) return;
  await load();
  render();
});

try {
  await load();
  render();
  askIfSent(await db.getMeta('pending'));
} catch (e) {
  console.error(e);
  screen.replaceChildren(h('section', { class: 'quiet' }, h('h1', {}, 'Good Company can’t open its storage.'),
    h('p', {}, 'Private browsing or strict privacy settings may be blocking it. Try a regular window.')));
}

if ('serviceWorker' in navigator) {
  try {
    await navigator.serviceWorker.register('sw.js', { type: 'module' });
    registration = await navigator.serviceWorker.ready;
    remind();
    setInterval(remind, 60000);
  } catch (e) { console.warn('Offline use and notifications are unavailable.', e); }
}
