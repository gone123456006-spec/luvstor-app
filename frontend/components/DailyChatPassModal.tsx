import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useAuth } from '../contexts/AuthContext';
import { useResponsive } from '../hooks/useResponsive';
import { getAuthToken } from '../utils/auth';
import * as Haptics from '../utils/haptics';
import { initiateDailyChatPassPurchase } from '../utils/payment';
import { btnBg, btnFg, tc, themedPalette, themedStyles } from '../utils/theme';
import FooterTransparentFade from './FooterTransparentFade';
import PaymentTrustStrip from './PaymentTrustStrip';
import { SETTINGS_UI } from './SettingsGroupedUI';
import { SmoothBottomSheet } from './SmoothPopup';

const C = themedPalette({
  primary: '#6750A4',
  ink: '#000000',
  muted: '#8E8E93',
  card: '#FFFFFF',
  divider: '#E5E5EA',
  pillBg: '#EFE8F8',
  dangerBg: '#FEE2E2',
  dangerText: '#B91C1C',
});

type Props = {
  visible: boolean;
  resetAt?: string | null;
  remainingResetMs?: number;
  message?: string;
  onClose: () => void;
  onUnlocked: () => void;
};

/**
 * Shown when a free user tries to message a 4th person within 24 hours.
 * Offers the ₹10 24-Hour Chat Pass to unlock chatting with more people.
 */
