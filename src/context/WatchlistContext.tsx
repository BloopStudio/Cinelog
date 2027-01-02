import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { setMyRating } from "@/services/communityRatings";
import { ensureSignedIn } from "@/services/firebase";
import { backupWatchlist, restoreWatchlist } from "@/services/personalBackup";
import {
  createSharedList as createSharedListRemote,
  joinSharedList as joinSharedListRemote,
  leaveSharedList as leaveSharedListRemote,
  removeRemoteItem,
  setRemoteCurrentSeason,
  setRemoteRuntimeMinutes,
  setRemoteStatus,
  setRemoteWatchedAt,
  subscribeToSharedList,
  upsertRemoteItem,
} from "@/services/sharedList";
import {
  clearCommunityRatingsBackfillDone,
  loadCommunityRatingsBackfillDone,
  loadSharedListId,
  loadWatchedDateFixDone,
  loadWatchlist,
  saveCommunityRatingsBackfillDone,
  saveSharedListId,
  saveWatchedDateFixDone,
  saveWatchlist,
} from "@/services/storage";
import { getDetails, getReleaseDateFloor } from "@/services/tmdb";
import type { MediaType, WatchlistItem, WatchStatus } from "@/types";

export type SyncState = "solo" | "connecting" | "synced" | "unavailable" | "error";

interface WatchlistContextValue {
  items: WatchlistItem[];
  isLoading: boolean;
  sharedListId: string | null;
  syncState: SyncState;
  getItem: (mediaType: MediaType, id: number) => WatchlistItem | undefined;
  upsertItem: (item: Omit<WatchlistItem, "addedAt">) => Promise<void>;
  importItems: (incoming: WatchlistItem[]) => Promise<{ added: number; updated: number }>;
  removeItem: (mediaType: MediaType, id: number) => Promise<void>;
  setStatus: (mediaType: MediaType, id: number, status: WatchStatus) => Promise<void>;
  setRating: (mediaType: MediaType, id: number, rating: number) => Promise<void>;
  setCurrentSeason: (mediaType: MediaType, id: number, season: number) => Promise<void>;
  setWatchedAt: (mediaType: MediaType, id: number, watchedAt: string) => Promise<void>;
  setRuntimeMinutes: (mediaType: MediaType, id: number, runtimeMinutes: number) => Promise<void>;
  createSharedList: () => Promise<string>;
  joinSharedList: (code: string) => Promise<void>;
  leaveSharedList: () => Promise<void>;
}

const WatchlistContext = createContext<WatchlistContextValue | null>(null);

function sameEntry(item: WatchlistItem, mediaType: MediaType, id: number) {
  return item.mediaType === mediaType && item.id === id;
}

