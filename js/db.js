// On-device storage (IndexedDB), shared by the page and the service worker.

export const DEFAULTS = { frequency: 'bimonthly', goal: 3, reminder: false, reminderTime: '10:00' };

let opening;
function open() {
  opening ||= new Promise((resolve, reject) => {
    const request = indexedDB.open('good-company', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('people', { keyPath: 'id' });
      request.result.createObjectStore('meta');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { opening = null; reject(request.error); };
  });
  return opening;
}

async function run(store, mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = action(tx.objectStore(store));
    tx.oncomplete = () => resolve(request?.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const getPeople = () => run('people', 'readonly', (s) => s.getAll());
export const putPeople = (people) => run('people', 'readwrite', (s) => { people.forEach((p) => s.put(p)); });
export const deletePerson = (id) => run('people', 'readwrite', (s) => s.delete(id));

export const getMeta = (key) => run('meta', 'readonly', (s) => s.get(key));
export const setMeta = (key, value) => run('meta', 'readwrite', (s) => s.put(value, key));

export const getSettings = async () => ({ ...DEFAULTS, ...(await getMeta('settings')) });
