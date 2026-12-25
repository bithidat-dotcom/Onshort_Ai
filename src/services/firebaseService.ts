import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  storage,
} from '../firebase';
import { signInWithPopup, signOut, type User } from 'firebase/auth';

export interface SavedVideoRecord {
  id: string;
  ownerId: string;
  ownerName: string;
  title: string;
  description?: string;
  category: 'movie' | 'kdrama' | 'short' | 'upload';
  visibility: 'public' | 'private';
  aspectRatio: '16:9' | '9:16';
  sourceLanguage: string;
  targetLanguage: string;
  sfxPreset?: string;
  posterUrl?: string;
  storagePath?: string;
  videoUrl?: string;
  durationSec: number;
  fileName: string;
  fileSizeBytes?: number;
  tags?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  const user = result.user;
  const profileRef = doc(db, 'users', user.uid);
  try {
    const existing = await getDoc(profileRef);
    const displayName = (user.displayName || 'Onshort Viewer').slice(0, 80);
    if (!existing.exists()) {
      await setDoc(profileRef, {
        ownerId: user.uid,
        displayName,
        preferredLanguage: 'es',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (existing.data()?.displayName !== displayName) {
      await updateDoc(profileRef, {
        displayName,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    console.debug('Profile sync skipped:', err instanceof Error ? err.message : err);
  }
  return user;
}

export async function logOut(): Promise<void> {
  await signOut(auth);
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 96) || `vid-${Date.now()}`;
}

export async function listPublicVideos(): Promise<SavedVideoRecord[]> {
  const path = 'videos';
  try {
    const q = query(
      collection(db, path),
      where('visibility', '==', 'public'),
      orderBy('createdAt', 'desc'),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SavedVideoRecord, 'id'>) }));
  } catch (err) {
    try {
      const qFallback = query(
        collection(db, path),
        where('visibility', '==', 'public'),
        limit(30)
      );
      const snap = await getDocs(qFallback);
      return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SavedVideoRecord, 'id'>) }));
    } catch {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  }
}

