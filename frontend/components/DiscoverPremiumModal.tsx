import { Ionicons } from '@expo/vector-icons';
import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../contexts/AuthContext';
import { useResponsive } from '../hooks/useResponsive';
import { getAuthToken } from '../utils/auth';
import * as Haptics from '../utils/haptics';
import type { NearbyUser } from '../utils/nearby';
import { initiateDiscoverPremiumPurchase } from '../utils/subscriptions';
import { btnBg, btnFg, tc, themedPalette, themedStyles } from '../utils/theme';
import { SETTINGS_UI } from './SettingsGroupedUI';
import { SmoothBottomSheet } from './SmoothPopup';
import FooterTransparentFade from './FooterTransparentFade';
import PaymentTrustStrip from './PaymentTrustStrip';
import WhatsAppAvatar, { getDisplayName } from './WhatsAppAvatar';

const C = themedPalette({
  overlay: 'rgba(0,0,0,0.52)',
  sheet: '#F2F2F7',
  card: '#FFFFFF',
  divider: '#E5E5EA',
  surface: '#EFE8F8',
  primary: '#6750A4',
  ink: '#000000',
  muted: '#8E8E93',
  dangerBg: '#FEE2E2',
  dangerText: '#B91C1C',
});

const BENEFITS = [
  {
    icon: 'heart-outline' as const,
    title: 'Like & match freely',
    sub: 'Access all 50 extra profiles.',
  },
  {
    icon: 'chatbubbles-outline' as const,
    title: 'Chat both ways',
    sub: 'Message and reply freely.',
  },
  {
    icon: 'shield-checkmark-outline' as const,
    title: 'Instant unlock',
    sub: 'Active right after payment.',
  },
];

type Props = {
  visible: boolean;
  targetUser: NearbyUser | null;
  onClose: () => void;
  onUnlocked: (user: NearbyUser) => void;
  /** Render as an in-tree overlay when already inside an open Modal (prevents nested Modal freezes) */
  inTree?: boolean;
};

