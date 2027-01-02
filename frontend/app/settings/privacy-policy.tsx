import { useRouter } from "expo-router";
import React from "react";
import { ScrollView, StatusBar, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  SETTINGS_UI,
  SettingsCard,
  SettingsHeader,
  settingsLayout,
} from "../../components/SettingsGroupedUI";
import { useAccessibility } from "../../contexts/AccessibilityContext";
import { useResponsive } from "../../hooks/useResponsive";
import { statusBarStyle } from "../../utils/theme";

type Section = {
  title: string;
  body?: string[];
  bullets?: string[];
};

const SECTIONS: Section[] = [
  {
    title: "1. Overview & Scope",
    body: [
      "When you use Luvstor, you trust us with your information. This Privacy Policy explains what information Luvstor (“we”, “our”, or “us”) collects, why we collect it, how we protect and share it, how long we keep it, and how you can review, manage, or delete it across our Android & iOS apps, websites, and related services.",
      "By using Luvstor, you agree to this Privacy Policy and our Terms & Conditions.",
    ],
  },
  {
    title: "2. Information We Collect",
    body: ["We collect only what is needed to operate a safe, reliable adults-only platform:"],
    bullets: [
      "Account & Auth Data: email address, OTP verification records, Google Sign-In identifier (if chosen), unique Public ID (e.g., ABCD1234), and account creation timestamp.",
      "Profile Information: name, age, gender, Show me preference, height, bio, interests, relationship goal, religion, relationship status, languages known, education, profession, profile photo, cover photo, and gallery photos.",
      "Device & Security Data: device identifier (Android ID / iOS IDFV) for single-device session locking, platform/OS, app version/build, IP address (security & rate limiting), and push notification token (FCM).",
      "Location Data: latitude/longitude only after you grant permission, used solely to compute approximate distance and power nearby filters.",
      "Messaging & E2EE Metadata: encrypted ciphertext payloads, encrypted media references, public device key bundles, sender/receiver IDs, timestamps, delivery/read states, and group membership.",
      "Calls & Activity Data: minimal call signaling metadata (participants, voice/video type, timestamp, status), likes, matches, blocks, muted/archived/pinned chats, streaks, and discovery filters.",
      "Payments & Virtual Items: Razorpay Order ID, payment ID, plan/pack name, token balance, amount, currency, and verification status. We NEVER store card numbers, CVVs, or UPI PINs.",
      "Safety, Verification & Support: optional verification selfie & review status, user reports (including “Underage” and “Child safety / CSAE”), moderation records, and support tickets.",
    ],
  },
  {
    title: "3. Why We Collect Data",
    body: [
      "Depending on applicable law (including India’s DPDP Act, GDPR, and similar regulations), we process data under consent, contractual necessity, legal obligations, and legitimate safety interests to:",
    ],
    bullets: [
      "Create and authenticate your Account and deliver Discover, Nearby, For You, chats, voice notes, groups, and calls.",
      "Maintain security: enforce single-device locks, prevent takeovers, stop bots/spam/abuse, and protect E2EE key integrity.",
      "Process and verify purchases, activate passes/tokens/subscriptions, and generate receipts.",
      "Send privacy-safe push notifications for messages, incoming calls, likes, matches, and security alerts.",
      "Review user reports, enforce 18+ eligibility and zero-tolerance Child Safety Standards, and comply with legal duties.",
      "Track app version compatibility, diagnose crashes, and improve reliability and speed.",
    ],
  },
  {
    title: "4. End-to-End Encryption (E2EE)",
    body: [
      "Private one-to-one messages and supported media attachments are encrypted on your device before upload using audited cryptographic libraries (@noble/*) implementing identity keys, signed prekeys, one-time prekeys, and ratcheted session keys.",
    ],
    bullets: [
      "Private keys never leave your device in plaintext — they are kept in hardware-backed storage (iOS Keychain / Android Keystore via expo-secure-store) and AES-256-GCM wrapped local caches.",
      "Servers store only public key bundles, routing IDs, timestamps, delivery/read states, and encrypted ciphertext.",
      "Optional backups are encrypted with your own passphrase before leaving your device; Luvstor cannot recover lost backup passphrases.",
      "Push relays receive privacy-safe alerts without exposing plaintext message content.",
      "Logging out or transferring your Account revokes that device’s session and deactivates its prekey bundle.",
    ],
  },
  {
    title: "5. Device Permissions & Photo Picker",
    body: [
      "Every sensitive permission is optional and controlled via your device settings:",
    ],
    bullets: [
      "Location — optional; enables Nearby discovery and approximate distance estimates.",
      "Android System Photo Picker — on-demand permissionless picker for profile photos, gallery posts, and chat media. Luvstor does NOT request broad media permissions (READ_MEDIA_IMAGES, READ_MEDIA_VIDEO, READ_MEDIA_AUDIO, or READ_EXTERNAL_STORAGE).",
      "Camera — optional, on-demand for profile photos, verification selfies, and video calls.",
      "Microphone — optional, on-demand for voice notes and voice/video calls.",
      "Notifications — optional; alerts for calls, messages, likes, matches, and security events.",
    ],
  },
  {
    title: "6. Location & Nearby Discovery",
    body: [
      "When enabled, your coordinates power radius filters and nearby rankings. We display approximate distance only (e.g., “3 km”) — never your exact street address or live GPS pin. You can revoke location access anytime in device settings.",
    ],
  },
  {
    title: "7. Voice, Video Calls & Media",
    bullets: [
      "Live voice and video calls run over WebRTC signaling without recording or storing live audio/video streams on our servers. Only minimal call history metadata is kept.",
      "Profile and gallery photos are visible to other users according to discovery and blocking rules.",
      "Private chat media uses signed access URLs and/or client-side encryption to prevent unauthorized access.",
    ],
  },
  {
    title: "8. How We Share Information",
    body: ["We NEVER sell your personal information. We share data only:"],
    bullets: [
      "With other users — information you publish on your profile and content you send in chats/groups (blocked users lose visibility).",
      "With trusted infrastructure service providers bound to process data solely on our behalf.",
      "When required by law, court order, or subpoena, or to prevent fraud, imminent harm, or report CSAM/CSAE to authorities.",
      "In a merger, acquisition, or asset sale under confidentiality safeguards.",
      "With your explicit consent.",
    ],
  },
  {
    title: "9. Third-Party Service Providers",
    bullets: [
      "MongoDB Atlas — encrypted cloud database & media storage.",
      "Render — HTTPS/TLS API and WebSocket backend hosting.",
      "Google (Sign-In & Firebase FCM) — optional Google sign-in verification and push delivery.",
      "Razorpay — secure payment processing (UPI, cards, netbanking); Luvstor never stores card/PIN details.",
      "Brevo / SMTP — OTP login emails and account/support emails.",
    ],
  },
  {
    title: "10. Data Security Safeguards",
    bullets: [
      "All production traffic uses HTTPS/TLS; cleartext HTTP is disabled in Android release builds.",
      "Strict server-side participant checks isolate conversations, attachments, and API responses (IDOR protection).",
      "Session JWTs use Keychain/Keystore storage, single-device verification, and anti-cache headers (Cache-Control: private, no-store, Vary: Authorization) so tokens cannot replay across accounts.",
      "Rate limiting, input sanitization, signed media URLs, and zero-plaintext logging of passwords, OTPs, tokens, or private keys.",
    ],
  },
  {
    title: "11. Data Retention & Deletion",
    bullets: [
      "Account, profile & photos — kept while active; permanently deleted within 30 days after confirmed account deletion.",
      "Messages, likes, matches & E2EE keys — keys deactivated on logout; purged within 30 days of account deletion. Disappearing messages expire per timer.",
      "OTP codes — short-lived (typically 10 minutes) and automatically invalidated.",
      "Push tokens (FCM) — deleted immediately on logout, device transfer, or account deletion.",
      "Billing & tax records — minimal order/invoice metadata kept only as required by tax/accounting laws.",
      "Safety & ban logs — minimal records kept only to prevent ban evasion, protect users, or satisfy legal duties.",
    ],
    body: [
      "Delete anytime in-app via Profile → Settings → Account → Personal details → Account ownership and control → Deactivation or deletion, or on the web at luvstor.com/delete-account.",
    ],
  },
  {
    title: "12. Your Privacy Controls & Rights",
    bullets: [
      "Access & Review — view profile, preferences, account info, and order history in the app.",
      "Correction — edit your details, photos, interests, and discovery settings anytime in Edit Profile.",
      "Deletion — permanently delete your Account via Settings or luvstor.com/delete-account.",
      "Withdraw Consent — toggle location, camera, microphone, and notification permissions in device settings.",
      "Visibility & Safety — block/unblock users, report profiles/messages, mute or archive chats, and enable disappearing messages.",
      "Inquiries & Data Requests — email support@luvstor.com for clarification, correction, or eligible data copies.",
    ],
  },
  {
    title: "13. International Data Transfers",
    body: [
      "Our cloud infrastructure and trusted providers may process data on servers outside your state or country under encrypted transport, contractual safeguards, and strict security standards consistent with this Policy.",
    ],
  },
  {
    title: "14. Children’s Privacy (18+ Only)",
    body: [
      "Luvstor is strictly for adults aged 18 and older. We do not knowingly collect data from minors. Suspected underage accounts or exploitation are suspended/removed promptly and reported where required. See luvstor.com/child-safety.",
    ],
  },
  {
    title: "15. Local Storage & Caching",
    body: [
      "The app uses secure storage (Keychain/Keystore) for session tokens and E2EE keys, and local caches (AsyncStorage) for offline responsiveness, theme settings, and discovery filters. Logging out removes active session credentials and chat caches. Our legal web pages do not use third-party advertising trackers.",
    ],
  },
  {
    title: "16. Changes to This Policy",
    body: [
      "We may update this Privacy Policy periodically as features, security, or regulations evolve. We will update the “Last updated” date and notify you in-app or by email for material changes.",
    ],
  },
  {
    title: "17. Contact & Grievance Officer",
    bullets: [
      "Privacy & Grievance Email: support@luvstor.com",
      "In-App Help: Profile → Settings → Help & Support",
      "Account & Data Deletion: luvstor.com/delete-account",
      "Child Safety Standards: luvstor.com/child-safety",
    ],
    body: [
      "We aim to acknowledge privacy requests within 24–48 hours and resolve formal grievances within legally mandated timelines.",
    ],
  },
];