export async function listMyVideos(uid: string): Promise<SavedVideoRecord[]> {
  const path = 'videos';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(30));
    const snap = await getDocs(q);
    const rows = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<SavedVideoRecord, 'id'>),
    }));
    return rows.sort((a, b) => {
      const am = a.createdAt?.toMillis?.() ?? 0;
      const bm = b.createdAt?.toMillis?.() ?? 0;
      return bm - am;
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export interface SaveVideoInput {
  file?: File;
  title: string;
  description: string;
  category: 'movie' | 'kdrama' | 'short' | 'upload';
  visibility: 'public' | 'private';
  aspectRatio: '16:9' | '9:16';
  sourceLanguage: string;
  targetLanguage: string;
  sfxPreset: string;
  posterUrl?: string;
  durationSec: number;
  fileName: string;
  fileSizeBytes: number;
  tags: string;
  onUploadProgress?: (pct: number) => void;
}

export async function saveVideoToFirebase(
  user: User,
  input: SaveVideoInput
): Promise<{ record: SavedVideoRecord; storageUploaded: boolean; storageNote?: string }> {
  const videoId = sanitizeId(`vid-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`);
  const docPath = `videos/${videoId}`;

  let storagePath = '';
  let videoUrl = '';
  let storageUploaded = false;
  let storageNote: string | undefined;

  if (input.file) {
    try {
      const safeFile = input.file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
      storagePath = `videos/${user.uid}/${videoId}/${safeFile}`;
      const storageRef = ref(storage, storagePath);

      await new Promise<void>((resolve, reject) => {
        const task = uploadBytesResumable(storageRef, input.file!, {
          contentType: input.file!.type || 'video/mp4',
        });
        const timeoutId = window.setTimeout(() => {
          try {
            task.cancel();
          } catch {
            // ignore
          }
          reject(new Error('Storage upload timed out'));
        }, 12000);

        task.on(
          'state_changed',
          (snap) => {
            if (snap.totalBytes > 0) {
              input.onUploadProgress?.(Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
            }
          },
          (err) => {
            window.clearTimeout(timeoutId);
            reject(err);
          },
          async () => {
            window.clearTimeout(timeoutId);
            try {
              videoUrl = await getDownloadURL(task.snapshot.ref);
              storageUploaded = true;
              resolve();
            } catch (urlErr) {
              reject(urlErr);
            }
          }
        );
      });
    } catch {
      storagePath = '';
      videoUrl = '';
      storageUploaded = false;
      storageNote = 'Saved video details & dub settings to Firebase Firestore.';
    }
  }

  const payload = {
    ownerId: user.uid,
    ownerName: (user.displayName || 'Onshort Creator').slice(0, 80),
    title: input.title.trim().slice(0, 120) || 'Untitled Video',
    description: input.description.trim().slice(0, 500),
    category: input.category,
    visibility: input.visibility,
    aspectRatio: input.aspectRatio,
    sourceLanguage: input.sourceLanguage.slice(0, 48) || 'Auto-detected',
    targetLanguage: input.targetLanguage.slice(0, 48) || 'Spanish',
    sfxPreset: input.sfxPreset.slice(0, 40) || 'none',
    posterUrl: (input.posterUrl || '').slice(0, 500),
    storagePath: storagePath.slice(0, 400),
    videoUrl: videoUrl.slice(0, 600),
    durationSec: Math.max(0, Math.min(18000, Number(input.durationSec) || 0)),
    fileName: input.fileName.slice(0, 160) || 'video.mp4',
    fileSizeBytes: Math.max(0, Math.min(600000000, Math.round(input.fileSizeBytes || 0))),
    tags: input.tags.trim().slice(0, 160),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'videos', videoId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, docPath);
  }

  return {
    record: {
      id: videoId,
      ...payload,
      createdAt: undefined,
      updatedAt: undefined,
    },
    storageUploaded,
    storageNote,
  };
}

export async function updateVideoTargetSettings(
  videoId: string,
  updates: Partial<
    Pick<
      SavedVideoRecord,
      'title' | 'description' | 'category' | 'visibility' | 'aspectRatio' | 'targetLanguage' | 'sfxPreset' | 'tags'
    >
  >
): Promise<void> {
  const path = `videos/${videoId}`;
  try {
    await updateDoc(doc(db, 'videos', videoId), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteSavedVideo(videoId: string): Promise<void> {
  const path = `videos/${videoId}`;
  try {
    await deleteDoc(doc(db, 'videos', videoId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function toggleLikeVideo(
  userId: string,
  videoId: string,
  shouldLike: boolean
): Promise<void> {
  const path = `videos/${videoId}/likes/${userId}`;
  try {
    if (shouldLike) {
      await setDoc(doc(db, 'videos', videoId, 'likes', userId), {
        userId,
        videoId,
        createdAt: serverTimestamp(),
      });
    } else {
      await deleteDoc(doc(db, 'videos', videoId, 'likes', userId));
    }
  } catch (err) {
    handleFirestoreError(err, shouldLike ? OperationType.CREATE : OperationType.DELETE, path);
  }
}

export async function listMyBookmarks(uid: string): Promise<Set<string>> {
  const path = `users/${uid}/bookmarks`;
  try {
    const q = query(collection(db, 'users', uid, 'bookmarks'), limit(100));
    const snap = await getDocs(q);
    return new Set(snap.docs.map((d) => d.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function toggleBookmarkVideo(
  userId: string,
  videoId: string,
  title: string,
  category: 'movie' | 'kdrama' | 'short' | 'upload',
  shouldSave: boolean
): Promise<void> {
  const path = `users/${userId}/bookmarks/${videoId}`;
  try {
    if (shouldSave) {
      await setDoc(doc(db, 'users', userId, 'bookmarks', videoId), {
        userId,
        videoId,
        title: title.slice(0, 120) || 'Untitled',
        category,
        createdAt: serverTimestamp(),
      });
    } else {
      await deleteDoc(doc(db, 'users', userId, 'bookmarks', videoId));
    }
  } catch (err) {
    handleFirestoreError(err, shouldSave ? OperationType.CREATE : OperationType.DELETE, path);
  }
}
