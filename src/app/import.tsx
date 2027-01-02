import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { useEffect, useRef, useState } from "react";
import { Linking, Pressable, ScrollView, Text, View } from "react-native";

import { useWatchlist } from "@/context/WatchlistContext";
import {
  matchLetterboxdFilms,
  readLetterboxdExport,
  type LetterboxdMatches,
} from "@/services/letterboxd";

const STEPS = [
  "Ouvre letterboxd.com dans ton navigateur et connecte-toi (bouton ci-dessous).",
  "Va dans Settings, onglet Data, puis touche « Export your data ».",
  "Télécharge le fichier .zip proposé. Ne le décompresse pas.",
  "Reviens ici, touche « Choisir le fichier » et sélectionne ce .zip (souvent dans Téléchargements).",
  "Vérifie le résumé, puis touche « Importer ».",
];

type Step =
  | { name: "idle"; error?: string }
  | { name: "searching"; done: number; total: number }
  | { name: "preview"; matches: LetterboxdMatches }
  | { name: "done"; added: number; updated: number; notFound: string[] };

export default function ImportScreen() {
  const { items, sharedListId, importItems } = useWatchlist();
  const [step, setStep] = useState<Step>({ name: "idle" });
  const cancelled = useRef(false);

  // Quitter l'écran arrête l'analyse en cours.
  useEffect(() => {
    cancelled.current = false;
    return () => {
      cancelled.current = true;
    };
  }, []);

  const pickFile = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: "*/*" });
      if (result.canceled) return;
      const asset = result.assets[0];
      const bytes = asset.file
        ? new Uint8Array(await asset.file.arrayBuffer())
        : await new File(asset.uri).bytes();

      const films = readLetterboxdExport(asset.name, bytes);
      if (films.length === 0) {
        setStep({ name: "idle", error: "Aucun film trouvé dans ce fichier." });
        return;
      }

      setStep({ name: "searching", done: 0, total: films.length });
      const matches = await matchLetterboxdFilms(
        films,
        items,
        (done) => setStep({ name: "searching", done, total: films.length }),
        () => cancelled.current
      );
      if (!cancelled.current) setStep({ name: "preview", matches });
    } catch {
      setStep({ name: "idle", error: "Impossible de lire ce fichier." });
    }
  };

  const confirm = async (matches: LetterboxdMatches) => {
    setStep({ name: "searching", done: matches.items.length, total: matches.items.length });
    try {
      const { added, updated } = await importItems(matches.items);
      setStep({ name: "done", added, updated, notFound: matches.notFound });
    } catch {
      setStep({
        name: "idle",
        error: "L'import a été interrompu. Relance-le : rien ne sera ajouté en double.",
      });
    }
  };

  const notFound =
    step.name === "preview" ? step.matches.notFound : step.name === "done" ? step.notFound : [];

  return (
    <ScrollView className="flex-1 bg-background" contentContainerStyle={{ padding: 16, gap: 16 }}>
      <Text className="text-2xl font-bold text-text-primary">Importer depuis Letterboxd</Text>

      {step.name === "idle" ? (
        <>
          <View className="gap-3 rounded-xl border border-border p-4">
            {STEPS.map((text, index) => (
              <View key={text} className="flex-row gap-3">
                <Text className="font-bold text-accent">{index + 1}.</Text>
                <Text className="flex-1 text-text-primary">{text}</Text>
              </View>
            ))}
          </View>
          <Pressable
            onPress={() => Linking.openURL("https://letterboxd.com/settings/data/")}
            accessibilityRole="link"
            className="flex-row items-center justify-center gap-2 rounded-xl border border-border py-3.5"
          >
            <Ionicons name="open-outline" size={20} color="#F5F7FA" />
            <Text className="font-semibold text-text-primary">Ouvrir la page d&apos;export</Text>
          </Pressable>
          {step.error ? <Text className="text-accent">{step.error}</Text> : null}
          <ActionButton icon="document-outline" label="Choisir le fichier" onPress={pickFile} />
        </>
      ) : null}

      {step.name === "searching" ? (
        <Text className="text-text-secondary">
          Recherche des films… {step.done} / {step.total}. Garde cet écran ouvert.
        </Text>
      ) : null}

      {step.name === "preview" ? (
        <>
          <Text className="text-text-primary">
            {step.matches.items.length} film(s) reconnu(s), {step.matches.notFound.length} non
            reconnu(s). Tes notes et statuts déjà saisis dans CinéLog sont conservés.
          </Text>
          {sharedListId ? (
            <Text className="text-accent">
              Tu es dans une liste partagée : les films importés seront aussi visibles par les
              autres membres (pas tes notes).
            </Text>
          ) : null}
          <ActionButton
            icon="download-outline"
            label="Importer"
            onPress={() => confirm(step.matches)}
          />
        </>
      ) : null}

      {step.name === "done" ? (
        <Text className="text-text-primary">
          Import terminé : {step.added} film(s) ajouté(s), {step.updated} mis à jour.
        </Text>
      ) : null}

      {notFound.length > 0 ? (
        <View className="gap-1">
          <Text className="text-sm font-semibold text-text-secondary">
            Non reconnus (à ajouter à la main)
          </Text>
          {notFound.map((label, index) => (
            <Text key={`${label}-${index}`} className="text-sm text-text-secondary">
              {label}
            </Text>
          ))}
        </View>
      ) : null}
    </ScrollView>
  );
}

function ActionButton({
  icon,
  label,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      className="flex-row items-center justify-center gap-2 rounded-xl bg-accent py-3.5"
    >
      <Ionicons name={icon} size={20} color="#FFFFFF" />
      <Text className="font-semibold text-white">{label}</Text>
    </Pressable>
  );
}
