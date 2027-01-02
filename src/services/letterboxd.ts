import { strFromU8, unzipSync } from "fflate";

import { getDetails, searchMovie } from "@/services/tmdb";
import type { WatchlistItem } from "@/types";

export interface LetterboxdFilm {
  name: string;
  year: number | null;
  status: "watched" | "to_watch";
  rating: number;
  addedAt?: string;
  watchedAt?: string;
}

type CsvKind = "watched" | "ratings" | "diary" | "watchlist";

// CSV standard : champs entre guillemets, virgules et retours à la ligne
// compris, guillemet littéral doublé.
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const source = text.replace(/^\uFEFF/, "");

  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char !== '"') field += char;
      else if (source[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") field += char;
  }
  if (field || row.length) rows.push([...row, field]);

  const [header, ...body] = rows;
  if (!header) return [];
  return body.map((cells) =>
    Object.fromEntries(header.map((column, index) => [column.trim(), (cells[index] ?? "").trim()]))
  );
}

// "2024-03-09" → midi heure locale, pour ne pas glisser d'un jour selon le
// fuseau horaire.
function toIsoDate(value: string | undefined): string | undefined {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return undefined;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12).toISOString();
}

// watched.csv et watchlist.csv ont les mêmes colonnes : seul le nom du
// fichier les distingue.
function csvKind(fileName: string, rows: Record<string, string>[]): CsvKind {
  const columns = rows[0] ?? {};
  if ("Watched Date" in columns) return "diary";
  if ("Rating" in columns) return "ratings";
  return fileName.toLowerCase().includes("watchlist") ? "watchlist" : "watched";
}

/** Accepte le .zip exporté par Letterboxd, ou un seul de ses fichiers CSV. */
export function readLetterboxdExport(fileName: string, bytes: Uint8Array): LetterboxdFilm[] {
  const files: { name: string; text: string }[] = [];

  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    // Uniquement les fichiers à la racine : les dossiers "deleted/" et
    // "orphaned/" de l'export contiennent des entrées supprimées.
    const wanted = unzipSync(bytes, {
      filter: (file) => /^(watched|ratings|diary|watchlist)\.csv$/.test(file.name),
    });
    for (const [name, data] of Object.entries(wanted)) {
      files.push({ name, text: strFromU8(data) });
    }
  } else {
    files.push({ name: fileName, text: strFromU8(bytes) });
  }

  const films = new Map<string, LetterboxdFilm>();

  // "diary" en dernier : sa note et sa date de visionnage sont les plus
  // précises. "watchlist" en premier : un film vu l'emporte sur "à voir".
  const order: CsvKind[] = ["watchlist", "watched", "ratings", "diary"];
  const parsed = files
    .map((file) => {
      const rows = parseCsv(file.text);
      return { kind: csvKind(file.name, rows), rows };
    })
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));

  for (const { kind, rows } of parsed) {
    for (const row of rows) {
      const name = row["Name"];
      if (!name) continue;
      const year = Number(row["Year"]) || null;
      const key = `${name.toLowerCase()}|${year}`;
      const film: LetterboxdFilm = films.get(key) ?? {
        name,
        year,
        status: "to_watch",
        rating: 0,
        addedAt: toIsoDate(row["Date"]),
      };

      if (kind !== "watchlist") film.status = "watched";

      const rating = Number(row["Rating"]);
      if (rating >= 0.5 && rating <= 5) film.rating = rating;

      const watchedAt = toIsoDate(row["Watched Date"]);
      if (watchedAt && (!film.watchedAt || watchedAt > film.watchedAt)) film.watchedAt = watchedAt;

      films.set(key, film);
    }
  }

  return [...films.values()];
}

function normalize(title: string) {
  return title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

// On préfère ne rien importer plutôt qu'un mauvais film : titre identique,
// ou un seul résultat possible pour ce titre et cette année.
async function findMovie(film: LetterboxdFilm) {
  const wanted = normalize(film.name);
  const sameTitle = (movie: { title: string; original_title: string }) =>
    normalize(movie.title) === wanted || normalize(movie.original_title) === wanted;

  const sameYear = await searchMovie(film.name, film.year);
  const exact = sameYear.find(sameTitle);
  if (exact) return exact;
  if (sameYear.length === 1) return sameYear[0];
  if (film.year === null) return undefined;

  // Les années diffèrent parfois d'un an (festival vs sortie en salle).
  const anyYear = await searchMovie(film.name, null);
  return anyYear.find(
    (movie) =>
      sameTitle(movie) &&
      Math.abs(Number(movie.release_date?.slice(0, 4)) - (film.year as number)) <= 1
  );
}

export interface LetterboxdMatches {
  items: WatchlistItem[];
  notFound: string[];
}

/**
 * Retrouve chaque film sur TMDB. `known` évite de recharger la fiche des
 * titres déjà présents dans la liste.
 */
export async function matchLetterboxdFilms(
  films: LetterboxdFilm[],
  known: WatchlistItem[],
  onProgress: (done: number) => void,
  isCancelled: () => boolean
): Promise<LetterboxdMatches> {
  const items = new Map<number, WatchlistItem>();
  const notFound: string[] = [];
  let next = 0;
  let done = 0;

  const resolve = async (film: LetterboxdFilm) => {
    const movie = await findMovie(film);
    if (!movie) return null;

    const existing = known.find((item) => item.mediaType === "movie" && item.id === movie.id);
    const details = existing ? null : await getDetails("movie", movie.id);

    const item: WatchlistItem = {
      id: movie.id,
      mediaType: "movie",
      title: existing?.title ?? details?.title ?? movie.title,
      posterPath: existing?.posterPath ?? details?.poster_path ?? null,
      // Laissé vide : la fiche le recharge depuis TMDB, et des milliers de
      // synopsis dépasseraient la taille maximale du stockage.
      overview: existing?.overview ?? "",
      releaseDate: existing?.releaseDate ?? details?.release_date ?? "",
      status: film.status,
      rating: film.rating,
      addedAt: film.addedAt ?? new Date().toISOString(),
      genres: existing?.genres ?? details?.genres?.map((genre) => genre.name) ?? [],
      runtimeMinutes: existing?.runtimeMinutes ?? details?.runtime,
      watchedAt: film.watchedAt,
    };
    return item;
  };

  // Quatre recherches à la fois : assez rapide, sans saturer TMDB.
  const worker = async () => {
    while (next < films.length && !isCancelled()) {
      const film = films[next++];
      const label = film.year ? `${film.name} (${film.year})` : film.name;
      try {
        const item = await resolve(film).catch(async () => {
          await new Promise((retry) => setTimeout(retry, 1500));
          return resolve(film);
        });
        if (item) items.set(item.id, item);
        else notFound.push(label);
      } catch {
        notFound.push(label);
      }
      onProgress(++done);
    }
  };

  await Promise.all([worker(), worker(), worker(), worker()]);
  return { items: [...items.values()], notFound: notFound.sort() };
}
