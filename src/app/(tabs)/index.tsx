import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  FlatList,
  type LayoutChangeEvent,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";

import { EmptyState } from "@/components/EmptyState";
import { FilmstripLoader } from "@/components/FilmstripLoader";
import { MovieCard } from "@/components/MovieCard";
import { STATUS_LABELS } from "@/constants/status";
import { useToast } from "@/context/ToastContext";
import { useWatchlist } from "@/context/WatchlistContext";
import type { MediaType, WatchStatus } from "@/types";

type Filter = "all" | WatchStatus;
type MediaTypeFilter = "all" | MediaType;
type SortOption = "recent" | "rating" | "title";

const FILTERS: Filter[] = ["all", "watching", "to_watch", "watched"];
const MEDIA_TYPE_FILTERS: { value: MediaTypeFilter; label: string }[] = [
  { value: "all", label: "Tout" },
  { value: "movie", label: "Films" },
  { value: "tv", label: "Séries" },
];
const SORT_OPTIONS: { value: SortOption; label: string }[] = [
  { value: "recent", label: "Récents" },
  { value: "rating", label: "Mieux notés" },
  { value: "title", label: "Titre A-Z" },
];

type ChipRect = { x: number; y: number; width: number; height: number };

// A red pill that slides/resizes to sit behind whichever filter chip is
// active, instead of each chip just flipping its own background — the
// chips are variable width, so the indicator's target rect is whatever
// that chip measured onLayout, not a fixed fraction of the row.
function FilterChips({ filter, onChange }: { filter: Filter; onChange: (value: Filter) => void }) {
  const rects = useRef<Partial<Record<Filter, ChipRect>>>({});
  const left = useSharedValue(0);
  const top = useSharedValue(0);
  const width = useSharedValue(0);
  const height = useSharedValue(0);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const rect = rects.current[filter];
    if (!rect) return;
    left.value = withTiming(rect.x, { duration: 220 });
    top.value = withTiming(rect.y, { duration: 220 });
    width.value = withTiming(rect.width, { duration: 220 });
    height.value = withTiming(rect.height, { duration: 220 });
  }, [filter, left, top, width, height]);

  // Deliberately left/top/width/height, not transform: this indicator has
  // to render as an actual rounded rectangle matching each chip's real
  // size (border-radius reads the laid-out box), and translate+scale of a
  // placeholder box produces an ellipse instead once scaled non-uniformly.
  // A single view re-laying-out on an occasional tap is cheap regardless.
  const indicatorStyle = useAnimatedStyle(() => ({
    position: "absolute",
    left: left.value,
    top: top.value,
    width: width.value,
    height: height.value,
  }));

  const handleLayout = (value: Filter) => (event: LayoutChangeEvent) => {
    const { x, y, width: w, height: h } = event.nativeEvent.layout;
    rects.current[value] = { x, y, width: w, height: h };
    if (value === filter && !ready) {
      left.value = x;
      top.value = y;
      width.value = w;
      height.value = h;
      setReady(true);
    }
  };

  return (
    <View className="flex-row flex-wrap gap-2 px-4" style={{ position: "relative" }}>
      <Animated.View
        className="rounded-full bg-primary"
        style={[indicatorStyle, { opacity: ready ? 1 : 0 }]}
      />
      {FILTERS.map((value) => {
        const active = filter === value;
        return (
          <Pressable
            key={value}
            onLayout={handleLayout(value)}
            onPress={() => onChange(value)}
            className={`rounded-full px-3.5 py-2 ${active ? "" : "bg-surface"}`}
          >
            <Text
              className={`text-xs font-semibold ${active ? "text-white" : "text-text-secondary"}`}
            >
              {value === "all" ? "Tout" : STATUS_LABELS[value]}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export default function WatchlistScreen() {
  const { items, isLoading, removeItem } = useWatchlist();
  const { showToast } = useToast();
  const [filter, setFilter] = useState<Filter>("all");
  const [mediaTypeFilter, setMediaTypeFilter] = useState<MediaTypeFilter>("all");
  const [genreFilter, setGenreFilter] = useState<string | "all">("all");
  const [sort, setSort] = useState<SortOption>("recent");

  const availableGenres = useMemo(() => {
    const genres = new Set<string>();
    items.forEach((item) => item.genres?.forEach((genre) => genres.add(genre)));
    return Array.from(genres).sort((a, b) => a.localeCompare(b));
  }, [items]);

  const filteredItems = useMemo(() => {
    const filtered = items
      .filter((item) => filter === "all" || item.status === filter)
      .filter((item) => mediaTypeFilter === "all" || item.mediaType === mediaTypeFilter)
      .filter((item) => genreFilter === "all" || item.genres?.includes(genreFilter));

    return filtered.sort((a, b) => {
      if (sort === "rating") return (b.rating ?? -1) - (a.rating ?? -1);
      if (sort === "title") return a.title.localeCompare(b.title);
      return new Date(b.addedAt).getTime() - new Date(a.addedAt).getTime();
    });
  }, [items, filter, mediaTypeFilter, genreFilter, sort]);

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-background">
      <View className="flex-row items-start justify-between px-4 pb-2 pt-4">
        <View>
          <Text className="text-2xl font-bold text-text-primary">CinéLog</Text>
          <Text className="text-sm text-text-secondary">
            {filteredItems.length} titre{filteredItems.length > 1 ? "s" : ""} dans ta liste
          </Text>
        </View>
        <View className="flex-row items-center gap-3">
          <Pressable
            onPress={() => router.push("/import")}
            hitSlop={6}
            accessibilityLabel="Importer depuis Letterboxd"
            className="p-1"
          >
            <Ionicons name="download-outline" size={24} color="#9AA5B1" />
          </Pressable>
          <Pressable onPress={() => router.push("/share")} hitSlop={6} className="p-1">
            <Ionicons name="people-outline" size={24} color="#9AA5B1" />
          </Pressable>
        </View>
      </View>

      <View className="gap-3 pb-3 pt-3">
        <FilterChips filter={filter} onChange={setFilter} />

        <View className="flex-row items-center gap-2 px-4">
          {MEDIA_TYPE_FILTERS.map(({ value, label }) => {
            const active = mediaTypeFilter === value;
            return (
              <Pressable
                key={value}
                onPress={() => setMediaTypeFilter(value)}
                className={`rounded-full border px-3.5 py-2 ${
                  active ? "border-accent bg-accent/10" : "border-border bg-transparent"
                }`}
              >
                <Text
                  className={`text-xs font-semibold ${
                    active ? "text-accent" : "text-text-secondary"
                  }`}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}

          {availableGenres.length > 0 ? (
            <View className="h-6 w-px bg-border" />
          ) : null}

          {availableGenres.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8, alignItems: "center" }}
            >
              <Pressable
                onPress={() => setGenreFilter("all")}
                className={`rounded-full border px-3.5 py-2 ${
                  genreFilter === "all"
                    ? "border-accent bg-accent/10"
                    : "border-border bg-transparent"
                }`}
              >
                <Text
                  className={`text-xs font-semibold ${
                    genreFilter === "all" ? "text-accent" : "text-text-secondary"
                  }`}
                >
                  Tous genres
                </Text>
              </Pressable>
              {availableGenres.map((genre) => {
                const active = genreFilter === genre;
                return (
                  <Pressable
                    key={genre}
                    onPress={() => setGenreFilter(active ? "all" : genre)}
                    className={`rounded-full border px-3.5 py-2 ${
                      active ? "border-accent bg-accent/10" : "border-border bg-transparent"
                    }`}
                  >
                    <Text
                      className={`text-xs font-semibold ${
                        active ? "text-accent" : "text-text-secondary"
                      }`}
                    >
                      {genre}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, alignItems: "center", paddingHorizontal: 16 }}
        >
          <Ionicons name="swap-vertical-outline" size={14} color="#9AA5B1" />
          {SORT_OPTIONS.map(({ value, label }) => {
            const active = sort === value;
            return (
              <Pressable
                key={value}
                onPress={() => setSort(value)}
                className={`rounded-full px-3.5 py-2 ${active ? "bg-accent/10" : "bg-transparent"}`}
              >
                <Text
                  className={`text-xs font-semibold ${
                    active ? "text-accent" : "text-text-secondary"
                  }`}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <FilmstripLoader color="#E63946" size={36} />
        </View>
      ) : filteredItems.length === 0 ? (
        <EmptyState
          icon="film-outline"
          title="Liste vide"
          message="Recherche un film ou une série pour l'ajouter à ta liste, ou regarde l'onglet À découvrir."
        />
      ) : (
        <FlatList
          data={filteredItems}
          keyExtractor={(item) => `${item.mediaType}-${item.id}`}
          removeClippedSubviews={false}
          contentContainerStyle={{ padding: 16 }}
          renderItem={({ item }) => (
            <MovieCard
              title={item.title}
              posterPath={item.posterPath}
              subtitle={item.releaseDate?.slice(0, 4)}
              status={item.status}
              rating={item.rating}
              onPress={() =>
                router.push(`/details/${item.mediaType}/${item.id}`)
              }
              onRemove={() => {
                removeItem(item.mediaType, item.id);
                showToast("Retiré de ta liste");
              }}
              transitionTag={`poster-${item.mediaType}-${item.id}`}
            />
          )}
        />
      )}
    </SafeAreaView>
  );
}
