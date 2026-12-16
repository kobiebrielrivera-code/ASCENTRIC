const STORE_SWIM_SESSIONS = 'swimSessions';
const STORE_MEETS = 'meets';

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB is not supported in this browser.'));
      return;

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains(STORE_SWIM_SESSIONS)) {
        const swimStore = db.createObjectStore(STORE_SWIM_SESSIONS, {
          keyPath: 'id',
          autoIncrement: true
        });

          keyPath: 'id',
    };
    request.onerror = () => reject(request.error || new Error('Failed to open IndexedDB.'));

export async function addSwimSession(session) {
    const tx = db.transaction(STORE_SWIM_SESSIONS, 'readwrite');

    request.onsuccess = () => resolve(request.result);

export async function getAllSwimSessions() {
    const tx = db.transaction(STORE_SWIM_SESSIONS, 'readonly');

      const items = Array.isArray(request.result) ? request.result : [];
}

  const db = await openDatabase();

    request.onerror = () => reject(request.error || new Error('Failed to delete swim session.'));
export async function addMeetResult(meet) {
    const store = tx.objectStore(STORE_MEETS);
    const request = store.add(meet);
  });
export async function getAllMeetResults() {
    const request = store.getAll();
      const items = Array.isArray(request.result) ? request.result : [];
    };
    request.onerror = () => reject(request.error || new Error('Failed to load meet results.'));
}

  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const store = tx.objectStore(STORE_MEETS);
    const request = store.delete(id);
    request.onsuccess = () => resolve();
  });
