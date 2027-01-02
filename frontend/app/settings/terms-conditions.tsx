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
    title: "1. Acceptance & Agreement",
    body: [
      "These Terms & Conditions (“Terms”) form a legally binding agreement between you and Luvstor (“we”, “our”, or “us”) governing your access to the Luvstor mobile application (Android and iOS), websites, APIs, messaging system, calling features, and related services (the “Services”).",
      "By downloading, registering, accessing, or using any part of Luvstor, you confirm that you have read, understood, and agree to these Terms, our Privacy Policy, and our Child Safety Standards. If you do not agree, do not use the Services.",
    ],
  },
  {
    title: "2. Key Definitions",
    bullets: [
      "Account — your registered Luvstor profile authenticated via email OTP or Google Sign-In and assigned a unique Public ID.",
      "Content — text, profile details, photos, cover photos, gallery posts, voice messages, images, videos, documents, reactions, bios, and any material uploaded or sent through Luvstor.",
      "Encrypted Content — private messages and supported attachments encrypted on your device prior to transmission using public-key cryptography.",
      "Paid Features — optional memberships, Discover Plus access, Daily Chat Passes, token packs, boosts, or other digital goods offered for a fee.",
    ],
  },
  {
    title: "3. Eligibility (18+ Only)",
    body: ["You may use Luvstor only if you confirm all of the following:"],
    bullets: [
      "You are at least 18 years of age (or the age of majority in your jurisdiction, if higher).",
      "You have the legal capacity to enter into a binding agreement.",
      "You are not prohibited from using online social or dating services under applicable law.",
      "You have not been previously banned from Luvstor for a safety, legal, or Terms violation (creating alternate accounts to evade a ban is prohibited).",
      "You have no conviction involving violence, sexual offenses, human trafficking, stalking, harassment, or child exploitation.",
    ],
  },
  {
    title: "4. Accounts & Single-Device Security",
    body: [
      "You may register using a valid email address verified by a one-time passcode (OTP) or through Google Sign-In. You must provide accurate, truthful, and current information and keep your profile updated.",
      "To protect your account and encrypted messages from unauthorized access, each Account is bound to one active physical device at a time (using a device identifier such as Android ID or iOS IDFV). Signing in on a new device requires OTP verification and transfers the active session, automatically logging out the previous device.",
      "You are responsible for safeguarding your email account, device passcode, and any backup encryption passphrase. Never share, sell, or transfer your Account. Notify support@luvstor.com immediately if you suspect unauthorized access.",
    ],
  },
  {
    title: "5. Profiles, Media & Verification",
    body: [
      "You may add your name, age, gender, Show me preference, height, bio, interests, relationship goal, religion, relationship status, languages known, education, profession, profile photo, cover photo, and gallery photos.",
    ],
    bullets: [
      "Profile photos must clearly represent you and must not depict minors, celebrities, stock art, explicit nudity, hate symbols, or others without consent.",
      "Do not include phone numbers, external chat handles, UPI IDs, bank details, or solicitation links in public bios to bypass in-app safety controls.",
      "Optional Photo Verification checks visual similarity between your live selfie and profile photo at review time. A verified badge does not guarantee a user’s background, honesty, or future behavior.",
    ],
  },
  {
    title: "6. Community Standards & Prohibited Conduct",
    body: ["You agree NOT to engage in, encourage, or facilitate any of the following:"],
    bullets: [
      "Harassment, bullying, stalking, threats, intimidation, doxxing, blackmail, sextortion, or unwanted contact after being blocked or told to stop.",
      "Hate speech, discrimination, violence, extremism, self-harm, or suicide promotion.",
      "Non-consensual intimate imagery, unsolicited explicit content, escort/paid companionship services, or human trafficking.",
      "Scams, romance fraud, phishing links, spam, or soliciting money, gift cards, loans, or cryptocurrency.",
      "Impersonating any person, business, or Luvstor representative, or falsifying your age.",
      "Illegal activities including drugs, weapons, copyright infringement, or money laundering.",
      "Bots, scrapers, modified APKs, reverse engineering, or attempting to bypass single-device locks, rate limits, payment verification, or encryption systems.",
    ],
  },
  {
    title: "7. Child Safety & Zero-Tolerance Policy",
    body: [
      "Luvstor strictly prohibits Child Sexual Abuse Material (CSAM) and Child Sexual Exploitation and Abuse (CSAE), including grooming, sextortion, solicitation, trafficking, or creating accounts for or targeting anyone under 18.",
      "Offending accounts reported via our “Child safety / CSAE” or “Underage” categories are investigated promptly, permanently banned where confirmed, and reported to relevant law enforcement agencies and authorities as required by law. Full details are published at luvstor.com/child-safety.",
    ],
  },
  {
    title: "8. Messaging, E2EE & Disappearing Content",
    bullets: [
      "Private one-to-one messages and supported media attachments are encrypted on the sender’s device before upload using established cryptographic libraries and protocols (identity keys, signed prekeys, one-time prekeys, and session ratcheting). Private device keys are never stored in plaintext on our servers.",
      "Because our servers cannot read plaintext encrypted messages, reporting an abusive message may optionally include decrypted context sent from your device so our safety team can investigate.",
      "If you enable encrypted backups, you are solely responsible for remembering your backup passphrase. Lost backup passphrases cannot be recovered by Luvstor.",
      "Delivery/read receipts, typing indicators, reactions, replies, edits, forwards, delete-for-me/everyone, pins, archives, mutes, and disappearing messages depend on connectivity and app versions. We cannot prevent others from taking screenshots or recording their screen.",
    ],
  },
  {
    title: "9. Voice & Video Calls",
    body: [
      "Voice and video calls unlock where mutual matching or eligibility rules apply and run over real-time WebRTC connections using your microphone and (for video) camera.",
      "Luvstor does not record or store live call audio or video streams. You must not record, capture, or redistribute another user’s call without their explicit consent. Mobile carrier data charges may apply.",
    ],
  },
  {
    title: "10. Location, Discovery & Offline Safety",
    body: [
      "With your permission, Luvstor uses your location to show nearby adult profiles and approximate distance only (never your exact street address or live pin).",
      "Offline Safety Warning: You are solely responsible for your interactions with other users on and off Luvstor. Always meet in a public place, tell a trusted friend or family member, arrange your own transportation, and never send money to someone you have not met.",
    ],
  },
  {
    title: "11. Your Content & License",
    body: [
      "You retain ownership of the User Content you upload or post. To operate and display the Services, you grant Luvstor a worldwide, non-exclusive, royalty-free, sublicensable license to host, store, cache, compress, format, transmit, and display your non-encrypted profile and public Content solely as needed to run, secure, and moderate the Services according to your settings.",
      "This license ends when you delete the Content or your Account, except for Content already shared with other users, temporary backups cycling out automatically, or records retained as required by law or safety policies.",
    ],
  },
  {
    title: "12. Purchases, Passes, Tokens & Refunds",
    bullets: [
      "Discover Plus — fixed-duration access unlocking additional Discover profiles (e.g., ₹49 for 7 days, price shown before checkout). No auto-renewal.",
      "Daily Chat Pass — time-limited messaging access as displayed at checkout. No auto-renewal.",
      "Token Packs — one-time virtual consumable balance usable only inside Luvstor. Tokens have no cash value and cannot be transferred or resold.",
      "Memberships (Gold, Platinum, Black) — tiered perks, badges, spins, tokens, and discovery enhancements governed by the terms and duration displayed before checkout.",
      "Payments are processed securely via authorized payment providers (such as Razorpay) or app store billing. Luvstor never stores full card numbers, CVVs, or UPI PINs.",
      "Except where required by applicable consumer law, delivered/activated digital purchases are non-refundable. Contact support@luvstor.com with your Order/Payment ID for failed debits or duplicate charges before filing a chargeback. Accounts banned for safety violations forfeit unused Paid Features without refund.",
    ],
  },
  {
    title: "13. Referrals, Streaks & Promotions",
    body: [
      "Luvstor may offer referral rewards, daily streaks, bonus spins, or limited-time promotions. We may withhold or reverse rewards if we detect self-referrals, duplicate accounts, emulators, or fraud, and may modify or end promotions anytime.",
    ],
  },
  {
    title: "14. Moderation, Reporting & Enforcement",
    body: [
      "You can block or report any profile or message directly in the app. When a violation is reported or detected, we may warn you, remove Content, restrict features, revoke badges/rewards, permanently suspend your Account and block associated device/email identifiers, or report illegal activity to law enforcement.",
      "To appeal an enforcement action you believe was made in error, email support@luvstor.com with your registered email and Public ID.",
    ],
  },
  {
    title: "15. Intellectual Property & App License",
    body: [
      "The Luvstor name, logo, design, software, source code, graphics, trademarks, and databases (excluding User Content) belong exclusively to Luvstor and its licensors. Subject to these Terms, we grant you a limited, personal, non-exclusive, non-transferable, revocable license to use the App on a device you own or control for personal, non-commercial use.",
    ],
  },
  {
    title: "16. Third-Party Services",
    body: [
      "Luvstor integrates with third-party providers including Google Sign-In, Firebase Cloud Messaging, Razorpay, cloud hosts, and links shared by users. We are not responsible for independent third-party services, whose use is governed by their own terms and privacy policies.",
    ],
  },
  {
    title: "17. Disclaimers & Warranties",
    body: [
      "To the maximum extent permitted by law, Luvstor is provided “AS IS” and “AS AVAILABLE” without warranties of any kind, express or implied, including merchantability, fitness for a particular purpose, non-infringement, uptime, or accuracy. We do not guarantee uninterrupted service, matches, or the truthfulness or behavior of any user.",
    ],
  },
  {
    title: "18. Limitation of Liability",
    body: [
      "To the fullest extent permitted by applicable law, Luvstor, its founders, officers, employees, affiliates, and providers shall not be liable for any indirect, incidental, special, consequential, exemplary, or punitive damages, loss of data/profits/goodwill, or any online or offline user conduct.",
      "Our total aggregate liability for claims relating to these Terms or the Services is limited to the greater of the amount you paid to Luvstor in the preceding 12 months or INR 1,000 (or equivalent), except where prohibited by applicable law.",
    ],
  },
  {
    title: "19. Indemnification",
    body: [
      "To the extent permitted by law, you agree to indemnify, defend, and hold harmless Luvstor and its affiliates, officers, employees, and partners against any claims, damages, losses, and reasonable legal fees arising from your use of the Services, your User Content, your violation of these Terms, or your infringement of third-party rights.",
    ],
  },
  {
    title: "20. Account Deletion & Termination",
    body: [
      "You may deactivate or permanently delete your Account anytime via Profile → Settings → Account → Personal details → Account ownership and control → Deactivation or deletion, or online at luvstor.com/delete-account.",
      "Permanent deletion removes your account access and purges personal data within 30 days in line with our Privacy Policy (subject to minimal legal, tax, and safety retention obligations). Key legal sections (IP, Disclaimers, Liability, Indemnity, Dispute Resolution) survive termination.",
    ],
  },
  {
    title: "21. Dispute Resolution & Governing Law",
    body: [
      "Before filing a formal legal claim, please contact support@luvstor.com with details of the dispute and allow 30 days for good-faith informal resolution.",
      "These Terms are governed by the laws of India, without regard to conflict-of-law principles. Subject to mandatory consumer laws where you reside, unresolved disputes fall under the exclusive jurisdiction of the competent courts in India.",
    ],
  },
  {
    title: "22. Changes to These Terms",
    body: [
      "We may update these Terms periodically to reflect new features, legal duties, or security improvements. We will revise the “Last updated” date and provide in-app or email notice for material changes. Continued use after updated Terms take effect constitutes acceptance.",
    ],
  },
  {
    title: "23. General Legal Terms",
    bullets: [
      "Entire Agreement — these Terms, the Privacy Policy, and Child Safety Standards form the complete agreement between you and Luvstor.",
      "Severability — if any clause is unenforceable, the remaining clauses stay fully effective.",
      "No Waiver — not enforcing a provision does not waive our right to enforce it later.",
      "Assignment — you may not transfer these Terms without our consent; Luvstor may assign them in a merger, acquisition, or asset sale.",
      "Force Majeure — we are not liable for delays caused by outages, disasters, or events beyond our reasonable control.",
      "Electronic Notices — you consent to receive OTPs, receipts, and policy updates electronically.",
    ],
  },
  {
    title: "24. Contact & Grievance Officer",
    bullets: [
      "General, Legal & Grievance Email: support@luvstor.com",
      "In-App Support: Profile → Settings → Help & Support",
      "Child Safety Standards: luvstor.com/child-safety",
      "Account & Data Deletion: luvstor.com/delete-account",
    ],
    body: [
      "We aim to acknowledge formal grievances within 24–48 hours and respond within legally mandated timelines.",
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

const SUMMARY_POINTS = [
  "Adults only (18+). Zero tolerance for CSAE, scams, or abuse.",
  "Single-device locked sessions & end-to-end encrypted private chats.",
  "Fixed-duration passes (like Discover Plus) do not auto-renew.",
  "Delete your account anytime in Settings or at luvstor.com/delete-account.",
];

export default function TermsConditionsScreen() {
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
    summaryBg: isDark ? "rgba(138, 180, 248, 0.14)" : "#E8F0FE",
    summaryBorder: isDark ? "rgba(138, 180, 248, 0.30)" : "#D2E3FC",
    summaryTitle: isDark ? "#8AB4F8" : "#174EA6",
    bullet: isDark ? "#8AB4F8" : "#1A73E8",
  };

  return (
    <SafeAreaView
      style={[settingsLayout.container, { backgroundColor: colors.pageBg }]}
      edges={["top", "left", "right"]}
    >
      <StatusBar barStyle={statusBarStyle()} />

      <SettingsHeader
        title="Terms & Conditions"
        onBack={() => router.back()}
      />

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
              At a glance
            </Text>
            {SUMMARY_POINTS.map((point) => (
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
              Luvstor Terms &amp; Conditions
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
