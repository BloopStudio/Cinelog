import AsyncStorage from "@react-native-async-storage/async-storage";

import type { WatchlistItem } from "@/types";

const WATCHLIST_KEY = "@cinelog/watchlist";
const SHARED_LIST_ID_KEY = "@cinelog/shared-list-id";
const WATCHED_DATE_FIX_KEY = "@cinelog/watched-date-fix-v1";
// v2 : la v1 pouvait se marquer "faite" même quand aucune note n'avait pu
// être envoyée (ex: écriture Firestore en échec) — la clé change pour que
// tout le monde retente, cette fois avec la retenue du flag corrigée (voir
// WatchlistContext.tsx).
const COMMUNITY_RATINGS_BACKFILL_KEY = "@cinelog/community-ratings-backfill-v2";

export async function loadWatchlist(): Promise<WatchlistItem[]> {
  const raw = await AsyncStorage.getItem(WATCHLIST_KEY);
  if (!raw) return [];
  try {
    return JSON.parse(raw) as WatchlistItem[];
  } catch {
    return [];
  }
}

export async function saveWatchlist(items: WatchlistItem[]): Promise<void> {
  await AsyncStorage.setItem(WATCHLIST_KEY, JSON.stringify(items));
}

export async function loadSharedListId(): Promise<string | null> {
  return AsyncStorage.getItem(SHARED_LIST_ID_KEY);
}

export async function saveSharedListId(listId: string | null): Promise<void> {
  if (listId) {
    await AsyncStorage.setItem(SHARED_LIST_ID_KEY, listId);
  } else {
    await AsyncStorage.removeItem(SHARED_LIST_ID_KEY);
  }
}

// One-shot migration flag: corrects watchedAt dates saved before the
// "can't be earlier than the release date" rule existed. Only ever needs
// to run once per device.
export async function loadWatchedDateFixDone(): Promise<boolean> {
  return (await AsyncStorage.getItem(WATCHED_DATE_FIX_KEY)) === "true";
}

export async function saveWatchedDateFixDone(): Promise<void> {
  await AsyncStorage.setItem(WATCHED_DATE_FIX_KEY, "true");
}

// One-shot migration flag: reports every already-rated title into the
// community rating aggregate once, so ratings set before that feature
// existed count toward the average without the user re-rating anything.
export async function loadCommunityRatingsBackfillDone(): Promise<boolean> {
  return (await AsyncStorage.getItem(COMMUNITY_RATINGS_BACKFILL_KEY)) === "true";
}

export async function clearCommunityRatingsBackfillDone(): Promise<void> {
  await AsyncStorage.removeItem(COMMUNITY_RATINGS_BACKFILL_KEY);
}

export async function saveCommunityRatingsBackfillDone(): Promise<void> {
  await AsyncStorage.setItem(COMMUNITY_RATINGS_BACKFILL_KEY, "true");
}
