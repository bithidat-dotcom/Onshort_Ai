import {
  buildRetryJobUpdate,
  getResumableUploadJobs,
  sortUploadJobs,
  type StoredUploadJob,
  type UploadJobRecord,
  type UploadJobStatus,
} from './uploadQueueLogic';

export type { StoredUploadJob, UploadJobRecord, UploadJobStatus };

const DB_NAME = 'onshort_upload_queue_db';
const DB_VERSION = 1;
const STORE_NAME = 'jobs';
const LEGACY_QUEUE_KEY = 'onshort_background_upload_queue_v1';

// Remove legacy localStorage base64 queue key that failed on >5MB videos
function clearLegacyLocalQueue(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(LEGACY_QUEUE_KEY);
    }
  } catch {
    // ignore storage access errors
  }
}

function openQueueDb(): Promise<IDBDatabase> {
  clearLegacyLocalQueue();
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open upload queue database.'));
  });
}

export async function enqueueUploadJob(job: StoredUploadJob): Promise<void> {
  try {
    const db = await openQueueDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(job);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to store upload job.'));
    });
    db.close();
  } catch (err) {
    console.warn('Upload queue enqueue warning:', err instanceof Error ? err.message : err);
  }
}

export async function updateUploadJobStatus(
  id: string,
  patch: Partial<Pick<UploadJobRecord, 'status' | 'progressPercent' | 'errorMessage' | 'updatedAt'>>
): Promise<void> {
  try {
    const db = await openQueueDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const existing = getReq.result as StoredUploadJob | undefined;
        if (existing) {
          store.put({
            ...existing,
            ...patch,
            updatedAt: patch.updatedAt ?? Date.now(),
          });
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to update upload job.'));
    });
    db.close();
  } catch {
    // ignore transient IDB error
  }
}

export async function removeUploadJob(id: string): Promise<void> {
  try {
    const db = await openQueueDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to delete upload job.'));
    });
    db.close();
  } catch {
    // ignore transient IDB error
  }
}

export async function getUploadJob(id: string): Promise<StoredUploadJob | null> {
  try {
    const db = await openQueueDb();
    const record = await new Promise<StoredUploadJob | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as StoredUploadJob) || null);
      req.onerror = () => reject(req.error || new Error('Failed to read upload job.'));
    });
    db.close();
    return record;
  } catch {
    return null;
  }
}

export async function listUploadJobs(): Promise<StoredUploadJob[]> {
  try {
    const db = await openQueueDb();
    const rows = await new Promise<StoredUploadJob[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () =>
        resolve(Array.isArray(req.result) ? (req.result as StoredUploadJob[]) : []);
      req.onerror = () => reject(req.error || new Error('Failed to list upload jobs.'));
    });
    db.close();
    return sortUploadJobs(rows) as StoredUploadJob[];
  } catch {
    return [];
  }
}

export async function listResumableUploadJobs(): Promise<StoredUploadJob[]> {
  const all = await listUploadJobs();
  const ids = new Set(getResumableUploadJobs(all).map((j) => j.id));
  return all.filter((j) => ids.has(j.id));
}

export async function resetJobForRetry(id: string): Promise<StoredUploadJob | null> {
  const existing = await getUploadJob(id);
  if (!existing) return null;
  const retried: StoredUploadJob = {
    ...existing,
    ...buildRetryJobUpdate(existing),
  };
  await enqueueUploadJob(retried);
  return retried;
}

export function jobBlobToFile(job: StoredUploadJob): File {
  if (job.fileBlob instanceof File) return job.fileBlob;
  return new File([job.fileBlob], job.fileName || 'video.mp4', {
    type: job.fileType || job.fileBlob.type || 'video/mp4',
  });
}