export default function DiscoverPremiumModal({
  visible,
  targetUser,
  onClose,
  onUnlocked,
  inTree = false,
}: Props) {
  const router = useRouter();
  const { user } = useAuth();
  const { bottomInset, height, insets } = useResponsive();
  const maxSheetHeight = Math.round(height * 0.88);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastUserRef = useRef<NearbyUser | null>(targetUser);
  if (targetUser) lastUserRef.current = targetUser;
  const activeUser = targetUser ?? lastUserRef.current;

  const displayName = activeUser
    ? getDisplayName(activeUser.name, activeUser.publicId) || activeUser.name || 'this user'
    : 'this user';

  const handleClose = () => {
    if (busy) return;
    setError(null);
    onClose();
  };

  const handlePay = async () => {
    if (!activeUser || busy) return;
    setBusy(true);
    setError(null);
    void Haptics.selectionAsync();

    try {
      const token = await getAuthToken();
      if (!token) {
        setError('Please log in again to continue.');
        return;
      }
      const res = await initiateDiscoverPremiumPurchase(
        token,
        user?.name || 'User',
        user?.email || '',
        activeUser.id,
      );
      if (res.success) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setError(null);
        onUnlocked(activeUser);
        return;
      }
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
    <SmoothBottomSheet
      visible={visible && !!activeUser}
      onClose={handleClose}
      inTree={inTree}
    >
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
          {activeUser ? (
            <View style={styles.avatarSection}>
              <WhatsAppAvatar
                photo={activeUser.photo}
                name={activeUser.name}
                publicId={activeUser.publicId}
                gender={activeUser.gender}
                size={68}
                online={!!activeUser.isOnline}
              />
              <View style={styles.lockBadge}>
                <Ionicons name="lock-closed" size={13} color="#FFFFFF" />
              </View>
            </View>
          ) : null}

          <Text style={styles.title}>
            Unlock {displayName}
          </Text>
          <Text style={styles.subtitle}>
            Unlock all 50 extra profiles.
          </Text>

          <View style={styles.priceCard}>
            <View style={styles.planPill}>
              <Ionicons name="diamond" size={13} color={C.primary} />
              <Text style={styles.planLabel}>Discover Plus</Text>
            </View>
            <View style={styles.priceRow}>
              <Text style={styles.priceValue}>₹49</Text>
              <Text style={styles.pricePeriod}> / Week</Text>
            </View>
          </View>
          <Text style={styles.caption}>
            7 days · No auto-renewal
          </Text>

          <View style={styles.benefitsCard}>
            {BENEFITS.map((b, i) => (
              <React.Fragment key={b.title}>
                {i > 0 ? <View style={styles.benefitDivider} /> : null}
                <View style={styles.benefitRow}>
                  <View style={styles.benefitIcon}>
                    <Ionicons
                      name={b.icon}
                      size={23}
                      color={C.ink}
                      style={{
                        textShadowColor: C.ink,
                        textShadowOffset: { width: 0.35, height: 0.35 },
                        textShadowRadius: 0.45,
                      }}
                    />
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
              <Text style={styles.errorText}>{error}</Text>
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
            accessibilityLabel="Subscribe for 49 rupees per week"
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
                <Text style={styles.ctaText}>Unlock for ₹49 / Week</Text>
              </>
            )}
          </Pressable>

          <PaymentTrustStrip />

          <TouchableOpacity
            style={styles.includedLink}
            activeOpacity={0.75}
            disabled={busy}
            onPress={() => {
              onClose();
              setTimeout(() => {
                router.push('/subscription?reason=discover_extra&focus=gold' as any);
              }, 220);
            }}
          >
            <Text style={styles.includedLinkText}>
              Included free with Gold, Platinum &amp; Black →
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </SmoothBottomSheet>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: C.overlay,
      justifyContent: 'flex-end',
    },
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
      width: 38,
      height: 38,
      borderRadius: 19,
      backgroundColor: SETTINGS_UI.card,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: '#000000',
      shadowOpacity: 0.08,
      shadowRadius: 6,
      shadowOffset: { width: 0, height: 2 },
      elevation: 2,
      zIndex: 10,
    },
    scroll: {
      flexShrink: 1,
    },
    scrollContent: {
      alignItems: 'center',
      paddingTop: 4,
      paddingBottom: 6,
    },
    footer: {
      position: 'relative',
      paddingTop: 12,
      backgroundColor: 'transparent',
    },
    avatarSection: {
      position: 'relative',
      marginBottom: 14,
    },
    lockBadge: {
      position: 'absolute',
      right: -2,
      bottom: -2,
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: tc('#6750A4', 'bg'),
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 2,
      borderColor: SETTINGS_UI.bg,
    },
    title: {
      fontSize: 22.5,
      fontWeight: '700',
      color: C.ink,
      textAlign: 'center',
      paddingHorizontal: 36,
    },
    subtitle: {
      fontSize: 15,
      lineHeight: 21,
      color: C.muted,
      textAlign: 'center',
      marginTop: 6,
      paddingHorizontal: 10,
    },
    priceCard: {
      width: '100%',
      marginTop: 12,
      paddingVertical: 6,
      paddingHorizontal: 18,
      backgroundColor: 'transparent',
      alignItems: 'center',
    },
    planPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 12,
      backgroundColor: C.surface,
    },
    planLabel: {
      fontSize: 12,
      fontWeight: '700',
      color: C.primary,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    priceRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      marginTop: 8,
    },
    priceValue: {
      fontSize: 34,
      fontWeight: '800',
      color: C.ink,
    },
    pricePeriod: {
      fontSize: 16,
      fontWeight: '600',
      color: C.muted,
    },
    caption: {
      fontSize: 13,
      color: C.muted,
      marginTop: 8,
      alignSelf: 'center',
    },
    benefitsCard: {
      width: '100%',
      marginTop: 14,
      borderRadius: 24,
      backgroundColor: C.card,
      overflow: 'hidden',
    },
    benefitDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: C.divider,
      marginLeft: 62,
    },
    benefitRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 14,
      paddingHorizontal: 18,
      paddingVertical: 14,
    },
    benefitIcon: {
      width: 26,
      height: 26,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 1,
    },
    benefitText: {
      flex: 1,
    },
    benefitTitle: {
      fontSize: 16.5,
      fontWeight: '600',
      color: C.ink,
    },
    benefitSub: {
      fontSize: 14,
      lineHeight: 19,
      color: C.muted,
      marginTop: 2,
    },
    errorBox: {
      width: '100%',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 14,
      padding: 12,
      borderRadius: 16,
      backgroundColor: C.dangerBg,
    },
    errorText: {
      flex: 1,
      fontSize: 13,
      color: C.dangerText,
      fontWeight: '500',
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
    ctaDisabled: {
      opacity: 0.65,
    },
    ctaText: {
      color: btnFg(),
      fontSize: 17,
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
    secureNote: {
      marginTop: 10,
      fontSize: 12.5,
      color: C.muted,
      textAlign: 'center',
    },
  }),
);
