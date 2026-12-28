import React, { useEffect, useId, useState } from "react";
import { Animated, Easing, Pressable, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Path,
  Stop,
  Text as SvgText,
} from "react-native-svg";
import type { NoriMood } from "../lib/noriMascot";

export type NoriMascotProps = {
  size?: number;
  mood?: NoriMood;
  animate?: boolean;
  showShadow?: boolean;
  label?: string;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
};

const BODY_PATH =
  "M 50 30 C 57 30 61 19 68 21 C 74 23 73 35 76 41 C 82 50 82 67 73 75 C 66 81 58 82 50 82 C 42 82 34 81 27 75 C 18 67 18 50 24 41 C 27 35 26 23 32 21 C 39 19 43 30 50 30 Z";

const NORTH_STAR_PATH =
  "M 50 2 C 51 7.6 53.8 10.4 59.5 11.4 C 53.8 12.4 51 15.2 50 20.8 C 49 15.2 46.2 12.4 40.5 11.4 C 46.2 10.4 49 7.6 50 2 Z";

const MINI_SPARK_LEFT =
  "M 14 20 C 14.5 23 16 24.5 19 25 C 16 25.5 14.5 27 14 30 C 13.5 27 12 25.5 9 25 C 12 24.5 13.5 23 14 20 Z";

const MINI_SPARK_RIGHT =
  "M 86 17 C 86.5 20.5 88 22 91.5 22.5 C 88 23 86.5 24.5 86 28 C 85.5 24.5 84 23 80.5 22.5 C 84 22 85.5 20.5 86 17 Z";

