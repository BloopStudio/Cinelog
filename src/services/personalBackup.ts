import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";

import { ensureSignedIn, getFirebaseDb } from "@/services/firebase";
import type { WatchlistItem } from "@/types";

// Prototype "beta" : sauvegarde automatique de la liste perso, pour tous
// les utilisateurs (pas seulement ceux qui activent "Partager ma liste")
// — sert à récupérer sa liste après un changement de téléphone ou une
// réinstallation, sans code à ressaisir. Collection "beta_backups",
// séparée de "lists" (utilisée par "Partager ma liste" en prod).
const BACKUPS_COLLECTION = "beta_backups";

export async function backupWatchlist(items: WatchlistItem[]): Promise<void> {
  const user = await ensureSignedIn();
  await setDoc(doc(getFirebaseDb(), BACKUPS_COLLECTION, user.uid), {
    items,
    updatedAt: serverTimestamp(),
  });
}

export async function restoreWatchlist(): Promise<WatchlistItem[] | null> {
  const user = await ensureSignedIn();
  const snap = await getDoc(doc(getFirebaseDb(), BACKUPS_COLLECTION, user.uid));
  if (!snap.exists()) return null;
  const items = snap.data().items as WatchlistItem[] | undefined;
  return items ?? null;
}
