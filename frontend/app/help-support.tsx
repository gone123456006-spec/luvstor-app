import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import ListRowTouchable from "../components/ListRowTouchable";
import {
  SETTINGS_UI,
  SettingsCard,
  SettingsDivider,
  SettingsFootnote,
  SettingsHeader,
  settingsLayout,
  SettingsSectionHeader,
} from "../components/SettingsGroupedUI";
import { useResponsive } from "../hooks/useResponsive";
import { getAuthToken } from "../utils/auth";
import {
  listMySupportTickets,
  submitSupportTicket,
  SupportTicket,
} from "../utils/support";
import { btnBg, btnFg, statusBarStyle, tc, themedStyles } from "../utils/theme";

const FAQS = [
  {
    q: "How do I delete my account permanently?",
    a: "Go to Profile > Settings > Account > Personal details > Account ownership and control > Deactivation or deletion. Your account is deactivated immediately with a 7-day restore period.",
  },
  {
    q: "Is Luvstor completely free to use?",
    a: "Yes! Texting, matching, and audio chat inside Luvstor is 100% free. We offer premium Gold subscriptions for elevated discovery modes.",
  },
  {
    q: "How do I block or report a user?",
    a: 'Open the user\'s profile or chat, tap the shield icon, and select "Block & Report". Our team reviews reports 24/7.',
  },
  {
    q: "Why am I not getting any matches?",
    a: 'Make sure your "About Me" is engaging and you have selected at least 3 interests to help matches vibe with you.',
  },
];

const CATEGORIES = ["Account", "Billing", "Safety", "Bug Report"];