export function NoriMascot({
  size = 48,
  mood = "idle",
  animate = true,
  showShadow = size >= 32,
  label = "Nori, your AI financial buddy",
  onPress,
  style,
}: NoriMascotProps) {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const [blinking, setBlinking] = useState(false);

  const [floatAnim] = useState(() => new Animated.Value(0));
  const [tiltAnim] = useState(() => new Animated.Value(0));
  const [tapScale] = useState(() => new Animated.Value(1));

  const canBlink =
    animate &&
    size >= 24 &&
    (mood === "idle" || mood === "waving" || mood === "curious");

  useEffect(() => {
    if (!canBlink) return;
    let resetTimer: ReturnType<typeof setTimeout> | null = null;
    const interval = setInterval(() => {
      setBlinking(true);
      resetTimer = setTimeout(() => setBlinking(false), 150);
    }, 3800);
    return () => {
      clearInterval(interval);
      if (resetTimer) clearTimeout(resetTimer);
    };
  }, [canBlink]);

  useEffect(() => {
    if (!animate) {
      floatAnim.setValue(0);
      tiltAnim.setValue(0);
      return;
    }

    const duration =
      mood === "celebrating" ? 560 : mood === "sleepy" ? 1800 : 1300;
    const floatLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(floatAnim, {
          toValue: 1,
          duration,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(floatAnim, {
          toValue: 0,
          duration,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
    );

    const hasTilt = mood === "waving" || mood === "curious" || mood === "thinking";
    const tiltLoop = hasTilt
      ? Animated.loop(
          Animated.sequence([
            Animated.timing(tiltAnim, {
              toValue: 1,
              duration: mood === "waving" ? 550 : 1100,
              easing: Easing.inOut(Easing.sin),
              useNativeDriver: true,
            }),
            Animated.timing(tiltAnim, {
              toValue: -1,
              duration: mood === "waving" ? 550 : 1100,
              easing: Easing.inOut(Easing.sin),
              useNativeDriver: true,
            }),
            Animated.timing(tiltAnim, {
              toValue: 0,
              duration: mood === "waving" ? 550 : 1100,
              easing: Easing.inOut(Easing.sin),
              useNativeDriver: true,
            }),
          ]),
        )
      : null;

    floatLoop.start();
    tiltLoop?.start();

    return () => {
      floatLoop.stop();
      tiltLoop?.stop();
    };
  }, [animate, mood, floatAnim, tiltAnim]);

  const handlePress = () => {
    Animated.sequence([
      Animated.spring(tapScale, {
        toValue: 0.86,
        damping: 12,
        stiffness: 380,
        useNativeDriver: true,
      }),
      Animated.spring(tapScale, {
        toValue: 1.08,
        damping: 10,
        stiffness: 360,
        useNativeDriver: true,
      }),
      Animated.spring(tapScale, {
        toValue: 1,
        damping: 14,
        stiffness: 300,
        useNativeDriver: true,
      }),
    ]).start();
    onPress?.();
  };

  const amplitude =
    mood === "celebrating"
      ? -Math.max(2, size * 0.06)
      : mood === "sleepy"
        ? -Math.max(1, size * 0.018)
        : -Math.max(1.2, size * 0.032);

  const translateY = floatAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, amplitude],
  });

  const rotateDeg = tiltAnim.interpolate({
    inputRange: [-1, 1],
    outputRange: mood === "curious" ? ["-4deg", "1deg"] : ["-4deg", "4deg"],
  });

  const blushOpacity =
    mood === "happy" || mood === "celebrating"
      ? 0.72
      : mood === "sleepy"
        ? 0.28
        : 0.48;

  const isRightArmRaised = mood === "waving" || mood === "celebrating";
  const isLeftArmRaised = mood === "celebrating";
  const showAccents = size >= 32;
  const starStroke = mood === "alert" ? "#F97316" : "#F59E0B";

  const artwork = (
    <Animated.View
      style={[
        {
          width: size,
          height: size,
          alignItems: "center",
          justifyContent: "center",
          transform: [{ translateY }, { rotate: rotateDeg }, { scale: tapScale }],
        },
        !onPress ? style : null,
      ]}
    >
      <Svg width={size} height={size} viewBox="0 0 100 100" fill="none">
        <Defs>
          <LinearGradient id={`noriBody${uid}`} x1="15%" y1="12%" x2="88%" y2="88%">
            <Stop offset="0%" stopColor="#93C5FD" />
            <Stop offset="42%" stopColor="#7C9BFF" />
            <Stop offset="78%" stopColor="#A78BFA" />
            <Stop offset="100%" stopColor="#E68FB8" />
          </LinearGradient>
          <LinearGradient id={`noriArm${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor="#8AB4FA" />
            <Stop offset="100%" stopColor="#B695F8" />
          </LinearGradient>
          <LinearGradient id={`noriStar${uid}`} x1="20%" y1="0%" x2="80%" y2="100%">
            <Stop offset="0%" stopColor={mood === "alert" ? "#FED7AA" : "#FEF08A"} />
            <Stop offset="100%" stopColor={mood === "alert" ? "#FB7185" : "#FBBF24"} />
          </LinearGradient>
        </Defs>

        {showShadow ? (
          <Ellipse cx="50" cy="91" rx="21" ry="4" fill="#0F172A" fillOpacity={0.28} />
        ) : null}

        {/* Floating North Star crown */}
        <Path
          d={NORTH_STAR_PATH}
          fill={`url(#noriStar${uid})`}
          stroke={starStroke}
          strokeWidth="1.2"
          strokeOpacity={0.45}
        />

        {/* Left arm */}
        <G
          rotation={isLeftArmRaised ? -46 : 24}
          origin={isLeftArmRaised ? "21, 56" : "16.5, 60"}
        >
          <Ellipse
            cx={isLeftArmRaised ? "18" : "16.5"}
            cy={isLeftArmRaised ? "52" : "60"}
            rx="5.6"
            ry="8"
            fill={`url(#noriArm${uid})`}
          />
        </G>

        {/* Right arm */}
        <G
          rotation={isRightArmRaised ? (mood === "waving" ? 54 : 46) : -24}
          origin={isRightArmRaised ? "79, 56" : "83.5, 60"}
        >
          <Ellipse
            cx={isRightArmRaised ? "82" : "83.5"}
            cy={isRightArmRaised ? "52" : "60"}
            rx="5.6"
            ry="8"
            fill={`url(#noriArm${uid})`}
          />
        </G>

        {/* Main body + cute rounded ears */}
        <Path
          d={BODY_PATH}
          fill={`url(#noriBody${uid})`}
          stroke="#FFFFFF"
          strokeOpacity={0.48}
          strokeWidth="1.6"
        />

        {/* Soft gloss highlight */}
        <Path
          d="M 29 37 C 31 30 35 28 38 31"
          stroke="#FFFFFF"
          strokeOpacity={0.48}
          strokeWidth="2.8"
          strokeLinecap="round"
        />

        {/* Soft inner face mask */}
        <Ellipse cx="50" cy="57" rx="22.5" ry="17" fill="#F8FAFF" fillOpacity={0.93} />

        {/* Blush cheeks */}
        <Ellipse cx="34.5" cy="63" rx="4.2" ry="2.3" fill="#FB7185" fillOpacity={blushOpacity} />
        <Ellipse cx="65.5" cy="63" rx="4.2" ry="2.3" fill="#FB7185" fillOpacity={blushOpacity} />

        {/* Eyes */}
        {mood === "happy" || mood === "celebrating" ? (
          <>
            <Path d="M 36.5 55.8 Q 41 49.5 45.5 55.8" stroke="#1E1B4B" strokeWidth="3.2" strokeLinecap="round" />
            <Path d="M 54.5 55.8 Q 59 49.5 63.5 55.8" stroke="#1E1B4B" strokeWidth="3.2" strokeLinecap="round" />
          </>
        ) : mood === "sleepy" ? (
          <>
            <Path d="M 36.8 54.8 Q 41 58.2 45.2 54.8" stroke="#1E1B4B" strokeWidth="2.6" strokeLinecap="round" />
            <Path d="M 54.8 54.8 Q 59 58.2 63.2 54.8" stroke="#1E1B4B" strokeWidth="2.6" strokeLinecap="round" />
          </>
        ) : blinking ? (
          <>
            <Path d="M 37 54.5 L 45 54.5" stroke="#1E1B4B" strokeWidth="2.8" strokeLinecap="round" />
            <Path d="M 55 54.5 L 63 54.5" stroke="#1E1B4B" strokeWidth="2.8" strokeLinecap="round" />
          </>
        ) : (
          <>
            <Ellipse
              cx={mood === "thinking" ? 42.4 : 41}
              cy={mood === "thinking" ? 52.8 : 54}
              rx={mood === "alert" ? 4.6 : 4.2}
              ry={mood === "curious" ? 5.6 : mood === "alert" ? 4.8 : 5.1}
              fill="#1E1B4B"
            />
            <Ellipse
              cx={mood === "thinking" ? 60.4 : 59}
              cy={mood === "thinking" ? 52.8 : 54}
              rx={mood === "alert" ? 4.6 : 4.2}
              ry={mood === "curious" ? 5.6 : mood === "alert" ? 4.8 : 5.1}
              fill="#1E1B4B"
            />
            <Circle
              cx={mood === "thinking" ? 41.3 : 39.6}
              cy={mood === "thinking" ? 51 : 52.1}
              r="1.65"
              fill="#FFFFFF"
            />
            <Circle
              cx={mood === "thinking" ? 59.3 : 57.6}
              cy={mood === "thinking" ? 51 : 52.1}
              r="1.65"
              fill="#FFFFFF"
            />
            <Circle
              cx={mood === "thinking" ? 43.7 : 42.3}
              cy={mood === "thinking" ? 54.6 : 55.8}
              r="0.72"
              fill="#FFFFFF"
              fillOpacity={0.8}
            />
            <Circle
              cx={mood === "thinking" ? 61.7 : 60.3}
              cy={mood === "thinking" ? 54.6 : 55.8}
              r="0.72"
              fill="#FFFFFF"
              fillOpacity={0.8}
            />
          </>
        )}

        {/* Alert brows */}
        {mood === "alert" ? (
          <>
            <Path d="M 36.5 47.2 Q 40.5 44.8 44 46.5" stroke="#1E1B4B" strokeWidth="1.9" strokeLinecap="round" />
            <Path d="M 63.5 47.2 Q 59.5 44.8 56 46.5" stroke="#1E1B4B" strokeWidth="1.9" strokeLinecap="round" />
          </>
        ) : null}

        {/* Mouth */}
        {mood === "happy" || mood === "celebrating" ? (
          <Path
            d="M 45.2 61.2 Q 50 68.2 54.8 61.2 Z"
            fill="#E11D48"
            stroke="#1E1B4B"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
        ) : mood === "thinking" ? (
          <Path d="M 47.5 63 Q 50 62 52.6 63.4" stroke="#1E1B4B" strokeWidth="2.1" strokeLinecap="round" />
        ) : mood === "curious" ? (
          <Ellipse cx="50" cy="63.3" rx="2.1" ry="2.6" fill="#1E1B4B" />
        ) : mood === "alert" ? (
          <Ellipse cx="50" cy="63.6" rx="2.4" ry="2.9" fill="#1E1B4B" />
        ) : mood === "sleepy" ? (
          <Path d="M 48 62.6 Q 50 64.2 52 62.6" stroke="#1E1B4B" strokeWidth="2" strokeLinecap="round" />
        ) : (
          <Path d="M 46.2 61.4 Q 50 65.4 53.8 61.4" stroke="#1E1B4B" strokeWidth="2.3" strokeLinecap="round" />
        )}

        {/* Ambient accents at larger sizes */}
        {showAccents && (mood === "happy" || mood === "celebrating" || mood === "waving") ? (
          <>
            <Path d={MINI_SPARK_RIGHT} fill="#FDE047" />
            {mood === "celebrating" ? <Path d={MINI_SPARK_LEFT} fill="#F9A8D4" /> : null}
          </>
        ) : null}

        {showAccents && mood === "thinking" ? (
          <>
            <Circle cx="81" cy="26" r="2.4" fill="#C4B5FD" />
            <Circle cx="88" cy="18" r="3.4" fill="#93C5FD" />
          </>
        ) : null}

        {showAccents && mood === "sleepy" ? (
          <SvgText x="74" y="27" fill="#A5B4FC" fontSize="12" fontWeight="700">
            z
          </SvgText>
        ) : null}
      </Svg>
    </Animated.View>
  );

  if (onPress) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={handlePress}
        style={style}
      >
        {artwork}
      </Pressable>
    );
  }

  return <View accessibilityLabel={label}>{artwork}</View>;
}
