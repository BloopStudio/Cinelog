import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Pressable, StyleSheet } from "react-native";

/** Bouton retour posé sur une image : flèche blanche dans un rond sombre. */
export function OverlayBackButton() {
  const router = useRouter();

  return (
    <Pressable
      onPress={() => router.back()}
      accessibilityRole="button"
      accessibilityLabel="Retour"
      hitSlop={8}
      style={styles.button}
    >
      <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(11, 15, 20, 0.7)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.25)",
  },
});
