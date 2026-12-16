const DB_NAME = 'SwimProgressDB';
const DB_VERSION = 1;
const STORE_SWIM_SESSIONS = 'swimSessions';

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB is not supported in this browser.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains(STORE_SWIM_SESSIONS)) {
        const store = db.createObjectStore(STORE_SWIM_SESSIONS, {
          keyPath: 'id',
          autoIncrement: true
        });
        store.createIndex('date', 'date', { unique: false });
        store.createIndex('era', 'era', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open IndexedDB.'));
  });
}

export async function addSwimSession(session) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SWIM_SESSIONS, 'readwrite');
    const store = tx.objectStore(STORE_SWIM_SESSIONS);
    const request = store.add(session);

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to save swim session.'));
  });
}

export async function getAllSwimSessions() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SWIM_SESSIONS, 'readonly');
    const store = tx.objectStore(STORE_SWIM_SESSIONS);
    const request = store.getAll();

    request.onsuccess = () => {
      const items = Array.isArray(request.result) ? request.result : [];
      items.sort((a, b) => String(b.date).localeCompare(String(a.date)) || (b.id || 0) - (a.id || 0));
      resolve(items);
    };
    request.onerror = () => reject(request.error || new Error('Failed to load swim sessions.'));
  });
}

export async function deleteSwimSession(id) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SWIM_SESSIONS, 'readwrite');
    const store = tx.objectStore(STORE_SWIM_SESSIONS);
    const request = store.delete(id);

    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error || new Error('Failed to delete swim session.'));
  });
}
