import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type FirestoreError,
  type Unsubscribe,
} from "firebase/firestore";

import { ensureSignedIn, getFirebaseDb } from "@/services/firebase";
import type { MediaType, WatchlistItem, WatchStatus } from "@/types";

// Excludes visually ambiguous characters (0/O, 1/I).
const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const CODE_LENGTH = 8;

function generateListCode(): string {
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
}

function itemDocId(mediaType: MediaType, id: number) {
  return `${mediaType}-${id}`;
}

// Prototype "beta" : chaque membre garde sa propre note (voir
// communityRatings.ts) — le document partagé ne doit plus porter de
// "rating" qui serait écrasé par le prochain membre à noter ce titre, donc
// on force 0 ici pour ne jamais y écrire une valeur qui aurait l'air
// significative alors qu'elle ne représente la note de personne.
function stripRating(item: WatchlistItem): WatchlistItem {
  return { ...item, rating: 0 };
}

// Firestore's first network round-trip after a cold start (fresh gRPC/
// long-polling channel) is prone to spurious transient failures — the SDK's
// offline write queue can end up delivering the write anyway a moment
// later, but the promise from *that* call already rejected. Retrying the
// exact same, idempotent (overwrite-based) operation is safe and clears up
// most of these without the user having to notice.
class NotFoundError extends Error {}

async function withRetry<T>(operation: () => Promise<T>, attempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      lastError = error;
      if (attempt < attempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, 700 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

export async function createSharedList(items: WatchlistItem[]): Promise<string> {
  const user = await ensureSignedIn();
  const code = generateListCode();
  const db = getFirebaseDb();

  // The "members/{uid}" doc must be committed (and therefore visible to the
  // security rules' exists() check) before any "items" doc is written:
  // exists()/get() inside a rule only see the database state as of the
  // start of the current batch/transaction, never writes staged earlier in
  // that same atomic commit. Writing both in one batch makes the "items"
  // writes fail with "Missing or insufficient permissions." because the
  // membership doc isn't visible yet when the rule for "items" is
  // evaluated. Splitting this into two sequential, awaited batches (same
  // pattern as joinSharedList below) fixes that.
  await withRetry(async () => {
    const setupBatch = writeBatch(db);
    setupBatch.set(doc(db, "lists", code), { code, createdAt: serverTimestamp() });
    setupBatch.set(doc(db, "lists", code, "members", user.uid), { joinedAt: serverTimestamp() });
    await setupBatch.commit();
  });

  if (items.length > 0) {
    await withRetry(async () => {
      const itemsBatch = writeBatch(db);
      items.forEach((item) => {
        itemsBatch.set(
          doc(db, "lists", code, "items", itemDocId(item.mediaType, item.id)),
          stripRating(item)
        );
      });
      await itemsBatch.commit();
    });
  }

  return code;
}

export async function joinSharedList(
  code: string,
  localItems: WatchlistItem[]
): Promise<WatchlistItem[]> {
  const normalizedCode = code.trim().toUpperCase();
  const user = await ensureSignedIn();
  const db = getFirebaseDb();

  return withRetry(async () => {
    const listSnap = await getDoc(doc(db, "lists", normalizedCode));
    if (!listSnap.exists()) {
      throw new NotFoundError("Aucune liste ne correspond à ce code.");
    }

    await setDoc(doc(db, "lists", normalizedCode, "members", user.uid), {
      joinedAt: serverTimestamp(),
    });

    const itemsSnap = await getDocs(collection(db, "lists", normalizedCode, "items"));
    const remoteItems = itemsSnap.docs.map((itemDoc) => itemDoc.data() as WatchlistItem);
    const remoteKeys = new Set(remoteItems.map((item) => itemDocId(item.mediaType, item.id)));

    // Joining a shared list must not silently wipe whatever this device
    // was already tracking locally — anything not already in the shared
    // list gets merged into it instead of discarded.
    const localOnlyItems = localItems.filter(
      (item) => !remoteKeys.has(itemDocId(item.mediaType, item.id))
    );
    if (localOnlyItems.length > 0) {
      const batch = writeBatch(db);
      localOnlyItems.forEach((item) => {
        batch.set(
          doc(db, "lists", normalizedCode, "items", itemDocId(item.mediaType, item.id)),
          stripRating(item)
        );
      });
      await batch.commit();
    }

    return [...remoteItems, ...localOnlyItems];
  });
}

export async function leaveSharedList(listId: string): Promise<void> {
  const user = await ensureSignedIn();
  await deleteDoc(doc(getFirebaseDb(), "lists", listId, "members", user.uid));
}

export function subscribeToSharedList(
  listId: string,
  onItems: (items: WatchlistItem[]) => void,
  onError: (error: FirestoreError) => void
): Unsubscribe {
  return onSnapshot(
    collection(getFirebaseDb(), "lists", listId, "items"),
    (snapshot) => onItems(snapshot.docs.map((itemDoc) => itemDoc.data() as WatchlistItem)),
    onError
  );
}

export async function upsertRemoteItem(listId: string, item: WatchlistItem): Promise<void> {
  await setDoc(
    doc(getFirebaseDb(), "lists", listId, "items", itemDocId(item.mediaType, item.id)),
    stripRating(item)
  );
}

export async function removeRemoteItem(
  listId: string,
  mediaType: MediaType,
  id: number
): Promise<void> {
  await deleteDoc(doc(getFirebaseDb(), "lists", listId, "items", itemDocId(mediaType, id)));
}

export async function setRemoteStatus(
  listId: string,
  mediaType: MediaType,
  id: number,
  status: WatchStatus
): Promise<void> {
  await updateDoc(doc(getFirebaseDb(), "lists", listId, "items", itemDocId(mediaType, id)), {
    status,
  });
}

export async function setRemoteCurrentSeason(
  listId: string,
  mediaType: MediaType,
  id: number,
  currentSeason: number
): Promise<void> {
  await updateDoc(doc(getFirebaseDb(), "lists", listId, "items", itemDocId(mediaType, id)), {
    currentSeason,
  });
}

export async function setRemoteWatchedAt(
  listId: string,
  mediaType: MediaType,
  id: number,
  watchedAt: string
): Promise<void> {
  await updateDoc(doc(getFirebaseDb(), "lists", listId, "items", itemDocId(mediaType, id)), {
    watchedAt,
  });
}

export async function setRemoteRuntimeMinutes(
  listId: string,
  mediaType: MediaType,
  id: number,
  runtimeMinutes: number
): Promise<void> {
  await updateDoc(doc(getFirebaseDb(), "lists", listId, "items", itemDocId(mediaType, id)), {
    runtimeMinutes,
  });
}