export function WatchlistProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<WatchlistItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [sharedListId, setSharedListId] = useState<string | null>(null);
  const [syncState, setSyncState] = useState<SyncState>("solo");

  useEffect(() => {
    Promise.all([loadWatchlist(), loadSharedListId()])
      .then(([storedItems, storedListId]) => {
        setItems(storedItems);
        setSharedListId(storedListId);
      })
      .finally(() => setIsLoading(false));
  }, []);

  useEffect(() => {
    if (!isLoading) {
      saveWatchlist(items);
    }
  }, [items, isLoading]);

  // Prototype "beta" : sur un appareil neuf (réinstallation ou changement
  // de téléphone) sans code de liste partagée, le stockage local démarre
  // vide — on tente alors de récupérer la dernière sauvegarde en ligne.
  // restoredRef dedupe cette tentative à une seule fois par montage, pour
  // ne pas re-déclencher un appel réseau à chaque fois que `items` reste
  // vide (ex: un nouvel utilisateur qui n'a vraiment encore rien ajouté).
  const restoredRef = useRef(false);
  // Le backfill des notes (plus bas) a besoin de savoir que cette tentative
  // de restauration est bien terminée avant de décider qu'il n'y a "rien à
  // backfiller" — sinon, sur un appareil neuf, il risque de s'exécuter sur
  // `items` encore vide (avant que restoreWatchlist n'ait eu le temps de le
  // remplir) et de se marquer "fait" pour toujours sans avoir rien renvoyé.
  const [restoreSettled, setRestoreSettled] = useState(false);
  useEffect(() => {
    if (isLoading || restoredRef.current) return;

    if (sharedListId || items.length > 0) {
      restoredRef.current = true;
      // Déféré (pas d'appel setState synchrone dans le corps de l'effet)
      Promise.resolve().then(() => setRestoreSettled(true));
      return;
    }
    restoredRef.current = true;

    restoreWatchlist()
      .then((restored) => {
        if (restored && restored.length > 0) setItems(restored);
      })
      .catch(() => {
        // silencieux : l'utilisateur garde simplement sa liste locale vide
      })
      .finally(() => setRestoreSettled(true));
  }, [isLoading, sharedListId, items.length]);

  // Sauvegarde automatique en ligne de la liste perso (prototype "beta"),
  // pour tout le monde — pas seulement les utilisateurs de "Partager ma
  // liste", qui ont déjà leur propre synchro via `sharedListId`. Debounced
  // pour ne pas écrire à chaque frappe/changement rapide (ex: plusieurs
  // notes mises à la suite).
  useEffect(() => {
    if (isLoading || sharedListId) return;
    const timeout = setTimeout(() => {
      backupWatchlist(items).catch(() => {
        // silencieux : la sauvegarde en ligne réessaiera au prochain changement
      });
    }, 2000);
    return () => clearTimeout(timeout);
  }, [items, isLoading, sharedListId]);

  // Once a shared list is joined/created, its id is cached locally (see
  // saveSharedListId) so this reconnects automatically on every launch —
  // no need to re-enter the code. On a fresh app process, Firebase Auth's
  // anonymous session must be explicitly restored (ensureSignedIn) before
  // subscribing: Firestore treats an app with no Auth instance registered
  // as unauthenticated, and the security rules silently reject every read.
  useEffect(() => {
    if (!sharedListId) {
      setSyncState("solo");
      return;
    }
    setSyncState("connecting");
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    ensureSignedIn()
      .then(() => {
        if (cancelled) return;
        unsubscribe = subscribeToSharedList(
          sharedListId,
          (remoteItems) => {
            // Prototype "beta" : "rating" reste propre à chaque membre (voir
            // communityRatings.ts) — un film partagé a un statut/une date
            // vue en commun, mais pas "la" note : la valeur distante de ce
            // champ est ignorée pour ne jamais écraser la note perso de ce
            // membre avec celle d'un autre.
            setItems((prev) =>
              remoteItems.map((remote) => ({
                ...remote,
                rating: prev.find((entry) => sameEntry(entry, remote.mediaType, remote.id))?.rating ?? 0,
              }))
            );
            setSyncState("synced");
          },
          // "permission-denied" here means the security rules refused the
          // read — in practice because this list (or this device's
          // membership in it) no longer exists server-side, not a transient
          // network issue. Surfaced separately so the UI can say exactly
          // that instead of a generic "connection error" the user can't
          // act on.
          (error) => setSyncState(error.code === "permission-denied" ? "unavailable" : "error")
        );
      })
      .catch(() => setSyncState("error"));

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [sharedListId]);

  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  const [backfillRequest, setBackfillRequest] = useState(0);

  const value = useMemo<WatchlistContextValue>(
    () => ({
      items,
      isLoading,
      sharedListId,
      syncState,
      getItem: (mediaType, id) => items.find((item) => sameEntry(item, mediaType, id)),
      upsertItem: async (item) => {
        const existing = items.find((entry) => sameEntry(entry, item.mediaType, item.id));
        const merged: WatchlistItem = existing
          ? { ...existing, ...item }
          : { ...item, addedAt: new Date().toISOString() };

        setItems((prev) => {
          const has = prev.some((entry) => sameEntry(entry, item.mediaType, item.id));
          return has
            ? prev.map((entry) => (sameEntry(entry, item.mediaType, item.id) ? merged : entry))
            : [...prev, merged];
        });

        if (sharedListId) await upsertRemoteItem(sharedListId, merged);
      },
      importItems: async (incoming) => {
        // Relance le rattrapage de la moyenne communautaire, qui retente au
        // prochain lancement si un envoi échoue.
        await clearCommunityRatingsBackfillDone();

        // L'analyse peut durer plusieurs minutes : on fusionne avec la liste
        // actuelle, pas avec celle du moment où l'écran a été ouvert.
        const current = itemsRef.current;
        const changed: WatchlistItem[] = [];
        let added = 0;
        for (const item of incoming) {
          const existing = current.find((entry) => sameEntry(entry, item.mediaType, item.id));
          if (!existing) {
            added++;
            changed.push(item);
            continue;
          }
          // Ce qui a été saisi dans CinéLog a priorité sur l'import.
          const merged: WatchlistItem = {
            ...existing,
            status: item.status === "watched" ? "watched" : existing.status,
            rating: existing.rating > 0 ? existing.rating : item.rating,
            watchedAt: existing.watchedAt ?? item.watchedAt,
          };
          if (
            merged.status !== existing.status ||
            merged.rating !== existing.rating ||
            merged.watchedAt !== existing.watchedAt
          ) {
            changed.push(merged);
          }
        }

        setItems((prev) => {
          const byKey = new Map(prev.map((entry) => [`${entry.mediaType}-${entry.id}`, entry]));
          for (const item of changed) byKey.set(`${item.mediaType}-${item.id}`, item);
          return [...byKey.values()];
        });
        setBackfillRequest((request) => request + 1);

        if (sharedListId) {
          // Toutes les écritures partent d'un coup, pour que la synchro ne
          // reçoive pas un état partiel de la liste.
          await Promise.all(changed.map((item) => upsertRemoteItem(sharedListId, item)));
        }
        return { added, updated: changed.length - added };
      },
      removeItem: async (mediaType, id) => {
        setItems((prev) => prev.filter((entry) => !sameEntry(entry, mediaType, id)));
        if (sharedListId) await removeRemoteItem(sharedListId, mediaType, id);
      },
      setStatus: async (mediaType, id, status) => {
        // First time a title is marked "watched", stamp today as the
        // watched date so it shows up in the journal — the user can still
        // change it afterwards (setWatchedAt), this is just a sane default.
        const existing = items.find((entry) => sameEntry(entry, mediaType, id));
        const shouldStampWatchedAt = status === "watched" && !existing?.watchedAt;
        const watchedAt = new Date().toISOString();

        setItems((prev) =>
          prev.map((entry) =>
            sameEntry(entry, mediaType, id)
              ? { ...entry, status, ...(shouldStampWatchedAt ? { watchedAt } : {}) }
              : entry
          )
        );

        if (sharedListId) {
          await setRemoteStatus(sharedListId, mediaType, id, status);
          if (shouldStampWatchedAt) {
            await setRemoteWatchedAt(sharedListId, mediaType, id, watchedAt);
          }
        }
      },
      setRating: async (mediaType, id, rating) => {
        // Prototype "beta" : la note reste propre à chaque membre d'une
        // liste partagée (chacun la sienne, voir communityRatings.ts) — on
        // ne l'écrit plus sur le document partagé (qui serait sinon
        // écrasée par la prochaine personne qui note ce même titre).
        setItems((prev) =>
          prev.map((entry) => (sameEntry(entry, mediaType, id) ? { ...entry, rating } : entry))
        );
      },
      setCurrentSeason: async (mediaType, id, season) => {
        setItems((prev) =>
          prev.map((entry) =>
            sameEntry(entry, mediaType, id) ? { ...entry, currentSeason: season } : entry
          )
        );
        if (sharedListId) await setRemoteCurrentSeason(sharedListId, mediaType, id, season);
      },
      setWatchedAt: async (mediaType, id, watchedAt) => {
        setItems((prev) =>
          prev.map((entry) => (sameEntry(entry, mediaType, id) ? { ...entry, watchedAt } : entry))
        );
        if (sharedListId) await setRemoteWatchedAt(sharedListId, mediaType, id, watchedAt);
      },
      setRuntimeMinutes: async (mediaType, id, runtimeMinutes) => {
        setItems((prev) =>
          prev.map((entry) =>
            sameEntry(entry, mediaType, id) ? { ...entry, runtimeMinutes } : entry
          )
        );
        if (sharedListId) {
          await setRemoteRuntimeMinutes(sharedListId, mediaType, id, runtimeMinutes);
        }
      },
      createSharedList: async () => {
        const code = await createSharedListRemote(items);
        await saveSharedListId(code);
        setSharedListId(code);
        return code;
      },
      joinSharedList: async (code) => {
        const mergedItems = await joinSharedListRemote(code, items);
        const normalizedCode = code.trim().toUpperCase();
        await saveSharedListId(normalizedCode);
        // Prototype "beta" : garde sa propre note (ou 0 si jamais notée)
        // plutôt que celle, potentiellement d'un autre membre, qui vient
        // avec le document partagé — voir subscribeToSharedList plus haut.
        setItems(
          mergedItems.map((item) => ({
            ...item,
            rating: items.find((entry) => sameEntry(entry, item.mediaType, item.id))?.rating ?? 0,
          }))
        );
        setSharedListId(normalizedCode);
      },
      leaveSharedList: async () => {
        if (sharedListId) await leaveSharedListRemote(sharedListId);
        await saveSharedListId(null);
        setSharedListId(null);
      },
    }),
    [items, isLoading, sharedListId, syncState]
  );

  // One-time correction for watchedAt dates saved before the "can't be
  // earlier than the release date" rule existed (see the details screen's
  // date picker). Runs once ever per device, tracked by a persisted flag —
  // this is a migration, not an ongoing check, so it never re-fetches
  // titles that are already known-correct.
  useEffect(() => {
    if (isLoading) return;
    let cancelled = false;

    (async () => {
      if (await loadWatchedDateFixDone()) return;

      const candidates = items.filter((item) => item.status === "watched" && item.watchedAt);
      for (const item of candidates) {
        if (cancelled) return;
        try {
          const details = await getDetails(item.mediaType, item.id);
          const floor = getReleaseDateFloor(details);
          const watched = item.watchedAt ? new Date(item.watchedAt) : null;
          if (floor && watched && watched < floor) {
            const noon = new Date(floor.getFullYear(), floor.getMonth(), floor.getDate(), 12);
            await value.setWatchedAt(item.mediaType, item.id, noon.toISOString());
          }
        } catch {
          // best-effort : un échec sur un titre ne bloque pas les autres
        }
      }

      if (!cancelled) await saveWatchedDateFixDone();
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading]);

  // One-time backfill : les notes déjà mises avant que la moyenne
  // communautaire n'existe doivent y compter sans que l'utilisateur ait à
  // re-noter quoi que ce soit. setMyRating ajuste par différence avec la
  // contribution précédente de cet utilisateur (voir communityRatings.ts),
  // donc le rejouer n'importe plus qu'une fois est sans risque — mais le
  // flag évite quand même de refaire ces écritures à chaque lancement.
  // Attend restoreSettled (pas seulement isLoading) : sur un appareil neuf,
  // `items` est encore vide tant que la restauration en ligne n'a pas
  // répondu, et backfiller sur une liste vide marquerait ce correctif
  // "fait" pour toujours sans avoir rien renvoyé.
  useEffect(() => {
    if (isLoading || !restoreSettled) return;
    let cancelled = false;

    (async () => {
      if (await loadCommunityRatingsBackfillDone()) return;

      // Écritures espacées (pas en rafale) : une transaction par titre déjà
      // noté, l'une après l'autre sur CET appareil — pour rester gentil
      // avec Firestore même le jour où ce correctif touche tous les
      // utilisateurs en prod d'un coup (ex: titres très populaires notés
      // par beaucoup de monde en même temps).
      let hadFailure = false;
      const rated = items.filter((item) => item.rating > 0);
      for (const item of rated) {
        if (cancelled) return;
        try {
          await setMyRating(item.mediaType, item.id, item.rating);
        } catch {
          // Pas bloquant pour les autres titres, mais on ne doit pas se
          // marquer "fait" ci-dessous : sinon ce titre ne sera plus jamais
          // retenté (ex: écriture refusée parce que les règles Firestore ne
          // sont pas encore en place au moment précis de ce lancement).
          hadFailure = true;
        }
        await new Promise((resolve) => setTimeout(resolve, 300));
      }

      if (!cancelled && !hadFailure) await saveCommunityRatingsBackfillDone();
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, restoreSettled, backfillRequest]);

  return <WatchlistContext.Provider value={value}>{children}</WatchlistContext.Provider>;
}

export function useWatchlist() {
  const context = useContext(WatchlistContext);
  if (!context) {
    throw new Error("useWatchlist doit être utilisé à l'intérieur de WatchlistProvider");
  }
  return context;
}