export default function DailyChatPassModal({
  visible,
  onClose,
  onUnlocked,
}: Props) {
  const router = useRouter();
  const { user } = useAuth();
  const { bottomInset, height, insets } = useResponsive();
  const maxSheetHeight = Math.round(height * 0.86);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedOrderId, setFailedOrderId] = useState<string | undefined>();

  const handleClose = () => {
    if (busy) return;
    setError(null);
    setFailedOrderId(undefined);
    onClose();
  };

  const handlePay = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setFailedOrderId(undefined);
    void Haptics.selectionAsync();

    try {
      const token = await getAuthToken();
      if (!token) {
        setError('Please log in again to continue.');
        return;
      }
      const res = await initiateDailyChatPassPurchase(
        token,
        user?.name || 'User',
        user?.email || '',
      );
      if (res.success) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setError(null);
        setFailedOrderId(undefined);
        onUnlocked();
        return;
      }
      if (res.orderId) setFailedOrderId(res.orderId);
      if (res.error && res.error !== 'Payment cancelled') {
        setError(res.error);
      }
    } catch (err: any) {
      setError(err?.message || 'Could not complete payment. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <SmoothBottomSheet visible={visible} onClose={handleClose}>
      <View
        style={[
          styles.sheet,
          {
            maxHeight: maxSheetHeight,
            paddingBottom: Math.max(bottomInset, 14) + 8,
            paddingLeft: Math.max(insets.left, 16),
            paddingRight: Math.max(insets.right, 16),
          },
        ]}
      >
        <View style={styles.handle} />

        <TouchableOpacity
          style={styles.closeBtn}
          onPress={handleClose}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Close"
        >
          <Ionicons name="close" size={20} color={C.ink} />
        </TouchableOpacity>

        <ScrollView
          style={styles.scroll}
          showsVerticalScrollIndicator={false}
          bounces={false}
          contentContainerStyle={styles.scrollContent}
        >
          <View style={styles.iconCircle}>
            <Ionicons name="chatbubbles" size={30} color={btnFg()} />
          </View>

          <Text style={styles.title}>Daily Limit Reached</Text>
          <Text style={styles.subtitle}>
            Unlock more chats for 24 hours.
          </Text>

          <View style={styles.priceCard}>
            <View style={styles.planPill}>
              <Ionicons name="flash" size={13} color={C.primary} />
              <Text style={styles.planLabel}>24-Hour Chat Pass</Text>
            </View>
            <View style={styles.priceRow}>
              <Text style={styles.priceValue}>₹10</Text>
              <Text style={styles.pricePeriod}> / 24h</Text>
            </View>
            <Text style={styles.priceCaption}>
              No auto-debit · Standard tokens apply
            </Text>
          </View>

          <View style={styles.benefitsCard}>
            {[
              {
                icon: 'people-outline' as const,
                title: 'More chats for 24h',
                sub: 'Message beyond 3 people today.',
              },
              {
                icon: 'refresh-outline' as const,
                title: 'Auto-resets daily',
                sub: '3 free chats return every 24h.',
              },
            ].map((b, i) => (
              <React.Fragment key={b.title}>
                {i > 0 ? <View style={styles.benefitDivider} /> : null}
                <View style={styles.benefitRow}>
                  <View style={styles.benefitIcon}>
                    <Ionicons name={b.icon} size={22} color={C.ink} />
                  </View>
                  <View style={styles.benefitText}>
                    <Text style={styles.benefitTitle}>{b.title}</Text>
                    <Text style={styles.benefitSub}>{b.sub}</Text>
                  </View>
                </View>
              </React.Fragment>
            ))}
          </View>

          {error ? (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle" size={16} color={C.dangerText} />
              <View style={{ flex: 1 }}>
                <Text style={styles.errorText}>{error}</Text>
                {failedOrderId ? (
                  <TouchableOpacity
                    activeOpacity={0.75}
                    onPress={() => {
                      const oid = failedOrderId;
                      handleClose();
                      setTimeout(() => {
                        router.push(
                          `/help-support?tab=ticket&category=Billing&orderId=${encodeURIComponent(oid)}&item=${encodeURIComponent('24-Hour Unlimited Chat Pass')}&amount=10` as any,
                        );
                      }, 220);
                    }}
                  >
                    <Text style={styles.errorHelpLink}>
                      Payment Issue? Get Help →
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>
          ) : null}
        </ScrollView>

        <View style={styles.footer} pointerEvents="box-none">
          <FooterTransparentFade topExtend={24} />
          <Pressable
            onPress={handlePay}
            disabled={busy}
            android_ripple={{ color: 'rgba(255,255,255,0.22)' }}
            accessibilityRole="button"
            accessibilityLabel="Pay 10 rupees to unlock 24 hours of unlimited chat"
            style={({ pressed }) => [
              styles.ctaBtn,
              busy && styles.ctaDisabled,
              pressed && Platform.OS === 'ios' && { opacity: 0.88 },
            ]}
          >
            {busy ? (
              <ActivityIndicator color={btnFg()} />
            ) : (
              <>
                <Ionicons name="lock-open-outline" size={19} color={btnFg()} />
                <Text style={styles.ctaText}>Pay ₹10 · Unlock 24h Chat</Text>
              </>
            )}
          </Pressable>

          <PaymentTrustStrip />

          <TouchableOpacity
            style={styles.includedLink}
            activeOpacity={0.75}
            disabled={busy}
            onPress={() => {
              handleClose();
              setTimeout(() => {
                router.push(
                  '/subscription?reason=unlimited_chat&focus=platinum' as any,
                );
              }, 220);
            }}
          >
            <Text style={styles.includedLinkText}>
              Or get Platinum for unlimited chat anytime →
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </SmoothBottomSheet>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    sheet: {
      backgroundColor: SETTINGS_UI.bg,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      paddingTop: 10,
      width: '100%',
      maxWidth: 540,
      alignSelf: 'center',
      overflow: 'hidden',
    },
    handle: {
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: SETTINGS_UI.chevron,
      alignSelf: 'center',
      marginBottom: 8,
    },
    closeBtn: {
      position: 'absolute',
      top: 14,
      right: 16,
      zIndex: 10,
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: SETTINGS_UI.card,
      alignItems: 'center',
      justifyContent: 'center',
    },
    scroll: { flexShrink: 1 },
    scrollContent: {
      alignItems: 'center',
      paddingTop: 10,
      paddingBottom: 16,
    },
    iconCircle: {
      width: 64,
      height: 64,
      borderRadius: 32,
      backgroundColor: btnBg(),
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 12,
    },
    title: {
      fontSize: 22,
      fontWeight: '800',
      color: C.ink,
      textAlign: 'center',
    },
    subtitle: {
      fontSize: 14.5,
      lineHeight: 20,
      color: C.muted,
      textAlign: 'center',
      marginTop: 6,
      paddingHorizontal: 10,
    },
    countdownPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginTop: 12,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: C.pillBg,
    },
    countdownText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: C.primary,
    },
    priceCard: {
      width: '100%',
      backgroundColor: 'transparent',
      paddingVertical: 8,
      paddingHorizontal: 16,
      alignItems: 'center',
      marginTop: 14,
    },
    planPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: C.pillBg,
      marginBottom: 8,
    },
    planLabel: {
      fontSize: 11.5,
      fontWeight: '700',
      color: C.primary,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    priceRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
    },
    priceValue: {
      fontSize: 34,
      fontWeight: '800',
      color: C.ink,
    },
    pricePeriod: {
      fontSize: 15,
      fontWeight: '600',
      color: C.muted,
    },
    priceCaption: {
      fontSize: 12.5,
      color: C.muted,
      marginTop: 4,
      textAlign: 'center',
    },
    benefitsCard: {
      width: '100%',
      backgroundColor: SETTINGS_UI.card,
      borderRadius: 18,
      marginTop: 12,
      overflow: 'hidden',
    },
    benefitRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 12,
      padding: 14,
    },
    benefitDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: SETTINGS_UI.divider,
      marginLeft: 48,
    },
    benefitIcon: {
      width: 28,
      alignItems: 'center',
      marginTop: 1,
    },
    benefitText: { flex: 1 },
    benefitTitle: {
      fontSize: 15.5,
      fontWeight: '600',
      color: C.ink,
    },
    benefitSub: {
      fontSize: 13.5,
      lineHeight: 18,
      color: C.muted,
      marginTop: 2,
    },
    errorBox: {
      width: '100%',
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
      marginTop: 12,
      padding: 12,
      borderRadius: 14,
      backgroundColor: C.dangerBg,
    },
    errorText: {
      fontSize: 13,
      color: C.dangerText,
      fontWeight: '500',
    },
    errorHelpLink: {
      fontSize: 12.5,
      color: C.dangerText,
      fontWeight: '700',
      marginTop: 4,
      textDecorationLine: 'underline',
    },
    footer: {
      paddingTop: 8,
    },
    ctaBtn: {
      width: '100%',
      minHeight: 52,
      borderRadius: 24,
      backgroundColor: btnBg(),
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingVertical: 12,
      paddingHorizontal: 20,
      overflow: 'hidden',
    },
    ctaDisabled: { opacity: 0.65 },
    ctaText: {
      color: btnFg(),
      fontSize: 16.5,
      fontWeight: '700',
    },
    includedLink: {
      marginTop: 8,
      paddingVertical: 6,
      alignItems: 'center',
    },
    includedLinkText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: tc('#6750A4', 'fg'),
      textAlign: 'center',
    },
  }),
);
