import { dueDeck, invitedOn, today } from './core.js';
import { getMeta, getPeople, getSettings, setMeta } from './db.js';

// At most one reminder a day, and none when there is nobody to invite or the goal is met.
export async function remindIfNeeded(registration, { alreadyLooking = false } = {}) {
  const settings = await getSettings();
  const now = new Date();
  const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  if (!settings.reminder || clock < settings.reminderTime) return;
  if (await getMeta('lastReminder') === today()) return;

  const people = await getPeople();
  if (!dueDeck(people).length || invitedOn(people) >= settings.goal) return;
  if (!alreadyLooking) {
    if (Notification.permission !== 'granted') return;
    await registration.showNotification('Who would you like to see?', {
      body: 'A few people are waiting in your deck.',
      icon: 'icons/icon-192.png',
      tag: 'daily-reminder',
    });
  }
  await setMeta('lastReminder', today());
}
