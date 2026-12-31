import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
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
const STAGE_WIDTH = 260;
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
  const revealWidth = useSharedValue(0);
  const fillOpacity = useSharedValue(0);

  useEffect(() => {
    let holdTimeout: ReturnType<typeof setTimeout> | undefined;
    const scheduleFinish = () => {
      holdTimeout = setTimeout(onFinish, HOLD_DURATION);
    };

    revealWidth.value = withTiming(
      STAGE_WIDTH,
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
  }, [revealWidth, fillOpacity, onFinish]);

  const revealStyle = useAnimatedStyle(() => ({ width: revealWidth.value }));
  const fillStyle = useAnimatedStyle(() => ({ opacity: fillOpacity.value }));

  const outline = (
    <Svg width={STAGE_WIDTH} height={STAGE_HEIGHT}>
      <SvgText
        x="0"
        y={STAGE_HEIGHT - 16}
        fontSize={30}
        fontWeight="700"
        fill="transparent"
        stroke="#F5F7FA"
        strokeWidth={1}
      >
        {TEXT}
      </SvgText>
    </Svg>
  );

  return (
    <View style={styles.container}>
      <View style={styles.stage}>
        <Animated.View style={[styles.reveal, revealStyle]}>{outline}</Animated.View>
        <Animated.View style={[styles.fillLayer, fillStyle]}>
          <Svg width={STAGE_WIDTH} height={STAGE_HEIGHT}>
            <SvgText x="0" y={STAGE_HEIGHT - 16} fontSize={30} fontWeight="700" fill="#F5F7FA">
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
  stage: {
    width: STAGE_WIDTH,
    height: STAGE_HEIGHT,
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
