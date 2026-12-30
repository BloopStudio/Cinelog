import { Ionicons } from "@expo/vector-icons";
import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, Modal, Platform, Pressable, ScrollView, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";

import { FilmstripLoader } from "@/components/FilmstripLoader";
import { PosterTile } from "@/components/PosterTile";
import { PressScale } from "@/components/PressScale";
import { RatingStars } from "@/components/RatingStars";
import { posterTransition } from "@/constants/sharedTransitions";
import { STATUS_LABELS, STATUS_ORDER } from "@/constants/status";
import { useToast } from "@/context/ToastContext";
import { useWatchlist } from "@/context/WatchlistContext";
import {
  clearMyRating,
  setMyRating,
  subscribeToCommunityRating,
  type CommunityRating,
} from "@/services/communityRatings";
import {
  estimateRuntimeMinutes,
  getCollectionMovies,
  getDetails,
  getReleaseDateFloor,
  posterUrl,
  providerLogoUrl,
  WATCH_PROVIDER_REGION,
} from "@/services/tmdb";
import type { MediaType, TMDBDetails, TMDBSearchResult, WatchStatus } from "@/types";

const AnimatedImage = Animated.createAnimatedComponent(Image);

function formatWatchedDate(iso: string | undefined): string {
  return (iso ? new Date(iso) : new Date()).toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export default function DetailsScreen() {
  const params = useLocalSearchParams<{ mediaType: string; id: string }>();
  const mediaType = params.mediaType as MediaType;
  const id = Number(params.id);

  const { getItem, upsertItem, removeItem, setStatus, setRating, setCurrentSeason, setWatchedAt } =
    useWatchlist();
  const { showToast } = useToast();
  const [details, setDetails] = useState<TMDBDetails | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [collectionMovies, setCollectionMovies] = useState<TMDBSearchResult[]>([]);
  const [isDateModalVisible, setIsDateModalVisible] = useState(false);
  const [draftDate, setDraftDate] = useState(() => new Date());
  // Prototype "beta" : moyenne communautaire pour ce titre, mise à jour en
  // direct pendant que d'autres utilisateurs notent le même film/série.
  const [communityRating, setCommunityRating] = useState<CommunityRating>({
    average: null,
    count: 0,
  });

  const listItem = getItem(mediaType, id);

  useEffect(() => {
    return subscribeToCommunityRating(mediaType, id, setCommunityRating, () => {
      // silencieux : la moyenne communautaire reste simplement absente de l'écran
    });
  }, [mediaType, id]);

  const commitWatchedDate = async (date: Date) => {
    const floor = details && getReleaseDateFloor(details);
    const base = floor && date < floor ? floor : date;
    const noon = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 12);
    await setWatchedAt(mediaType, id, noon.toISOString());
  };

  const openDateModal = () => {
    const initial = listItem?.watchedAt ? new Date(listItem.watchedAt) : new Date();
    const floor = details && getReleaseDateFloor(details);
    const value = floor && initial < floor ? floor : initial;

    // Android's date picker is a native dialog opened imperatively — no
    // modal of our own to render or manage. iOS renders the picker inline,
    // so it needs a container with its own confirm/cancel.
    if (Platform.OS === "android") {
      DateTimePickerAndroid.open({
        value,
        mode: "date",
        display: "calendar",
        minimumDate: floor ?? undefined,
        maximumDate: new Date(),
        positiveButton: { label: "Valider", textColor: "#E63946" },
        negativeButton: { label: "Annuler", textColor: "#9AA5B1" },
        onValueChange: (_event, date) => {
          void commitWatchedDate(date);
        },
      });
      return;
    }

    setDraftDate(value);
    setIsDateModalVisible(true);
  };

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    getDetails(mediaType, id)
      .then((data) => {
        if (!cancelled) setDetails(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Erreur de chargement");
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mediaType, id]);

  const collectionId = details?.belongs_to_collection?.id;
  useEffect(() => {
    if (!collectionId) {
      setCollectionMovies([]);
      return;
    }
    let cancelled = false;
    getCollectionMovies(collectionId)
      .then((movies) => {
        if (!cancelled) setCollectionMovies(movies);
      })
      .catch(() => {
        if (!cancelled) setCollectionMovies([]);
      });
    return () => {
      cancelled = true;
    };
  }, [collectionId]);

  const title = details?.title ?? details?.name ?? "";
  const year = (details?.release_date ?? details?.first_air_date ?? "").slice(0, 4);

  const handleStatusPress = async (status: WatchStatus) => {
    if (!details) return;
    if (listItem) {
      await setStatus(mediaType, id, status);
    } else {
      await upsertItem({
        id,
        mediaType,
        title,
        posterPath: details.poster_path,
        overview: details.overview,
        releaseDate: details.release_date ?? details.first_air_date ?? "",
        status,
        rating: 0,
        genres: details.genres?.map((genre) => genre.name) ?? [],
        runtimeMinutes: await estimateRuntimeMinutes(details, mediaType),
      });
      showToast("Ajouté à ta liste");
    }
  };

  const handleRatingChange = async (rating: number) => {
    if (!details) return;
    if (listItem) {
      await setRating(mediaType, id, rating);
    } else {
      await upsertItem({
        id,
        mediaType,
        title,
        posterPath: details.poster_path,
        overview: details.overview,
        releaseDate: details.release_date ?? details.first_air_date ?? "",
        status: "to_watch",
        rating,
        genres: details.genres?.map((genre) => genre.name) ?? [],
        runtimeMinutes: await estimateRuntimeMinutes(details, mediaType),
      });
    }

    // Prototype "beta" : répercute la note sur l'agrégat communautaire, en
    // best-effort — un échec réseau ne doit pas bloquer la note locale.
    (rating > 0 ? setMyRating(mediaType, id, rating) : clearMyRating(mediaType, id)).catch(() => {
      // silencieux : la note locale est déjà enregistrée, seule la moyenne
      // communautaire n'est pas à jour pour cette fois
    });
  };

  const handleSeasonChange = async (season: number) => {
    if (!details) return;
    if (listItem) {
      await setCurrentSeason(mediaType, id, season);
    } else {
      await upsertItem({
        id,
        mediaType,
        title,
        posterPath: details.poster_path,
        overview: details.overview,
        releaseDate: details.release_date ?? details.first_air_date ?? "",
        status: "watching",
        rating: 0,
        genres: details.genres?.map((genre) => genre.name) ?? [],
        runtimeMinutes: await estimateRuntimeMinutes(details, mediaType),
        currentSeason: season,
      });
    }
  };

  if (isLoading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <FilmstripLoader color="#E63946" size={36} />
      </View>
    );
  }

  if (error || !details) {
    return (
      <View className="flex-1 items-center justify-center gap-2 bg-background px-8">
        <Ionicons name="alert-circle-outline" size={40} color="#4A5568" />
        <Text className="text-center text-text-secondary">{error ?? "Introuvable"}</Text>
      </View>
    );
  }

  const providerRegion = details["watch/providers"]?.results?.[WATCH_PROVIDER_REGION];
  const providers = providerRegion?.flatrate ?? providerRegion?.rent ?? providerRegion?.buy;

  const releaseFloor = getReleaseDateFloor(details);

  return (
    <View className="flex-1 bg-background">
      <ScrollView bounces={false}>
        <View className="relative">
          <AnimatedImage
            source={posterUrl(details.poster_path, "w500") ?? undefined}
            sharedTransitionTag={`poster-${mediaType}-${id}`}
            sharedTransitionStyle={posterTransition}
            // Plain style, not className: see PosterTile for why.
            style={{ width: "100%", height: 420, backgroundColor: "#1E2630" }}
            contentFit="cover"
          />
          <View className="absolute bottom-0 left-0 right-0 h-24 bg-background/0" />
        </View>

        <SafeAreaView edges={["bottom"]} className="-mt-6 rounded-t-3xl bg-background px-5 pt-6">
          <Text className="text-2xl font-bold text-text-primary">{title}</Text>
          <Text className="mt-1 text-sm text-text-secondary">
            {year} · {mediaType === "movie" ? "Film" : "Série"}
            {details.runtime ? ` · ${details.runtime} min` : ""}
            {details.number_of_seasons
              ? ` · ${details.number_of_seasons} saison(s)`
              : ""}
            {details.number_of_episodes ? ` · ${details.number_of_episodes} épisodes` : ""}
          </Text>

          {details.genres?.length ? (
            <Text className="mt-1 text-sm text-text-secondary">
              {details.genres.map((genre) => genre.name).join(" · ")}
            </Text>
          ) : null}

          <View className="mt-5">
            <Text className="mb-2 text-sm font-semibold text-text-secondary">Ma note</Text>
            <RatingStars rating={listItem?.rating ?? 0} onChange={handleRatingChange} size={28} />
            <Text className="mt-2 text-xs text-text-secondary">
              {communityRating.count > 0
                ? `Moyenne communautaire : ${communityRating.average!.toFixed(1)} (${communityRating.count} avis)`
                : "Pas encore d'avis communautaire (bêta)"}
            </Text>
          </View>

          <View className="mt-5">
            <Text className="mb-2 text-sm font-semibold text-text-secondary">Statut</Text>
            <View className="flex-row gap-2">
              {STATUS_ORDER.map((status) => {
                const active = listItem?.status === status;
                return (
                  <PressScale
                    key={status}
                    onPress={() => handleStatusPress(status)}
                    className={`flex-1 items-center rounded-xl py-2.5 ${
                      active ? "bg-primary" : "bg-surface"
                    }`}
                  >
                    <Text
                      className={`text-sm font-semibold ${
                        active ? "text-white" : "text-text-secondary"
                      }`}
                    >
                      {STATUS_LABELS[status]}
                    </Text>
                  </PressScale>
                );
              })}
            </View>
          </View>

          {listItem?.status === "watched" ? (
            <View className="mt-5">
              <Text className="mb-2 text-sm font-semibold text-text-secondary">Vu le</Text>
              <Pressable
                onPress={openDateModal}
                className="flex-row items-center justify-between rounded-xl bg-surface px-3.5 py-3"
              >
                <Text className="text-sm text-text-primary">
                  {formatWatchedDate(listItem.watchedAt)}
                </Text>
                <Ionicons name="calendar-outline" size={18} color="#9AA5B1" />
              </Pressable>
            </View>
          ) : null}

          {mediaType === "tv" && details.number_of_seasons ? (
            <View className="mt-5">
              <Text className="mb-2 text-sm font-semibold text-text-secondary">Saison en cours</Text>
              <View className="flex-row flex-wrap gap-2">
                {Array.from({ length: details.number_of_seasons }, (_, i) => i + 1).map(
                  (season) => {
                    const active = listItem?.currentSeason === season;
                    const episodeCount = details.seasons?.find(
                      (s) => s.season_number === season
                    )?.episode_count;
                    return (
                      <PressScale
                        key={season}
                        onPress={() => handleSeasonChange(season)}
                        className={`rounded-full px-3.5 py-2 ${
                          active ? "bg-primary" : "bg-surface"
                        }`}
                      >
                        <Text
                          className={`text-xs font-semibold ${
                            active ? "text-white" : "text-text-secondary"
                          }`}
                        >
                          Saison {season}
                          {episodeCount ? ` · ${episodeCount} ép.` : ""}
                        </Text>
                      </PressScale>
                    );
                  }
                )}
              </View>
            </View>
          ) : null}

          <View className="mt-5">
            <Text className="mb-2 text-sm font-semibold text-text-secondary">Synopsis</Text>
            <Text className="text-sm leading-5 text-text-primary">
              {details.overview || "Pas de synopsis disponible."}
            </Text>
          </View>

          {providers?.length ? (
            <View className="mt-5">
              <Text className="mb-2 text-sm font-semibold text-text-secondary">
                {providerRegion?.flatrate ? "Disponible sur" : "Disponible à la location/achat"}
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {providers.map((provider) => (
                  <View
                    key={provider.provider_id}
                    className="flex-row items-center gap-2 rounded-xl bg-surface px-3 py-2"
                  >
                    <Image
                      source={providerLogoUrl(provider.logo_path) ?? undefined}
                      style={{ width: 22, height: 22, borderRadius: 6 }}
                      contentFit="cover"
                      className="bg-surface-alt"
                    />
                    <Text className="text-xs font-semibold text-text-primary">
                      {provider.provider_name}
                    </Text>
                  </View>
                ))}
              </View>
              <Pressable
                onPress={() => Linking.openURL(providerRegion?.link ?? "https://www.themoviedb.org")}
              >
                <Text className="mt-2 text-[11px] text-text-secondary">
                  Données fournies par JustWatch, via TMDB
                </Text>
              </Pressable>
            </View>
          ) : null}

          {details.credits?.cast?.length ? (
            <View className="mt-5">
              <Text className="mb-2 text-sm font-semibold text-text-secondary">Casting</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                className="-mx-5"
                contentContainerStyle={{ paddingHorizontal: 20, gap: 12 }}
              >
                {details.credits.cast.slice(0, 15).map((actor) => (
                  <Pressable
                    key={actor.id}
                    onPress={() => router.push(`/actor/${actor.id}`)}
                    className="w-20"
                  >
                    <Image
                      source={posterUrl(actor.profile_path, "w185") ?? undefined}
                      style={{ width: 80, height: 80, borderRadius: 40 }}
                      contentFit="cover"
                      className="bg-surface-alt"
                    />
                    <Text numberOfLines={2} className="mt-1.5 text-xs font-semibold text-text-primary">
                      {actor.name}
                    </Text>
                    <Text numberOfLines={1} className="text-[11px] text-text-secondary">
                      {actor.character}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          ) : null}

          {collectionMovies.length > 1 ? (
            <View className="mt-5">
              <Text className="mb-2 text-sm font-semibold text-text-secondary">
                {details.belongs_to_collection?.name ?? "Cette saga"}
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                className="-mx-5"
                contentContainerStyle={{ paddingHorizontal: 20, gap: 12 }}
              >
                {collectionMovies.map((movie) => (
                  <PosterTile
                    key={movie.id}
                    title={movie.title ?? "Sans titre"}
                    posterPath={movie.poster_path}
                    subtitle={movie.release_date?.slice(0, 4)}
                    onPress={() => router.push(`/details/movie/${movie.id}`)}
                    width={92}
                    transitionTag={
                      movie.id === id ? undefined : `poster-movie-${movie.id}`
                    }
                  />
                ))}
              </ScrollView>
            </View>
          ) : null}

          {listItem ? (
            <Pressable
              onPress={async () => {
                await removeItem(mediaType, id);
                clearMyRating(mediaType, id).catch(() => {
                  // silencieux : le retrait local a déjà eu lieu
                });
                showToast("Retiré de ta liste");
                router.back();
              }}
              className="mb-8 mt-6 flex-row items-center justify-center gap-2 rounded-xl bg-surface py-3"
            >
              <Ionicons name="trash-outline" size={18} color="#E63946" />
              <Text className="font-semibold text-primary">Retirer de ma liste</Text>
            </Pressable>
          ) : (
            <View className="mb-8 mt-6" />
          )}
        </SafeAreaView>
      </ScrollView>

      {Platform.OS === "ios" ? (
        <Modal
          visible={isDateModalVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setIsDateModalVisible(false)}
        >
          <View className="flex-1 items-center justify-center bg-black/60 px-8">
            <View className="w-full rounded-2xl bg-surface p-5">
              <Text className="mb-4 text-center text-base font-semibold text-text-primary">
                Date de visionnage
              </Text>
              <DateTimePicker
                value={draftDate}
                mode="date"
                display="inline"
                minimumDate={releaseFloor ?? undefined}
                maximumDate={new Date()}
                onValueChange={(_event, date) => setDraftDate(date)}
              />
              <View className="mt-6 flex-row gap-2">
                <Pressable
                  onPress={() => setIsDateModalVisible(false)}
                  className="flex-1 items-center rounded-xl bg-background py-3"
                >
                  <Text className="text-sm font-semibold text-text-secondary">Annuler</Text>
                </Pressable>
                <Pressable
                  onPress={async () => {
                    await commitWatchedDate(draftDate);
                    setIsDateModalVisible(false);
                  }}
                  className="flex-1 items-center rounded-xl bg-primary py-3"
                >
                  <Text className="text-sm font-semibold text-white">Valider</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}
