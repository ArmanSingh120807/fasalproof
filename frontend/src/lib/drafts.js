const DB_NAME = 'fasalproof-drafts';
const STORE_NAME = 'claim_drafts';
const DB_VERSION = 1;

function openDraftDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'userId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open draft database.'));
  });
}

export async function saveClaimDraft(draft) {
  try {
    const db = await openDraftDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put({
        ...draft,
        savedAt: new Date().toISOString()
      });
      tx.oncomplete = () => {
        db.close();
        resolve({ ok: true });
      };
      tx.onerror = () => {
        const msg = tx.error?.message || 'Unable to save draft locally (storage quota or permission error).';
        db.close();
        resolve({ ok: false, error: msg });
      };
    });
  } catch (err) {
    return {
      ok: false,
      error: err?.message || 'IndexedDB storage unavailable; keep this page open while retrying.'
    };
  }
}

export async function loadClaimDraft(userId) {
  try {
    const db = await openDraftDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(userId);
      req.onsuccess = () => {
        db.close();
        resolve({ ok: true, draft: req.result || null });
      };
      req.onerror = () => {
        const msg = req.error?.message || 'Unable to read saved local draft.';
        db.close();
        resolve({ ok: false, draft: null, error: msg });
      };
    });
  } catch (err) {
    return { ok: false, draft: null, error: err?.message || 'IndexedDB unavailable.' };
  }
}

export async function clearClaimDraft(userId) {
  try {
    const db = await openDraftDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(userId);
      tx.oncomplete = () => {
        db.close();
        resolve({ ok: true });
      };
      tx.onerror = () => {
        db.close();
        resolve({ ok: false });
      };
    });
  } catch {
    return { ok: false };
  }
}

export function getTodayISTClient() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}
