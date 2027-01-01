import { useEffect, useState } from "react";
import { StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import Svg, { Text as SvgText } from "react-native-svg";

const TEXT = "Bloop Studio";
const FONT_SIZE = 30;
const FONT_WEIGHT = "700";
const STAGE_HEIGHT = 56;
const DRAW_DURATION = 1400;
const FILL_DELAY = 150;
const FILL_DURATION = 500;
// Laisse le logo entièrement rempli (blanc plein, net) à l'écran un instant
// avant de rendre la main — sans ça, onFinish arrive pile au dernier pixel
// de la transition d'opacité et le logo n'est jamais vu "fini".
const HOLD_DURATION = 300;

interface BloopStudioSplashProps {
  onFinish: () => void;
}

// Écran de chargement : le nom du studio se dessine d'abord en contour
// (balayage gauche → droite qui révèle le tracé au fur et à mesure, plutôt
// qu'un stroke-dasharray sur le texte — la longueur réelle du tracé des
// lettres n'est pas mesurable côté JS, donc un dasharray mal calibré
// affiche tout le contour d'un coup au lieu de le dessiner), puis
// l'intérieur se remplit — avant de rendre la main à `onFinish` (l'app
// réelle en-dessous continue de charger pendant ce temps, voir
// _layout.tsx).
export function BloopStudioSplash({ onFinish }: BloopStudioSplashProps) {
  // La largeur réelle du mot (dépend de la police/plateforme) est mesurée
  // via un <Text> RN invisible avant tout affichage : sans ça, une largeur
  // de scène devinée ne correspond pas à la largeur réellement dessinée et
  // le mot se retrouve collé à gauche de sa boîte centrée au lieu d'être
  // centré à l'écran.
  const [stageWidth, setStageWidth] = useState<number | null>(null);
  const revealWidth = useSharedValue(0);
  const fillOpacity = useSharedValue(0);

  const onMeasure = (event: LayoutChangeEvent) => {
    setStageWidth((current) => current ?? Math.ceil(event.nativeEvent.layout.width));
  };

  useEffect(() => {
    if (stageWidth === null) return;
    let holdTimeout: ReturnType<typeof setTimeout> | undefined;
    const scheduleFinish = () => {
      holdTimeout = setTimeout(onFinish, HOLD_DURATION);
    };

    revealWidth.value = withTiming(
      stageWidth,
      { duration: DRAW_DURATION, easing: Easing.inOut(Easing.cubic) },
      (drawFinished) => {
        if (!drawFinished) return;
        fillOpacity.value = withDelay(
          FILL_DELAY,
          withTiming(1, { duration: FILL_DURATION }, (fillFinished) => {
            if (fillFinished) runOnJS(scheduleFinish)();
          })
        );
      }
    );

    return () => clearTimeout(holdTimeout);
  }, [stageWidth, revealWidth, fillOpacity, onFinish]);

  const revealStyle = useAnimatedStyle(() => ({ width: revealWidth.value }));
  const fillStyle = useAnimatedStyle(() => ({ opacity: fillOpacity.value }));

  if (stageWidth === null) {
    return (
      <View style={styles.container}>
        <Text
          onLayout={onMeasure}
          style={{ opacity: 0, fontSize: FONT_SIZE, fontWeight: FONT_WEIGHT }}
        >
          {TEXT}
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={{ width: stageWidth, height: STAGE_HEIGHT }}>
        <Animated.View style={[styles.reveal, revealStyle]}>
          <Svg width={stageWidth} height={STAGE_HEIGHT}>
            <SvgText
              x="0"
              y={STAGE_HEIGHT - 16}
              fontSize={FONT_SIZE}
              fontWeight={FONT_WEIGHT}
              fill="transparent"
              stroke="#F5F7FA"
              strokeWidth={1}
            >
              {TEXT}
            </SvgText>
          </Svg>
        </Animated.View>
        <Animated.View style={[styles.fillLayer, fillStyle]}>
          <Svg width={stageWidth} height={STAGE_HEIGHT}>
            <SvgText
              x="0"
              y={STAGE_HEIGHT - 16}
              fontSize={FONT_SIZE}
              fontWeight={FONT_WEIGHT}
              fill="#F5F7FA"
            >
              {TEXT}
            </SvgText>
          </Svg>
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "#0B0F14",
    alignItems: "center",
    justifyContent: "center",
  },
  reveal: {
    position: "absolute",
    top: 0,
    left: 0,
    bottom: 0,
    overflow: "hidden",
  },
  fillLayer: {
    position: "absolute",
    top: 0,
    left: 0,
  },
});
