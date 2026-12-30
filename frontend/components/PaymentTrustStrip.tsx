import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { tc, themedStyles } from '../utils/theme';

export const PAYMENT_TRUST_LINE_1 =
  '100% Secure UPI / Card via Razorpay • No Auto-Debit';
export const PAYMENT_TRUST_LINE_2 = 'Instant Activation';
export const PAYMENT_TRUST_COPY = `${PAYMENT_TRUST_LINE_1} • ${PAYMENT_TRUST_LINE_2}`;

type Props = {
  /** 'dark' forces light text on always-dark screens like Subscription */
  variant?: 'themed' | 'dark';
  style?: ViewStyle;
};

/**
 * Reusable trust signal rendered directly beneath every Pay / Subscribe button.
 */
export default function PaymentTrustStrip({
  variant = 'themed',
  style,
}: Props) {
  const isDark = variant === 'dark';
  const color = isDark ? '#A8B0B8' : tc('#6E6E73', 'fg');

  return (
    <View
      style={[styles.wrap, style]}
      accessibilityRole="text"
      accessibilityLabel={PAYMENT_TRUST_COPY}
    >
      <View style={styles.row}>
        <Ionicons
          name="shield-checkmark"
          size={13}
          color={isDark ? '#81C995' : '#128C7E'}
          style={styles.icon}
        />
        <Text
          style={[styles.text, { color }]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
        >
          {PAYMENT_TRUST_LINE_1}
        </Text>
      </View>
      <Text style={[styles.subText, { color }]}>{PAYMENT_TRUST_LINE_2}</Text>
    </View>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    wrap: {
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 8,
      paddingHorizontal: 6,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
    },
    icon: {
      marginTop: 0.5,
    },
    text: {
      fontSize: 10.5,
      lineHeight: 14,
      fontWeight: '500',
      textAlign: 'center',
      flexShrink: 1,
    },
    subText: {
      fontSize: 10.5,
      lineHeight: 14,
      fontWeight: '500',
      textAlign: 'center',
      marginTop: 1,
    },
  }),
);
