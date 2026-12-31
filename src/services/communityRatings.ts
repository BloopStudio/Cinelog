import {
  doc,
  getDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  type Unsubscribe,
} from "firebase/firestore";

import { ensureSignedIn, getFirebaseDb } from "@/services/firebase";
import type { MediaType } from "@/types";

// Prototype "beta" : moyenne communautaire par film, calculée à partir de
// la note individuelle de chaque utilisateur CinéLog (anonyme, comme
// aujourd'hui). Collections "beta_*" séparées de "lists" (utilisée par
// "Partager ma liste" en prod) — même projet/base Firestore, aucun risque
// pour les données existantes.
const RATINGS_COLLECTION = "beta_ratings";

export interface CommunityRating {
  average: number | null;
  count: number;
}

function ratingDocId(mediaType: MediaType, id: number) {
  return `${mediaType}-${id}`;
}

function toCommunityRating(data: { sum?: number; count?: number } | undefined): CommunityRating {
  const count = data?.count ?? 0;
  const sum = data?.sum ?? 0;
  return { average: count > 0 ? sum / count : null, count };
}

export async function getCommunityRating(
  mediaType: MediaType,
  id: number
): Promise<CommunityRating> {
  const snap = await getDoc(doc(getFirebaseDb(), RATINGS_COLLECTION, ratingDocId(mediaType, id)));
  return toCommunityRating(snap.data());
}

export function subscribeToCommunityRating(
  mediaType: MediaType,
  id: number,
  onRating: (rating: CommunityRating) => void,
  onError: (error: Error) => void
): Unsubscribe {
  return onSnapshot(
    doc(getFirebaseDb(), RATINGS_COLLECTION, ratingDocId(mediaType, id)),
    (snap) => onRating(toCommunityRating(snap.data())),
    onError
  );
}

// Lit la contribution précédente de cet utilisateur (s'il y en a une) pour
// ajuster somme/compte par la différence plutôt que d'additionner la
// nouvelle note — sinon changer sa note de 3 à 5 compterait deux votes au
// lieu de remplacer le seul vote de cet utilisateur.
export async function setMyRating(mediaType: MediaType, id: number, rating: number): Promise<void> {
  if (rating <= 0) return clearMyRating(mediaType, id);
  const user = await ensureSignedIn();
  const db = getFirebaseDb();
  const ratingRef = doc(db, RATINGS_COLLECTION, ratingDocId(mediaType, id));
  const myRatingRef = doc(ratingRef, "users", user.uid);

  await runTransaction(db, async (transaction) => {
    const [aggregateSnap, mySnap] = await Promise.all([
      transaction.get(ratingRef),
      transaction.get(myRatingRef),
    ]);
    const previousRating = (mySnap.data()?.rating as number | undefined) ?? 0;
    const currentSum = (aggregateSnap.data()?.sum as number | undefined) ?? 0;
    const currentCount = (aggregateSnap.data()?.count as number | undefined) ?? 0;

    transaction.set(myRatingRef, { rating, updatedAt: serverTimestamp() });
    transaction.set(
      ratingRef,
      {
        sum: currentSum - previousRating + rating,
        count: previousRating > 0 ? currentCount : currentCount + 1,
      },
      { merge: true }
    );
  });
}

// Retire la contribution de cet utilisateur de l'agrégat (ex: le titre est
// retiré de la liste) plutôt que de laisser un vote obsolète derrière lui.
export async function clearMyRating(mediaType: MediaType, id: number): Promise<void> {
  const user = await ensureSignedIn();
  const db = getFirebaseDb();
  const ratingRef = doc(db, RATINGS_COLLECTION, ratingDocId(mediaType, id));
  const myRatingRef = doc(ratingRef, "users", user.uid);

  await runTransaction(db, async (transaction) => {
    const [aggregateSnap, mySnap] = await Promise.all([
      transaction.get(ratingRef),
      transaction.get(myRatingRef),
    ]);
    const previousRating = (mySnap.data()?.rating as number | undefined) ?? 0;
    if (previousRating === 0) return;

    const currentSum = (aggregateSnap.data()?.sum as number | undefined) ?? 0;
    const currentCount = (aggregateSnap.data()?.count as number | undefined) ?? 0;

    transaction.delete(myRatingRef);
    transaction.set(
      ratingRef,
      { sum: currentSum - previousRating, count: Math.max(0, currentCount - 1) },
      { merge: true }
    );
  });
}
