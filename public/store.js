const DB = 'qiguang-r171-b';
const names = ['memories', 'works', 'preferences'];

const db = new Promise((resolve, reject) => {
  const request = indexedDB.open(DB, 1);
  request.onupgradeneeded = () => {
    for (const name of names) request.result.createObjectStore(name, { keyPath: 'id' });
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
  request.onblocked = () => reject(new Error('Storage is busy'));
});

async function transact(names, mode, run) {
  const connection = await db;
  return new Promise((resolve, reject) => {
    const transaction = connection.transaction(names, mode);
    let request;
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onabort = () => reject(transaction.error || new Error('Storage transaction aborted'));
    try {
      request = run((name) => transaction.objectStore(name));
    } catch (error) {
      transaction.abort();
      reject(error);
    }
  });
}

export const list = (name) => transact([name], 'readonly', (store) => store(name).getAll());
export const put = (name, value) => transact([name], 'readwrite', (store) => store(name).put(value));
export const remove = (name, id) => transact([name], 'readwrite', (store) => store(name).delete(id));
export const clear = () =>
  transact(names, 'readwrite', (store) => names.forEach((name) => store(name).clear()));

export function newId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) => v.toString(16).padStart(2, '0')).join(
    '',
  );
}

const encoder = new TextEncoder();
export function storedBytes(value) {
  let blobs = 0;
  const json = JSON.stringify(value, (_, entry) => {
    if (entry instanceof Blob || entry instanceof ArrayBuffer) {
      blobs += entry instanceof Blob ? entry.size : entry.byteLength;
      return undefined;
    }
    return entry;
  });
  return blobs + encoder.encode(json).byteLength;
}

// The whole moment, including both optional works, has one stable key.
export const commit = (record, consumeDraft) =>
  transact(['memories', 'preferences'], 'readwrite', (store) => {
    store('memories').put(record);
    if (consumeDraft) store('preferences').delete('draft');
  });

// A late response must never insert a missing memory or replace another work.
export async function mergeCaption(id, type, version, lines) {
  let merged = false;
  await transact(['memories'], 'readwrite', store => {
    const table = store('memories'), request = table.get(id);
    request.onsuccess = () => {
      const record = request.result, work = record?.[type];
      if (!work || work.captionVersion !== version || work.hidden || work.captionEdited || work.aiLines) return;
      work.aiLines = lines;
      table.put(record);
      merged = true;
    };
  });
  return merged;
}