export default function HelpSupportScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    tab?: string;
    category?: string;
    orderId?: string;
    paymentId?: string;
    item?: string;
    amount?: string;
  }>();
  const { bottomInset } = useResponsive();
  const [tab, setTab] = useState<"faq" | "ticket" | "mine">("faq");
  const [expandedFaq, setExpandedFaq] = useState<number | null>(null);
  const [ticketCategory, setTicketCategory] = useState("Account");
  const [ticketSubject, setTicketSubject] = useState("");
  const [ticketDescription, setTicketDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [myTickets, setMyTickets] = useState<SupportTicket[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(false);

  const paramOrderId = String(
    Array.isArray(params.orderId) ? params.orderId[0] : params.orderId || "",
  ).trim();
  const paramPaymentId = String(
    Array.isArray(params.paymentId) ? params.paymentId[0] : params.paymentId || "",
  ).trim();
  const paramItem = String(
    Array.isArray(params.item) ? params.item[0] : params.item || "",
  ).trim();
  const paramAmount = String(
    Array.isArray(params.amount) ? params.amount[0] : params.amount || "",
  ).trim();
  const paramTab = String(
    Array.isArray(params.tab) ? params.tab[0] : params.tab || "",
  ).trim();
  const paramCategory = String(
    Array.isArray(params.category) ? params.category[0] : params.category || "",
  ).trim();

  useEffect(() => {
    if (paramOrderId || paramTab === "ticket") {
      setTab("ticket");
      if (paramCategory && CATEGORIES.includes(paramCategory)) {
        setTicketCategory(paramCategory);
      } else if (paramOrderId) {
        setTicketCategory("Billing");
      }
      if (paramOrderId) {
        setTicketSubject(`Payment issue — Order ${paramOrderId}`);
        const lines = [
          `Order ID: ${paramOrderId}`,
          paramPaymentId ? `Payment ID: ${paramPaymentId}` : null,
          paramItem ? `Item: ${paramItem}` : null,
          paramAmount ? `Amount: ₹${paramAmount}` : null,
          "",
          "Please describe the issue:",
        ].filter((line): line is string => line !== null);
        setTicketDescription(lines.join("\n"));
      }
    }
  }, [paramOrderId, paramPaymentId, paramItem, paramAmount, paramTab, paramCategory]);

  const canSubmit =
    ticketSubject.trim().length >= 3 && ticketDescription.trim().length >= 10;

  const loadMyTickets = async () => {
    const token = await getAuthToken();
    if (!token) return;
    setLoadingTickets(true);
    try {
      const tickets = await listMySupportTickets(token);
      setMyTickets(tickets);
    } catch {
      /* keep previous */
    } finally {
      setLoadingTickets(false);
    }
  };

  useEffect(() => {
    if (tab === "mine") void loadMyTickets();
  }, [tab]);

  const submitTicket = async () => {
    if (!canSubmit || submitting) return;
    const token = await getAuthToken();
    if (!token) {
      Alert.alert(
        "Sign in required",
        "Please log in to submit a support ticket.",
      );
      return;
    }
    setSubmitting(true);
    try {
      const result = await submitSupportTicket(token, {
        category: ticketCategory,
        subject: ticketSubject.trim(),
        description: ticketDescription.trim(),
      });
      Alert.alert(
        "Ticket Submitted",
        `Ticket ${result.ticketNumber} raised under "${ticketCategory}".\n\n${result.message || "Our team will email you within 24 hours."}`,
        [
          {
            text: "OK",
            onPress: () => {
              setTicketSubject("");
              setTicketDescription("");
              setTab("mine");
            },
          },
        ],
      );
    } catch (err: any) {
      Alert.alert(
        "Could not submit",
        err?.message || "Please try again in a moment.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView
      style={settingsLayout.container}
      edges={["top", "left", "right"]}
    >
      <StatusBar barStyle={statusBarStyle()} />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <SettingsHeader title="Help & Support" onBack={() => router.back()} />

        <View style={settingsLayout.contentWrap}>
          <View style={styles.segmentTrack}>
            <TouchableOpacity
              style={[styles.segment, tab === "faq" && styles.segmentActive]}
              onPress={() => setTab("faq")}
              activeOpacity={0.8}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === "faq" }}
            >
              <Text
                style={[
                  styles.segmentText,
                  tab === "faq" && styles.segmentTextActive,
                ]}
              >
                FAQ
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.segment, tab === "ticket" && styles.segmentActive]}
              onPress={() => setTab("ticket")}
              activeOpacity={0.8}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === "ticket" }}
            >
              <Text
                style={[
                  styles.segmentText,
                  tab === "ticket" && styles.segmentTextActive,
                ]}
              >
                Raise Issue
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.segment, tab === "mine" && styles.segmentActive]}
              onPress={() => setTab("mine")}
              activeOpacity={0.8}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === "mine" }}
            >
              <Text
                style={[
                  styles.segmentText,
                  tab === "mine" && styles.segmentTextActive,
                ]}
              >
                My tickets
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.scroll,
            { paddingBottom: bottomInset + 28 },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={settingsLayout.contentWrap}>
            {tab === "faq" ? (
              <>
                <SettingsSectionHeader title="Frequently asked questions" first />
                <SettingsCard>
                  {FAQS.map((item, i) => {
                    const open = expandedFaq === i;
                    return (
                      <React.Fragment key={item.q}>
                        {i > 0 ? <SettingsDivider /> : null}
                        <ListRowTouchable
                          style={styles.faqRow}
                          onPress={() => setExpandedFaq(open ? null : i)}
                          accessibilityRole="button"
                          accessibilityState={{ expanded: open }}
                        >
                          <View style={styles.faqHeader}>
                            <Text style={styles.faqQ}>{item.q}</Text>
                            <Ionicons
                              name={open ? "chevron-up" : "chevron-down"}
                              size={18}
                              color={
                                open
                                  ? SETTINGS_UI.primary
                                  : SETTINGS_UI.chevron
                              }
                            />
                          </View>
                          {open ? (
                            <Text style={styles.faqA}>{item.a}</Text>
                          ) : null}
                        </ListRowTouchable>
                      </React.Fragment>
                    );
                  })}
                </SettingsCard>
                <SettingsFootnote>
                  Still need help? Switch to Raise Issue to contact our support
                  team.
                </SettingsFootnote>
              </>
            ) : null}

            {tab === "ticket" ? (
              <>
                <SettingsSectionHeader title="Category" first />
                <SettingsCard style={styles.chipCard}>
                  <View style={styles.chips}>
                    {CATEGORIES.map((c) => {
                      const active = ticketCategory === c;
                      return (
                        <TouchableOpacity
                          key={c}
                          style={[styles.chip, active && styles.chipActive]}
                          onPress={() => setTicketCategory(c)}
                          activeOpacity={0.8}
                          accessibilityRole="radio"
                          accessibilityState={{ selected: active }}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              active && styles.chipTextActive,
                            ]}
                          >
                            {c}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </SettingsCard>

                <SettingsSectionHeader title="Issue details" />
                <SettingsCard>
                  <TextInput
                    style={styles.input}
                    value={ticketSubject}
                    onChangeText={setTicketSubject}
                    placeholder="Subject (short summary)"
                    placeholderTextColor={SETTINGS_UI.secondary}
                    maxLength={200}
                  />
                  <SettingsDivider />
                  <TextInput
                    style={[styles.input, styles.textArea]}
                    value={ticketDescription}
                    onChangeText={setTicketDescription}
                    placeholder="Tell us what happened (min 10 characters)"
                    placeholderTextColor={SETTINGS_UI.secondary}
                    multiline
                    maxLength={5000}
                    textAlignVertical="top"
                  />
                </SettingsCard>
                <SettingsFootnote>
                  Describe your issue in at least 10 characters. Our team
                  replies within 24 hours.
                </SettingsFootnote>

                <TouchableOpacity
                  style={[
                    styles.submitBtn,
                    (!canSubmit || submitting) && styles.submitDisabled,
                  ]}
                  disabled={!canSubmit || submitting}
                  onPress={() => void submitTicket()}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                >
                  {submitting ? (
                    <ActivityIndicator color={btnFg()} />
                  ) : (
                    <Text style={styles.submitText}>Submit ticket</Text>
                  )}
                </TouchableOpacity>
              </>
            ) : null}

            {tab === "mine" ? (
              <>
                <SettingsSectionHeader title="Submitted tickets" first />
                <SettingsCard>
                  {loadingTickets ? (
                    <View style={styles.stateBox}>
                      <ActivityIndicator color={SETTINGS_UI.primary} />
                    </View>
                  ) : myTickets.length === 0 ? (
                    <View style={styles.stateBox}>
                      <Text style={styles.emptyTickets}>No tickets yet.</Text>
                    </View>
                  ) : (
                    myTickets.map((t, i) => (
                      <React.Fragment key={t.ticketNumber}>
                        {i > 0 ? <SettingsDivider /> : null}
                        <View style={styles.ticketRow}>
                          <View style={styles.ticketTop}>
                            <Text style={styles.ticketNumber}>
                              {t.ticketNumber}
                            </Text>
                            <Text style={styles.ticketStatus}>{t.status}</Text>
                          </View>
                          <Text style={styles.ticketSubject}>{t.subject}</Text>
                          <Text style={styles.ticketMeta}>
                            {t.category}
                            {t.createdAt
                              ? ` · ${new Date(t.createdAt).toLocaleDateString()}`
                              : ""}
                          </Text>
                        </View>
                      </React.Fragment>
                    ))
                  )}
                </SettingsCard>
              </>
            ) : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    flex: {
      flex: 1,
    },
    segmentTrack: {
      flexDirection: "row",
      marginHorizontal: 16,
      marginTop: 6,
      marginBottom: 8,
      borderRadius: 16,
      padding: 3,
      backgroundColor: SETTINGS_UI.trackOff,
    },
    segment: {
      flex: 1,
      minHeight: 38,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 8,
    },
    segmentActive: {
      backgroundColor: SETTINGS_UI.card,
      shadowColor: "#000000",
      shadowOpacity: 0.08,
      shadowRadius: 4,
      shadowOffset: { width: 0, height: 1 },
      elevation: 1,
    },
    segmentText: {
      fontSize: 14.5,
      fontWeight: "600",
      color: SETTINGS_UI.secondary,
    },
    segmentTextActive: {
      color: SETTINGS_UI.text,
    },
    scroll: {
      paddingTop: 4,
    },
    faqRow: {
      paddingHorizontal: 18,
      paddingVertical: 15,
    },
    faqHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    faqQ: {
      flex: 1,
      fontSize: 17,
      fontWeight: "500",
      color: SETTINGS_UI.text,
      lineHeight: 24,
    },
    faqA: {
      marginTop: 10,
      fontSize: 15,
      lineHeight: 22,
      color: SETTINGS_UI.secondary,
    },
    chipCard: {
      padding: 14,
    },
    chips: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    chip: {
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderRadius: 18,
      backgroundColor: SETTINGS_UI.bg,
    },
    chipActive: {
      backgroundColor: btnBg(),
    },
    chipText: {
      fontSize: 14.5,
      color: SETTINGS_UI.text,
      fontWeight: "500",
    },
    chipTextActive: {
      color: btnFg(),
      fontWeight: "600",
    },
    input: {
      paddingHorizontal: 18,
      paddingVertical: 14,
      fontSize: 16.5,
      color: SETTINGS_UI.text,
    },
    textArea: {
      minHeight: 120,
    },
    submitBtn: {
      marginHorizontal: 16,
      marginTop: 16,
      minHeight: 52,
      backgroundColor: btnBg(),
      borderRadius: 24,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 14,
    },
    submitDisabled: {
      opacity: 0.45,
    },
    submitText: {
      color: btnFg(),
      fontWeight: "700",
      fontSize: 17,
    },
    stateBox: {
      paddingVertical: 30,
      alignItems: "center",
      justifyContent: "center",
    },
    emptyTickets: {
      textAlign: "center",
      color: SETTINGS_UI.secondary,
      fontSize: 15.5,
    },
    ticketRow: {
      paddingHorizontal: 18,
      paddingVertical: 14,
    },
    ticketTop: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 4,
    },
    ticketNumber: {
      fontSize: 14,
      fontWeight: "700",
      color: SETTINGS_UI.primary,
    },
    ticketStatus: {
      fontSize: 13,
      fontWeight: "600",
      color: SETTINGS_UI.secondary,
      textTransform: "capitalize",
    },
    ticketSubject: {
      fontSize: 16,
      fontWeight: "500",
      color: SETTINGS_UI.text,
    },
    ticketMeta: {
      marginTop: 4,
      fontSize: 13,
      color: SETTINGS_UI.secondary,
    },
  }),
);
