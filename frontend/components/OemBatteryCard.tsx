import { Ionicons } from '@expo/vector-icons';
import React, { useMemo } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from '../utils/haptics';
import {
  getOemBatteryGuide,
  openAppBatterySettings,
} from '../utils/oemBatteryGuide';
import { btnBg, btnFg, themedPalette, themedStyles } from '../utils/theme';

const C = themedPalette({
  surface: '#FFFFFF',
  primary: '#6750A4',
  text: '#000000',
  sub: '#8E8E93',
  badgeBg: '#EFE8F8',
  badgeText: '#6750A4',
});

export default function OemBatteryCard() {
  const guide = useMemo(() => getOemBatteryGuide(), []);
  if (!guide || Platform.OS !== 'android') return null;

  const onPress = () => {
    void Haptics.selectionAsync();
    void openAppBatterySettings();
  };

  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        <View style={styles.iconWrap}>
          <Ionicons
            name="battery-charging-outline"
            size={24}
            color={C.text}
            style={{
              textShadowColor: C.text,
              textShadowOffset: { width: 0.35, height: 0.35 },
              textShadowRadius: 0.45,
            }}
          />
        </View>
        <View style={styles.titleBlock}>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{guide.brandLabel}</Text>
          </View>
          <Text style={styles.title}>{guide.title}</Text>
        </View>
      </View>

      <Text style={styles.subtitle}>{guide.subtitle}</Text>

      <View style={styles.steps}>
        {guide.steps.map((step, i) => (
          <View key={i} style={styles.stepRow}>
            <View style={styles.stepNum}>
              <Text style={styles.stepNumText}>{i + 1}</Text>
            </View>
            <Text style={styles.stepText}>{step}</Text>
          </View>
        ))}
      </View>

      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel="Open app battery settings"
        android_ripple={{ color: 'rgba(255,255,255,0.22)' }}
        style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}
      >
        <Ionicons name="settings-outline" size={18} color={btnFg()} />
        <Text style={styles.btnText}>Open app battery settings</Text>
      </Pressable>
    </View>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    card: {
      marginHorizontal: 16,
      marginTop: 14,
      marginBottom: 6,
      padding: 18,
      borderRadius: 24,
      backgroundColor: C.surface,
    },
    topRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    iconWrap: {
      width: 28,
      height: 28,
      alignItems: 'center',
      justifyContent: 'center',
    },
    titleBlock: {
      flex: 1,
      gap: 4,
    },
    badge: {
      alignSelf: 'flex-start',
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 8,
      backgroundColor: C.badgeBg,
    },
    badgeText: {
      fontSize: 11,
      fontWeight: '700',
      color: C.badgeText,
    },
    title: {
      fontSize: 16,
      fontWeight: '700',
      color: C.text,
    },
    subtitle: {
      fontSize: 13,
      lineHeight: 19,
      color: C.sub,
      marginTop: 10,
    },
    steps: {
      marginTop: 12,
      gap: 8,
    },
    stepRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
    },
    stepNum: {
      width: 22,
      height: 22,
      borderRadius: 11,
      backgroundColor: C.badgeBg,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 1,
    },
    stepNumText: {
      fontSize: 12,
      fontWeight: '700',
      color: C.badgeText,
    },
    stepText: {
      flex: 1,
      fontSize: 13,
      lineHeight: 19,
      color: C.text,
    },
    btn: {
      marginTop: 14,
      minHeight: 44,
      paddingVertical: 10,
      paddingHorizontal: 16,
      borderRadius: 22,
      backgroundColor: btnBg(),
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      overflow: 'hidden',
    },
    btnPressed: {
      opacity: 0.88,
    },
    btnText: {
      color: btnFg(),
      fontSize: 14,
      fontWeight: '600',
    },
  }),
);