function renderBulletText(text: string, strongColor: string) {
  const dashIdx = text.indexOf(" — ");
  const colonIdx = text.indexOf(": ");
  const splitIdx =
    dashIdx > 0 && dashIdx < 48
      ? dashIdx
      : colonIdx > 0 && colonIdx < 48
        ? colonIdx
        : -1;
  if (splitIdx === -1) return text;
  const sep = text.slice(splitIdx, splitIdx + (dashIdx === splitIdx ? 3 : 2));
  return (
    <>
      <Text style={{ fontWeight: "700", color: strongColor }}>
        {text.slice(0, splitIdx)}
        {sep === ": " ? ": " : " — "}
      </Text>
      {text.slice(splitIdx + sep.length)}
    </>
  );
}

const COMMITMENT_POINTS = [
  "We never sell your personal data, photos, location, or chats.",
  "Private chats & attachments are end-to-end encrypted on your device.",
  "Uses the Android System Photo Picker — no broad gallery permissions.",
  "Full account & data deletion anytime in Settings or online.",
];

export default function PrivacyPolicyScreen() {
  const router = useRouter();
  const { bottomInset } = useResponsive();
  const { isDark } = useAccessibility();

  const colors = {
    pageBg: isDark ? "#0F0F0F" : "#F2F2F7",
    cardBg: isDark ? "#1B1B1D" : "#FFFFFF",
    text: isDark ? "#F1F3F4" : "#1C1B1F",
    body: isDark ? "#D2D5D9" : "#3C4043",
    muted: isDark ? "#9AA0A6" : "#5F6368",
    divider: isDark ? "#303034" : "#E5E5EA",
    summaryBg: isDark ? "rgba(129, 201, 149, 0.14)" : "#E6F4EA",
    summaryBorder: isDark ? "rgba(129, 201, 149, 0.30)" : "#CEEAD6",
    summaryTitle: isDark ? "#81C995" : "#137333",
    bullet: isDark ? "#81C995" : "#137333",
  };

  return (
    <SafeAreaView
      style={[settingsLayout.container, { backgroundColor: colors.pageBg }]}
      edges={["top", "left", "right"]}
    >
      <StatusBar barStyle={statusBarStyle()} />

      <SettingsHeader title="Privacy Policy" onBack={() => router.back()} />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: bottomInset + 32 },
        ]}
      >
        <View style={settingsLayout.contentWrap}>
          <SettingsCard
            style={[
              styles.summaryCard,
              {
                backgroundColor: colors.summaryBg,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: colors.summaryBorder,
              },
            ]}
          >
            <Text style={[styles.summaryHeading, { color: colors.summaryTitle }]}>
              Our Privacy Commitments
            </Text>
            {COMMITMENT_POINTS.map((point) => (
              <View key={point} style={styles.bulletRow}>
                <Text style={[styles.bulletDot, { color: colors.summaryTitle }]}>
                  •
                </Text>
                <Text style={[styles.summaryLine, { color: colors.text }]}>
                  {point}
                </Text>
              </View>
            ))}
          </SettingsCard>

          <SettingsCard
            style={[
              styles.card,
              {
                backgroundColor: colors.cardBg,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: colors.divider,
              },
            ]}
          >
            <Text style={[styles.docTitle, { color: colors.text }]}>
              Luvstor Privacy Policy
            </Text>
            <Text style={[styles.updated, { color: colors.muted }]}>
              Effective: January 2, 2027 · Last updated: January 2, 2027 · v2.0
            </Text>

            {SECTIONS.map((sec, idx) => (
              <View
                key={sec.title}
                style={[
                  styles.sectionBlock,
                  idx === 0 && styles.sectionBlockFirst,
                  { borderTopColor: colors.divider },
                ]}
              >
                <Text style={[styles.sectionTitle, { color: colors.text }]}>
                  {sec.title}
                </Text>
                {sec.body?.map((p, i) => (
                  <Text
                    key={`p-${i}`}
                    style={[styles.paragraph, { color: colors.body }]}
                  >
                    {p}
                  </Text>
                ))}
                {sec.bullets?.map((b, i) => (
                  <View key={`b-${i}`} style={styles.bulletRow}>
                    <Text style={[styles.bulletDot, { color: colors.bullet }]}>
                      •
                    </Text>
                    <Text style={[styles.bulletText, { color: colors.body }]}>
                      {renderBulletText(b, colors.text)}
                    </Text>
                  </View>
                ))}
              </View>
            ))}
          </SettingsCard>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    paddingTop: 6,
  },
  summaryCard: {
    marginTop: 12,
    paddingHorizontal: 18,
    paddingVertical: 16,
  },
  summaryHeading: {
    fontSize: 15.5,
    fontWeight: "700",
    marginBottom: 10,
    textAlign: "left",
  },
  summaryLine: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
    textAlign: "left",
  },
  card: {
    marginTop: 12,
    paddingHorizontal: 20,
    paddingVertical: 22,
  },
  docTitle: {
    fontSize: 22,
    fontWeight: "800",
    letterSpacing: -0.4,
    marginBottom: 6,
    textAlign: "left",
  },
  updated: {
    fontSize: 12.5,
    lineHeight: 18,
    marginBottom: 6,
    textAlign: "left",
  },
  sectionBlock: {
    marginTop: 18,
    paddingTop: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  sectionBlockFirst: {
    marginTop: 12,
    paddingTop: 14,
  },
  sectionTitle: {
    fontSize: 16.5,
    fontWeight: "700",
    lineHeight: 22,
    letterSpacing: -0.2,
    marginBottom: 8,
    textAlign: "left",
  },
  paragraph: {
    fontSize: 14.5,
    lineHeight: 22,
    marginBottom: 9,
    textAlign: "left",
  },
  bulletRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    marginBottom: 7,
    paddingLeft: 2,
  },
  bulletDot: {
    width: 16,
    fontSize: 15,
    lineHeight: 22,
    fontWeight: "700",
    textAlign: "left",
  },
  bulletText: {
    flex: 1,
    fontSize: 14.5,
    lineHeight: 22,
    textAlign: "left",
  },
});
