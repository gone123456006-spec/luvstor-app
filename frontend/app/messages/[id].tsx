import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { type AudioRecorder } from "expo-audio";
import * as FileSystem from "expo-file-system/legacy";
import * as Haptics from "../../utils/haptics";
import {
  CHAT_TEXT_SIZES,
  myBubbleColor,
  useAccessibility,
  wallpaperColor,
} from "../../contexts/AccessibilityContext";
import ChatGradientWallpaper from "../../components/ChatGradientWallpaper";
import { PaperWallpaper, SceneWallpaper } from "../../components/ChatSceneWallpaper";
import { findPaper, findScene } from "../../utils/chatScenes";
import ChatWallpaperPattern from "../../components/ChatWallpaperPattern";
import DeferredMount from "../../components/DeferredMount";
import { findGradient, findPattern } from "../../utils/chatPatterns";
import { Image } from "expo-image";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { LinearGradient } from "expo-linear-gradient";
import {
    Stack,
    useFocusEffect,
    useLocalSearchParams,
    useRouter,
} from "expo-router";
import * as ScreenCapture from "expo-screen-capture";
import React, {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import {
    ActivityIndicator,
    Animated,
    AppState,
    BackHandler,
    Dimensions,
    Easing,
    FlatList,
    Keyboard,
    Modal,
    Platform,
    Pressable,
    Image as RNImage,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    useWindowDimensions,
    View,
} from "react-native";
import {
    Gesture,
    GestureDetector,
    GestureHandlerRootView,
} from "react-native-gesture-handler";
import {
    KeyboardAvoidingView,
    useKeyboardState,
    useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller";
import Reanimated, {
    Extrapolation,
    interpolate,
    runOnJS,
    useAnimatedStyle,
    useSharedValue,
    withSpring,
} from "react-native-reanimated";
import {
    SafeAreaView,
    useSafeAreaInsets,
} from "react-native-safe-area-context";
import { Socket } from "socket.io-client";
import { useAppAlert } from "../../components/AppAlert";
import { sharePublicProfile } from "../../components/CopyablePublicId";
import { ChatThreadSkeleton } from "../../components/ScreenSkeleton";
import UserProfileModal from "../../components/UserProfileModal";
import E2EESafetyModal from "../../components/E2EESafetyModal";
import ForwardMessageModal from "../../components/ForwardMessageModal";
import EncryptedMediaView from "../../components/EncryptedMediaView";
import VoiceMessageBubble from "../../components/VoiceMessageBubble";
import WhatsAppAvatar, {
    getDisplayName,
} from "../../components/WhatsAppAvatar";
import { useAuth } from "../../contexts/AuthContext";
import { useCall } from "../../contexts/CallContext";
import { usePush } from "../../contexts/PushContext";
import { useSocket } from "../../contexts/SocketContext";
import {
  prepareChatRecordingAudio,
  restoreChatPlaybackAudio,
} from "../../utils/callAudio";
import {
  ensureVoiceMicPermission,
  createPreparedVoiceRecorder,
  pauseActiveVoicePlayback,
  uploadVoiceNote,
} from "../../utils/voiceMessages";
import {
  apiRequest,
  fetchWithTimeout,
  getApiBase,
  UPLOAD_FETCH_TIMEOUT_MS,
} from "../../utils/api";
import { durableMediaPathFromUrl, resolveMediaUrl as resolveSharedMediaUrl } from "../../utils/media";
import { TOKEN_PACKS_HREF } from "../../utils/tokenCache";
import {
  getRememberedPeerProfile,
  isUsableName,
  isUsablePhoto,
  mergePeerProfile,
  rememberPeerProfile,
} from "../../utils/peerProfile";
import {
  getChatComposerBottomInset,
  getSheetBottomPadding,
} from "../../utils/navigation";
import { useStableBottomInset } from "../../hooks/useStableBottomInset";
import { runWhenIdle } from "../../utils/idle";
import { getAuthToken, getCurrentAuthUser } from "../../utils/auth";
import { askReviewAfterChat, noteMessageSent } from "../../utils/inAppReview";
import DailyChatPassModal from "../../components/DailyChatPassModal";
import {
    ChatAccessStatus,
    ensureChatSession,
    fetchChatAccess,
} from "../../utils/chatTokens";
import {
    acceptFriendRequest,
    blockUser,
    FriendshipStatus,
    getFriendshipStatus,
    ReportReason,
    reportUser,
    sendLike,
    unblockUser,
    unlikeUser,
} from "../../utils/friends";
import { isDailyLikeLimitReachedLocally } from "../../utils/likeQuotaCache";
import {
  fetchUserProfile,
  getCachedUserProfile,
  NearbyUser,
} from "../../utils/nearby";
import {
    clearThreadCache,
    getRawThreadFromMemory,
    getThreadFromMemory,
    hydrateThreadFromDisk,
    setThreadInMemory,
    schedulePersistThread,
    setThreadCacheAccount,
    type CachedChatMsg,
} from "../../utils/threadCache";
import {
  belongsToConversation,
  canonicalRoomId,
  compareMessagesChronologically,
  makeClientMsgId,
} from "../../utils/chatIsolation";
import { resolveMessageOwnership } from "../../utils/chatOwnership";
import {
  cacheSentPlaintext,
  cacheSentPlaintextByClientMsgId,
  decryptDirectMessage,
  decryptPayloadText,
  encryptDirectMessage,
  getSafetyNumberForPeer,
} from "../../utils/e2ee/sessionManager";
import {
  uploadEncryptedAttachment,
  type EncryptedMediaDescriptor,
} from "../../utils/e2ee/mediaCrypto";
import {
  enqueueOutboxMessage,
  removeOutboxMessage,
} from "../../utils/messageOutbox";
import {
  ackMessagesDelivered,
  editChatMessage,
  fetchConversationMeta,
  pinMessage,
  setDisappearingTimer,
  toggleMessageReaction,
  unpinMessage,
} from "../../utils/chatFeatures";
import { NAV_ICON } from "../../utils/platformIcons";
import { adaptiveListProps } from "../../utils/deviceUi";
import { btnBg, btnFg, tc, themedStyles } from "../../utils/theme";

const { width: SCREEN_WIDTH } = Dimensions.get("window");
/** Compact on small phones, slightly larger on tablets */
const IS_COMPACT = SCREEN_WIDTH < 360;
const IS_WIDE = SCREEN_WIDTH >= 768;
const COMPOSER_PILL = IS_COMPACT ? 40 : IS_WIDE ? 46 : 44;
const INPUT_BTN = COMPOSER_PILL;
const SEND_BTN = COMPOSER_PILL;
/** Brand purple (logo / active tab), lifted slightly at the top-left for depth */
const SEND_GRADIENT = ["#5A16A8", "#370372"] as const;
const SENDER_BUBBLE_BLACK = "#111";
const LUVSTOR_PRIMARY = "#6750A4";
const APP_THEME = LUVSTOR_PRIMARY;
const INPUT_ICON = IS_COMPACT ? 20 : 22;
const ATTACH_ICON = IS_COMPACT ? 24 : 26;
const CHAT_KEYBOARD_GAP = 4;
/** Inverted list: offset.y below this = user is reading recent messages */
const NEAR_BOTTOM_THRESHOLD = 80;
const IMAGE_PREVIEW_SIZE = Math.min(88, Math.max(64, SCREEN_WIDTH * 0.22));
/** Matches the backend default page size for /api/chat/history */
const HISTORY_PAGE_SIZE = 30;
/** Timeout before a pending socket send exposes "Tap to retry" */
const SEND_ACK_TIMEOUT_MS = 12_000;

function rgbaFromHex(hex: string, alpha: number): string {
  const clean = String(hex || "")
    .replace("#", "")
    .trim();
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean;
  const num = parseInt(full, 16);
  if (!Number.isFinite(num) || full.length !== 6) {
    return `rgba(236, 229, 221, ${alpha})`;
  }
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function formatLastSeen(iso?: string | null): string {
  if (!iso) return "";
  const dt = new Date(iso);
  const ms = dt.getTime();
  if (!Number.isFinite(ms)) return "";
  const diffMin = Math.floor((Date.now() - ms) / 60_000);
  if (diffMin < 1) return "Last seen just now";
  if (diffMin < 60) return `Last seen ${diffMin}m ago`;
  const now = new Date();
  const sameDay =
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate();
  if (sameDay) {
    return `Last seen today at ${dt.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    })}`;
  }
  const yest = new Date(now.getTime() - 86_400_000);
  const isYesterday =
    dt.getFullYear() === yest.getFullYear() &&
    dt.getMonth() === yest.getMonth() &&
    dt.getDate() === yest.getDate();
  if (isYesterday) {
    return `Last seen yesterday at ${dt.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    })}`;
  }
  return `Last seen ${dt.toLocaleDateString([], {
    month: "short",
    day: "numeric",
  })}`;
}
/**
 * Media URLs must resolve against the host at render time — a snapshot taken at
 * import can still be localhost on a physical device.
 */
function resolveMediaUrl(url?: string | null): string | null {
  return resolveSharedMediaUrl(url);
}

const { width: screenWidth } = Dimensions.get("window");
const IMG_BUBBLE_WIDTH = Math.min(screenWidth * 0.7, 280);

// ── Animated typing indicator (three bouncing dots) ───────────────
const TypingDots = () => {
  const dot1 = useRef(new Animated.Value(0)).current;
  const dot2 = useRef(new Animated.Value(0)).current;
  const dot3 = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const bounce = (dot: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(dot, {
            toValue: -3.5,
            duration: 260,
            useNativeDriver: true,
          }),
          Animated.timing(dot, {
            toValue: 0,
            duration: 260,
            useNativeDriver: true,
          }),
          Animated.delay(520 - delay),
        ]),
      );
    const anims = [bounce(dot1, 0), bounce(dot2, 160), bounce(dot3, 320)];
    anims.forEach((a) => a.start());
    return () => anims.forEach((a) => a.stop());
  }, [dot1, dot2, dot3]);

  return (
    <View style={styles.typingDotsRow}>
      {[dot1, dot2, dot3].map((dot, i) => (
        <Animated.View
          key={i}
          style={[styles.typingDot, { transform: [{ translateY: dot }] }]}
        />
      ))}
    </View>
  );
};

// ── Types ─────────────────────────────────────────────────────────
interface ChatMsg {
  _id: string;
  roomId?: string;
  /** Authenticated sender ID — single source of truth for bubble alignment */
  senderId?: string;
  sender: "me" | "other";
  text: string;
  type: "text" | "image" | "video" | "audio" | "document" | "call";
  mediaUrl?: string | null;
  /** Tiny JPEG data URI so the receiver sees the photo immediately */
  mediaThumb?: string | null;
  localImageUri?: string;
  localVoiceUri?: string;
  encryptedMedia?: boolean;
  mediaDescriptor?: EncryptedMediaDescriptor | null;
  fileName?: string | null;
  fileSize?: number | null;
  mimeType?: string | null;
  isEncrypted?: boolean;
  reactions?: { userId: string; emoji: string; createdAt?: string }[];
  editedAt?: string | null;
  forwarded?: boolean;
  expiresAt?: string | null;
  replyTo?: ChatMsg;
  isDeleted?: boolean;
  createdAt: number;
  pending?: boolean;
  /** Server rejected the send (blocked / limit / tokens / network) — tap to retry */
  failed?: boolean;
  /** Blocked path — never delivered */
  undelivered?: boolean;
  /** Reached the recipient's device (double gray) */
  delivered?: boolean;
  /** Recipient opened the chat (blue ticks) */
  read?: boolean;
  /** WhatsApp-style view-once photo */
  viewOnce?: boolean;
  viewOnceOpened?: boolean;
  /** Embedded call event (Missed voice call, etc.) */
  callMeta?: {
    callId?: string;
    callType?: "voice" | "video" | string;
    status?: string;
    endReason?: string;
    durationSec?: number;
  };
}

function getCachedThread(
  chatId: string,
  myUid?: string | null,
  email?: string | null,
): ChatMsg[] {
  const expectedRoom =
    myUid && chatId ? canonicalRoomId(String(myUid), String(chatId)) : undefined;
  return (
    (getThreadFromMemory(chatId, expectedRoom, email) as ChatMsg[] | undefined) ||
    []
  );
}

/** Messages to paint on the very first frame: memory, else preloaded rows. */
function firstFrameThread(
  chatId: string,
  myUid?: string | null,
  email?: string | null,
): ChatMsg[] {
  if (!myUid || !chatId) return [];
  const expectedRoom = canonicalRoomId(String(myUid), String(chatId));
  const cached = getCachedThread(chatId, myUid, email);
  if (cached.length) return cached;
  const raw = getRawThreadFromMemory(chatId, email);
  if (!raw) return [];
  try {
    const scoped = (raw as any[]).filter((m) =>
      belongsToConversation(m, myUid, chatId),
    );
    if (!scoped.length) return [];
    const usable = scoped.filter(
      (m) => !(m.isEncrypted && (!m.type || m.type === "text") && !String(m.text || "").trim()),
    );
    if (!usable.length) return [];
    const mapped = usable.map((m) => mapMsg(m, String(myUid), expectedRoom));
    if (usable.length === scoped.length) {
      setThreadInMemory(chatId, mapped as CachedChatMsg[], expectedRoom, email);
    }
    return mapped;
  } catch {
    return [];
  }
}

async function resolveReplyQuoteText(
  myUid: string,
  peerId: string,
  expectedRoom: string,
  replyTo: any,
  resolvedById: Map<string, string>,
): Promise<string | null> {
  if (!replyTo || typeof replyTo !== "object" || !replyTo._id || replyTo.isDeleted) {
    return null;
  }
  const existingText = String(replyTo.text || "").trim();
  if (existingText) return existingText;
  const rid = String(replyTo._id);
  const cached = resolvedById.get(rid);
  if (cached) return cached;
  if (replyTo.isEncrypted) {
    const senderId = String(replyTo.senderId || "");
    const receiverId = String(
      replyTo.receiverId || (senderId === String(myUid) ? peerId : myUid),
    );
    const dec = await decryptPayloadText(String(myUid), {
      _id: rid,
      senderId,
      receiverId,
      roomId: expectedRoom,
      senderDeviceId: replyTo.senderDeviceId || null,
      clientMsgId: replyTo.clientMsgId ? String(replyTo.clientMsgId) : null,
      editedAt: replyTo.editedAt || null,
      isEncrypted: true,
      encryptedPayloads: Array.isArray(replyTo.encryptedPayloads)
        ? replyTo.encryptedPayloads
        : [],
    }).catch(() => null);
    if (dec?.text) {
      resolvedById.set(rid, dec.text);
      return dec.text;
    }
  }
  return null;
}

/** Server chat row → screen message (pure; also used for first-frame cache). */
function mapMsg(m: any, myUid: string, expectedRoomId?: string): ChatMsg {
  const isDeleted = Boolean(m.isDeleted);
  const mediaUrl = isDeleted
    ? null
    : resolveMediaUrl(m.mediaUrl) || m.mediaUrl || null;
  const mediaThumb =
    !isDeleted && !m.viewOnce && typeof m.mediaThumb === "string"
      ? m.mediaThumb
      : undefined;

  let replyTo: ChatMsg | undefined;
  const rt = m.replyTo;
  if (rt && typeof rt === "object" && rt._id) {
    const rtDeleted = Boolean(rt.isDeleted);
    const rtViewOnce = !!rt.viewOnce;
    const rtMedia =
      rtDeleted || rtViewOnce
        ? null
        : resolveMediaUrl(rt.mediaUrl) || rt.mediaUrl || null;
    const rtOwn = resolveMessageOwnership(rt, myUid);
    replyTo = {
      _id: String(rt._id),
      senderId: rtOwn.senderId || undefined,
      sender: rtOwn.sender,
      text: rtDeleted ? "" : rt.text || "",
      type: rt.type || "text",
      mediaUrl:
        !rtDeleted && !rtViewOnce && rt.type === "image" ? rtMedia : null,
      localImageUri:
        !rtDeleted && !rtViewOnce && rt.type === "image" && rtMedia
          ? rtMedia
          : undefined,
      localVoiceUri:
        !rtDeleted && rt.type === "audio" && rtMedia ? rtMedia : undefined,
      createdAt: rt.createdAt ? new Date(rt.createdAt).getTime() : Date.now(),
      isDeleted: rtDeleted,
      viewOnce: rtViewOnce,
      viewOnceOpened: !!rt.viewOnceOpened,
    };
  }

  const msgOwn = resolveMessageOwnership(m, myUid);
  return {
    _id: String(m._id),
    roomId: expectedRoomId || (m.roomId ? String(m.roomId) : undefined),
    senderId: msgOwn.senderId || undefined,
    sender: msgOwn.sender,
    text: isDeleted ? "" : m.text || "",
    type: m.type || "text",
    mediaUrl,
    mediaThumb,
    encryptedMedia: !!m.encryptedMedia,
    mediaDescriptor: m.mediaDescriptor || null,
    fileName: m.fileName || null,
    fileSize: m.fileSize ?? null,
    mimeType: m.mimeType || null,
    isEncrypted: !!m.isEncrypted,
    reactions: Array.isArray(m.reactions) ? m.reactions : [],
    editedAt: m.editedAt || null,
    forwarded: !!m.forwarded,
    expiresAt: m.expiresAt || null,
    localVoiceUri:
      !isDeleted && m.type === "audio" && mediaUrl ? mediaUrl : undefined,
    replyTo,
    viewOnce: !!m.viewOnce,
    viewOnceOpened: !!m.viewOnceOpened,
    callMeta: m.callMeta || undefined,
    // Invalid timestamps would become NaN and corrupt ordering
    createdAt: Number.isFinite(new Date(m.createdAt).getTime())
      ? new Date(m.createdAt).getTime()
      : Date.now(),
    pending: false,
    undelivered: !!m.undelivered,
    // Honest delivery receipt: double gray tick ONLY when recipient device confirmed delivery
    delivered: m.undelivered
      ? false
      : m.delivered === true || m.read === true,
    read: !!m.read && !m.undelivered,
    isDeleted,
  };
}

function DeliveryTicks({
  isMe,
  pending,
  failed,
  undelivered,
  delivered,
  read,
  light = false,
}: {
  isMe: boolean;
  pending?: boolean;
  failed?: boolean;
  undelivered?: boolean;
  delivered?: boolean;
  read?: boolean;
  light?: boolean;
}) {
  if (!isMe) return null;

  if (failed) {
    return (
      <Ionicons
        name="alert-circle"
        size={13}
        color="#F15C6D"
        style={styles.singleDeliveryTick}
      />
    );
  }

  // Sending (clock icon — WhatsApp style)
  if (pending) {
    return (
      <Ionicons
        name="time-outline"
        size={12}
        color={light ? tc("rgba(255,255,255,0.8)", "fg") : tc("#8696A0", "fg")}
        style={styles.singleDeliveryTick}
      />
    );
  }

  // Single tick: sent to server / offline / blocked / not yet delivered
  if (undelivered || (!delivered && !read)) {
    return (
      <Ionicons
        name="checkmark"
        size={14}
        color={light ? tc("rgba(255,255,255,0.8)", "fg") : tc("#8696A0", "fg")}
        style={styles.singleDeliveryTick}
      />
    );
  }

  // Double tick: delivered (gray/white) or seen (WhatsApp blue)
  const tickColor = read
    ? "#53BDEB"
    : light
      ? "rgba(255,255,255,0.85)"
      : "#8696A0";

  return (
    <Ionicons
      name="checkmark-done"
      size={15}
      color={tickColor}
      style={styles.singleDeliveryTick}
    />
  );
}

// ── Helpers ───────────────────────────────────────────────────────
function fmtTime(ts: number) {
  return new Date(ts).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** WhatsApp-style text bubble: time after text, bottom-right on last line. */
function MessageBubbleText({
  text,
  isMe,
  createdAt,
  pending,
  failed,
  undelivered,
  delivered,
  read,
}: {
  text: string;
  isMe: boolean;
  createdAt: number;
  pending?: boolean;
  failed?: boolean;
  undelivered?: boolean;
  delivered?: boolean;
  read?: boolean;
}) {
  const timeLabel = fmtTime(createdAt);
  const [isMultiLine, setIsMultiLine] = useState(false);
  const { prefs } = useAccessibility();
  const size = CHAT_TEXT_SIZES[prefs.chatTextSize];

  return (
    <View style={styles.messageTextWrap}>
      <Text
        style={[
          styles.messageText,
          { fontSize: size.fontSize, lineHeight: size.lineHeight },
          prefs.boldChatText && styles.messageTextBold,
          isMe ? styles.myMessageText : styles.otherMessageText,
        ]}
        onTextLayout={(event) => {
          const multi = event.nativeEvent.lines.length > 1;
          if (multi !== isMultiLine) setIsMultiLine(multi);
        }}
      >
        {text}
      </Text>
      <View
        style={[
          styles.messageMetaInline,
          isMultiLine && styles.messageMetaInlineMultiLine,
        ]}
      >
        {failed ? (
          <Text style={styles.failedRetryLabel}>Tap to retry</Text>
        ) : (
          <Text
            style={[
              styles.messageTime,
              isMe ? styles.myMessageTime : styles.otherMessageTime,
            ]}
          >
            {timeLabel}
          </Text>
        )}
        {isMe ? (
          <DeliveryTicks
            isMe
            pending={pending}
            failed={failed}
            undelivered={undelivered}
            delivered={delivered}
            read={read}
            light
          />
        ) : null}
      </View>
    </View>
  );
}

// ── Voice bubble (WhatsApp-like play / seek / one-at-a-time) ───────
const VoiceMessage = ({
  messageId,
  uri,
  isMe,
  createdAt,
  pending,
  failed,
  undelivered,
  delivered,
  read,
}: {
  messageId: string;
  uri: string;
  isMe: boolean;
  createdAt: number;
  pending?: boolean;
  failed?: boolean;
  undelivered?: boolean;
  delivered?: boolean;
  read?: boolean;
}) => (
  <VoiceMessageBubble
    messageId={messageId}
    uri={uri}
    isMe={isMe}
    createdAt={createdAt}
    pending={pending}
    failed={failed}
    undelivered={undelivered}
    delivered={delivered}
    read={read}
    renderTicks={(ticks) => (
      <DeliveryTicks
        isMe
        pending={ticks.pending}
        failed={ticks.failed}
        undelivered={ticks.undelivered}
        delivered={ticks.delivered}
        read={ticks.read}
        light
      />
    )}
  />
);

// ── Message row ───────────────────────────────────────────────────
function replyPreviewLabel(m?: ChatMsg | null) {
  if (!m || m.isDeleted) return "Original message";
  if (m.type === "call") return m.text || "Voice call";
  // Audio first — mediaUrl alone must not be treated as a photo
  if (m.type === "audio" || !!m.localVoiceUri) return "Voice message";
  if (m.text?.trim()) return m.text.trim();
  if (m.type === "image" || !!m.localImageUri) {
    return m.viewOnce ? "View once photo" : "Photo";
  }
  return "Message";
}

function replyThumbUri(m?: ChatMsg | null) {
  // Never show media thumb for view-once or audio
  if (!m || m.isDeleted || m.viewOnce) return null;
  if (m.type === "audio" || !!m.localVoiceUri) return null;
  if (m.type !== "image" && !m.localImageUri) return null;
  return (
    resolveMediaUrl(
      m.localImageUri ||
        (m.type === "image" ? m.mediaUrl : null) ||
        m.mediaThumb,
    ) || null
  );
}

const CHAT_IMAGE_MAX_EDGE = 1280;
const CHAT_THUMB_MAX_CHARS = 14000;

function getLocalImageSize(
  uri: string,
): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    RNImage.getSize(uri, (width, height) => resolve({ width, height }), reject);
  });
}

async function makeChatThumb(uri: string): Promise<string | undefined> {
  try {
    const thumbRes = await manipulateAsync(uri, [{ resize: { width: 36 } }], {
      compress: 0.28,
      format: SaveFormat.JPEG,
      base64: true,
    });
    if (
      thumbRes.base64 &&
      thumbRes.base64.length > 0 &&
      thumbRes.base64.length < CHAT_THUMB_MAX_CHARS
    ) {
      return `data:image/jpeg;base64,${thumbRes.base64}`;
    }
  } catch (e) {
    console.warn("Chat image thumb skipped", e);
  }
  return undefined;
}

async function compressChatImage(uri: string): Promise<string> {
  try {
    let width = CHAT_IMAGE_MAX_EDGE;
    try {
      const size = await getLocalImageSize(uri);
      if (size.width > 0) width = Math.min(CHAT_IMAGE_MAX_EDGE, size.width);
    } catch {
      // Keep the default max edge
    }
    const full = await manipulateAsync(uri, [{ resize: { width } }], {
      compress: 0.55,
      format: SaveFormat.JPEG,
    });
    return full.uri || uri;
  } catch (e) {
    console.warn("Chat image compress skipped", e);
    return uri;
  }
}

function prefetchChatImage(uri?: string | null) {
  if (!uri || isLocalMediaUri(uri)) return;
  void Image.prefetch(uri, "memory-disk");
}

function isAudioReply(m?: ChatMsg | null) {
  return !!m && (m.type === "audio" || !!m.localVoiceUri);
}

/** WhatsApp: never buffer the sender's photo. Receiver blurs only on first download. */
const loadedChatImages = new Set<string>();

function isLocalMediaUri(uri: string) {
  return !/^https?:\/\//i.test(uri || "");
}

function rememberLoadedImage(...uris: Array<string | null | undefined>) {
  for (const uri of uris) {
    if (uri) loadedChatImages.add(uri);
  }
}

function imageAlreadyReady(uri: string, isMine?: boolean) {
  return !!isMine || isLocalMediaUri(uri) || loadedChatImages.has(uri);
}

function ImageLoadSpinner({ size = 48 }: { size?: number }) {
  return (
    <View
      style={[
        styles.imageBufferRing,
        { width: size, height: size, borderRadius: size / 2 },
      ]}
    >
      <ActivityIndicator size="small" color="#fff" />
    </View>
  );
}

const ChatBubbleImage = React.memo(function ChatBubbleImage({
  uri,
  width,
  height,
  isMine,
  placeholderUri,
}: {
  uri: string;
  width: number;
  height: number;
  isMine?: boolean;
  placeholderUri?: string | null;
}) {
  const hasPlaceholder = !!placeholderUri && placeholderUri !== uri;
  const [loaded, setLoaded] = React.useState(
    () => imageAlreadyReady(uri, isMine) || hasPlaceholder,
  );

  React.useEffect(() => {
    let cancelled = false;
    if (imageAlreadyReady(uri, isMine)) {
      rememberLoadedImage(uri);
      setLoaded(true);
      return;
    }
    if (!hasPlaceholder) setLoaded(false);
    Image.getCachePathAsync(uri)
      .then((path) => {
        if (cancelled || !path) return;
        rememberLoadedImage(uri);
        setLoaded(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [uri, isMine, hasPlaceholder]);

  const buffering =
    !isMine && !isLocalMediaUri(uri) && !loaded && !hasPlaceholder;

  const markReady = React.useCallback(() => {
    rememberLoadedImage(uri);
    setLoaded(true);
  }, [uri]);

  return (
    <View style={{ width, height, backgroundColor: "#1F2C34" }}>
      <Image
        source={{ uri }}
        placeholder={hasPlaceholder ? { uri: placeholderUri! } : undefined}
        placeholderContentFit="cover"
        style={{ width, height }}
        contentFit="cover"
        cachePolicy="memory-disk"
        recyclingKey={uri}
        priority="high"
        blurRadius={0}
        transition={hasPlaceholder ? 80 : 0}
        onLoad={markReady}
        onError={markReady}
      />
      {buffering ? (
        <View pointerEvents="none" style={styles.imageBufferOverlay}>
          <ImageLoadSpinner />
        </View>
      ) : null}
    </View>
  );
});

const WhatsAppFullScreenPhoto = React.memo(function WhatsAppFullScreenPhoto({
  uri,
}: {
  uri: string;
}) {
  const [loaded, setLoaded] = React.useState(() => imageAlreadyReady(uri));

  React.useEffect(() => {
    let cancelled = false;
    if (imageAlreadyReady(uri)) {
      rememberLoadedImage(uri);
      setLoaded(true);
      return;
    }
    setLoaded(false);
    Image.getCachePathAsync(uri)
      .then((path) => {
        if (cancelled || !path) return;
        rememberLoadedImage(uri);
        setLoaded(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [uri]);

  const markReady = React.useCallback(() => {
    rememberLoadedImage(uri);
    setLoaded(true);
  }, [uri]);

  return (
    <View style={styles.fullScreenPhotoWrap}>
      <Image
        source={{ uri }}
        style={styles.fullScreenImage}
        contentFit="contain"
        cachePolicy="memory-disk"
        recyclingKey={`full-${uri}`}
        priority="high"
        transition={0}
        onLoad={markReady}
        onError={markReady}
      />
      {!loaded && !isLocalMediaUri(uri) ? (
        <View pointerEvents="none" style={styles.fullScreenBuffer}>
          <ImageLoadSpinner size={56} />
        </View>
      ) : null}
    </View>
  );
});

const REPLY_TRIGGER_X = 56;
const REPLY_MAX_X = 76;
const REPLY_SPRING = { damping: 22, stiffness: 320, mass: 0.6 };

/**
 * WhatsApp-style swipe right to reply, driven on the UI thread: the bubble
 * follows the finger, haptics fire when the trigger point is crossed, and
 * the reply opens on release while the bubble springs back.
 */
const SwipeToReply = React.memo(function SwipeToReply({
  enabled,
  onTrigger,
  children,
}: {
  enabled: boolean;
  onTrigger: () => void;
  children: React.ReactNode;
}) {
  const tx = useSharedValue(0);
  const armed = useSharedValue(false);
  const onTriggerRef = useRef(onTrigger);
  useEffect(() => {
    onTriggerRef.current = onTrigger;
  }, [onTrigger]);
  const fire = useCallback(() => onTriggerRef.current(), []);

  const pan = useMemo(() => {
    const buzz = () => {
      try {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      } catch {
        /* ignore */
      }
    };
    return Gesture.Pan()
      .enabled(enabled)
      .activeOffsetX([-10000, 14])
      .failOffsetY([-12, 12])
      .onUpdate((e) => {
        const x = Math.max(0, e.translationX);
        const next =
          x <= REPLY_TRIGGER_X
            ? x
            : Math.min(REPLY_MAX_X, REPLY_TRIGGER_X + (x - REPLY_TRIGGER_X) * 0.3);
        tx.set(next);
        if (!armed.get() && next >= REPLY_TRIGGER_X) {
          armed.set(true);
          runOnJS(buzz)();
        } else if (armed.get() && next < REPLY_TRIGGER_X - 10) {
          armed.set(false);
        }
      })
      .onEnd(() => {
        if (armed.get()) runOnJS(fire)();
      })
      .onFinalize(() => {
        armed.set(false);
        tx.set(withSpring(0, REPLY_SPRING));
      });
  }, [enabled, tx, armed, fire]);

  const rowStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.get() }],
  }));
  const iconStyle = useAnimatedStyle(() => ({
    opacity: interpolate(tx.get(), [0, 24, REPLY_TRIGGER_X], [0, 0.85, 1], Extrapolation.CLAMP),
    transform: [
      {
        scale: interpolate(
          tx.get(),
          [0, REPLY_TRIGGER_X / 2, REPLY_TRIGGER_X, REPLY_MAX_X],
          [0.35, 0.8, 1.08, 1.08],
          Extrapolation.CLAMP,
        ),
      },
    ],
  }));

  if (!enabled) {
    return <>{children}</>;
  }

  return (
    <GestureDetector gesture={pan}>
      <View collapsable={false}>
        <View pointerEvents="none" style={styles.replyActionContainer}>
          <Reanimated.View style={[styles.replyActionIcon, iconStyle]}>
            <Ionicons name="arrow-undo" size={18} color="#fff" />
          </Reanimated.View>
        </View>
        <Reanimated.View collapsable={false} style={rowStyle}>
          {children}
        </Reanimated.View>
      </View>
    </GestureDetector>
  );
});

const MessageItem = React.memo(function MessageItem({
  item,
  onReply,
  onJumpToReply,
  onImagePress,
  onViewOnceOpen,
  onToggleSelect,
  onRetry,
  isSelected,
  selectionMode,
  highlighted,
  otherName,
  imgBubbleWidth,
  bubbleMaxWidth,
  isSenderChange = false,
}: {
  item: ChatMsg;
  onReply: (m: ChatMsg) => void;
  onJumpToReply: (messageId: string) => void;
  onImagePress: (uri: string) => void;
  onViewOnceOpen: (m: ChatMsg) => void;
  onToggleSelect: (id: string) => void;
  onRetry: (m: ChatMsg) => void;
  isSelected: boolean;
  selectionMode: boolean;
  highlighted: boolean;
  otherName: string;
  imgBubbleWidth: number;
  bubbleMaxWidth: number | `${number}%`;
  isSenderChange?: boolean;
}) {
  const isMe = item.sender === "me";
  const { prefs: a11yPrefs } = useAccessibility();
  const myBubbleTint = isMe
    ? { backgroundColor: myBubbleColor(a11yPrefs), borderColor: myBubbleColor(a11yPrefs) }
    : null;
  const rowStyle = [
    styles.messageRow,
    isSenderChange && styles.senderChangeRow,
    isSelected && styles.selectedMessageRow,
    highlighted && styles.highlightedMessageRow,
  ];

  const renderReplyPreview = () => {
    if (!item.replyTo) return null;
    const isViewOnceReply = !!item.replyTo.viewOnce;
    const isVoiceReply = isAudioReply(item.replyTo);
    const thumb =
      isViewOnceReply || isVoiceReply ? null : replyThumbUri(item.replyTo);
    return (
      <Pressable
        onPress={() => {
          if (selectionMode || item.replyTo?.isDeleted) return;
          const targetId = item.replyTo?._id;
          if (targetId) onJumpToReply(String(targetId));
        }}
        disabled={selectionMode || !!item.replyTo?.isDeleted}
        style={[
          styles.replyBubble,
          isMe ? styles.myReplyBubble : styles.otherReplyBubble,
          isVoiceReply && styles.replyBubbleVoice,
        ]}
      >
        <View
          style={[
            styles.replyBubbleAccent,
            isMe ? styles.myReplyBubbleAccent : styles.otherReplyBubbleAccent,
          ]}
        />
        <View style={styles.replyBubbleBody}>
          <Text
            style={[
              styles.replyBubbleName,
              isMe ? styles.myReplyBubbleName : styles.otherReplyBubbleName,
            ]}
            numberOfLines={1}
          >
            {item.replyTo.sender === "me" ? "You" : otherName}
          </Text>
          <View style={styles.replyBubbleTextRow}>
            {isVoiceReply ? (
              <Ionicons
                name="mic"
                size={13}
                color={isMe ? tc("rgba(255,255,255,0.85)", "fg") : tc("#6750A4", "fg")}
                style={{ marginRight: 4 }}
              />
            ) : null}
            <Text
              style={[
                styles.replyBubbleText,
                isMe ? styles.myReplyBubbleText : styles.otherReplyBubbleText,
              ]}
              numberOfLines={1}
            >
              {isVoiceReply ? "Voice message" : replyPreviewLabel(item.replyTo)}
            </Text>
          </View>
        </View>
        {isViewOnceReply ? (
          <View
            style={[
              styles.replyBubbleViewOnceThumb,
              isMe
                ? styles.replyBubbleViewOnceThumbMe
                : styles.replyBubbleViewOnceThumbOther,
            ]}
          >
            <Ionicons
              name="eye-off"
              size={15}
              color={isMe ? "#fff" : tc("#6750A4", "fg")}
            />
          </View>
        ) : thumb ? (
          <RNImage
            source={{ uri: thumb }}
            style={styles.replyBubbleThumb}
            resizeMode="cover"
            fadeDuration={0}
          />
        ) : null}
      </Pressable>
    );
  };

  const triggerReply = () => {
    if (selectionMode || item.isDeleted) return;
    onReply(item);
  };

  // Same tree in selection mode (gesture just disabled) so rows don't remount
  const wrapSwipe = (node: React.ReactNode) => (
    <SwipeToReply
      enabled={!selectionMode && !item.isDeleted}
      onTrigger={triggerReply}
    >
      {node}
    </SwipeToReply>
  );

  // WhatsApp-style centered call event (Missed voice call / Voice call · 1:23)
  if (item.type === "call") {
    const callType = item.callMeta?.callType || "voice";
    const icon = callType === "video" ? "videocam" : "call";
    const label = item.text || "Voice call";
    return (
      <View style={styles.callEventRow}>
        <View style={styles.callEventChip}>
          <Ionicons name={icon as any} size={14} color={tc("#667781", "fg")} />
          <Text style={styles.callEventText}>{label}</Text>
        </View>
      </View>
    );
  }

  if (item.isDeleted) {
    return (
      <View style={rowStyle}>
        <View
          style={[
            styles.messageContainer,
            { maxWidth: bubbleMaxWidth },
            isMe ? styles.myMessage : styles.otherMessage,
          ]}
        >
          <View
            style={[
              styles.messageBubble,
              isMe ? styles.myDeletedBubble : styles.otherDeletedBubble,
            ]}
          >
            <View style={styles.deletedMessageContent}>
              <Ionicons
                name="ban-outline"
                size={14}
                color={isMe ? tc("rgba(255,255,255,0.7)", "fg") : tc("#999", "fg")}
                style={{ marginRight: 6 }}
              />
              <Text
                style={[
                  styles.deletedMessageText,
                  isMe
                    ? styles.myDeletedMessageText
                    : styles.otherDeletedMessageText,
                ]}
              >
                This message was deleted
              </Text>
            </View>
          </View>
        </View>
      </View>
    );
  }

  const remoteImgUri =
    item.type === "image" ? resolveMediaUrl(item.mediaUrl) : null;
  const localImgUri = item.localImageUri
    ? resolveMediaUrl(item.localImageUri)
    : null;
  if (
    item.type === "video" ||
    item.type === "document" ||
    (item.type === "image" && item.encryptedMedia && item.mediaDescriptor && !item.localImageUri && !item.viewOnce)
  ) {
    return wrapSwipe(
      <Pressable
        onLongPress={() => {
          if (!selectionMode) onToggleSelect(item._id);
        }}
        onPress={selectionMode ? () => onToggleSelect(item._id) : undefined}
        delayLongPress={280}
        style={rowStyle}
      >
        <View
          pointerEvents={selectionMode ? "none" : "box-none"}
          style={{ flex: 1 }}
        >
          <View
            style={[
              styles.messageContainer,
              { maxWidth: bubbleMaxWidth },
              isMe ? styles.myMessage : styles.otherMessage,
            ]}
          >
            <View
              style={[
                styles.messageBubble,
                isMe ? styles.myBubbleBorder : styles.otherBubbleBorder,
                myBubbleTint,
                { padding: item.type === "image" ? 4 : 8 },
              ]}
            >
              {renderReplyPreview()}
              <EncryptedMediaView
                type={item.type as "image" | "video" | "document"}
                mediaUrl={item.mediaUrl || item.localImageUri}
                descriptor={item.mediaDescriptor}
                fileName={item.fileName}
                fileSize={item.fileSize}
                isMe={isMe}
              />
            </View>
          </View>
        </View>
      </Pressable>,
    );
  }
  const thumbUri =
    item.viewOnce || item.type !== "image"
      ? null
      : item.mediaThumb ||
        (localImgUri && isLocalMediaUri(localImgUri) && !isMe
          ? localImgUri
          : null);
  const imgUri = isMe
    ? localImgUri || remoteImgUri
    : remoteImgUri || localImgUri || thumbUri;
  const isViewOnceImage = item.type === "image" && !!item.viewOnce;
  if (imgUri || isViewOnceImage) {
    const showOpenedLock = isViewOnceImage && !!item.viewOnceOpened;
    const showReceiverGate =
      isViewOnceImage && !isMe && !item.viewOnceOpened && !imgUri;
    const showSenderOpened =
      isViewOnceImage && isMe && !!item.viewOnceOpened && !imgUri;

    return wrapSwipe(
      <Pressable
        onLongPress={() => {
          if (!selectionMode) onToggleSelect(item._id);
        }}
        onPress={selectionMode ? () => onToggleSelect(item._id) : undefined}
        delayLongPress={280}
        style={rowStyle}
      >
        {selectionMode && (
          <View style={styles.checkboxContainer}>
            <View
              style={[styles.checkbox, isSelected && styles.checkboxSelected]}
            >
              {isSelected && (
                <Ionicons name="checkmark" size={14} color="#fff" />
              )}
            </View>
          </View>
        )}
        <View
          pointerEvents={selectionMode ? "none" : "box-none"}
          style={{ flex: 1 }}
        >
          <View
            style={[
              styles.messageContainer,
              { maxWidth: bubbleMaxWidth },
              isMe ? styles.myMessage : styles.otherMessage,
            ]}
          >
            {showOpenedLock || showSenderOpened ? (
              <View
                style={[
                  styles.messageBubble,
                  styles.viewOnceBubble,
                  isMe ? styles.myBubbleBorder : styles.otherBubbleBorder,
                  myBubbleTint,
                ]}
              >
                {renderReplyPreview()}
                <View style={styles.viewOnceRow}>
                  <View
                    style={[
                      styles.viewOnceIconCircle,
                      isMe
                        ? styles.viewOnceIconCircleMe
                        : styles.viewOnceIconCircleOther,
                    ]}
                  >
                    <Ionicons
                      name="eye-off-outline"
                      size={15}
                      color={isMe ? "#fff" : tc("#6750A4", "fg")}
                    />
                    <View
                      style={[
                        styles.viewOnceOneBadge,
                        !isMe && styles.viewOnceOneBadgeOther,
                      ]}
                    >
                      <Text style={styles.viewOnceOneBadgeText}>1</Text>
                    </View>
                  </View>
                  <View style={styles.viewOnceTextCol}>
                    <Text
                      style={[
                        styles.viewOnceLabel,
                        isMe
                          ? styles.viewOnceLabelMe
                          : styles.viewOnceLabelOther,
                      ]}
                      numberOfLines={1}
                    >
                      Opened
                    </Text>
                    <View style={styles.viewOnceMetaRow}>
                      <Text
                        style={[
                          styles.viewOnceMeta,
                          isMe
                            ? styles.viewOnceMetaMe
                            : styles.viewOnceMetaOther,
                        ]}
                        numberOfLines={1}
                      >
                        Photo
                      </Text>
                      <View style={styles.viewOnceTimeWrap}>
                        <Text
                          style={[
                            styles.messageTime,
                            isMe
                              ? styles.myMessageTime
                              : styles.otherMessageTime,
                          ]}
                        >
                          {fmtTime(item.createdAt)}
                        </Text>
                        {isMe && (
                          <DeliveryTicks
                            isMe
                            pending={item.pending}
                            failed={item.failed}
                            undelivered={item.undelivered}
                            delivered={item.delivered}
                            read={item.read}
                            light={isMe}
                          />
                        )}
                      </View>
                    </View>
                  </View>
                </View>
              </View>
            ) : showReceiverGate ? (
              <TouchableOpacity
                onPress={() => onViewOnceOpen(item)}
                onLongPress={() => {
                  if (!selectionMode) onToggleSelect(item._id);
                }}
                delayLongPress={280}
                activeOpacity={0.85}
                style={[
                  styles.messageBubble,
                  styles.viewOnceBubble,
                  styles.otherBubbleBorder,
                  isSelected && styles.mediaSelected,
                ]}
              >
                {renderReplyPreview()}
                <View style={styles.viewOnceRow}>
                  <View
                    style={[
                      styles.viewOnceIconCircle,
                      styles.viewOnceIconCircleOther,
                    ]}
                  >
                    <Ionicons name="eye-outline" size={15} color={tc("#6750A4", "fg")} />
                    <View
                      style={[
                        styles.viewOnceOneBadge,
                        styles.viewOnceOneBadgeOther,
                      ]}
                    >
                      <Text style={styles.viewOnceOneBadgeText}>1</Text>
                    </View>
                  </View>
                  <View style={styles.viewOnceTextCol}>
                    <Text
                      style={[styles.viewOnceLabel, styles.viewOnceLabelOther]}
                      numberOfLines={1}
                    >
                      Photo
                    </Text>
                    <View style={styles.viewOnceMetaRow}>
                      <Text
                        style={[styles.viewOnceMeta, styles.viewOnceMetaOther]}
                        numberOfLines={1}
                      >
                        View once
                      </Text>
                      <View style={styles.viewOnceTimeWrap}>
                        <Text
                          style={[styles.messageTime, styles.otherMessageTime]}
                        >
                          {fmtTime(item.createdAt)}
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>
              </TouchableOpacity>
            ) : imgUri ? (
              <TouchableOpacity
                onPress={() => onImagePress(imgUri)}
                onLongPress={() => {
                  if (!selectionMode) onToggleSelect(item._id);
                }}
                delayLongPress={280}
                delayPressIn={120}
                activeOpacity={1}
                style={[
                  styles.imageBubble,
                  isMe ? styles.myImageBubble : styles.otherImageBubble,
                  { width: imgBubbleWidth },
                  isSelected && styles.mediaSelected,
                ]}
              >
                <View
                  collapsable={false}
                  style={{ borderRadius: 12, overflow: "hidden" }}
                >
                  {renderReplyPreview()}
                  <ChatBubbleImage
                    uri={imgUri}
                    width={imgBubbleWidth}
                    height={200}
                    isMine={isMe}
                    placeholderUri={!isMe ? thumbUri : null}
                  />
                  {isViewOnceImage ? (
                    <View
                      style={styles.viewOncePhotoBadge}
                      pointerEvents="none"
                    >
                      <Ionicons name="eye" size={13} color="#fff" />
                      <View style={styles.viewOncePhotoOne}>
                        <Text style={styles.viewOncePhotoOneText}>1</Text>
                      </View>
                    </View>
                  ) : null}
                  <View style={styles.imageTimeOverlay}>
                    {isMe && (
                      <DeliveryTicks
                        isMe
                        pending={item.pending}
                        failed={item.failed}
                        undelivered={item.undelivered}
                        delivered={item.delivered}
                        read={item.read}
                        light
                      />
                    )}
                    <Text style={[styles.messageTime, { color: "#fff" }]}>
                      {fmtTime(item.createdAt)}
                    </Text>
                  </View>
                </View>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      </Pressable>,
    );
  }

  const voiceUri = resolveMediaUrl(
    item.localVoiceUri || (item.type === "audio" ? item.mediaUrl : null),
  );
  if (voiceUri) {
    return wrapSwipe(
      <Pressable
        onLongPress={() => {
          if (!selectionMode) onToggleSelect(item._id);
        }}
        onPress={selectionMode ? () => onToggleSelect(item._id) : undefined}
        delayLongPress={280}
        style={rowStyle}
      >
        {selectionMode && (
          <View style={styles.checkboxContainer}>
            <View
              style={[styles.checkbox, isSelected && styles.checkboxSelected]}
            >
              {isSelected && (
                <Ionicons name="checkmark" size={14} color="#fff" />
              )}
            </View>
          </View>
        )}
        <View
          pointerEvents={selectionMode ? "none" : "box-none"}
          style={{ flex: 1 }}
        >
          <View
            style={[
              styles.messageContainer,
              { maxWidth: bubbleMaxWidth },
              isMe ? styles.myMessage : styles.otherMessage,
              isSelected && styles.mediaSelected,
            ]}
          >
            <View>
              {renderReplyPreview()}
              <VoiceMessage
                messageId={item._id}
                uri={voiceUri}
                isMe={isMe}
                createdAt={item.createdAt}
                pending={item.pending}
                failed={item.failed}
                undelivered={item.undelivered}
                delivered={item.delivered}
                read={item.read}
              />
            </View>
          </View>
        </View>
      </Pressable>,
    );
  }

  return wrapSwipe(
    <Pressable
      onLongPress={() => {
        if (!item.isDeleted && !selectionMode) onToggleSelect(item._id);
      }}
      onPress={
        selectionMode && !item.isDeleted
          ? () => onToggleSelect(item._id)
          : item.failed && isMe
            ? () => onRetry(item)
            : undefined
      }
      style={rowStyle}
    >
      {selectionMode && !item.isDeleted && (
        <View style={styles.checkboxContainer}>
          <View
            style={[styles.checkbox, isSelected && styles.checkboxSelected]}
          >
            {isSelected && <Ionicons name="checkmark" size={14} color="#fff" />}
          </View>
        </View>
      )}
      <View
        pointerEvents={selectionMode ? "none" : "box-none"}
        style={{ flex: 1 }}
      >
        <View
          style={[
            styles.messageContainer,
            { maxWidth: bubbleMaxWidth },
            isMe ? styles.myMessage : styles.otherMessage,
          ]}
        >
          <View
            style={[
              styles.messageBubble,
              isMe ? styles.myBubbleBorder : styles.otherBubbleBorder,
              myBubbleTint,
            ]}
          >
            {item.forwarded ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginBottom: 2 }}>
                <Ionicons name="arrow-redo-outline" size={11} color={isMe ? "rgba(255,255,255,0.75)" : tc("#666", "fg")} />
                <Text style={{ fontSize: 11, fontStyle: "italic", color: isMe ? "rgba(255,255,255,0.75)" : tc("#666", "fg") }}>
                  Forwarded
                </Text>
              </View>
            ) : null}
            {renderReplyPreview()}
            <MessageBubbleText
              text={item.text}
              isMe={isMe}
              createdAt={item.createdAt}
              pending={item.pending}
              failed={item.failed}
              undelivered={item.undelivered}
              delivered={item.delivered}
              read={item.read}
            />
            {item.editedAt ? (
              <Text style={{ fontSize: 10, color: isMe ? "rgba(255,255,255,0.7)" : tc("#777", "fg"), alignSelf: "flex-end", marginTop: 1 }}>
                Edited
              </Text>
            ) : null}
            {item.reactions?.length ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 3, marginTop: 3, alignSelf: isMe ? "flex-end" : "flex-start" }}>
                {item.reactions.map((r, ri) => (
                  <Text key={`${r.userId}-${ri}`} style={{ fontSize: 12, backgroundColor: tc("#fff", "bg"), borderRadius: 10, paddingHorizontal: 5, paddingVertical: 1, overflow: "hidden" }}>
                    {r.emoji}
                  </Text>
                ))}
              </View>
            ) : null}
          </View>
        </View>
      </View>
    </Pressable>,
  );
});

// ── Main Screen ───────────────────────────────────────────────────
export default function MessageScreen() {
  const {
    id,
    name,
    photo,
    gender,
    isOnline: isOnlineParam,
    privacyHidden: privacyHiddenParam,
    areFriends: areFriendsParam,
    iLiked: iLikedParam,
    theyLiked: theyLikedParam,
    friendshipStatus: friendshipStatusParam,
  } = useLocalSearchParams<{
    id: string;
    name: string;
    photo: string;
    gender: string;
    isOnline: string;
    privacyHidden?: string;
    areFriends?: string;
    iLiked?: string;
    theyLiked?: string;
    friendshipStatus?: string;
  }>();
  const peerId = String(Array.isArray(id) ? id[0] : id || "")
    .split(/[/?#]/)[0]
    .trim();
  const activePeerIdRef = useRef(peerId);
  activePeerIdRef.current = peerId;
  const router = useRouter();
  const { prefs: a11yPrefs, isDark: isDarkTheme } = useAccessibility();
  const chatBg = wallpaperColor(a11yPrefs);
  const chatWallpaperUri =
    a11yPrefs.chatWallpaper === "photo" ? a11yPrefs.chatWallpaperUri : null;
  const chatPattern = findPattern(a11yPrefs.chatWallpaper);
  const chatGradient = findGradient(a11yPrefs.chatWallpaper);
  const chatPaper = findPaper(a11yPrefs.chatWallpaper);
  const chatScene = findScene(a11yPrefs.chatWallpaper);
  const { width: winW, height: winH } = useWindowDimensions();
  const isTabletChat = Math.min(winW, winH) >= 600;
  const imgBubbleWidth = Math.min(winW * 0.68, isTabletChat ? 360 : 280);
  const bubbleMaxWidth: number | `${number}%` = isTabletChat
    ? Math.min(winW * 0.6, 480)
    : "82%";
  const { showAlert } = useAppAlert();
  const { sessionVersion, user } = useAuth();
  const {
    startCall: startMediaCall,
    phase: callPhase,
    callType: activeCallType,
    isExplore: callIsExplore,
    minimized: callMinimized,
  } = useCall();
  const chatLeaveOpacity = useRef(new Animated.Value(1)).current;
  const chatLeaveScale = useRef(new Animated.Value(1)).current;

  // Smoothly tuck the chat away when a full-screen call opens
  // (do NOT block on "ended" — that left chat untouchable / mic dead after calls)
  const callUiBlocking =
    !callIsExplore &&
    !callMinimized &&
    activeCallType === "video" &&
    (callPhase === "outgoing" ||
      callPhase === "ringing" ||
      callPhase === "incoming" ||
      callPhase === "connecting" ||
      callPhase === "reconnecting" ||
      callPhase === "connected");

  const inCallChatBanner =
    !callIsExplore &&
    callMinimized &&
    (callPhase === "outgoing" ||
      callPhase === "ringing" ||
      callPhase === "connecting" ||
      callPhase === "reconnecting" ||
      callPhase === "connected");

  useEffect(() => {
    const hide = callUiBlocking;
    Animated.parallel([
      Animated.timing(chatLeaveOpacity, {
        toValue: hide ? 0 : 1,
        duration: hide ? 380 : 320,
        easing: Easing.bezier(0.22, 1, 0.36, 1),
        useNativeDriver: true,
      }),
      Animated.timing(chatLeaveScale, {
        toValue: hide ? 0.96 : 1,
        duration: hide ? 420 : 340,
        easing: Easing.bezier(0.22, 1, 0.36, 1),
        useNativeDriver: true,
      }),
    ]).start();
  }, [callUiBlocking, chatLeaveOpacity, chatLeaveScale]);

  // After any call ends, reclaim the mic for chat voice notes
  useEffect(() => {
    if (callPhase === "idle" || callPhase === "ended") {
      void restoreChatPlaybackAudio();
    }
  }, [callPhase]);
  const { clearConversation } = usePush();
  const {
    socket: globalSocket,
    friendTick,
    lastFriendUpdate,
    profileTick,
    lastProfileUpdate,
    subscribeChatMessage,
    subscribeChatEvent,
    setActiveChatPeer,
    subscribePresence,
    conversationDeletedTick,
    lastConversationDeleted,
    bumpChatPreview,
    markChatAsRead,
  } = useSocket();

  const seedMatched =
    areFriendsParam === "true" ||
    friendshipStatusParam === "friends" ||
    friendshipStatusParam === "mutual_match";

  const [messages, setMessages] = useState<ChatMsg[]>(() =>
    firstFrameThread(peerId, user?.id, user?.email),
  );
  const [loading, setLoading] = useState(
    () => getCachedThread(peerId, user?.id, user?.email).length === 0,
  );
  const [inputText, setInputText] = useState("");
  const [isTyping, setIsTyping] = useState(false);
  const [recording, setRecording] = useState<AudioRecorder | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const recordingRef = useRef<AudioRecorder | null>(null);
  const recordStartedAtRef = useRef(0);
  const recordingBusyRef = useRef(false);
  const recordingPulse = useRef(new Animated.Value(1)).current;
  const [selectedImage, setSelectedImage] = useState<{
    uri: string;
    width: number;
    height: number;
  } | null>(null);
  const [fullScreenImage, setFullScreenImage] = useState<{
    uri: string;
    messageId?: string;
    viewOnce?: boolean;
  } | null>(null);
  const fullScreenImageRef = useRef(fullScreenImage);
  fullScreenImageRef.current = fullScreenImage;
  const [pendingPhoto, setPendingPhoto] = useState<{
    uri: string;
  } | null>(null);
  const [pendingViewOnce, setPendingViewOnce] = useState(false);
  const [sendingPhoto, setSendingPhoto] = useState(false);
  const [replyingTo, setReplyingTo] = useState<ChatMsg | null>(null);
  const [selectedMessages, setSelectedMessages] = useState<string[]>([]);
  const [chatAccess, setChatAccess] = useState<ChatAccessStatus | null>(null);
  const [dailyChatPassOpen, setDailyChatPassOpen] = useState(false);
  const [dailyChatLimitInfo, setDailyChatLimitInfo] = useState<{
    resetAt?: string | null;
    remainingResetMs?: number;
    message?: string;
  } | null>(null);
  const openDailyChatPassRef = useRef<
    (info?: { resetAt?: string | null; remainingResetMs?: number; message?: string }) => void
  >(() => {});
  const [conversationStatus, setConversationStatus] = useState<{
    canSend: boolean;
    code?: string;
    message?: string;
    consecutiveCount: number;
  }>({ canSend: true, consecutiveCount: 0 });
  const [friendshipStatus, setFriendshipStatus] =
    useState<FriendshipStatus | null>(() =>
      seedMatched
        ? {
            status:
              friendshipStatusParam === "mutual_match"
                ? "mutual_match"
                : "friends",
            areFriends: true,
            canSendMedia: true,
            canCall: true,
            iLiked: iLikedParam !== "false",
            theyLiked: theyLikedParam !== "false",
          }
        : null,
    );
  const friendshipStatusRef = useRef(friendshipStatus);
  friendshipStatusRef.current = friendshipStatus;
  // Monotonic receipt tracker so live chat:delivered / chat:read events arriving
  // before optimistic ID swap or during a slower history reload never revert to gray.
  const deliveredIdsRef = useRef<Set<string>>(new Set());
  const readIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    deliveredIdsRef.current.clear();
    readIdsRef.current.clear();
  }, [peerId]);
  const applyKnownReceipts = useCallback((m: ChatMsg): ChatMsg => {
    if (m.sender !== "me" || m.undelivered) return m;
    const isRead = !!(m.read || readIdsRef.current.has(m._id));
    const isDelivered = !!(
      m.delivered ||
      m.read ||
      deliveredIdsRef.current.has(m._id) ||
      readIdsRef.current.has(m._id)
    );
    if (isRead === !!m.read && isDelivered === !!m.delivered && (!isDelivered || !m.pending)) {
      return m;
    }
    return {
      ...m,
      pending: isDelivered || isRead ? false : m.pending,
      delivered: isDelivered,
      read: isRead,
    };
  }, []);

  /** Friends / mutual like → voice & video calls unlock */
  const isMatched = !!(
    friendshipStatus?.areFriends ||
    friendshipStatus?.canCall ||
    friendshipStatus?.status === "mutual_match" ||
    friendshipStatus?.status === "friends" ||
    (friendshipStatus?.iLiked && friendshipStatus?.theyLiked)
  );

  /** Both users have sent a DM → photo / camera / voice unlock */
  const bothSidesMessaged = useMemo(() => {
    let me = false;
    let other = false;
    for (const m of messages) {
      if (m.isDeleted) continue;
      // Call-event lines don't count as a real DM reply for media unlock
      if (m.type === "call") continue;
      if (m.sender === "me") me = true;
      else if (m.sender === "other") other = true;
      if (me && other) return true;
    }
    return false;
  }, [messages]);

  // Friends / mutual match can send voice & photos without waiting for a reply.
  // Strangers still need a two-way chat (or server canSendMedia).
  const isMediaUnlocked =
    !!friendshipStatus?.canSendMedia ||
    bothSidesMessaged ||
    !!friendshipStatus?.areFriends ||
    friendshipStatus?.status === "friends" ||
    friendshipStatus?.status === "mutual_match";

  useEffect(() => {
    if (!bothSidesMessaged) return;
    setFriendshipStatus((prev) => {
      if (prev?.canSendMedia) return prev;
      return {
        status: prev?.status || "stranger",
        areFriends: !!prev?.areFriends,
        canSendMedia: true,
        canCall: !!prev?.canCall,
        iLiked: !!prev?.iLiked,
        theyLiked: !!prev?.theyLiked,
        iBlocked: prev?.iBlocked,
        theyBlocked: prev?.theyBlocked,
        blockedAt: prev?.blockedAt,
        privacyHidden: prev?.privacyHidden,
      };
    });
  }, [bothSidesMessaged]);

  const MEDIA_LOCK_MSG =
    "Photos and voice unlock when they reply to your message.";

  const requireMediaUnlocked = useCallback(() => {
    if (friendshipStatus?.theyBlocked) {
      showAlert({
        title: "Text only",
        message: "Only text messages can be sent right now.",
        icon: "ban",
      });
      return false;
    }
    if (!isMediaUnlocked) {
      showAlert({
        title: "Reply needed",
        message: MEDIA_LOCK_MSG,
        icon: "chatbubbles",
      });
      return false;
    }
    return true;
  }, [friendshipStatus?.theyBlocked, isMediaUnlocked]);

  const CALL_PROMPT_AFTER = 6;
  const [callPromptDismissed, setCallPromptDismissed] = useState(false);

  const callPromptKey =
    user?.email && peerId
      ? `call_prompt_dismissed:${user.email.toLowerCase()}:${peerId}`
      : null;

  useEffect(() => {
    let cancelled = false;
    setCallPromptDismissed(false);
    (async () => {
      if (!callPromptKey) return;
      try {
        const v = await AsyncStorage.getItem(callPromptKey);
        if (!cancelled && v === "1") setCallPromptDismissed(true);
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [callPromptKey]);

  const dismissCallPrompt = useCallback(async () => {
    setCallPromptDismissed(true);
    if (callPromptKey) {
      try {
        await AsyncStorage.setItem(callPromptKey, "1");
      } catch {
        /* ignore */
      }
    }
  }, [callPromptKey]);

  const showCallPrompt =
    isMatched &&
    !callPromptDismissed &&
    !friendshipStatus?.iBlocked &&
    !friendshipStatus?.theyBlocked &&
    messages.length >= CALL_PROMPT_AFTER;

  const [likingHeader, setLikingHeader] = useState(false);
  const [profileModalVisible, setProfileModalVisible] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [safetyModalOpen, setSafetyModalOpen] = useState(false);
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [disappearingTtlSec, setDisappearingTtlSec] = useState<number>(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [inChatQuery, setInChatQuery] = useState("");
  const [quickReactMsg, setQuickReactMsg] = useState<ChatMsg | null>(null);
  const [forwardingMsg, setForwardingMsg] = useState<ChatMsg | null>(null);
  const [disappearingPickerOpen, setDisappearingPickerOpen] = useState(false);
  const [mutationTick, setMutationTick] = useState(0);
  const [editingMsg, setEditingMsg] = useState<ChatMsg | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const menuOpenRef = useRef(false);
  menuOpenRef.current = menuOpen;
  /** Message list updates deferred while Options is open (avoids loop blink). */
  const deferredMessagesRef = useRef<ChatMsg[] | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [blockSheetOpen, setBlockSheetOpen] = useState(false);
  const [reasonPickerOpen, setReasonPickerOpen] = useState(false);
  const [pendingAlsoBlock, setPendingAlsoBlock] = useState(false);
  const [optionsAlert, setOptionsAlert] = useState<{
    title: string;
    message: string;
    confirmText: string;
    cancelText?: string;
    destructive?: boolean;
    onConfirm?: () => void | Promise<void>;
  } | null>(null);
  const [optionsActionBusy, setOptionsActionBusy] = useState(false);
  const optionsSheetAnim = useRef(new Animated.Value(0)).current;
  const [chatMuted, setChatMuted] = useState(false);
  const [profileUser, setProfileUser] = useState<NearbyUser | null>(null);
  const [displayName, setDisplayName] = useState(name || "User");
  const [displayPhoto, setDisplayPhoto] = useState(
    resolveSharedMediaUrl(photo) || photo || "",
  );
  const [displayGender, setDisplayGender] = useState(gender || "");
  const [displayBio, setDisplayBio] = useState("");
  const [privacyHidden, setPrivacyHidden] = useState(false);

  // Instant mic ↔ send (no extra state lag)
  const showSendIcon = inputText.trim().length > 0 || !!selectedImage;

  const [otherUserOnline, setOtherUserOnline] = useState(false);
  const [otherUserLastSeen, setOtherUserLastSeen] = useState<string | null>(
    null,
  );
  /** Suppress Offline flicker during brief network blips (Wi‑Fi ↔ data). */
  const offlineDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const applyPeerOnline = useCallback(() => {
    if (offlineDebounceRef.current) {
      clearTimeout(offlineDebounceRef.current);
      offlineDebounceRef.current = null;
    }
    setOtherUserOnline(true);
  }, []);

  const applyPeerOffline = useCallback((lastSeen?: string | null) => {
    if (lastSeen) setOtherUserLastSeen(String(lastSeen));
    if (offlineDebounceRef.current) clearTimeout(offlineDebounceRef.current);
    offlineDebounceRef.current = setTimeout(() => {
      offlineDebounceRef.current = null;
      setOtherUserOnline(false);
    }, 1_500);
  }, []);
  const socketRef = useRef<Socket | null>(null);
  /** Reused by the HTTP-fallback send path to reconcile the same way as the live socket event */
  const handleIncomingMessageRef = useRef<((msg: any) => void) | null>(null);
  const lastChatMetaAtRef = useRef(0);
  /** Latest message timestamp for WhatsApp-style reconnect catch-up */
  const messagesLatestAtRef = useRef(0);
  /** Oldest loaded timestamp — cursor for paging older history */
  const oldestLoadedAtRef = useRef<number | null>(null);
  const hasMoreOlderRef = useRef(true);
  const loadingOlderRef = useRef(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [scrolledUp, setScrolledUp] = useState(false);
  const [unseenBelowCount, setUnseenBelowCount] = useState(0);
  const pendingSendTimersRef = useRef(
    new Map<string, ReturnType<typeof setTimeout>>(),
  );
  // Per-conversation outbox for automatic retry on reconnect (cleared on peerId switch & unmount)
  const pendingOutboxRef = useRef(
    new Map<
      string,
      { peerId: string; text: string; replyToId: string | null; createdAt: number }
    >(),
  );
  const syncMissedRef = useRef<(() => Promise<void>) | null>(null);
  const readEmitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastReadEmitAtRef = useRef(0);
  // Tracks IDs received over live socket in this session so loadHistory() never drops them
  const realtimeIdsRef = useRef(new Set<string>());
  const flatListRef = useRef<FlatList>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<
    string | null
  >(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<any>(null);
  const keyboardWasOpenRef = useRef(false);
  const chatTouchStartRef = useRef<{ x: number; y: number } | null>(null);
  const isNearBottomRef = useRef(true);
  const prevMessagesLenRef = useRef(0);
  const typingTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingEmitAt = useRef(0);
  const insets = useSafeAreaInsets();
  const isKeyboardVisible = useKeyboardState((s) => s.isVisible);
  const selectionMode = selectedMessages.length > 0;

  // Live responsive metrics for small phones, large phones, foldables, tablets & landscape
  const availChatW = Math.max(280, winW - insets.left - insets.right);
  const isCompactDevice = availChatW < 360;
  const isWideDevice = availChatW >= 768;
  const isShortViewport = winH < 450;
  const pillSize = isCompactDevice ? 40 : isWideDevice ? 46 : 44;
  const pillRadius = pillSize / 2;
  const composerHPad = isWideDevice ? 20 : isCompactDevice ? 8 : 10;
  const composerGap = isCompactDevice ? 6 : 8;
  const inputIconSize = isCompactDevice ? 19 : isWideDevice ? 23 : 21;
  const attachIconSize = isCompactDevice ? 22 : isWideDevice ? 27 : 25;
  const inputMaxH = isShortViewport ? 62 : isWideDevice ? 114 : 94;
  const inputWrapMaxH = isShortViewport ? 72 : isWideDevice ? 124 : 104;

  useEffect(() => {
    if (!selectionMode) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setSelectedMessages([]);
      return true;
    });
    return () => sub.remove();
  }, [selectionMode]);

  const stableBottom = useStableBottomInset();
  const closedComposerBottom = getChatComposerBottomInset(
    Math.max(stableBottom, insets.bottom),
    a11yPrefs.androidNavBarSpace,
  );
  const bottomInsetSv = useSharedValue(closedComposerBottom);
  const { progress: keyboardProgress } = useReanimatedKeyboardAnimation();
  const [composerInnerHeight, setComposerInnerHeight] = useState(
    () => pillSize + 10,
  );
  const composerHeight = Math.max(
    48,
    composerInnerHeight +
      (isKeyboardVisible ? CHAT_KEYBOARD_GAP : closedComposerBottom) -
      4,
  );
  const composerPillSurface = isDarkTheme
    ? "rgba(33, 33, 33, 0.86)"
    : "rgba(255, 255, 255, 0.86)";
  const composerFadeColors = useMemo(
    () =>
      [
        rgbaFromHex(chatBg, 0),
        rgbaFromHex(chatBg, 0.2),
        rgbaFromHex(chatBg, 0.48),
        rgbaFromHex(chatBg, 0.72),
      ] as const,
    [chatBg],
  );

  useEffect(() => {
    bottomInsetSv.value = closedComposerBottom;
  }, [bottomInsetSv, closedComposerBottom]);

  // Closed: home-indicator safe area (min 4px breathing room). Open: 4px gap above keyboard.
  const safeSpacerStyle = useAnimatedStyle(() => ({
    height: interpolate(
      keyboardProgress.value,
      [0, 1],
      [Math.max(bottomInsetSv.value, 4), CHAT_KEYBOARD_GAP],
      Extrapolation.CLAMP,
    ),
  }));

  const scrollToLatest = useCallback((animated = true) => {
    flatListRef.current?.scrollToOffset({ offset: 0, animated });
    isNearBottomRef.current = true;
    setScrolledUp(false);
    setUnseenBelowCount(0);
  }, []);

  const handleListScroll = useCallback(
    (e: { nativeEvent: { contentOffset: { y: number } } }) => {
      const near = e.nativeEvent.contentOffset.y <= NEAR_BOTTOM_THRESHOLD;
      if (near !== isNearBottomRef.current) {
        isNearBottomRef.current = near;
        setScrolledUp(!near);
        if (near) setUnseenBelowCount(0);
      }
    },
    [],
  );

  // Scroll to latest only when keyboard opens and user was already at the bottom
  useEffect(() => {
    if (!isKeyboardVisible || !isNearBottomRef.current) return;
    const frame = requestAnimationFrame(() => scrollToLatest(true));
    return () => cancelAnimationFrame(frame);
  }, [isKeyboardVisible, scrollToLatest]);

  // New messages: scroll only if user is already near the bottom
  useEffect(() => {
    if (
      messages.length > prevMessagesLenRef.current &&
      isNearBottomRef.current
    ) {
      requestAnimationFrame(() => scrollToLatest(true));
    }
    prevMessagesLenRef.current = messages.length;
  }, [messages.length, scrollToLatest]);

  const applyChatAccess = (status: ChatAccessStatus) => {
    // The minute poll usually returns the same status — skip the re-render
    // (remainingMs always differs and nothing renders it, so it's ignored).
    setChatAccess((prev) =>
      prev &&
      JSON.stringify({ ...prev, remainingMs: 0 }) ===
        JSON.stringify({ ...status, remainingMs: 0 })
        ? prev
        : status,
    );
  };

  const fetchConversationStatus = async () => {
    try {
      const token = await getAuthToken();
      if (!token) return;
      const res = await fetchWithTimeout(
        `${getApiBase()}/api/chat/conversation-status/${id}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (res.ok) {
        const status = await res.json();
        setConversationStatus(status);
        setChatMuted(!!status.muted);
      }
    } catch (e) {
      if (__DEV__) {
        console.warn("Conversation status unavailable (server unreachable).");
      }
    }
  };

  const handleMuteChat = () => {
    setOptionsAlert({
      title: chatMuted ? "Unmute chat?" : "Mute chat?",
      message: chatMuted
        ? "You’ll get push notifications from this chat again."
        : "You won’t get push notifications from this chat.",
      confirmText: chatMuted ? "Unmute" : "Mute",
      cancelText: "Cancel",
      onConfirm: () => void runMuteAction(),
    });
  };

  const fetchFriendshipStatus = async () => {
    try {
      const token = await getAuthToken();
      if (!token || !peerId) return;
      const status = await getFriendshipStatus(token, peerId);
      const wasHidden = privacyHidden;
      setFriendshipStatus(status);
      if (status.theyBlocked || status.iBlocked) {
        setPrivacyHidden(!!status.theyBlocked);
        setOtherUserOnline(false);
      } else {
        setPrivacyHidden(false);
        // Only re-fetch profile here after an unblock (initial profile loads in its own effect)
        if (wasHidden) {
          try {
            const { user } = await fetchUserProfile(token, peerId);
            if (user) {
              setOtherUserOnline(!!user.isOnline);
              if (user.lastSeen) {
                setOtherUserLastSeen(
                  user.lastSeen instanceof Date
                    ? user.lastSeen.toISOString()
                    : String(user.lastSeen),
                );
              }
              if (user.photo) {
                setDisplayPhoto(resolveMediaUrl(user.photo) || user.photo || "");
              }
              if (user.name) setDisplayName(user.name);
              if (user.gender) setDisplayGender(user.gender);
            }
          } catch {
            /* keep previous */
          }
        }
      }
    } catch (e) {
      // Offline / backend down — keep seed friendship; don't redbox LogBox
      if (__DEV__) {
        console.warn(
          "Friendship status unavailable (server unreachable). Using chat seed.",
        );
      }
    }
  };

  const unlockAsFriends = useCallback(
    (status: FriendshipStatus["status"] = "friends") => {
      setFriendshipStatus((prev) => ({
        status,
        areFriends: true,
        canSendMedia: !!prev?.canSendMedia,
        canCall: true,
        iLiked: true,
        theyLiked: true,
        iBlocked: prev?.iBlocked,
        theyBlocked: prev?.theyBlocked,
        blockedAt: prev?.blockedAt,
        privacyHidden: prev?.privacyHidden,
      }));
    },
    [],
  );

  const toggleHeaderLike = async () => {
    if (likingHeader || !id) return;

    const status = friendshipStatus;
    const areFriends = !!status?.areFriends;
    const iLiked = !!status?.iLiked;
    const theyLiked = !!status?.theyLiked;
    const relStatus = status?.status;

    if (status?.status === "blocked") {
      showAlert({
        title: "Unavailable",
        message: "This action isn't available while the user is blocked.",
        icon: "alert-circle",
      });
      return;
    }

    const applyFriendshipLocal = (next: Partial<FriendshipStatus>) => {
      setFriendshipStatus((prev) => ({
        status: (next.status ||
          prev?.status ||
          "stranger") as FriendshipStatus["status"],
        areFriends: next.areFriends ?? prev?.areFriends ?? false,
        canSendMedia: next.canSendMedia ?? prev?.canSendMedia ?? false,
        canCall: next.canCall ?? prev?.canCall ?? false,
        iLiked: next.iLiked ?? prev?.iLiked ?? false,
        theyLiked: next.theyLiked ?? prev?.theyLiked ?? false,
        iBlocked: prev?.iBlocked,
        theyBlocked: prev?.theyBlocked,
      }));
    };

    const runUnlike = async () => {
      const previous = friendshipStatus;
      applyFriendshipLocal({
        status: "stranger",
        areFriends: false,
        canSendMedia: !!previous?.canSendMedia,
        canCall: false,
        iLiked: false,
        theyLiked: false,
      });
      setLikingHeader(true);
      try {
        const token = await getAuthToken();
        if (!token) return;
        await unlikeUser(token, String(id));
        await fetchFriendshipStatus();
      } catch (e: any) {
        if (previous) setFriendshipStatus(previous);
        showAlert({
          title: "Could not unlike",
          message: e?.message || "Please try again.",
          icon: "alert-circle",
        });
      } finally {
        setLikingHeader(false);
      }
    };

    // Friends → Unlike removes the friendship
    if (areFriends) {
      showAlert({
        title: "Unlike?",
        message: `Remove ${getDisplayName(displayName) || "this user"} from friends?`,
        icon: "heart-dislike",
        buttons: [
          { text: "Cancel", style: "cancel" },
          { text: "Unlike", style: "destructive", onPress: runUnlike },
        ],
      });
      return;
    }

    // Already liked them (pending) → Unlike
    if (iLiked && !areFriends) {
      showAlert({
        title: "Unlike?",
        message: "Remove your like for this user.",
        icon: "heart-dislike",
        buttons: [
          { text: "Cancel", style: "cancel" },
          { text: "Unlike", style: "destructive", onPress: runUnlike },
        ],
      });
      return;
    }

    // Same as Request: Like Back / Accept → Friends
    const previous = friendshipStatus;
    applyFriendshipLocal({
      status:
        relStatus === "mutual_match" || theyLiked ? "friends" : "pending_like",
      areFriends: relStatus === "mutual_match" || theyLiked,
      canSendMedia: !!status?.canSendMedia,
      canCall: relStatus === "mutual_match" || theyLiked,
      iLiked: true,
      theyLiked,
    });

    setLikingHeader(true);
    if (relStatus !== "mutual_match" && !friendshipStatus?.theyLiked && isDailyLikeLimitReachedLocally()) {
      showAlert({
        title: "Daily Like Limit Reached",
        message:
          "You've used all 10 free likes today. Upgrade to Gold for unlimited likes + 50 extra Discover profiles.",
        icon: "heart",
        buttons: [
          { text: "Not now", style: "cancel" },
          {
            text: "Upgrade to Gold",
            onPress: () =>
              router.push("/subscription?reason=likes_limit&focus=gold" as any),
          },
        ],
      });
      return;
    }

    try {
      const token = await getAuthToken();
      if (!token) return;

      let resultStatus = "pending_like";
      if (relStatus === "mutual_match") {
        const result = await acceptFriendRequest(token, String(id));
        resultStatus = result.status;
      } else {
        const result = await sendLike(token, String(id));
        resultStatus = result.status;
      }

      if (resultStatus === "friends" || resultStatus === "mutual_match") {
        unlockAsFriends(
          resultStatus === "mutual_match" ? "mutual_match" : "friends",
        );
      }

      await fetchFriendshipStatus();

      if (resultStatus === "friends") {
        showAlert({
          title: "You're friends!",
          message: "Moved to the Friend section.",
          icon: "heart",
        });
      }
    } catch (e: any) {
      if (previous) setFriendshipStatus(previous);
      if (e?.code === "DAILY_LIKE_LIMIT") {
        showAlert({
          title: "Daily Like Limit Reached",
          message:
            e?.message ||
            "You've used all 10 free likes today. Upgrade to Gold for unlimited likes + 50 extra Discover profiles.",
          icon: "heart",
          buttons: [
            { text: "Not now", style: "cancel" },
            {
              text: "Upgrade to Gold",
              onPress: () =>
                router.push("/subscription?reason=likes_limit&focus=gold" as any),
            },
          ],
        });
      } else {
        showAlert({
          title: "Could not send like",
          message: e?.message || "Please try again.",
          icon: "alert-circle",
        });
      }
    } finally {
      setLikingHeader(false);
    }
  };

  useEffect(() => {
    if (!menuOpen) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (optionsAlert) {
        setOptionsAlert(null);
        return true;
      }
      if (reasonPickerOpen) {
        setReasonPickerOpen(false);
        return true;
      }
      if (reportOpen) {
        setReportOpen(false);
        return true;
      }
      if (blockSheetOpen) {
        setBlockSheetOpen(false);
        return true;
      }
      closeChatMenu();
      return true;
    });
    return () => sub.remove();
  }, [menuOpen, optionsAlert, reasonPickerOpen, reportOpen, blockSheetOpen]);

  useEffect(() => {
    const sheetOpen = blockSheetOpen || reportOpen || reasonPickerOpen;
    if (!sheetOpen) {
      optionsSheetAnim.setValue(0);
      return;
    }
    optionsSheetAnim.setValue(0);
    Animated.timing(optionsSheetAnim, {
      toValue: 1,
      duration: 260,
      useNativeDriver: true,
    }).start();
  }, [blockSheetOpen, reportOpen, reasonPickerOpen, optionsSheetAnim]);

  const closeChatMenu = (after?: () => void) => {
    setMenuOpen(false);
    setOptionsAlert(null);
    setBlockSheetOpen(false);
    setReportOpen(false);
    setReasonPickerOpen(false);
    setPendingAlsoBlock(false);
    if (deferredMessagesRef.current) {
      const deferred = deferredMessagesRef.current;
      deferredMessagesRef.current = null;
      const expectedRoom =
        user?.id && peerId ? canonicalRoomId(user.id, peerId) : null;
      setMessages(
        expectedRoom
          ? deferred.filter((m) => m.roomId === expectedRoom)
          : [],
      );
    }
    if (after) {
      runWhenIdle(() => {
        requestAnimationFrame(after);
      });
    }
  };

  const showOptionsNotice = (title: string, message: string) => {
    setOptionsAlert({
      title,
      message,
      confirmText: "OK",
    });
  };

  const runMuteAction = async () => {
    if (optionsActionBusy) return;
    setOptionsActionBusy(true);
    setOptionsAlert(null);
    try {
      const token = await getAuthToken();
      if (!token || !id) return;
      const next = !chatMuted;
      const data: any = await apiRequest(`/api/chat/mute/${id}`, token, {
        method: "POST",
        body: JSON.stringify({ muted: next }),
      });
      setChatMuted(!!data?.muted);
      showOptionsNotice(
        data?.muted ? "Chat muted" : "Chat unmuted",
        data?.muted
          ? "You won't get push notifications from this chat."
          : "Push notifications for this chat are on again.",
      );
    } catch (e: any) {
      showOptionsNotice(
        "Could not update mute",
        e?.message || "Please try again.",
      );
    } finally {
      setOptionsActionBusy(false);
    }
  };

  const runUnblockAction = async () => {
    if (optionsActionBusy) return;
    setOptionsActionBusy(true);
    setOptionsAlert(null);
    try {
      const token = await getAuthToken();
      if (!token || !id) return;
      await unblockUser(token, String(id));
      await fetchFriendshipStatus();
      showOptionsNotice("User unblocked", "You can message them again.");
    } catch (e: any) {
      showOptionsNotice("Could not unblock", e?.message || "Please try again.");
    } finally {
      setOptionsActionBusy(false);
    }
  };

  const runUnlikeFromOptions = async () => {
    if (likingHeader || !id || optionsActionBusy) return;
    setOptionsAlert(null);
    setOptionsActionBusy(true);
    setLikingHeader(true);
    const previous = friendshipStatus;
    setFriendshipStatus((prev) => ({
      status: "stranger",
      areFriends: false,
      canSendMedia: !!prev?.canSendMedia,
      canCall: false,
      iLiked: false,
      theyLiked: false,
      iBlocked: prev?.iBlocked,
      theyBlocked: prev?.theyBlocked,
    }));
    try {
      const token = await getAuthToken();
      if (!token) return;
      await unlikeUser(token, String(id));
      await fetchFriendshipStatus();
      showOptionsNotice("Unliked", "Your like was removed.");
    } catch (e: any) {
      if (previous) setFriendshipStatus(previous);
      showOptionsNotice("Could not unlike", e?.message || "Please try again.");
    } finally {
      setLikingHeader(false);
      setOptionsActionBusy(false);
    }
  };

  const runLikeFromOptions = async () => {
    if (likingHeader || !id || optionsActionBusy) return;
    setOptionsAlert(null);
    setOptionsActionBusy(true);
    setLikingHeader(true);
    const status = friendshipStatus;
    const theyLiked = !!status?.theyLiked;
    const relStatus = status?.status;
    const previous = friendshipStatus;
    setFriendshipStatus((prev) => ({
      status:
        relStatus === "mutual_match" || theyLiked ? "friends" : "pending_like",
      areFriends: relStatus === "mutual_match" || theyLiked,
      canSendMedia: !!prev?.canSendMedia,
      canCall: relStatus === "mutual_match" || theyLiked,
      iLiked: true,
      theyLiked,
      iBlocked: prev?.iBlocked,
      theyBlocked: prev?.theyBlocked,
    }));
    try {
      const token = await getAuthToken();
      if (!token) return;
      let resultStatus = "pending_like";
      if (relStatus === "mutual_match") {
        const result = await acceptFriendRequest(token, String(id));
        resultStatus = result.status;
      } else {
        const result = await sendLike(token, String(id));
        resultStatus = result.status;
      }
      if (resultStatus === "friends" || resultStatus === "mutual_match") {
        unlockAsFriends(
          resultStatus === "mutual_match" ? "mutual_match" : "friends",
        );
      }
      await fetchFriendshipStatus();
      if (resultStatus === "friends") {
        showOptionsNotice("You're friends!", "Moved to the Friend section.");
      } else {
        showOptionsNotice("Liked", "Your like was sent.");
      }
    } catch (e: any) {
      if (previous) setFriendshipStatus(previous);
      if (e?.code === "DAILY_LIKE_LIMIT") {
        showOptionsNotice(
          "Daily Like Limit Reached",
          e?.message ||
            "You've used all 10 free likes today. Upgrade to Gold for unlimited likes from Settings → Subscription.",
        );
      } else {
        showOptionsNotice(
          "Could not send like",
          e?.message || "Please try again.",
        );
      }
    } finally {
      setLikingHeader(false);
      setOptionsActionBusy(false);
    }
  };

  const openChatMenu = () => {
    Keyboard.dismiss();
    setMenuOpen(true);
  };

  const handleShareFromMenu = () => {
    void sharePublicProfile({
      publicId: profileUser?.publicId,
      name: getDisplayName(displayName) || displayName,
    });
  };

  const handleMenuLike = () => {
    const areFriends = !!friendshipStatus?.areFriends;
    const iLiked = !!friendshipStatus?.iLiked;
    if (areFriends || iLiked) {
      setOptionsAlert({
        title: "Unlike?",
        message: areFriends
          ? `Remove ${getDisplayName(displayName) || "this user"} from friends?`
          : "Remove your like for this user.",
        confirmText: "Unlike",
        cancelText: "Cancel",
        destructive: true,
        onConfirm: () => void runUnlikeFromOptions(),
      });
      return;
    }
    setOptionsAlert({
      title: "Like?",
      message: `Send a like to ${getDisplayName(displayName) || "this user"}?`,
      confirmText: "Like",
      cancelText: "Cancel",
      onConfirm: () => void runLikeFromOptions(),
    });
  };

  const handleBlockUser = () => {
    setReportOpen(false);
    setReasonPickerOpen(false);
    setOptionsAlert(null);
    setBlockSheetOpen(true);
  };

  const doBlockFromOptions = async () => {
    if (optionsActionBusy || !id) return;
    setOptionsActionBusy(true);
    setBlockSheetOpen(false);
    const label = getDisplayName(displayName) || "this user";
    try {
      const token = await getAuthToken();
      if (!token) return;
      await blockUser(token, String(id));
      await fetchFriendshipStatus();
      showOptionsNotice("User blocked", `${label} has been blocked.`);
    } catch (e: any) {
      showOptionsNotice("Could not block", e?.message || "Please try again.");
    } finally {
      setOptionsActionBusy(false);
    }
  };

  const handleReportUser = () => {
    setBlockSheetOpen(false);
    setReasonPickerOpen(false);
    setOptionsAlert(null);
    setReportOpen(true);
  };

  const openReasonPicker = (alsoBlock: boolean) => {
    setBlockSheetOpen(false);
    setReportOpen(false);
    setPendingAlsoBlock(alsoBlock);
    setReasonPickerOpen(true);
  };

  const submitReport = async (reason: ReportReason, alsoBlock: boolean) => {
    if (optionsActionBusy || !id) return;
    setOptionsActionBusy(true);
    setReasonPickerOpen(false);
    setReportOpen(false);
    setBlockSheetOpen(false);
    try {
      const token = await getAuthToken();
      if (!token) return;
      const result = await reportUser(token, String(id), reason, { alsoBlock });
      await fetchFriendshipStatus();
      showOptionsNotice(
        alsoBlock ? "Reported & blocked" : "Report sent",
        result.message ||
          (alsoBlock
            ? "User was reported and blocked."
            : "Thanks — our team will review this report."),
      );
    } catch (e: any) {
      showOptionsNotice("Could not report", e?.message || "Please try again.");
    } finally {
      setOptionsActionBusy(false);
    }
  };

  const openDailyChatPass = (info?: {
    resetAt?: string | null;
    remainingResetMs?: number;
    message?: string;
  }) => {
    setDailyChatLimitInfo({
      resetAt: info?.resetAt ?? chatAccess?.resetAt ?? chatAccess?.dailyChatResetAt ?? null,
      remainingResetMs: info?.remainingResetMs ?? chatAccess?.remainingResetMs ?? 0,
      message: info?.message ?? chatAccess?.message,
    });
    setDailyChatPassOpen(true);
  };
  openDailyChatPassRef.current = openDailyChatPass;

  const showInsufficientTokensPopup = (msg?: string) => {
    showAlert({
      title: "Not enough tokens",
      message:
        msg ||
        "You don't have enough tokens to continue chatting. Please purchase more tokens to continue.",
      icon: "wallet",
      buttons: [
        { text: "Cancel", style: "cancel" },
        {
          text: "Buy Tokens",
          style: "primary",
          onPress: () => router.push(TOKEN_PACKS_HREF as any),
        },
      ],
    });
  };

  /** Fast local gate — server still enforces session on socket send. */
  const requireChatAccess = async (): Promise<boolean> => {
    // Instant path: already have an active session or enough tokens cached
    if (
      chatAccess?.unlimitedChat ||
      chatAccess?.hasActiveSession ||
      chatAccess?.canChat
    ) {
      // Still open/renew this conversation session when needed
      if (!chatAccess?.unlimitedChat && !chatAccess?.hasActiveSession && id) {
        try {
          const token = await getAuthToken();
          if (!token) return false;
          const status = await ensureChatSession(token, String(id));
          applyChatAccess(status);
          if (status.code === "DAILY_CHAT_LIMIT") {
            openDailyChatPass(status);
            return false;
          }
          if (status.ok === false || status.code === "INSUFFICIENT_TOKENS") {
            showInsufficientTokensPopup(status.message);
            return false;
          }
        } catch (e) {
          console.error("ensureChatSession failed", e);
        }
      }
      return true;
    }
    if (chatAccess && chatAccess.canChat === false) {
      if (chatAccess.code === "DAILY_CHAT_LIMIT") {
        openDailyChatPass(chatAccess);
      } else {
        showInsufficientTokensPopup(chatAccess.message);
      }
      return false;
    }
    // Cold path only (first send before status loaded)
    try {
      const token = await getAuthToken();
      if (!token) return false;
      const status = await ensureChatSession(token, id ? String(id) : null);
      applyChatAccess(status);
      if (status.code === "DAILY_CHAT_LIMIT") {
        openDailyChatPass(status);
        return false;
      }
      if (status.ok === false || status.code === "INSUFFICIENT_TOKENS") {
        showInsufficientTokensPopup(status.message);
        return false;
      }
      return true;
    } catch (e) {
      console.error("ensureChatSession failed", e);
      showAlert({
        title: "Chat access",
        message: "Could not verify chat access. Try again.",
        icon: "alert-circle",
      });
      return false;
    }
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = await getAuthToken();
        if (!token || cancelled) return;
        const status = await fetchChatAccess(token, id ? String(id) : null);
        if (!cancelled) {
          applyChatAccess(status);
          await fetchConversationStatus();
        }
      } catch (e) {
        console.warn("fetchChatAccess failed", e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, sessionVersion]);

  // Live friendship updates (like / unlike / became friends)
  useEffect(() => {
    if (friendTick === 0) return;

    const payload = lastFriendUpdate;
    if (payload && peerId) {
      const otherId = String(
        payload.silent || payload.action === "sync"
          ? payload.otherUserId || payload.fromUserId
          : payload.fromUserId,
      );
      if (otherId === peerId) {
        if (
          payload.action === "friends" ||
          payload.status === "friends" ||
          payload.status === "mutual_match"
        ) {
          unlockAsFriends(
            payload.status === "mutual_match" ? "mutual_match" : "friends",
          );
        } else if (
          payload.action === "unlike" ||
          payload.action === "decline" ||
          payload.status === "stranger" ||
          payload.status === "declined"
        ) {
          setFriendshipStatus((prev) => ({
            status: "stranger",
            areFriends: false,
            canSendMedia: !!prev?.canSendMedia,
            canCall: false,
            iLiked: false,
            theyLiked: false,
            iBlocked: prev?.iBlocked,
            theyBlocked: prev?.theyBlocked,
          }));
        }
      }
    }

    void fetchFriendshipStatus();
  }, [friendTick, peerId, lastFriendUpdate, unlockAsFriends]);

  // Always refresh friendship when opening a chat so call icons unlock
  useEffect(() => {
    if (!peerId) return;
    void fetchFriendshipStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peerId]);

  // Chat deleted — leave thread immediately (WhatsApp-style)
  useEffect(() => {
    if (
      conversationDeletedTick === 0 ||
      !lastConversationDeleted?.otherUserId
    ) {
      return;
    }
    if (String(lastConversationDeleted.otherUserId) !== String(id)) return;
    void clearThreadCache(user?.email, String(id));
    router.replace("/(tabs)/chat");
  }, [
    conversationDeletedTick,
    lastConversationDeleted,
    id,
    user?.email,
    router,
  ]);

  // Keep header name/photo in sync with route params (never wipe good values)
  useEffect(() => {
    const blocked =
      !!friendshipStatus?.theyBlocked || !!friendshipStatus?.iBlocked;
    const hidden =
      !!friendshipStatus?.theyBlocked || privacyHiddenParam === "true";
    setPrivacyHidden(hidden);
    const peerIdStr = String(id || "");
    const remembered = getRememberedPeerProfile(peerIdStr);
    const peer = mergePeerProfile(
      peerIdStr,
      remembered || {},
      peerIdStr,
      {
        name: name || remembered?.name,
        photo: hidden ? "" : photo || remembered?.photo,
        gender: gender || remembered?.gender,
        clearPhoto: hidden,
      },
    );
    if (!hidden && (isUsableName(peer.name) || isUsablePhoto(peer.photo))) {
      rememberPeerProfile(peerIdStr, peer);
    }
    setDisplayName(peer.name || name || "User");
    setDisplayPhoto(hidden ? "" : peer.photo || "");
    if (peer.gender) setDisplayGender(peer.gender);
    if (blocked || hidden) {
      setOtherUserOnline(false);
    }
  }, [
    id,
    name,
    photo,
    gender,
    privacyHiddenParam,
    friendshipStatus?.theyBlocked,
    friendshipStatus?.iBlocked,
  ]);

  useEffect(() => {
    if (profileTick === 0 || !lastProfileUpdate?.userId) return;
    if (String(lastProfileUpdate.userId) !== String(id)) return;
    const hidden =
      !!friendshipStatus?.theyBlocked ||
      !!(lastProfileUpdate as any).privacyHidden;
    if (hidden) {
      setPrivacyHidden(true);
      setDisplayPhoto("");
      setOtherUserOnline(false);
    } else {
      setPrivacyHidden(false);
    }
    const clearPhoto =
      hidden ||
      (lastProfileUpdate.photo !== undefined &&
        lastProfileUpdate.photo !== null &&
        !String(lastProfileUpdate.photo || "").trim());
    const peer = mergePeerProfile(
      String(id),
      { name: displayName, photo: displayPhoto, gender: displayGender },
      String(lastProfileUpdate.userId),
      {
        name: lastProfileUpdate.name,
        photo: lastProfileUpdate.photo,
        gender: lastProfileUpdate.gender,
        clearPhoto,
      },
    );
    if (
      !hidden &&
      (clearPhoto || isUsableName(peer.name) || isUsablePhoto(peer.photo))
    ) {
      rememberPeerProfile(String(id), { ...peer, clearPhoto });
    }
    if (isUsableName(peer.name)) setDisplayName(peer.name!);
    if (!hidden) {
      if (isUsablePhoto(peer.photo)) setDisplayPhoto(peer.photo!);
      else if (clearPhoto) {
        setDisplayPhoto("");
      }
    }
    if (peer.gender) setDisplayGender(peer.gender);
    if (lastProfileUpdate.bio != null) setDisplayBio(lastProfileUpdate.bio);
    setProfileUser((prev) =>
      prev
        ? {
            ...prev,
            name: peer.name || prev.name,
            bio:
              lastProfileUpdate.bio != null ? lastProfileUpdate.bio : prev.bio,
            photo:
              hidden || clearPhoto
                ? ""
                : isUsablePhoto(peer.photo)
                  ? peer.photo!
                  : prev.photo,
            photos: Array.isArray(lastProfileUpdate.photos)
              ? (lastProfileUpdate.photos
                  .map((p) => resolveMediaUrl(p) || p)
                  .filter(Boolean) as string[])
              : prev.photos,
            age:
              lastProfileUpdate.age != null ? lastProfileUpdate.age : prev.age,
            gender: peer.gender || prev.gender,
            height:
              lastProfileUpdate.height !== undefined
                ? lastProfileUpdate.height
                : prev.height,
            interests: Array.isArray(lastProfileUpdate.interests)
              ? lastProfileUpdate.interests
              : prev.interests,
            relationshipGoal:
              lastProfileUpdate.relationshipGoal !== undefined
                ? lastProfileUpdate.relationshipGoal
                : prev.relationshipGoal,
            publicId: lastProfileUpdate.publicId || prev.publicId,
          }
        : prev,
    );
    // display* used as merge base only — omit from deps to avoid loops
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileTick, lastProfileUpdate, id, friendshipStatus?.theyBlocked]);

  // Load latest name / bio / photo for this chat partner
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = await getAuthToken();
        if (!token || !id) return;
        const { user } = await fetchUserProfile(token, String(id));
        if (cancelled || !user) return;
        const clearPhoto =
          !!(user as any).privacyHidden ||
          (user.photo !== undefined && !isUsablePhoto(user.photo));
        const peer = mergePeerProfile(
          String(id),
          getRememberedPeerProfile(String(id)) || {},
          String(id),
          {
            name: user.name,
            photo: clearPhoto ? "" : user.photo,
            gender: user.gender,
            clearPhoto,
          },
        );
        rememberPeerProfile(String(id), { ...peer, clearPhoto });
        if (isUsableName(peer.name)) setDisplayName(peer.name!);
        setDisplayPhoto(clearPhoto ? "" : peer.photo || "");
        if (peer.gender) setDisplayGender(peer.gender);
        setDisplayBio(user.bio || "");
        setOtherUserOnline(!!user.isOnline);
        if (user.lastSeen) {
          setOtherUserLastSeen(
            user.lastSeen instanceof Date
              ? user.lastSeen.toISOString()
              : String(user.lastSeen),
          );
        }
        setProfileUser((prev) => ({
          ...(prev || {
            id: String(id),
            name: user.name,
            age: user.age,
            bio: user.bio,
            photo: clearPhoto ? "" : user.photo,
            photos: user.photos || [],
            gender: user.gender,
            interests: user.interests || [],
            isOnline: !!user.isOnline,
          }),
          ...user,
          name: peer.name || user.name,
          photo: clearPhoto ? "" : peer.photo || user.photo || "",
          isOnline: !!user.isOnline,
        }));
      } catch {
        /* keep route params */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, sessionVersion]);

  // Fallback poll only when socket is disconnected (live path is Socket.IO)
  useFocusEffect(
    React.useCallback(() => {
      let cancelled = false;
      const latestAtRef = { current: 0 };

      const syncOnce = async () => {
        try {
          if (socketRef.current?.connected) return;

          const token = await getAuthToken();
          if (!token || cancelled) return;
          const authUser = await getCurrentAuthUser();
          if (!authUser?.id || cancelled) return;

          const afterIso = new Date(
            Math.max(latestAtRef.current - 1000, 0),
          ).toISOString();
          const targetPeerId = peerId;
          const expectedRoom = canonicalRoomId(authUser.id, targetPeerId);
          const poll: any[] = await apiRequest(
            `/api/chat/poll/${targetPeerId}?after=${encodeURIComponent(afterIso)}&markRead=1`,
            token,
          ).catch(() => []);

          if (
            cancelled ||
            activePeerIdRef.current !== targetPeerId ||
            !Array.isArray(poll) ||
            !poll.length
          )
            return;

          setMessages((prev) => {
            const byId = new Map(prev.map((m) => [m._id, m]));
            let changed = false;
            let maxAt = latestAtRef.current;
            for (const raw of poll) {
              if (!belongsToConversation(raw, authUser.id, targetPeerId))
                continue;
              const mapped = mapMsg(raw, authUser.id, expectedRoom);
              if (mapped.undelivered && mapped.sender === "other") continue;
              if (
                friendshipStatusRef.current?.iBlocked &&
                mapped.sender === "other"
              ) {
                continue;
              }
              const at = mapped.createdAt || 0;
              if (at > maxAt) maxAt = at;
              if (!byId.has(mapped._id)) {
                byId.set(mapped._id, mapped);
                changed = true;
              }
            }
            latestAtRef.current = maxAt;
            if (!changed) return prev;
            return Array.from(byId.values()).sort(compareMessagesChronologically);
          });
        } catch {
          /* ignore */
        }
      };

      latestAtRef.current = messagesLatestAtRef.current;

      // Light refresh on focus (once), then rare poll if offline
      void (async () => {
        try {
          const stale = Date.now() - lastChatMetaAtRef.current > 60_000;
          if (!stale) return;
          lastChatMetaAtRef.current = Date.now();
          const token = await getAuthToken();
          if (!token || cancelled) return;
          await Promise.all([
            fetchChatAccess(token, id ? String(id) : null).then((access) => {
              if (!cancelled) applyChatAccess(access);
            }),
            fetchConversationStatus(),
            fetchFriendshipStatus(),
          ]);
        } catch {
          /* ignore */
        }
      })();

      // Always catch up once on screen focus (even if socket stayed connected while screen was kept alive)
      if (
        AppState.currentState === "active" &&
        socketRef.current?.connected &&
        peerId
      ) {
        try {
          socketRef.current.emit("chat:read", { otherUserId: peerId });
          markChatAsRead(peerId);
        } catch {
          /* ignore */
        }
      }
      if (socketRef.current?.connected) {
        void syncMissedRef.current?.();
      } else {
        void syncOnce();
      }
      const iv = setInterval(syncOnce, 5_000);

      return () => {
        cancelled = true;
        clearInterval(iv);
      };
    }, [id]),
  );

  // One timer at session expiry — a per-second tick re-rendered this whole
  // screen every second and stuttered scrolling on low-end phones.
  useEffect(() => {
    if (chatAccess?.unlimitedChat) return;
    if (!chatAccess?.hasActiveSession || !chatAccess.sessionExpiresAt) return;
    const expires = new Date(chatAccess.sessionExpiresAt).getTime();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expire = () => {
      const left = expires - Date.now();
      // Options Modal re-renders on every setState — wait until it closes
      if (left > 0 || menuOpenRef.current) {
        timer = setTimeout(expire, left > 0 ? Math.min(left, 2 ** 31 - 1) : 1000);
        return;
      }
      setChatAccess((prev) =>
        prev && !prev.unlimitedChat
          ? {
              ...prev,
              hasActiveSession: false,
              remainingMs: 0,
              canChat: (prev.tokenBalance ?? 0) >= (prev.tokenCost ?? 10),
            }
          : prev,
      );
    };
    expire();
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [
    chatAccess?.sessionExpiresAt,
    chatAccess?.hasActiveSession,
    chatAccess?.unlimitedChat,
  ]);

  // Soft sync across devices / after spin credit elsewhere
  useEffect(() => {
    const iv = setInterval(async () => {
      try {
        const token = await getAuthToken();
        if (!token) return;
        const status = await fetchChatAccess(token, id ? String(id) : null);
        applyChatAccess(status);
      } catch {
        /* ignore */
      }
    }, 60000);
    return () => clearInterval(iv);
  }, [id]);

  // WhatsApp-style: newest first + inverted list → latest always at bottom on open
  const listData = useMemo(() => {
    const q = searchOpen ? inChatQuery.trim().toLowerCase() : "";
    const filtered = q
      ? messages.filter((m) => (m.text || "").toLowerCase().includes(q))
      : messages;
    return [...filtered].reverse();
  }, [messages, searchOpen, inChatQuery]);
  const listDataRef = useRef<ChatMsg[]>(listData);
  listDataRef.current = listData;

  /** O(1) selection lookups instead of Array.includes per row */
  const selectedMessageSet = useMemo(
    () => new Set(selectedMessages),
    [selectedMessages],
  );

  // Memoized FlatList props so typing in the composer doesn't re-create references every keystroke
  const hasWallpaper = !!(
    chatWallpaperUri ||
    chatPattern ||
    chatGradient ||
    chatPaper ||
    chatScene
  );
  const flatListStyle = useMemo(
    () => [
      styles.messagesFlatList,
      { backgroundColor: hasWallpaper ? "transparent" : chatBg },
    ],
    [hasWallpaper, chatBg],
  );
  const flatListContentStyle = useMemo(
    () => [
      styles.messagesList,
      {
        paddingLeft: insets.left,
        paddingRight: insets.right,
        ...(isWideDevice
          ? { width: "100%" as const, maxWidth: 760, alignSelf: "center" as const }
          : null),
      },
    ],
    [insets.left, insets.right, isWideDevice],
  );
  const maintainVisibleContentPos = useMemo(
    () =>
      scrolledUp
        ? { minIndexForVisible: 0, autoscrollToTopThreshold: 80 }
        : undefined,
    [scrolledUp],
  );
  const handleScrollToIndexFailed = useCallback(
    (info: { index: number }) => {
      setTimeout(() => {
        flatListRef.current?.scrollToIndex({
          index: info.index,
          animated: true,
          viewPosition: 0.35,
        });
      }, 120);
    },
    [],
  );
  const listFooterEl = useMemo(
    () =>
      loadingOlder ? (
        <View style={styles.loadingOlderWrap}>
          <ActivityIndicator size="small" color="#6750A4" />
        </View>
      ) : undefined,
    [loadingOlder],
  );
  const listHeaderEl = useMemo(
    () => (
      <View style={{ paddingBottom: composerHeight }}>
        {isTyping ? (
          <View style={styles.messageRow}>
            <View style={[styles.messageContainer, styles.otherMessage]}>
              <View
                style={[
                  styles.messageBubble,
                  styles.otherBubbleBorder,
                  styles.typingBubble,
                ]}
              >
                <TypingDots />
              </View>
            </View>
          </View>
        ) : (
          <View style={{ height: 4 }} />
        )}
      </View>
    ),
    [composerHeight, isTyping],
  );

  /** Inverted list: reaching the end means scrolling into older history */
  const loadOlderMessages = useCallback(async () => {
    const targetPeerId = peerId;
    if (loadingOlderRef.current || !hasMoreOlderRef.current || !targetPeerId)
      return;
    const before = oldestLoadedAtRef.current;
    if (!before || !Number.isFinite(before)) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const token = await getAuthToken();
      const authUser = await getCurrentAuthUser();
      if (!token || !authUser || activePeerIdRef.current !== targetPeerId)
        return;
      const expectedRoom = canonicalRoomId(authUser.id, targetPeerId);
      const older: any[] = await apiRequest(
        `/api/chat/history/${targetPeerId}?limit=${HISTORY_PAGE_SIZE}&before=${encodeURIComponent(
          new Date(before).toISOString(),
        )}`,
        token,
      );
      if (
        activePeerIdRef.current !== targetPeerId ||
        !Array.isArray(older) ||
        !older.length
      ) {
        if (activePeerIdRef.current === targetPeerId) {
          hasMoreOlderRef.current = false;
        }
        return;
      }
      const mapped = older
        .filter((m) => belongsToConversation(m, authUser.id, targetPeerId))
        .map((m) => mapMsg(m, authUser.id, expectedRoom));
      const rawOlderScoped = older.filter((m) =>
        belongsToConversation(m, authUser.id, targetPeerId),
      );
      const olderMinAt = rawOlderScoped.reduce((min, m) => {
        const t = m?.createdAt ? new Date(m.createdAt).getTime() : NaN;
        return Number.isFinite(t) ? Math.min(min, t) : min;
      }, before);
      // Decrypt encrypted historical page messages in small chunks so Android never drops frames
      const undeliveredIncomingIds: string[] = [];
      const usableMapped: ChatMsg[] = [];
      let decryptedInChunk = 0;
      for (let i = 0; i < rawOlderScoped.length; i += 1) {
        const raw = rawOlderScoped[i];
        const m = mapped[i];
        if (!raw || !m) continue;
        if (m.sender === "other" && !raw.delivered && raw._id) {
          undeliveredIncomingIds.push(String(raw._id));
        }
        if (raw.isEncrypted) {
          const dec = await decryptPayloadText(authUser.id, {
            _id: String(raw._id),
            senderId: String(raw.senderId || ""),
            receiverId: String(raw.receiverId || ""),
            roomId: expectedRoom,
            senderDeviceId: raw.senderDeviceId || null,
            clientMsgId: raw.clientMsgId ? String(raw.clientMsgId) : null,
            editedAt: raw.editedAt || null,
            isEncrypted: true,
            encryptedPayloads: Array.isArray(raw.encryptedPayloads)
              ? raw.encryptedPayloads
              : [],
          });
          if (dec) {
            m.text = dec.text;
            if (dec.mediaDescriptor) {
              m.mediaDescriptor = dec.mediaDescriptor as EncryptedMediaDescriptor;
            }
            usableMapped.push(m);
          } else if (raw.type && raw.type !== "text") {
            m.text =
              raw.type === "image"
                ? "📷 Photo"
                : raw.type === "video"
                  ? "🎥 Video"
                  : raw.type === "audio"
                    ? "🎤 Voice message"
                    : raw.type === "document"
                      ? "📄 Document"
                      : "";
            usableMapped.push(m);
          } else if (raw.isDeleted) {
            usableMapped.push(m);
          }
          decryptedInChunk += 1;
          if (decryptedInChunk >= 8) {
            decryptedInChunk = 0;
            await new Promise<void>((r) => setTimeout(r, 0));
          }
        } else {
          usableMapped.push(m);
        }
      }
      if (undeliveredIncomingIds.length) {
        void ackMessagesDelivered(token, undeliveredIncomingIds);
      }
      const olderResolved = new Map<string, string>();
      for (const cm of listDataRef.current) {
        if (cm._id && cm.text) olderResolved.set(String(cm._id), cm.text);
      }
      for (const um of usableMapped) {
        if (um._id && um.text) olderResolved.set(String(um._id), um.text);
      }
      for (let i = 0; i < usableMapped.length; i += 1) {
        const um = usableMapped[i];
        const rawMatch = rawOlderScoped.find((r) => String(r._id) === um._id);
        const rtObj = rawMatch?.replyTo || um.replyTo;
        if (rtObj && typeof rtObj === "object" && rtObj._id && !rtObj.isDeleted && !String(rtObj.text || "").trim()) {
          const qt = await resolveReplyQuoteText(authUser.id, targetPeerId, expectedRoom, rtObj, olderResolved);
          if (qt && um.replyTo) {
            um.replyTo = { ...um.replyTo, text: qt };
          }
        }
      }
      hasMoreOlderRef.current = older.length >= HISTORY_PAGE_SIZE;
      oldestLoadedAtRef.current = olderMinAt;
      if (!usableMapped.length) return;
      setMessages((prev) => {
        const byId = new Map(prev.map((m) => [m._id, m]));
        for (const m of usableMapped) {
          if (!byId.has(m._id)) byId.set(m._id, m);
        }
        return Array.from(byId.values()).sort(compareMessagesChronologically);
      });
      setMutationTick((t) => t + 1);
    } catch {
      /* keep existing history on failure; retry on next scroll */
    } finally {
      loadingOlderRef.current = false;
      if (activePeerIdRef.current === targetPeerId) setLoadingOlder(false);
    }
  }, [peerId]);

  const jumpToRepliedMessage = useCallback(
    (messageId: string) => {
      const index = listDataRef.current.findIndex(
        (m) => String(m._id) === String(messageId),
      );
      if (index < 0) {
        showAlert({
          title: "Can't find message",
          message: "This message is no longer available in the chat.",
          icon: "alert-circle",
        });
        return;
      }
      try {
        flatListRef.current?.scrollToIndex({
          index,
          animated: true,
          viewPosition: 0.35,
        });
      } catch {
        /* onScrollToIndexFailed handles retry */
      }
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      setHighlightedMessageId(String(messageId));
      highlightTimerRef.current = setTimeout(() => {
        setHighlightedMessageId(null);
      }, 1400);
    },
    [showAlert],
  );

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      // Otherwise a pending typing emit fires after leaving the thread
      if (typingTimeout.current) clearTimeout(typingTimeout.current);
      if (readEmitTimerRef.current) clearTimeout(readEmitTimerRef.current);
      for (const timer of pendingSendTimersRef.current.values()) {
        clearTimeout(timer);
      }
      pendingSendTimersRef.current.clear();
      pendingOutboxRef.current.clear();
      realtimeIdsRef.current.clear();
    };
  }, []);

  useEffect(() => {
    if (readEmitTimerRef.current) {
      clearTimeout(readEmitTimerRef.current);
      readEmitTimerRef.current = null;
    }
    lastReadEmitAtRef.current = 0;
    for (const timer of pendingSendTimersRef.current.values()) {
      clearTimeout(timer);
    }
    pendingSendTimersRef.current.clear();
    pendingOutboxRef.current.clear();
    realtimeIdsRef.current.clear();
    deferredMessagesRef.current = null;
    messagesLatestAtRef.current = 0;
    oldestLoadedAtRef.current = null;
    hasMoreOlderRef.current = true;
    loadingOlderRef.current = false;
    setLoadingOlder(false);
    setScrolledUp(false);
    setUnseenBelowCount(0);
    isNearBottomRef.current = true;
    setIsTyping(false);
    setReplyingTo(null);
    setSelectedMessages([]);

    const cached =
      peerId && user?.id
        ? getCachedThread(peerId, user.id, user.email)
        : [];
    setMessages(cached);
    setLoading(cached.length === 0);
  }, [peerId, user?.id, user?.email]);

  useEffect(() => {
    if (!peerId || !user?.id || !user?.email || !messages.length) return;
    const expectedRoom = canonicalRoomId(user.id, peerId);
    if (messages.some((m) => m.roomId !== expectedRoom)) return;
    schedulePersistThread(
      peerId,
      messages as CachedChatMsg[],
      user.email,
      expectedRoom,
    );
  }, [peerId, user?.id, user?.email, messages]);

  useEffect(() => {
    setThreadCacheAccount(user?.email);
  }, [user?.email]);

  // Register active conversation peer synchronously so SocketContext knows this chat is open
  useEffect(() => {
    if (!peerId) return;
    setActiveChatPeer(peerId);
    return () => {
      setActiveChatPeer(null);
    };
  }, [peerId, setActiveChatPeer]);

  // Keep a synchronous live chat:message handler active from frame 1 (zero async bind gap)
  const scheduleEmitReadRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    const myUid = user?.id ? String(user.id).trim() : "";
    const chatId = peerId;
    const accountEmail = user?.email;
    const expectedRoom = myUid && chatId ? canonicalRoomId(myUid, chatId) : "";

    const handleLiveMsg = (msg: any) => {
      if (!myUid || !chatId || activePeerIdRef.current !== chatId) return;
      if (!belongsToConversation(msg, myUid, chatId)) return;

      const incoming = applyKnownReceipts(mapMsg(msg, myUid, expectedRoom));
      realtimeIdsRef.current.add(incoming._id);
      const clientMsgId = msg.clientMsgId;
      if (clientMsgId) {
        const cid = String(clientMsgId);
        const t = pendingSendTimersRef.current.get(cid);
        if (t) {
          clearTimeout(t);
          pendingSendTimersRef.current.delete(cid);
        }
        pendingOutboxRef.current.delete(cid);
      }
      const fs = friendshipStatusRef.current;
      if (fs?.iBlocked && incoming.sender === "other") return;
      if (incoming.undelivered && incoming.sender === "other") return;

      setMessages((prev) => {
        if (prev.some((m) => m._id === incoming._id)) return prev;

        let resolvedIncoming = incoming;
        if (
          resolvedIncoming.replyTo?._id &&
          !resolvedIncoming.replyTo.isDeleted &&
          !String(resolvedIncoming.replyTo.text || "").trim()
        ) {
          const parentMsg = prev.find((m) => m._id === resolvedIncoming.replyTo!._id);
          if (parentMsg?.text) {
            resolvedIncoming = {
              ...resolvedIncoming,
              replyTo: { ...resolvedIncoming.replyTo, text: parentMsg.text },
            };
          }
        }

        let next: ChatMsg[];
        if (clientMsgId) {
          const idx = prev.findIndex((m) => m._id === clientMsgId);
          if (idx !== -1) {
            const prevMsg = prev[idx];
            const isPlaceholder = (t?: string) =>
              t === "Waiting for this message" ||
              t === "Message unavailable" ||
              t === "New message";
            const preservedText =
              prevMsg.text &&
              !isPlaceholder(prevMsg.text) &&
              (!resolvedIncoming.text || isPlaceholder(resolvedIncoming.text))
                ? prevMsg.text
                : resolvedIncoming.text;
            if (preservedText !== resolvedIncoming.text && myUid && resolvedIncoming._id && resolvedIncoming.isEncrypted) {
              void cacheSentPlaintext(myUid, resolvedIncoming._id, JSON.stringify({ text: preservedText }));
            }
            next = [...prev];
            next[idx] = {
              ...resolvedIncoming,
              text: preservedText,
              localImageUri: prevMsg.localImageUri || resolvedIncoming.localImageUri,
              localVoiceUri: prevMsg.localVoiceUri || resolvedIncoming.localVoiceUri,
              mediaThumb: resolvedIncoming.mediaThumb || prevMsg.mediaThumb,
              viewOnce: !!(resolvedIncoming.viewOnce || prevMsg.viewOnce),
              viewOnceOpened: !!(
                resolvedIncoming.viewOnceOpened || prevMsg.viewOnceOpened
              ),
              replyTo: resolvedIncoming.replyTo || prevMsg.replyTo,
            };
          } else {
            next = [...prev, resolvedIncoming];
          }
        } else {
          next = [...prev, resolvedIncoming];
        }

        const lastAt = prev.length ? prev[prev.length - 1].createdAt || 0 : 0;
        if ((incoming.createdAt || 0) < lastAt && next.length > 1) {
          next.sort(compareMessagesChronologically);
        }

        if (menuOpenRef.current) {
          deferredMessagesRef.current = next;
          return prev;
        }
        if (accountEmail && expectedRoom) {
          schedulePersistThread(
            chatId,
            next.slice(-HISTORY_PAGE_SIZE) as CachedChatMsg[],
            accountEmail,
            expectedRoom,
          );
        }
        return next;
      });

      if (incoming.createdAt) {
        messagesLatestAtRef.current = Math.max(
          messagesLatestAtRef.current,
          incoming.createdAt,
        );
      }
      if (
        incoming.sender === "other" &&
        incoming.type === "image" &&
        incoming.mediaUrl &&
        !incoming.viewOnce
      ) {
        prefetchChatImage(incoming.mediaUrl);
      }
      if (
        incoming.sender === "other" &&
        !incoming.undelivered &&
        !isNearBottomRef.current
      ) {
        setUnseenBelowCount((n) => n + 1);
      }
      if (
        !incoming.undelivered &&
        incoming.sender === "other" &&
        AppState.currentState === "active"
      ) {
        scheduleEmitReadRef.current?.();
      }
    };

    handleIncomingMessageRef.current = handleLiveMsg;
    return subscribeChatMessage(handleLiveMsg);
  }, [peerId, user?.id, user?.email, subscribeChatMessage]);

  // Live metadata sync (reactions, edits, pins, disappearing timer)
  useEffect(() => {
    const myUid = String(user?.id || "");
    if (!peerId || !myUid) return;
    const expectedRoom = canonicalRoomId(myUid, peerId);
    void getAuthToken().then((tk) => {
      if (!tk) return;
      void fetchConversationMeta(tk, peerId)
        .then((meta) => {
          setPinnedIds(Array.isArray(meta.pinnedMessageIds) ? meta.pinnedMessageIds : []);
          setDisappearingTtlSec(Number(meta.disappearingTtlSec) || 0);
        })
        .catch(() => {});
    });
    return subscribeChatEvent((event, payload) => {
      if (String(payload?.roomId || "") !== expectedRoom) return;
      if (event === "chat:reacted") {
        setMessages((prev) =>
          prev.map((m) =>
            m._id === String(payload.messageId)
              ? { ...m, reactions: Array.isArray(payload.reactions) ? payload.reactions : [] }
              : m,
          ),
        );
        setMutationTick((t) => t + 1);
      } else if (event === "chat:edited") {
        const applyEdit = (newText: string) => {
          setMessages((prev) =>
            prev.map((m) =>
              m._id === String(payload.messageId)
                ? { ...m, text: newText, editedAt: payload.editedAt || new Date().toISOString() }
                : m,
            ),
          );
          setMutationTick((t) => t + 1);
        };
        if (payload.isEncrypted && Array.isArray(payload.encryptedPayloads) && payload.encryptedPayloads.length) {
          const editTs = payload.editedAt || new Date().toISOString();
          void decryptDirectMessage(myUid, {
            _id: String(payload.messageId),
            editedAt: editTs,
            senderId: payload.senderId ? String(payload.senderId) : undefined,
            receiverId: payload.receiverId ? String(payload.receiverId) : undefined,
            senderDeviceId: payload.senderDeviceId ? String(payload.senderDeviceId) : null,
            roomId: expectedRoom,
            isEncrypted: true,
            encryptedPayloads: payload.encryptedPayloads,
          })
            .then((pt) => {
              if (!pt) return;
              try {
                const parsed = JSON.parse(pt);
                applyEdit(String(parsed?.text ?? pt));
              } catch {
                applyEdit(pt);
              }
            })
            .catch(() => {});
        } else if (typeof payload.text === "string") {
          applyEdit(payload.text);
        }
      } else if (event === "chat:pinned") {
        setPinnedIds(Array.isArray(payload.pinnedMessageIds) ? payload.pinnedMessageIds : []);
        setMutationTick((t) => t + 1);
      } else if (event === "chat:disappearing") {
        setDisappearingTtlSec(Number(payload.ttlSec) || 0);
        setMutationTick((t) => t + 1);
      }
    });
  }, [peerId, user?.id, subscribeChatEvent]);

  const replyTargetId = (m: ChatMsg | null | undefined) =>
    m && /^[0-9a-f]{24}$/i.test(String(m._id)) ? String(m._id) : null;

  const sanitizeReplyQuote = (
    m: ChatMsg | null | undefined,
  ): ChatMsg | undefined => {
    if (!m) return undefined;
    if (m.viewOnce) {
      return {
        ...m,
        mediaUrl: null,
        localImageUri: undefined,
      };
    }
    // Audio replies must never carry an image thumb
    if (m.type === "audio" || m.localVoiceUri) {
      return {
        ...m,
        type: "audio",
        localImageUri: undefined,
      };
    }
    return m;
  };

  const handleReplyToMessage = useCallback((m: ChatMsg) => {
    setReplyingTo(sanitizeReplyQuote(m) || m);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  const handleImagePress = useCallback((uri: string) => {
    setFullScreenImage({ uri });
  }, []);

  const handleToggleSelect = useCallback((msgId: string) => {
    setSelectedMessages((p) =>
      p.includes(msgId) ? p.filter((x) => x !== msgId) : [...p, msgId],
    );
  }, []);

  const openViewOncePhoto = useCallback(
    async (m: ChatMsg) => {
      if (!m.viewOnce || m.viewOnceOpened || m.sender === "me") return;
      if (!/^[0-9a-f]{24}$/i.test(String(m._id))) return;

      // Prefer REST (reliable); also notify via socket for sender sync
      try {
        const token = await getAuthToken();
        if (!token) return;
        const res: any = await apiRequest(
          `/api/chat/view-once/${m._id}`,
          token,
          {
            method: "POST",
            body: JSON.stringify({}),
          },
        );
        const uri = resolveMediaUrl(res?.mediaUrl) || res?.mediaUrl || "";
        if (!uri) {
          setMessages((prev) =>
            prev.map((msg) =>
              msg._id === m._id
                ? {
                    ...msg,
                    viewOnceOpened: true,
                    mediaUrl: null,
                    localImageUri: undefined,
                  }
                : msg,
            ),
          );
          return;
        }
        setFullScreenImage({ uri, messageId: String(m._id), viewOnce: true });
        setMessages((prev) =>
          prev.map((msg) =>
            msg._id === m._id
              ? {
                  ...msg,
                  viewOnceOpened: true,
                  mediaUrl: null,
                  localImageUri: undefined,
                }
              : msg,
          ),
        );
      } catch (e: any) {
        const already =
          e?.code === "ALREADY_OPENED" ||
          e?.status === 410 ||
          /already opened/i.test(String(e?.message || ""));
        setMessages((prev) =>
          prev.map((msg) =>
            msg._id === m._id
              ? {
                  ...msg,
                  viewOnceOpened: true,
                  mediaUrl: null,
                  localImageUri: undefined,
                }
              : msg,
          ),
        );
        if (!already) {
          showAlert({
            title: "Could not open photo",
            message: e?.message || "Please try again.",
            icon: "eye-off",
          });
        }
      }
    },
    [showAlert],
  );

  const closeFullScreenImage = () => {
    setFullScreenImage(null);
  };

  /**
   * Send a text message over the live socket, or fall back to REST when the
   * shared socket isn't connected yet (e.g. cold start) so the message still
   * goes out immediately instead of sitting stuck on "pending".
   */
  const deliverTextMessage = useCallback(
    async (optId: string, text: string, replyToId: string | null) => {
      const targetPeerId = peerId;
      // Record in per-conversation outbox so reconnect flushes unsent text with same clientMsgId
      if (!pendingOutboxRef.current.has(optId)) {
        pendingOutboxRef.current.set(optId, {
          peerId: targetPeerId,
          text,
          replyToId,
          createdAt: Date.now(),
        });
      }
      const clearSendTimer = () => {
        const prevTimer = pendingSendTimersRef.current.get(optId);
        if (prevTimer) {
          clearTimeout(prevTimer);
          pendingSendTimersRef.current.delete(optId);
        }
      };
      const token = await getAuthToken();
      const myUid = String(user?.id || "");
      // Pre-cache outgoing plaintext by clientMsgId before ack / socket echo arrives
      if (myUid && optId) {
        void cacheSentPlaintextByClientMsgId(myUid, optId, JSON.stringify({ text }));
      }
      // End-to-End Encrypt outgoing text using Signal X3DH + Double Ratchet
      const encrypted =
        token && myUid && targetPeerId
          ? await encryptDirectMessage(myUid, targetPeerId, JSON.stringify({ text }), token, {
              clientMsgId: optId,
            })
          : null;
      const wirePayload = encrypted
        ? {
            receiverId: targetPeerId,
            text: "",
            type: "text",
            replyTo: replyToId,
            clientMsgId: optId,
            isEncrypted: true,
            encryptionVersion: encrypted.encryptionVersion,
            senderDeviceId: encrypted.senderDeviceId,
            encryptedPayloads: encrypted.encryptedPayloads,
          }
        : {
            receiverId: targetPeerId,
            text,
            type: "text",
            replyTo: replyToId,
            clientMsgId: optId,
          };

      const sock = socketRef.current;
      if (sock?.connected) {
        clearSendTimer();
        const timer = setTimeout(() => {
          pendingSendTimersRef.current.delete(optId);
          if (activePeerIdRef.current !== targetPeerId) return;
          setMessages((prev) =>
            prev.map((m) =>
              m._id === optId && m.pending
                ? { ...m, pending: false, failed: true }
                : m,
            ),
          );
          void enqueueOutboxMessage({
            userId: myUid,
            clientMsgId: optId,
            conversationType: "direct",
            targetId: targetPeerId,
            payload: wirePayload,
          });
        }, SEND_ACK_TIMEOUT_MS);
        pendingSendTimersRef.current.set(optId, timer);

        sock.emit(
          "chat:message",
          wirePayload,
          (ack?: { ok?: boolean; message?: any; code?: string }) => {
            if (activePeerIdRef.current !== targetPeerId) return;
            clearSendTimer();
            if (ack?.ok && ack.message) {
              pendingOutboxRef.current.delete(optId);
              void removeOutboxMessage(optId);
              if (encrypted && myUid && ack.message._id) {
                void cacheSentPlaintext(myUid, String(ack.message._id), JSON.stringify({ text }));
              }
              handleIncomingMessageRef.current?.({
                ...ack.message,
                ...(encrypted ? { text } : null),
              });
              return;
            }
            if (ack && ack.ok === false) {
              pendingOutboxRef.current.delete(optId);
              void removeOutboxMessage(optId);
              setMessages((prev) =>
                prev.map((m) =>
                  m._id === optId ? { ...m, pending: false, failed: true } : m,
                ),
              );
            }
          },
        );
        return;
      }
      try {
        if (!token) throw new Error("Not authenticated");
        const saved = await apiRequest("/api/chat/send", token, {
          method: "POST",
          body: JSON.stringify(wirePayload),
        });
        clearSendTimer();
        pendingOutboxRef.current.delete(optId);
        void removeOutboxMessage(optId);
        if (encrypted && myUid && saved?._id) {
          void cacheSentPlaintext(myUid, String(saved._id), JSON.stringify({ text }));
        }
        if (activePeerIdRef.current !== targetPeerId) return;
        handleIncomingMessageRef.current?.({
          ...saved,
          ...(encrypted ? { text } : null),
          clientMsgId: optId,
        });
      } catch (e: any) {
        clearSendTimer();
        const status = Number(e?.status || 0);
        if (status >= 400 && status < 500) {
          pendingOutboxRef.current.delete(optId);
        } else {
          void enqueueOutboxMessage({
            userId: myUid,
            clientMsgId: optId,
            conversationType: "direct",
            targetId: targetPeerId,
            payload: wirePayload,
          });
        }
        console.error("Send message failed", e);
        if (activePeerIdRef.current !== targetPeerId) return;
        if (e?.code === "DAILY_CHAT_LIMIT") {
          setChatAccess((prev) =>
            prev
              ? {
                  ...prev,
                  ok: false,
                  code: "DAILY_CHAT_LIMIT",
                  canChat: false,
                  hasActiveSession: false,
                  message: e?.message || prev.message,
                }
              : prev,
          );
          openDailyChatPassRef.current({ message: e?.message });
        }
        setMessages((prev) =>
          prev.map((m) =>
            m._id === optId ? { ...m, pending: false, failed: true } : m,
          ),
        );
      }
    },
    [peerId],
  );

  const retryFailedMessage = useCallback(
    (msg: ChatMsg) => {
      if (!msg.failed || msg.sender !== "me" || msg.type !== "text") return;
      setMessages((prev) =>
        prev.map((m) =>
          m._id === msg._id ? { ...m, failed: false, pending: true } : m,
        ),
      );
      void deliverTextMessage(
        msg._id,
        msg.text,
        msg.replyTo && /^[0-9a-f]{24}$/i.test(String(msg.replyTo._id))
          ? String(msg.replyTo._id)
          : null,
      );
    },
    [deliverTextMessage],
  );

  /**
   * Stable renderItem so typing / unrelated state changes don't rebuild every
   * bubble. MessageItem is memoized, so identity here matters.
   */
  const renderMessageItem = useCallback(
    ({ item, index }: { item: ChatMsg; index: number }) => {
      const prevAbove = listDataRef.current[index + 1];
      const isSenderChange = !!prevAbove && prevAbove.sender !== item.sender;
      return (
        <MessageItem
          item={item}
          onReply={handleReplyToMessage}
          onJumpToReply={jumpToRepliedMessage}
          onImagePress={handleImagePress}
          onViewOnceOpen={openViewOncePhoto}
          onToggleSelect={handleToggleSelect}
          onRetry={retryFailedMessage}
          isSelected={selectedMessageSet.has(item._id)}
          selectionMode={selectionMode}
          highlighted={highlightedMessageId === item._id}
          otherName={displayName || "User"}
          imgBubbleWidth={imgBubbleWidth}
          bubbleMaxWidth={bubbleMaxWidth}
          isSenderChange={isSenderChange}
        />
      );
    },
    [
      handleReplyToMessage,
      jumpToRepliedMessage,
      handleImagePress,
      openViewOncePhoto,
      handleToggleSelect,
      retryFailedMessage,
      selectedMessageSet,
      selectionMode,
      highlightedMessageId,
      displayName,
      imgBubbleWidth,
      bubbleMaxWidth,
    ],
  );

  const keyExtractMessage = useCallback((item: ChatMsg) => item._id, []);

  // Block screenshots / screen recording while a view-once photo is visible
  const protectViewOnceCapture =
    !!fullScreenImage?.viewOnce || (!!pendingPhoto && pendingViewOnce);

  useEffect(() => {
    if (!protectViewOnceCapture) return;

    let cancelled = false;
    const key = "view-once";

    const enable = async () => {
      try {
        const available = await ScreenCapture.isAvailableAsync();
        if (!available || cancelled) return;
        await ScreenCapture.preventScreenCaptureAsync(key);
        if (Platform.OS === "ios") {
          await ScreenCapture.enableAppSwitcherProtectionAsync(0.85);
        }
      } catch (e) {
        console.warn("View-once capture protection failed", e);
      }
    };

    enable();

    // If a screenshot somehow still fires, close the open view-once immediately
    let subscription: { remove: () => void } | null = null;
    try {
      subscription = ScreenCapture.addScreenshotListener(() => {
        if (fullScreenImageRef.current?.viewOnce) {
          setFullScreenImage(null);
          showAlert({
            title: "Not allowed",
            message:
              "Screenshots and recordings aren't allowed for view once photos.",
            icon: "eye-off",
          });
        }
      });
    } catch {
      // Screenshot listener may need permissions on older Android; blocking still applies
    }

    return () => {
      cancelled = true;
      subscription?.remove();
      ScreenCapture.allowScreenCaptureAsync(key).catch(() => {});
      if (Platform.OS === "ios") {
        ScreenCapture.disableAppSwitcherProtectionAsync().catch(() => {});
      }
    };
  }, [protectViewOnceCapture, showAlert]);

  // WhatsApp: clear list/tab badge as soon as this thread is open
  useEffect(() => {
    if (!id) return;
    markChatAsRead(String(id));
    try {
      clearConversation(String(id));
    } catch {
      /* push module optional */
    }
  }, [id, markChatAsRead, clearConversation]);

  // ── Load history & Setup Socket.IO ──────────────────────────────
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    const boundHandlers: Array<[string, (...args: any[]) => void]> = [];
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let onConnectHandler: (() => void) | null = null;

    const init = async () => {
      const token = await getAuthToken();
      const authUser = await getCurrentAuthUser();
      if (!token || !authUser || cancelled) return;

      const chatId = peerId;
      const accountEmail = authUser.email || user?.email;
      const expectedRoom = canonicalRoomId(authUser.id, chatId);
      setThreadCacheAccount(accountEmail);

      let hadLocal = getCachedThread(chatId, authUser.id, accountEmail).length > 0;
      if (!hadLocal) {
        const disk = await hydrateThreadFromDisk(
          chatId,
          (raw, myUid) => (raw as any[]).map((m) => mapMsg(m, myUid, expectedRoom)),
          authUser.id,
          accountEmail,
        );
        if (disk?.length && !cancelled) {
          setMessages(disk as ChatMsg[]);
          setLoading(false);
          hadLocal = true;
        }
      }

      // History loads alongside the live socket, never in front of it — a
      // slow server must not hold back live messages, ticks or photo sends.
      let historyLoaded = false;
      let historyInFlight = false;
      let syncAfterHistory = false;
      let loadHistory = async () => {};
      let syncMissed = async () => {};
      loadHistory = async () => {
        if (historyInFlight || historyLoaded || cancelled) return;
        historyInFlight = true;
        if (!hadLocal) setLoading(true);
        try {
          const history: any[] = await apiRequest(
            `/api/chat/history/${chatId}?limit=${HISTORY_PAGE_SIZE}&markRead=1`,
            token,
          );
          if (cancelled || activePeerIdRef.current !== chatId) return;
          if (!Array.isArray(history)) throw new Error("Bad history payload");
          historyLoaded = true;
          const isPlaceholderMsg = (t?: string) =>
            !t ||
            t === "Waiting for this message" ||
            t === "Message unavailable" ||
            t === "New message";
          const localTextLookup = new Map<string, string>();
          for (const cm of [
            ...getCachedThread(chatId, authUser.id, accountEmail),
            ...listDataRef.current,
          ]) {
            if (cm._id && cm.text && !isPlaceholderMsg(cm.text)) {
              localTextLookup.set(String(cm._id), cm.text);
            }
          }
          const scoped = history
            .filter((m) => belongsToConversation(m, authUser.id, chatId))
            .slice()
            .sort((a, b) => {
              const ta = a?.createdAt ? new Date(a.createdAt).getTime() : 0;
              const tb = b?.createdAt ? new Date(b.createdAt).getTime() : 0;
              return ta - tb;
            });
          const rawOldestAt = scoped.length
            ? scoped.reduce((min, m) => {
                const t = m?.createdAt ? new Date(m.createdAt).getTime() : NaN;
                return Number.isFinite(t) ? Math.min(min, t) : min;
              }, Infinity)
            : null;
          const rawNewestAt = scoped.reduce((max, m) => {
            const t = m?.createdAt ? new Date(m.createdAt).getTime() : NaN;
            return Number.isFinite(t) ? Math.max(max, t) : max;
          }, 0);
          const undeliveredIncomingIds: string[] = [];
          const decryptedRaw: any[] = [];
          let encryptedCountInSlice = 0;
          let sentResetForHistory = false;
          for (let i = 0; i < scoped.length; i += 1) {
            const raw = scoped[i];
            if (
              String(raw.receiverId) === String(authUser.id) &&
              raw.delivered !== true &&
              !raw.undelivered &&
              raw._id
            ) {
              undeliveredIncomingIds.push(String(raw._id));
            }
            if (raw.isEncrypted) {
              const pt = await decryptDirectMessage(authUser.id, {
                _id: String(raw._id),
                senderId: String(raw.senderId),
                receiverId: String(raw.receiverId),
                roomId: expectedRoom,
                senderDeviceId: raw.senderDeviceId,
                clientMsgId: raw.clientMsgId ? String(raw.clientMsgId) : null,
                editedAt: raw.editedAt || null,
                isEncrypted: true,
                encryptedPayloads: Array.isArray(raw.encryptedPayloads)
                  ? raw.encryptedPayloads
                  : [],
              }).catch(() => null);
              if (pt) {
                try {
                  const parsed = JSON.parse(pt);
                  decryptedRaw.push({
                    ...raw,
                    text: String(parsed?.text ?? pt),
                    ...(parsed?.mediaDescriptor ? { mediaDescriptor: parsed.mediaDescriptor } : {}),
                  });
                } catch {
                  decryptedRaw.push({ ...raw, text: pt });
                }
              } else {
                const preserved =
                  localTextLookup.get(String(raw._id)) ||
                  (raw.clientMsgId ? localTextLookup.get(String(raw.clientMsgId)) : undefined);
                if (preserved) {
                  void cacheSentPlaintext(
                    authUser.id,
                    String(raw._id),
                    JSON.stringify({ text: preserved }),
                  );
                  decryptedRaw.push({ ...raw, text: preserved });
                } else if (raw.type && raw.type !== "text") {
                  const fallbackText =
                    raw.type === "image"
                      ? "📷 Photo"
                      : raw.type === "video"
                        ? "🎥 Video"
                        : raw.type === "audio"
                          ? "🎤 Voice message"
                          : raw.type === "document"
                            ? "📄 Document"
                            : "";
                  decryptedRaw.push({ ...raw, text: fallbackText });
                } else if (raw.isDeleted) {
                  decryptedRaw.push(raw);
                } else if (!sentResetForHistory && String(raw.senderId) !== String(authUser.id)) {
                  sentResetForHistory = true;
                  try {
                    socketRef.current?.emit("e2ee:session-reset", {
                      toUserId: String(raw.senderId),
                    });
                  } catch {
                    /* ignore */
                  }
                }
              }
              encryptedCountInSlice += 1;
              if (encryptedCountInSlice >= 8 && i + 1 < scoped.length) {
                encryptedCountInSlice = 0;
                await new Promise<void>((r) => setTimeout(r, 0));
              }
            } else {
              decryptedRaw.push(raw);
            }
          }
          if (undeliveredIncomingIds.length) {
            void ackMessagesDelivered(token, undeliveredIncomingIds);
          }
          const historyResolved = new Map<string, string>(localTextLookup);
          for (const row of decryptedRaw) {
            if (row._id && row.text && !isPlaceholderMsg(row.text)) {
              historyResolved.set(String(row._id), String(row.text));
            }
          }
          for (const row of decryptedRaw) {
            if (
              row.replyTo &&
              typeof row.replyTo === "object" &&
              row.replyTo._id &&
              !row.replyTo.isDeleted &&
              !String(row.replyTo.text || "").trim()
            ) {
              const qt = await resolveReplyQuoteText(
                authUser.id,
                chatId,
                expectedRoom,
                row.replyTo,
                historyResolved,
              );
              if (qt) row.replyTo = { ...row.replyTo, text: qt };
            }
          }
          const mapped = decryptedRaw.map((m) => mapMsg(m, authUser.id, expectedRoom));
          oldestLoadedAtRef.current =
            rawOldestAt !== null && Number.isFinite(rawOldestAt) ? rawOldestAt : null;
          hasMoreOlderRef.current = history.length >= HISTORY_PAGE_SIZE;
          const newestServerAt = rawNewestAt;
          // Authoritative server truth: preserve existing decrypted text and monotonic blue ticks
          setMessages((prev) => {
            const prevById = new Map<string, ChatMsg>();
            for (const p of prev) prevById.set(p._id, p);
            const byId = new Map<string, ChatMsg>();
            for (const rawM of mapped) {
              const m = applyKnownReceipts(rawM);
              const existing = prevById.get(m._id);
              const nextRead = !!(m.read || existing?.read);
              const nextDelivered = !!(m.delivered || existing?.delivered || nextRead);
              if (
                existing &&
                !isPlaceholderMsg(existing.text) &&
                isPlaceholderMsg(m.text)
              ) {
                byId.set(m._id, {
                  ...m,
                  text: existing.text,
                  delivered: nextDelivered,
                  read: nextRead,
                });
              } else {
                byId.set(m._id, {
                  ...m,
                  delivered: nextDelivered,
                  read: nextRead,
                });
              }
            }
            for (const m of prev) {
              if (m.roomId !== expectedRoom) continue;
              if (byId.has(m._id)) continue;
              const isLocalInFlight = Boolean(m.pending || m.failed);
              const isNewerRealtime =
                newestServerAt > 0 && (m.createdAt || 0) > newestServerAt;
              const isLiveRealtime = realtimeIdsRef.current.has(m._id);
              if (isLocalInFlight || isNewerRealtime || isLiveRealtime) {
                byId.set(m._id, m);
              }
            }
            return Array.from(byId.values()).sort(compareMessagesChronologically);
          });
          messagesLatestAtRef.current = Math.max(
            messagesLatestAtRef.current,
            newestServerAt,
          );
          if (mapped.length) {
            schedulePersistThread(
              chatId,
              mapped as CachedChatMsg[],
              accountEmail,
              expectedRoom,
            );
            if (isNearBottomRef.current) {
              requestAnimationFrame(() => scrollToLatest(false));
            }
          } else if (realtimeIdsRef.current.size === 0) {
            void clearThreadCache(accountEmail, chatId);
          }
          for (const raw of scoped.slice(-12)) {
            if (raw?.type === "image" && raw.mediaUrl && !raw.viewOnce) {
              prefetchChatImage(resolveMediaUrl(raw.mediaUrl) || raw.mediaUrl);
            }
          }
        } catch (e) {
          if (!hadLocal) console.error("Failed to load history", e);
        } finally {
          historyInFlight = false;
          if (!cancelled) setLoading(false);
          if (syncAfterHistory && !cancelled) {
            syncAfterHistory = false;
            void syncMissed();
          }
        }
      };

      // WhatsApp: one shared socket (SocketContext) — no second connection
      const socket = globalSocket;
      if (!socket) {
        void loadHistory();
        return;
      }
      socketRef.current = socket;

      syncMissed = async () => {
        try {
          const afterMs = messagesLatestAtRef.current || 0;
          const afterIso = new Date(Math.max(afterMs - 1000, 0)).toISOString();
          const poll: any[] = await apiRequest(
            `/api/chat/poll/${chatId}?after=${encodeURIComponent(afterIso)}&markRead=1`,
            token,
          ).catch(() => []);
          if (
            cancelled ||
            activePeerIdRef.current !== chatId ||
            !Array.isArray(poll) ||
            !poll.length
          )
            return;
          const isPlaceholderPoll = (t?: string) =>
            !t ||
            t === "Waiting for this message" ||
            t === "Message unavailable" ||
            t === "New message";
          const localPollLookup = new Map<string, string>();
          for (const cm of [
            ...getCachedThread(chatId, authUser.id, accountEmail),
            ...listDataRef.current,
          ]) {
            if (cm._id && cm.text && !isPlaceholderPoll(cm.text)) {
              localPollLookup.set(String(cm._id), cm.text);
            }
          }
          const pollAckIds: string[] = [];
          const sortedPoll = poll
            .filter((raw) => belongsToConversation(raw, authUser.id, chatId))
            .slice()
            .sort((a, b) => {
              const ta = a?.createdAt ? new Date(a.createdAt).getTime() : 0;
              const tb = b?.createdAt ? new Date(b.createdAt).getTime() : 0;
              return ta - tb;
            });
          const rawPollMaxAt = sortedPoll.reduce((max, raw) => {
            const t = raw?.createdAt ? new Date(raw.createdAt).getTime() : NaN;
            return Number.isFinite(t) ? Math.max(max, t) : max;
          }, messagesLatestAtRef.current || 0);
          const decryptedPoll: any[] = [];
          let sentResetForPoll = false;
          for (const raw of sortedPoll) {
            if (
              String(raw.receiverId) === String(authUser.id) &&
              raw.delivered !== true &&
              !raw.undelivered &&
              raw._id
            ) {
              pollAckIds.push(String(raw._id));
            }
            if (raw.isEncrypted) {
              const pt = await decryptDirectMessage(authUser.id, {
                _id: String(raw._id),
                senderId: String(raw.senderId),
                receiverId: String(raw.receiverId),
                roomId: expectedRoom,
                senderDeviceId: raw.senderDeviceId,
                clientMsgId: raw.clientMsgId ? String(raw.clientMsgId) : null,
                editedAt: raw.editedAt || null,
                isEncrypted: true,
                encryptedPayloads: Array.isArray(raw.encryptedPayloads)
                  ? raw.encryptedPayloads
                  : [],
              }).catch(() => null);
              if (pt) {
                try {
                  const parsed = JSON.parse(pt);
                  decryptedPoll.push({
                    ...raw,
                    text: String(parsed?.text ?? pt),
                    ...(parsed?.mediaDescriptor ? { mediaDescriptor: parsed.mediaDescriptor } : {}),
                  });
                } catch {
                  decryptedPoll.push({ ...raw, text: pt });
                }
              } else {
                const preserved =
                  localPollLookup.get(String(raw._id)) ||
                  (raw.clientMsgId ? localPollLookup.get(String(raw.clientMsgId)) : undefined);
                if (preserved) {
                  void cacheSentPlaintext(
                    authUser.id,
                    String(raw._id),
                    JSON.stringify({ text: preserved }),
                  );
                  decryptedPoll.push({ ...raw, text: preserved });
                } else if (raw.type && raw.type !== "text") {
                  const fallbackText =
                    raw.type === "image"
                      ? "📷 Photo"
                      : raw.type === "video"
                        ? "🎥 Video"
                        : raw.type === "audio"
                          ? "🎤 Voice message"
                          : raw.type === "document"
                            ? "📄 Document"
                            : "";
                  decryptedPoll.push({ ...raw, text: fallbackText });
                } else if (raw.isDeleted) {
                  decryptedPoll.push(raw);
                } else if (!sentResetForPoll && String(raw.senderId) !== String(authUser.id)) {
                  sentResetForPoll = true;
                  try {
                    socketRef.current?.emit("e2ee:session-reset", {
                      toUserId: String(raw.senderId),
                    });
                  } catch {
                    /* ignore */
                  }
                }
              }
            } else {
              decryptedPoll.push(raw);
            }
          }
          if (pollAckIds.length) void ackMessagesDelivered(token, pollAckIds);
          const pollResolved = new Map<string, string>(localPollLookup);
          for (const row of decryptedPoll) {
            if (row._id && row.text && !isPlaceholderPoll(row.text)) {
              pollResolved.set(String(row._id), String(row.text));
            }
          }
          for (const row of decryptedPoll) {
            if (
              row.replyTo &&
              typeof row.replyTo === "object" &&
              row.replyTo._id &&
              !row.replyTo.isDeleted &&
              !String(row.replyTo.text || "").trim()
            ) {
              const qt = await resolveReplyQuoteText(
                authUser.id,
                chatId,
                expectedRoom,
                row.replyTo,
                pollResolved,
              );
              if (qt) row.replyTo = { ...row.replyTo, text: qt };
            }
          }
          messagesLatestAtRef.current = Math.max(messagesLatestAtRef.current || 0, rawPollMaxAt);
          if (!decryptedPoll.length) return;
          setMessages((prev) => {
            const byId = new Map(prev.map((m) => [m._id, m]));
            let changed = false;
            let maxAt = messagesLatestAtRef.current || 0;
            for (const raw of decryptedPoll) {
              const mapped = applyKnownReceipts(mapMsg(raw, authUser.id, expectedRoom));
              if (mapped.undelivered && mapped.sender === "other") continue;
              if (
                friendshipStatusRef.current?.iBlocked &&
                mapped.sender === "other"
              ) {
                continue;
              }
              const at = mapped.createdAt || 0;
              if (at > maxAt) maxAt = at;
              const existing = byId.get(mapped._id);
              if (!existing) {
                byId.set(mapped._id, mapped);
                changed = true;
              } else {
                const keepText =
                  !isPlaceholderPoll(existing.text) && isPlaceholderPoll(mapped.text)
                    ? existing.text
                    : mapped.text;
                const nextRead = !!(existing.read || mapped.read);
                const nextDelivered = !!(existing.delivered || mapped.delivered || nextRead);
                byId.set(mapped._id, {
                  ...existing,
                  ...mapped,
                  text: keepText,
                  delivered: nextDelivered,
                  read: nextRead,
                });
                changed = true;
              }
            }
            messagesLatestAtRef.current = maxAt;
            if (!changed) return prev;
            return Array.from(byId.values()).sort(compareMessagesChronologically);
          });
        } catch {
          /* ignore */
        }
      };

      const flushPendingOutbox = () => {
        if (cancelled || activePeerIdRef.current !== chatId) return;
        const queued = Array.from(pendingOutboxRef.current.entries())
          .filter(([, item]) => item.peerId === chatId)
          .sort((a, b) => a[1].createdAt - b[1].createdAt);
        if (!queued.length) return;
        const ids = new Set(queued.map(([cid]) => cid));
        setMessages((prev) =>
          prev.map((m) =>
            ids.has(m._id) && m.failed
              ? { ...m, failed: false, pending: true }
              : m,
          ),
        );
        for (const [cid, item] of queued) {
          void deliverTextMessage(cid, item.text, item.replyToId);
        }
      };

      const scheduleEmitRead = () => {
        if (cancelled || !socket.connected) return;
        const now = Date.now();
        const elapsed = now - lastReadEmitAtRef.current;
        if (elapsed >= 150) {
          lastReadEmitAtRef.current = now;
          if (readEmitTimerRef.current) {
            clearTimeout(readEmitTimerRef.current);
            readEmitTimerRef.current = null;
          }
          socket.emit("chat:read", { otherUserId: peerId });
          markChatAsRead(peerId);
          return;
        }
        if (readEmitTimerRef.current) return;
        readEmitTimerRef.current = setTimeout(() => {
          readEmitTimerRef.current = null;
          if (cancelled || !socket.connected) return;
          lastReadEmitAtRef.current = Date.now();
          socket.emit("chat:read", { otherUserId: peerId });
          markChatAsRead(peerId);
        }, 150 - elapsed);
      };

      syncMissedRef.current = syncMissed;
      scheduleEmitReadRef.current = scheduleEmitRead;

      const onConnect = () => {
        socket.emit("chat:join", { otherUserId: peerId });
        markChatAsRead(peerId);
        if (historyLoaded) {
          socket.emit("chat:read", { otherUserId: peerId });
          void syncMissed();
        } else if (historyInFlight) {
          // History request is already running — catch up once it finishes
          syncAfterHistory = true;
        } else {
          // loadHistory already requests markRead=1 — avoid duplicate write
          void loadHistory();
        }
        flushPendingOutbox();
      };

      onConnectHandler = onConnect;

      const bind = (event: string, fn: (...args: any[]) => void) => {
        const wrapped = (...args: any[]) => {
          if (!cancelled) fn(...args);
        };
        socket.on(event, wrapped);
        boundHandlers.push([event, wrapped]);
      };

      heartbeatTimer = setInterval(() => {
        if (cancelled || AppState.currentState !== "active") return;
        if (!socket.connected) return;
        try {
          socket.emit("chat:heartbeat", { otherUserId: peerId });
        } catch {
          /* ignore */
        }
      }, 60_000);

      // Incoming chat:message events are dispatched synchronously by SocketContext via subscribeChatMessage

      bind("chat:image-preview", (msg: any) => {
        if (cancelled) return;
        if (!belongsToConversation(msg, authUser.id, chatId)) return;
        const clientMsgId = String(msg?.clientMsgId || "");
        if (!clientMsgId) return;
        if (String(msg.senderId) === String(authUser.id)) return;
        const fs = friendshipStatusRef.current;
        if (fs?.iBlocked) return;

        if (msg.cancelled) {
          setMessages((prev) =>
            prev.filter(
              (m) =>
                !(m._id === clientMsgId && m.sender === "other" && !m.mediaUrl),
            ),
          );
          return;
        }

        const thumb =
          typeof msg.mediaThumb === "string" ? msg.mediaThumb : null;
        if (!thumb) return;

        setMessages((prev) => {
          if (prev.some((m) => m._id === clientMsgId)) {
            return prev.map((m) =>
              m._id === clientMsgId && !m.mediaThumb
                ? { ...m, mediaThumb: thumb }
                : m,
            );
          }
          const preview: ChatMsg = {
            _id: clientMsgId,
            roomId: expectedRoom,
            sender: "other",
            text: "",
            type: "image",
            mediaThumb: thumb,
            localImageUri: thumb,
            createdAt: Number(msg.createdAt) || Date.now(),
            pending: false,
          };
          return [...prev, preview];
        });
      });

      bind(
        "chat:delivered",
        ({
          messageIds,
          by,
          roomId,
        }: {
          messageIds?: string[];
          by?: string;
          roomId?: string;
        }) => {
          if (cancelled || !Array.isArray(messageIds) || !messageIds.length)
            return;
          if (roomId && String(roomId) !== expectedRoom) return;
          if (by && String(by) !== chatId) return;
          const idSet = new Set(messageIds.map(String));
          idSet.forEach((mid) => deliveredIdsRef.current.add(mid));
          setMessages((prev) =>
            prev.map((m) =>
              idSet.has(m._id) && m.sender === "me"
                ? { ...m, pending: false, delivered: true, undelivered: false }
                : m,
            ),
          );
          setMutationTick((t) => t + 1);
        },
      );

      bind(
        "chat:read",
        ({
          messageIds,
          by,
          roomId,
        }: {
          messageIds?: string[];
          by?: string;
          roomId?: string;
        }) => {
          if (cancelled) return;
          if (roomId && String(roomId) !== expectedRoom) return;
          if (by && String(by) !== chatId) return;
          const readIdList =
            Array.isArray(messageIds) && messageIds.length
              ? messageIds.map(String)
              : null;
          const readSet = readIdList ? new Set(readIdList) : null;
          if (readSet) {
            readSet.forEach((mid) => {
              readIdsRef.current.add(mid);
              deliveredIdsRef.current.add(mid);
            });
          }
          setMessages((prev) =>
            prev.map((m) => {
              if (m.sender !== "me") return m;
              if (readSet && !readSet.has(m._id)) {
                return m;
              }
              if (!readSet && m._id) {
                readIdsRef.current.add(m._id);
                deliveredIdsRef.current.add(m._id);
              }
              return {
                ...m,
                pending: false,
                delivered: true,
                read: true,
                undelivered: false,
              };
            }),
          );
          setMutationTick((t) => t + 1);
        },
      );

      // Delete for everyone — sync from server / other device
      bind(
        "chat:deleted",
        ({
          messageIds,
          roomId,
        }: {
          messageIds?: string[];
          scope?: string;
          roomId?: string;
        }) => {
          if (cancelled || !Array.isArray(messageIds) || !messageIds.length)
            return;
          if (roomId && String(roomId) !== expectedRoom) return;
          const idSet = new Set(messageIds.map(String));
          setMessages((prev) =>
            prev.map((m) =>
              idSet.has(m._id)
                ? {
                    ...m,
                    isDeleted: true,
                    text: "",
                    mediaUrl: null,
                    localImageUri: undefined,
                    localVoiceUri: undefined,
                  }
                : m,
            ),
          );
          setSelectedMessages((prev) => prev.filter((mid) => !idSet.has(mid)));
        },
      );

      // Delete for me — remove from this user's chat only
      bind(
        "chat:deleted-for-me",
        ({
          messageIds,
          roomId,
        }: {
          messageIds?: string[];
          roomId?: string;
        }) => {
          if (cancelled || !Array.isArray(messageIds) || !messageIds.length)
            return;
          if (roomId && String(roomId) !== expectedRoom) return;
          const idSet = new Set(messageIds.map(String));
          setMessages((prev) => prev.filter((m) => !idSet.has(m._id)));
          setSelectedMessages((prev) => prev.filter((mid) => !idSet.has(mid)));
        },
      );

      bind(
        "chat:view-once-open",
        (payload: {
          messageId?: string;
          mediaUrl?: string | null;
          viewOnceOpened?: boolean;
          error?: string;
        }) => {
          if (cancelled || !payload?.messageId) return;
          const mid = String(payload.messageId);
          if (payload.error === "ALREADY_OPENED" || payload.error) {
            setMessages((prev) =>
              prev.map((m) =>
                m._id === mid
                  ? {
                      ...m,
                      viewOnceOpened: true,
                      mediaUrl: null,
                      localImageUri: undefined,
                    }
                  : m,
              ),
            );
            return;
          }
          const uri =
            resolveMediaUrl(payload.mediaUrl) || payload.mediaUrl || "";
          if (!uri) return;
          setFullScreenImage({ uri, messageId: mid, viewOnce: true });
          setMessages((prev) =>
            prev.map((m) =>
              m._id === mid
                ? {
                    ...m,
                    viewOnceOpened: true,
                    mediaUrl: null,
                    localImageUri: undefined,
                  }
                : m,
            ),
          );
        },
      );

      bind(
        "chat:view-once-opened",
        (payload: { messageId?: string; roomId?: string }) => {
          if (cancelled || !payload?.messageId) return;
          if (payload.roomId && String(payload.roomId) !== expectedRoom) return;
          const mid = String(payload.messageId);
          setMessages((prev) =>
            prev.map((m) =>
              m._id === mid
                ? {
                    ...m,
                    viewOnceOpened: true,
                    mediaUrl: null,
                    localImageUri: undefined,
                  }
                : m,
            ),
          );
        },
      );

      bind("chat:error", (payload: any) => {
        console.warn("chat:error", payload?.error || payload);
        // Server rejected this specific send — stop showing it as "pending"
        // forever and let the sender tap to retry (WhatsApp-style).
        if (payload?.clientMsgId) {
          const cid = String(payload.clientMsgId);
          const t = pendingSendTimersRef.current.get(cid);
          if (t) {
            clearTimeout(t);
            pendingSendTimersRef.current.delete(cid);
          }
          pendingOutboxRef.current.delete(cid);
          setMessages((prev) =>
            prev.map((m) =>
              m._id === cid ? { ...m, pending: false, failed: true } : m,
            ),
          );
        }
        if (payload?.code === "DAILY_CHAT_LIMIT") {
          setChatAccess((prev) =>
            prev
              ? {
                  ...prev,
                  ok: false,
                  code: "DAILY_CHAT_LIMIT",
                  canChat: false,
                  hasActiveSession: false,
                  freePeopleLimit: payload.freePeopleLimit ?? prev.freePeopleLimit,
                  freePeopleUsed: payload.freePeopleUsed ?? prev.freePeopleUsed,
                  freePeopleRemaining: 0,
                  resetAt: payload.resetAt ?? prev.resetAt,
                  dailyChatResetAt: payload.resetAt ?? prev.dailyChatResetAt,
                  remainingResetMs: payload.remainingResetMs ?? prev.remainingResetMs,
                  message: payload?.error || payload?.message || prev.message,
                }
              : null,
          );
          openDailyChatPassRef.current({
            resetAt: payload.resetAt ?? null,
            remainingResetMs: payload.remainingResetMs,
            message: payload?.error || payload?.message,
          });
        } else if (payload?.code === "INSUFFICIENT_TOKENS") {
          if (typeof payload.tokenBalance === "number") {
            setChatAccess((prev) =>
              prev
                ? {
                    ...prev,
                    ok: false,
                    tokenBalance: payload.tokenBalance,
                    hasActiveSession: false,
                    remainingMs: 0,
                    canChat: false,
                  }
                : null,
            );
          }
          showInsufficientTokensPopup(payload?.error || payload?.message);
        } else if (
          payload?.code === "BLOCKED_MEDIA" ||
          payload?.code === "WAITING_FOR_REPLY" ||
          payload?.code === "WAITING_FOR_REPLY_OTHER" ||
          payload?.code === "MEDIA_NOT_ALLOWED"
        ) {
          if (
            payload?.code !== "BLOCKED_MEDIA" &&
            payload?.code !== "MEDIA_NOT_ALLOWED"
          ) {
            fetchConversationStatus();
          }
          showAlert({
            title: "Cannot send message",
            message: payload?.error || payload?.message || "Message blocked",
            icon: "ban",
          });
        }
      });

      bind("connect_error", (err: any) => {
        console.warn("socket connect_error", err?.message || err);
      });

      bind("chat:typing", ({ senderId, roomId, isTyping: t }: any) => {
        if (roomId && String(roomId) !== expectedRoom) return;
        if (String(senderId) === chatId) {
          setIsTyping(t);
        }
      });

      // Track real-time online/offline status of the other user
      bind("user:online", ({ userId }: any) => {
        if (String(userId) !== String(id)) return;
        const fs = friendshipStatusRef.current;
        if (fs?.iBlocked || fs?.theyBlocked) {
          setOtherUserOnline(false);
          return;
        }
        applyPeerOnline();
      });
      bind("user:offline", ({ userId, lastSeen }: any) => {
        if (String(userId) !== String(id)) return;
        applyPeerOffline(lastSeen ? String(lastSeen) : null);
      });

      // Attach connect listener & fire onConnect() ONLY AFTER all event handlers are bound
      socket.on("connect", onConnect);
      if (socket.connected) {
        onConnect();
      } else {
        void loadHistory();
      }
    };

    init();
    return () => {
      cancelled = true;
      syncMissedRef.current = null;
      scheduleEmitReadRef.current = null;
      if (readEmitTimerRef.current) {
        clearTimeout(readEmitTimerRef.current);
        readEmitTimerRef.current = null;
      }
      if (offlineDebounceRef.current) {
        clearTimeout(offlineDebounceRef.current);
        offlineDebounceRef.current = null;
      }
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      const sock = socketRef.current || globalSocket;
      try {
        if (sock?.connected) {
          sock.emit("chat:leave", { otherUserId: peerId });
        }
      } catch {
        /* ignore */
      }
      if (sock && onConnectHandler) {
        sock.off("connect", onConnectHandler);
      }
      if (sock) {
        for (const [event, fn] of boundHandlers) {
          sock.off(event, fn);
        }
      }
      // Keep global SocketContext connection alive (WhatsApp single-socket)
      if (socketRef.current === sock) socketRef.current = null;
    };
  }, [peerId, sessionVersion, globalSocket, markChatAsRead, applyPeerOnline, applyPeerOffline]);

  // WhatsApp: leave viewing when app backgrounds so FCM still fires; re-join on resume
  useEffect(() => {
    const onChange = (state: string) => {
      const sock = socketRef.current;
      if (state === "background" || state === "inactive") {
        // Cancel in-progress voice note + pause playback (release mic)
        if (recordingRef.current) {
          void cancelRecording();
        }
        pauseActiveVoicePlayback();
        if (sock?.connected && peerId) {
          try {
            sock.emit("chat:leave", { otherUserId: peerId });
          } catch {
            /* ignore */
          }
        }
        return;
      }
      if (!sock?.connected || !peerId) return;
      if (state === "active") {
        try {
          sock.emit("chat:join", { otherUserId: peerId });
          sock.emit("chat:read", { otherUserId: peerId });
          markChatAsRead(peerId);
          void syncMissedRef.current?.();
        } catch {
          /* ignore */
        }
      }
    };
    const sub = AppState.addEventListener("change", onChange);
    return () => sub.remove();
  }, [peerId, markChatAsRead]);

  // Recording pulse + hard cleanup when leaving the chat screen
  useEffect(() => {
    let loop: Animated.CompositeAnimation | null = null;
    if (isRecording) {
      loop = Animated.loop(
        Animated.sequence([
          Animated.timing(recordingPulse, {
            toValue: 1.35,
            duration: 450,
            useNativeDriver: true,
          }),
          Animated.timing(recordingPulse, {
            toValue: 1,
            duration: 450,
            useNativeDriver: true,
          }),
        ]),
      );
      loop.start();
    } else {
      recordingPulse.setValue(1);
    }
    return () => {
      loop?.stop();
    };
  }, [isRecording, recordingPulse]);

  useEffect(
    () => () => {
      const rec = recordingRef.current;
      if (rec) {
        if ((rec as any).__durationTick) {
          clearInterval((rec as any).__durationTick);
        }
        void rec.stop().catch(() => undefined);
        recordingRef.current = null;
      }
      pauseActiveVoicePlayback();
      void restoreChatPlaybackAudio();
    },
    [],
  );

  // Also reflect global presence from SocketContext (instant, even before chat:join)
  useEffect(() => subscribePresence((presence) => {
    if (!presence.userId) return;
    if (String(presence.userId) !== String(id)) return;
    // Don't rebuild Options every presence tick — causes loop blink
    if (menuOpenRef.current) return;
    const fs = friendshipStatusRef.current;
    if (fs?.theyBlocked || fs?.iBlocked || privacyHidden) {
      setOtherUserOnline(false);
      return;
    }
    if (presence.isOnline) {
      applyPeerOnline();
    } else {
      applyPeerOffline(presence.lastSeen ? String(presence.lastSeen) : null);
    }
  }), [subscribePresence, id, privacyHidden, applyPeerOnline, applyPeerOffline]);

  const dismissChatKeyboard = useCallback(() => {
    Keyboard.dismiss();
    inputRef.current?.blur();
  }, []);

  const handleTyping = (text: string) => {
    setInputText(text);

    const hasTrimmedText = text.trim().length > 0;
    // Throttle typing socket emits (WhatsApp doesn't spam every keystroke)
    if (hasTrimmedText) {
      const now = Date.now();
      if (now - lastTypingEmitAt.current > 900) {
        lastTypingEmitAt.current = now;
        socketRef.current?.emit("chat:typing", {
          receiverId: id,
          isTyping: true,
        });
      }
      if (typingTimeout.current) clearTimeout(typingTimeout.current);
      typingTimeout.current = setTimeout(() => {
        socketRef.current?.emit("chat:typing", {
          receiverId: id,
          isTyping: false,
        });
      }, 1200);
    } else {
      if (typingTimeout.current) clearTimeout(typingTimeout.current);
      socketRef.current?.emit("chat:typing", {
        receiverId: id,
        isTyping: false,
      });
    }
  };

  // Upload image as raw bytes (faster than base64 JSON)
  // Always return relative `/api/media/{id}` — never LAN absoluteUrl
  const uploadImage = async (uri: string): Promise<string | null> => {
    const pickPersistentUrl = (json: {
      url?: string;
      absoluteUrl?: string;
    } | null) => {
      if (!json) return null;
      return (
        durableMediaPathFromUrl(json.url) ||
        durableMediaPathFromUrl(json.absoluteUrl) ||
        null
      );
    };
    try {
      const token = await getAuthToken();
      if (!token) return null;
      const ext = uri.split(".").pop()?.toLowerCase()?.split("?")[0] || "jpg";
      const mimeType =
        ext === "png"
          ? "image/png"
          : ext === "gif"
            ? "image/gif"
            : ext === "webp"
              ? "image/webp"
              : "image/jpeg";
      const url = `${getApiBase()}/api/upload/image-bin`;
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        "Content-Type": mimeType,
        "X-Media-Scope": "chat",
      };

      if (Platform.OS !== "web" && FileSystem.uploadAsync) {
        const result = await FileSystem.uploadAsync(url, uri, {
          httpMethod: "POST",
          uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
          headers,
          sessionType: FileSystem.FileSystemSessionType.FOREGROUND,
        });
        if (result.status >= 200 && result.status < 300 && result.body) {
          try {
            const json = JSON.parse(result.body);
            return pickPersistentUrl(json);
          } catch {
            console.error("Image upload returned non-JSON body");
            return null;
          }
        }
        console.error("Image upload failed", result.status, result.body);
        return null;
      }

      const blobRes = await fetch(uri);
      const blob = await blobRes.blob();
      const res = await fetchWithTimeout(
        url,
        {
          method: "POST",
          headers,
          body: blob,
        },
        UPLOAD_FETCH_TIMEOUT_MS,
      );
      const json = await res.json();
      if (!res.ok) {
        console.error("Image upload failed", json?.error || res.status);
        return null;
      }
      return pickPersistentUrl(json);
    } catch (e) {
      console.error("Image upload failed", e);
      return null;
    }
  };

  useEffect(() => () => void askReviewAfterChat(), []);

  const sendMessage = async () => {
    const trimmedText = inputText.trim();
    if (!trimmedText && !selectedImage) return;
    // Image sends still need the live socket for upload progress; text can
    // fall back to REST via deliverTextMessage below.
    if (selectedImage && !socketRef.current) return;

    // Local gates only — no network wait before the bubble appears (WhatsApp-feel)
    if (
      chatAccess &&
      !chatAccess.unlimitedChat &&
      !chatAccess.hasActiveSession &&
      chatAccess.canChat === false
    ) {
      if (chatAccess.code === "DAILY_CHAT_LIMIT") {
        openDailyChatPass(chatAccess);
      } else {
        showInsufficientTokensPopup();
      }
      return;
    }

    if (friendshipStatus?.iBlocked) {
      showAlert({
        title: "Cannot send message",
        message: "Unblock this person to send messages.",
        icon: "ban",
      });
      return;
    }

    if (!conversationStatus.canSend && !friendshipStatus?.theyBlocked) {
      showAlert({
        title: "Cannot send message",
        message:
          conversationStatus.message ||
          "You've reached the message limit. Please wait for a reply.",
        icon: "hand-left",
      });
      return;
    }

    // They blocked you: text only (undelivered single tick)
    if (friendshipStatus?.theyBlocked && selectedImage) {
      showAlert({
        title: "Text only",
        message: "Only text messages can be sent right now.",
        icon: "ban",
      });
      return;
    }

    if (selectedImage) {
      const localUri = selectedImage.uri;
      setSelectedImage(null);
      void sendImageFromUri(localUri);
    }

    if (trimmedText) {
      const optId = makeClientMsgId("opt");
      const isBlockedChat = !!friendshipStatus?.theyBlocked;
      const optText: ChatMsg = {
        _id: optId,
        roomId: user?.id && peerId ? canonicalRoomId(user.id, peerId) : undefined,
        senderId: user?.id ? String(user.id) : undefined,
        sender: "me",
        text: trimmedText,
        type: "text",
        createdAt: Date.now(),
        replyTo: sanitizeReplyQuote(replyingTo),
        pending: true,
        undelivered: isBlockedChat,
        // Honest delivery receipt: stays false until recipient's device acknowledges receipt!
        delivered: false,
        read: false,
      };

      // Clear input and bubble in the same frame (WhatsApp)
      setInputText("");
      setMessages((prev) => [...prev, optText]);
      bumpChatPreview({
        otherUserId: String(id),
        lastMessage: trimmedText,
        fromMe: true,
        resetUnread: true,
        name: displayName,
        photo: displayPhoto,
        gender: displayGender,
      });
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

      void deliverTextMessage(optId, trimmedText, replyTargetId(replyingTo));
      void noteMessageSent();
    }

    setReplyingTo(null);
    socketRef.current?.emit("chat:typing", { receiverId: id, isTyping: false });
  };

  const sendImageFromUri = async (localUri: string, viewOnce = false) => {
    if (!localUri || !socketRef.current) return;
    setSendingPhoto(true);

    if (
      chatAccess &&
      !chatAccess.unlimitedChat &&
      !chatAccess.hasActiveSession &&
      chatAccess.canChat === false
    ) {
      setSendingPhoto(false);
      if (chatAccess.code === "DAILY_CHAT_LIMIT") {
        openDailyChatPass(chatAccess);
      } else {
        showInsufficientTokensPopup();
      }
      return;
    }

    if (friendshipStatus?.iBlocked) {
      setSendingPhoto(false);
      showAlert({
        title: "Cannot send message",
        message: "Unblock this person to send messages.",
        icon: "ban",
      });
      return;
    }

    if (friendshipStatus?.theyBlocked) {
      setSendingPhoto(false);
      showAlert({
        title: "Text only",
        message: "Only text messages can be sent right now.",
        icon: "ban",
      });
      return;
    }

    if (!conversationStatus.canSend) {
      setSendingPhoto(false);
      showAlert({
        title: "Cannot send message",
        message:
          conversationStatus.message ||
          "You've reached the message limit. Please wait for a reply.",
        icon: "hand-left",
      });
      return;
    }

    if (friendshipStatus?.theyBlocked) {
      setSendingPhoto(false);
      showAlert({
        title: "Text only",
        message: "Only text messages can be sent right now.",
        icon: "ban",
      });
      return;
    }

    if (
      chatAccess &&
      !chatAccess.unlimitedChat &&
      !chatAccess.hasActiveSession &&
      chatAccess.canChat === false
    ) {
      setSendingPhoto(false);
      if (chatAccess.code === "DAILY_CHAT_LIMIT") {
        openDailyChatPass(chatAccess);
      } else {
        showInsufficientTokensPopup();
      }
      return;
    }

    const targetPeerId = peerId;
    const optId = makeClientMsgId("opt-img");
    rememberLoadedImage(localUri);
    const reply = sanitizeReplyQuote(replyingTo);
    const optImg: ChatMsg = {
      _id: optId,
      roomId:
        user?.id && targetPeerId
          ? canonicalRoomId(user.id, targetPeerId)
          : undefined,
      sender: "me",
      text: "",
      type: "image",
      localImageUri: localUri,
      createdAt: Date.now(),
      replyTo: reply,
      pending: true,
      // Honest delivery receipt: stays false until recipient's device acks!
      delivered: false,
      read: false,
      viewOnce: !!viewOnce,
      viewOnceOpened: false,
    };
    setPendingPhoto(null);
    setSendingPhoto(false);
    setMessages((prev) => [...prev, optImg]);
    setReplyingTo(null);
    socketRef.current.emit("chat:typing", {
      receiverId: targetPeerId,
      isTyping: false,
    });

    try {
      // Let the optimistic bubble paint before starting thumbnail/compression work
      await new Promise<void>((resolve) => {
        runWhenIdle(() => resolve());
      });
      if (activePeerIdRef.current !== targetPeerId) return;
      const thumbPromise = viewOnce
        ? Promise.resolve(undefined)
        : makeChatThumb(localUri);
      const uploadUriPromise = compressChatImage(localUri);

      const thumb = await thumbPromise;
      if (activePeerIdRef.current !== targetPeerId) return;
      if (thumb && !viewOnce) {
        rememberLoadedImage(thumb);
        setMessages((prev) =>
          prev.map((m) => (m._id === optId ? { ...m, mediaThumb: thumb } : m)),
        );
        socketRef.current?.emit("chat:image-preview", {
          receiverId: targetPeerId,
          clientMsgId: optId,
          mediaThumb: thumb,
          viewOnce: false,
        });
      }

      const uploadUri = await uploadUriPromise;
      const authToken = await getAuthToken();
      const myUid = String(user?.id || "");
      let uploadedUrl: string | null = null;
      let encPayload: {
        isEncrypted: true;
        encryptionVersion: number;
        senderDeviceId: string;
        encryptedPayloads: unknown[];
      } | null = null;
      let encMediaDescriptor: EncryptedMediaDescriptor | null = null;

      if (!viewOnce && authToken && myUid) {
        try {
          const encUpload = await uploadEncryptedAttachment(uploadUri, authToken, {
            fileName: `photo_${Date.now()}.jpg`,
            mimeType: "image/jpeg",
          });
          const encMsg = await encryptDirectMessage(
            myUid,
            targetPeerId,
            JSON.stringify({ text: "", mediaDescriptor: encUpload.descriptor }),
            authToken,
            { clientMsgId: optId },
          );
          if (encMsg) {
            uploadedUrl = encUpload.url;
            encPayload = encMsg;
            encMediaDescriptor = encUpload.descriptor;
          }
        } catch {
          /* fallback to legacy upload if peer/server lacks E2EE media support */
        }
      }

      if (!uploadedUrl) {
        uploadedUrl = await uploadImage(uploadUri);
      }
      if (activePeerIdRef.current !== targetPeerId) return;
      if (uploadedUrl && socketRef.current) {
        const resolved = resolveMediaUrl(uploadedUrl) || uploadedUrl;
        rememberLoadedImage(localUri, resolved, uploadedUrl);
        setMessages((prev) =>
          prev.map((m) =>
            m._id === optId
              ? {
                  ...m,
                  mediaUrl: resolved,
                  localImageUri: localUri,
                  pending: true,
                  viewOnce: !!viewOnce,
                  encryptedMedia: !!encPayload,
                  mediaDescriptor: encMediaDescriptor,
                  mediaThumb: encPayload ? undefined : thumb || m.mediaThumb,
                }
              : m,
          ),
        );
        socketRef.current.emit("chat:message", {
          receiverId: targetPeerId,
          text: "",
          type: "image",
          mediaUrl: uploadedUrl,
          mediaThumb: viewOnce || encPayload ? undefined : thumb,
          encryptedMedia: !!encPayload,
          ...(encPayload
            ? {
                isEncrypted: true,
                encryptionVersion: encPayload.encryptionVersion,
                senderDeviceId: encPayload.senderDeviceId,
                encryptedPayloads: encPayload.encryptedPayloads,
              }
            : {}),
          replyTo: replyTargetId(reply),
          clientMsgId: optId,
          viewOnce: !!viewOnce,
        });
      } else {
        if (!viewOnce) {
          socketRef.current?.emit("chat:image-preview", {
            receiverId: targetPeerId,
            clientMsgId: optId,
            cancelled: true,
          });
        }
        setMessages((prev) =>
          prev.map((m) =>
            m._id === optId
              ? {
                  ...m,
                  pending: false,
                  failed: true,
                  text: "Image failed to send",
                }
              : m,
          ),
        );
      }
    } catch (e) {
      console.error("Send image failed", e);
      if (!viewOnce) {
        socketRef.current?.emit("chat:image-preview", {
          receiverId: targetPeerId,
          clientMsgId: optId,
          cancelled: true,
        });
      }
      if (activePeerIdRef.current !== targetPeerId) return;
      setMessages((prev) =>
        prev.map((m) =>
          m._id === optId
            ? {
                ...m,
                pending: false,
                failed: true,
                text: "Image failed to send",
              }
            : m,
        ),
      );
    }
  };

  const confirmSendPhoto = (uri: string) => {
    setPendingViewOnce(false);
    setTimeout(
      () => setPendingPhoto({ uri }),
      Platform.OS === "ios" ? 350 : 120,
    );
  };

  const pickImage = async () => {
    if (!requireMediaUnlocked()) return;

    Keyboard.dismiss();
    inputRef.current?.blur();

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: "images",
      allowsEditing: false,
      quality: 0.6,
    });
    if (result.canceled || !result.assets?.[0]?.uri) return;

    confirmSendPhoto(result.assets[0].uri);
  };

  const pickVideo = async () => {
    if (!requireMediaUnlocked()) return;
    Keyboard.dismiss();
    inputRef.current?.blur();
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["videos"],
      allowsEditing: false,
      quality: 0.7,
    });
    if (result.canceled || !result.assets?.[0]?.uri) return;
    const asset = result.assets[0];
    const targetPeerId = peerId;
    const authToken = await getAuthToken();
    const myUid = String(user?.id || "");
    if (!authToken || !myUid || !socketRef.current) return;
    const optId = makeClientMsgId("opt-vid");
    const fileName = asset.fileName || `video_${Date.now()}.mp4`;
    const mimeType = asset.mimeType || "video/mp4";
    const fileSize = asset.fileSize ?? null;
    setMessages((prev) => [
      ...prev,
      {
        _id: optId,
        roomId: canonicalRoomId(myUid, targetPeerId),
        senderId: myUid,
        sender: "me",
        text: "",
        type: "video",
        fileName,
        fileSize,
        mimeType,
        createdAt: Date.now(),
        pending: true,
        delivered: false,
        read: false,
      },
    ]);
    try {
      const encUpload = await uploadEncryptedAttachment(asset.uri, authToken, {
        fileName,
        mimeType,
      });
      const encMsg = await encryptDirectMessage(
        myUid,
        targetPeerId,
        JSON.stringify({ text: "", mediaDescriptor: encUpload.descriptor }),
        authToken,
        { clientMsgId: optId },
      );
      setMessages((prev) =>
        prev.map((m) =>
          m._id === optId
            ? {
                ...m,
                mediaUrl: encUpload.url,
                encryptedMedia: true,
                mediaDescriptor: encUpload.descriptor,
              }
            : m,
        ),
      );
      socketRef.current.emit("chat:message", {
        receiverId: targetPeerId,
        text: "",
        type: "video",
        mediaUrl: encUpload.url,
        encryptedMedia: true,
        fileName,
        fileSize: encUpload.descriptor.size ?? fileSize,
        mimeType,
        durationSec: asset.duration ? Math.round(asset.duration / 1000) : null,
        ...(encMsg
          ? {
              isEncrypted: true,
              encryptionVersion: encMsg.encryptionVersion,
              senderDeviceId: encMsg.senderDeviceId,
              encryptedPayloads: encMsg.encryptedPayloads,
            }
          : {}),
        clientMsgId: optId,
      });
    } catch {
      setMessages((prev) =>
        prev.map((m) =>
          m._id === optId ? { ...m, pending: false, failed: true, text: "Video failed to send" } : m,
        ),
      );
    }
  };

  const takePhoto = async () => {
    if (!requireMediaUnlocked()) return;

    Keyboard.dismiss();
    inputRef.current?.blur();

    const cam = await ImagePicker.requestCameraPermissionsAsync();
    if (!cam.granted) {
      showAlert({
        title: "Camera permission",
        message: "Allow camera access to take and send photos.",
        icon: "camera",
      });
      return;
    }

    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: "images",
      allowsEditing: false,
      quality: 0.6,
      cameraType: ImagePicker.CameraType.back,
    });
    if (result.canceled || !result.assets?.[0]?.uri) return;

    confirmSendPhoto(result.assets[0].uri);
  };

  const fmtDuration = (ms: number) => {
    const s = Math.floor(ms / 1000);
    return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, "0")}`;
  };

  /** System mic dialog via expo-audio (+ Android RECORD_AUDIO). */
  async function ensureVoiceMicReady(): Promise<boolean> {
    return ensureVoiceMicPermission();
  }

  async function startRecording() {
    if (recordingRef.current || recordingBusyRef.current) return false;
    if (!requireMediaUnlocked()) return false;
    recordingBusyRef.current = true;
    pauseActiveVoicePlayback();

    try {
      const micOk = await ensureVoiceMicReady();
      if (!micOk) {
        showAlert({
          title: "Voice message",
          message: "Allow microphone access to record voice messages.",
          icon: "mic",
        });
        return false;
      }

      await prepareChatRecordingAudio();

      const rec = await createPreparedVoiceRecorder();
      rec.record();
      recordingRef.current = rec;
      recordStartedAtRef.current = Date.now();
      setRecording(rec);
      setIsRecording(true);
      setRecordingDuration(0);
      try {
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      } catch {
        /* ignore */
      }
      const tick = setInterval(() => {
        try {
          const st = rec.getStatus();
          const fromStatus =
            typeof st?.durationMillis === "number" && st.durationMillis > 0
              ? st.durationMillis
              : typeof rec.currentTime === "number" && rec.currentTime > 0
                ? rec.currentTime * 1000
                : 0;
          setRecordingDuration(
            fromStatus || Date.now() - recordStartedAtRef.current,
          );
        } catch {
          setRecordingDuration(Date.now() - recordStartedAtRef.current);
        }
      }, 200);
      (rec as any).__durationTick = tick;
      return true;
    } catch (e) {
      console.error("startRecording failed", e);
      recordingRef.current = null;
      setIsRecording(false);
      setRecording(null);
      showAlert({
        title: "Voice message",
        message: "Could not start recording. Check microphone permission and try again.",
        icon: "mic",
      });
      void restoreChatPlaybackAudio();
      return false;
    } finally {
      recordingBusyRef.current = false;
    }
  }

  async function stopRecording(opts?: { discardIfShort?: boolean }) {
    const rec = recordingRef.current;
    if (!rec || recordingBusyRef.current) return;
    recordingBusyRef.current = true;
    setIsRecording(false);
    if ((rec as any).__durationTick) {
      clearInterval((rec as any).__durationTick);
    }
    const elapsed = Date.now() - (recordStartedAtRef.current || Date.now());
    try {
      await rec.stop();
    } catch (e) {
      console.warn("recording.stop", e);
    }
    await restoreChatPlaybackAudio();
    let uri = rec.uri || rec.getStatus()?.url || null;
    if (!uri) {
      await new Promise((r) => setTimeout(r, 80));
      uri = rec.uri || rec.getStatus()?.url || null;
    }
    recordingRef.current = null;
    setRecording(null);
    setRecordingDuration(0);

    try {
    if (opts?.discardIfShort !== false && elapsed < 200) {
      return;
    }

    if (!uri) {
      showAlert({
        title: "Voice message",
        message: "Could not save the voice note. Tap the mic and try again.",
        icon: "mic",
      });
      return;
    }

    if (
      chatAccess &&
      !chatAccess.unlimitedChat &&
      !chatAccess.hasActiveSession &&
      chatAccess.canChat === false
    ) {
      if (chatAccess.code === "DAILY_CHAT_LIMIT") {
        openDailyChatPass(chatAccess);
      } else {
        showInsufficientTokensPopup();
      }
      return;
    }

    const targetPeerId = peerId;
    const optId = makeClientMsgId("voice");
    const reply = sanitizeReplyQuote(replyingTo);
    setReplyingTo(null);
    setMessages((prev) => [
      ...prev,
      {
        _id: optId,
        roomId:
          user?.id && targetPeerId
            ? canonicalRoomId(user.id, targetPeerId)
            : undefined,
        sender: "me",
        text: "",
        type: "audio",
        localVoiceUri: uri,
        createdAt: Date.now(),
        replyTo: reply,
        pending: true,
        // Honest delivery receipt: stays false until recipient's device acks!
        delivered: false,
        read: false,
      },
    ]);

    const uploadedUrl = await uploadVoiceNote(uri);
    if (activePeerIdRef.current !== targetPeerId) return;
    if (uploadedUrl && socketRef.current) {
      const resolved = resolveMediaUrl(uploadedUrl) || uploadedUrl;
      setMessages((prev) =>
        prev.map((m) =>
          m._id === optId
            ? { ...m, mediaUrl: resolved, localVoiceUri: uri, pending: true }
            : m,
        ),
      );
      socketRef.current.emit("chat:message", {
        receiverId: targetPeerId,
        text: "",
        type: "audio",
        mediaUrl: uploadedUrl,
        replyTo: replyTargetId(reply),
        clientMsgId: optId,
      });
      try {
        await Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        );
      } catch {
        /* ignore */
      }
    } else {
      setMessages((prev) =>
        prev.map((m) =>
          m._id === optId
            ? {
                ...m,
                pending: false,
                failed: true,
                text: "Voice failed to send",
              }
            : m,
        ),
      );
      showAlert({
        title: "Voice message",
        message: uploadedUrl
          ? "Not connected. Check your internet and try again."
          : "Upload failed. Check your internet and try again.",
        icon: "mic",
      });
    }
    } finally {
      recordingBusyRef.current = false;
    }
  }

  async function cancelRecording() {
    const rec = recordingRef.current;
    if (!rec) {
      setIsRecording(false);
      return;
    }
    setIsRecording(false);
    if ((rec as any).__durationTick) {
      clearInterval((rec as any).__durationTick);
    }
    try {
      await rec.stop();
    } catch {
      /* ignore */
    }
    await restoreChatPlaybackAudio();
    recordingRef.current = null;
    setRecording(null);
    setRecordingDuration(0);
    try {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {
      /* ignore */
    }
  }

  async function onMicTap() {
    if (showSendIcon) {
      void sendMessage();
      return;
    }
    if (friendshipStatus?.theyBlocked) {
      showAlert({
        title: "Text only",
        message: "Only text messages can be sent right now.",
        icon: "ban",
      });
      return;
    }
    if (!conversationStatus.canSend && !friendshipStatus?.theyBlocked) {
      showAlert({
        title: "Waiting for reply",
        message:
          conversationStatus.message ||
          "Wait for them to reply before sending more.",
        icon: "chatbubbles",
      });
      return;
    }
    if (!isMediaUnlocked) {
      requireMediaUnlocked();
      return;
    }
    if (recordingBusyRef.current) return;
    if (isRecording || recordingRef.current) {
      await stopRecording({ discardIfShort: false });
      return;
    }
    await startRecording();
  }

  const deleteSelected = () => {
    const selected = messages.filter((m) => selectedMessages.includes(m._id));
    if (!selected.length) return;

    const mine = selected.filter((m) => m.sender === "me" && !m.isDeleted);
    const others = selected.filter((m) => m.sender !== "me" && !m.isDeleted);
    const onlyMine = others.length === 0 && mine.length > 0;

    const persistableIds = (list: ChatMsg[]) =>
      list
        .map((m) => m._id)
        .filter(
          (mid) =>
            mid &&
            !String(mid).startsWith("opt-") &&
            !String(mid).startsWith("voice-"),
        );

    const applyDeleteForMe = async (targets: ChatMsg[]) => {
      const idSet = new Set(targets.map((m) => m._id));
      setMessages((prev) => prev.filter((m) => !idSet.has(m._id)));
      setSelectedMessages([]);
      const ids = persistableIds(targets);
      if (!ids.length) return;
      try {
        if (socketRef.current?.connected) {
          socketRef.current.emit("chat:delete", {
            messageIds: ids,
            scope: "me",
          });
        } else {
          const token = await getAuthToken();
          if (token) {
            await apiRequest("/api/chat/delete", token, {
              method: "POST",
              body: JSON.stringify({ messageIds: ids, scope: "me" }),
            });
          }
        }
      } catch (e) {
        console.error("Failed to delete for me", e);
        showAlert({
          title: "Delete failed",
          message: "Could not delete messages. Please try again.",
          icon: "alert-circle",
        });
      }
    };

    const applyDeleteForEveryone = async (targets: ChatMsg[]) => {
      const idSet = new Set(targets.map((m) => m._id));
      setMessages((prev) =>
        prev.map((m) =>
          idSet.has(m._id)
            ? {
                ...m,
                isDeleted: true,
                text: "",
                mediaUrl: null,
                localImageUri: undefined,
                localVoiceUri: undefined,
              }
            : m,
        ),
      );
      setSelectedMessages([]);
      const ids = persistableIds(targets);
      if (!ids.length) return;
      try {
        if (socketRef.current?.connected) {
          socketRef.current.emit("chat:delete", {
            messageIds: ids,
            scope: "everyone",
          });
        } else {
          const token = await getAuthToken();
          if (token) {
            await apiRequest("/api/chat/delete", token, {
              method: "POST",
              body: JSON.stringify({ messageIds: ids, scope: "everyone" }),
            });
          }
        }
      } catch (e) {
        console.error("Failed to delete for everyone", e);
        showAlert({
          title: "Delete failed",
          message: "Could not delete for everyone. Please try again.",
          icon: "alert-circle",
        });
      }
    };

    if (onlyMine) {
      showAlert({
        title: "Delete message?",
        message:
          mine.length > 1
            ? `Delete ${mine.length} messages from this chat?`
            : undefined,
        icon: "trash",
        buttons: [
          { text: "Cancel", style: "cancel" },
          {
            text: "Delete for me",
            onPress: () => {
              void applyDeleteForMe(mine);
            },
          },
          {
            text: "Delete for everyone",
            style: "destructive",
            onPress: () => {
              void applyDeleteForEveryone(mine);
            },
          },
        ],
      });
      return;
    }

    // Others' messages (or mix): only delete from my chat — like WhatsApp
    showAlert({
      title: "Delete message?",
      message: undefined,
      icon: "trash",
      buttons: [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete for me",
          style: "destructive",
          onPress: () => {
            void applyDeleteForMe(selected.filter((m) => !m.isDeleted));
          },
        },
      ],
    });
  };

  const avatarName = getDisplayName(displayName);

  return (
    <GestureHandlerRootView
      style={[styles.container, { backgroundColor: chatBg }]}
    >
      <Animated.View
        style={[
          styles.chatLeaveLayer,
          {
            opacity: chatLeaveOpacity,
            transform: [{ scale: chatLeaveScale }],
          },
        ]}
        pointerEvents={callUiBlocking ? "none" : "auto"}
      >
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView
        edges={["top", "left", "right"]}
        style={{ backgroundColor: tc("#FFFFFF", "bg") }}
      >
        {inCallChatBanner ? <View style={styles.inCallBannerSpacer} /> : null}
        {selectionMode ? (
          <View style={styles.selectionHeader}>
            <View style={styles.selectionHeaderLeft}>
              <TouchableOpacity
                onPress={() => setSelectedMessages([])}
                style={styles.backButton}
              >
                <Ionicons name="close" size={28} color={tc("#333", "fg")} />
              </TouchableOpacity>
              <Text style={styles.selectionCountText}>
                {selectedMessages.length} selected
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              {selectedMessages.length === 1 ? (
                <TouchableOpacity
                  onPress={() => {
                    const target = messages.find((m) => m._id === selectedMessages[0]);
                    if (target) {
                      setSelectedMessages([]);
                      setQuickReactMsg(target);
                    }
                  }}
                  style={styles.actionButton}
                  accessibilityLabel="React, edit, or pin message"
                >
                  <Ionicons name="happy-outline" size={24} color={tc("#111", "fg")} />
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity
                onPress={deleteSelected}
                style={styles.actionButton}
              >
                <Ionicons name="trash-outline" size={24} color="#ff4444" />
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <View style={styles.header}>
            <TouchableOpacity
              onPress={() =>
                router.canGoBack()
                  ? router.back()
                  : router.replace("/(tabs)/chat" as any)
              }
              style={styles.backButton}
            >
              <Ionicons name={NAV_ICON.back} size={28} color={tc("#333", "fg")} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.userInfo}
              activeOpacity={0.8}
              onPress={async () => {
                const seedPhoto =
                  resolveMediaUrl(displayPhoto) || displayPhoto || "";
                const saved = getCachedUserProfile(String(id));
                setProfileUser({
                  id: String(id),
                  name: displayName || "User",
                  age: profileUser?.age || saved?.age || 0,
                  bio: displayBio || profileUser?.bio || saved?.bio || "",
                  photo: seedPhoto,
                  coverPhoto: profileUser?.coverPhoto || saved?.coverPhoto || "",
                  photos: Array.isArray(profileUser?.photos)
                    ? profileUser.photos
                    : Array.isArray(saved?.photos)
                      ? saved.photos
                      : [],
                  gender: displayGender || "",
                  height: profileUser?.height,
                  interests: profileUser?.interests || [],
                  publicId: profileUser?.publicId,
                  isOnline: otherUserOnline,
                  friendshipStatus: friendshipStatus?.status,
                  areFriends: friendshipStatus?.areFriends,
                  iLiked: friendshipStatus?.iLiked,
                  theyLiked: friendshipStatus?.theyLiked,
                });
                setProfileModalVisible(true);
                try {
                  const token = await getAuthToken();
                  if (!token || !id) return;
                  const { user } = await fetchUserProfile(token, String(id));
                  if (user) {
                    setProfileUser({
                      ...user,
                      photo: user.photo || seedPhoto,
                      isOnline: otherUserOnline,
                      friendshipStatus: friendshipStatus?.status,
                      areFriends: friendshipStatus?.areFriends,
                      iLiked: friendshipStatus?.iLiked,
                      theyLiked: friendshipStatus?.theyLiked,
                    });
                  }
                } catch {
                  /* best-effort */
                }
              }}
            >
              <View style={styles.avatarContainer}>
                <WhatsAppAvatar
                  photo={resolveMediaUrl(displayPhoto) || displayPhoto}
                  name={displayName}
                  gender={displayGender}
                  size={40}
                  recyclingKey={String(id)}
                  online={
                    !privacyHidden &&
                    !friendshipStatus?.theyBlocked &&
                    !friendshipStatus?.iBlocked &&
                    otherUserOnline
                  }
                  privacyHidden={
                    !!privacyHidden || !!friendshipStatus?.theyBlocked
                  }
                />
              </View>
              <View style={styles.userTextCol}>
                <Text style={styles.userName} numberOfLines={1}>
                  {avatarName}
                </Text>
                {(() => {
                  const isBlocked =
                    !!friendshipStatus?.theyBlocked ||
                    !!friendshipStatus?.iBlocked;
                  const lastSeenText =
                    !isBlocked && !privacyHidden && !otherUserOnline && !isTyping
                      ? formatLastSeen(otherUserLastSeen)
                      : "";
                  const statusLabel = isBlocked
                    ? "Offline"
                    : isTyping
                      ? "Typing..."
                      : otherUserOnline
                        ? "Online"
                        : lastSeenText;
                  if (!statusLabel) return null;
                  return (
                    <Text
                      style={[
                        styles.userStatus,
                        (isBlocked || (!isTyping && !otherUserOnline)) && {
                          color: tc("#667781", "fg"),
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {statusLabel}
                    </Text>
                  );
                })()}
              </View>
            </TouchableOpacity>
            <View style={styles.headerActions}>
              {(() => {
                // Prefer live friendship; fall back to route seed so icons work
                // before /status returns (common when opening from chat list).
                const seededFriends =
                  areFriendsParam === "true" ||
                  friendshipStatusParam === "friends" ||
                  friendshipStatusParam === "mutual_match";
                const canCall =
                  (isMatched || seededFriends) &&
                  !friendshipStatus?.iBlocked &&
                  !friendshipStatus?.theyBlocked;
                const iconColor = canCall ? tc("#111B21", "fg") : "#B0B0B0";
                const startCall = (callType: "voice" | "video") => {
                  if (!id) {
                    showAlert({
                      title: "Call failed",
                      message: "Missing chat user. Go back and open the chat again.",
                      icon: "alert-circle",
                    });
                    return;
                  }
                  if (!canCall) {
                    showAlert({
                      title: "Friends only",
                      message:
                        "Voice and video calls unlock when you both like each other.",
                      icon: callType === "video" ? "videocam" : "call",
                    });
                    return;
                  }
                  void startMediaCall({
                    userId: String(id),
                    name:
                      (displayName &&
                      displayName !== "User" &&
                      displayName.toLowerCase() !== "unknown"
                        ? displayName
                        : "") ||
                      profileUser?.name ||
                      profileUser?.publicId ||
                      avatarName ||
                      "User",
                    photo:
                      resolveMediaUrl(displayPhoto) ||
                      displayPhoto ||
                      resolveMediaUrl(profileUser?.photo) ||
                      profileUser?.photo ||
                      "",
                    gender: displayGender || profileUser?.gender || "",
                    publicId: profileUser?.publicId || "",
                    callType,
                  }).catch((err) => {
                    showAlert({
                      title: "Call failed",
                      message:
                        (err as Error)?.message ||
                        "Could not start the call. Try again.",
                      icon: "alert-circle",
                    });
                  });
                };
                return (
                  <>
                    <Pressable
                      style={styles.actionButton}
                      onPress={() => startCall("voice")}
                      hitSlop={{ top: 8, bottom: 8, left: 4, right: 2 }}
                      accessibilityRole="button"
                      accessibilityLabel="Voice call"
                      accessibilityState={{ disabled: !canCall }}
                    >
                      <Ionicons
                        name="call-outline"
                        size={21}
                        color={iconColor}
                      />
                    </Pressable>
                    <Pressable
                      style={styles.actionButton}
                      onPress={() => startCall("video")}
                      hitSlop={{ top: 8, bottom: 8, left: 2, right: 2 }}
                      accessibilityRole="button"
                      accessibilityLabel="Video call"
                      accessibilityState={{ disabled: !canCall }}
                    >
                      <Ionicons
                        name="videocam-outline"
                        size={22}
                        color={iconColor}
                      />
                    </Pressable>
                  </>
                );
              })()}
              <TouchableOpacity
                style={styles.actionButton}
                onPress={openChatMenu}
                activeOpacity={0.55}
                hitSlop={{ top: 8, bottom: 8, left: 2, right: 6 }}
                accessibilityRole="button"
                accessibilityLabel="More options"
              >
                <Ionicons name="ellipsis-vertical" size={21} color={tc("#111B21", "fg")} />
              </TouchableOpacity>
            </View>
          </View>
        )}
      </SafeAreaView>

      <KeyboardAvoidingView
        style={[styles.chatContainer, { backgroundColor: chatBg }]}
        behavior="padding"
        keyboardVerticalOffset={0}
      >
        <E2EESafetyModal
          visible={safetyModalOpen}
          myUserId={String(user?.id || "")}
          peerUserId={peerId}
          peerName={displayName || "User"}
          onClose={() => setSafetyModalOpen(false)}
        />
        {searchOpen ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: tc("#FFFFFF", "bg"), borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tc("#E5E5EA", "line"), zIndex: 12 }}>
            <Ionicons name="search" size={17} color={tc("#666", "fg")} />
            <TextInput
              value={inChatQuery}
              onChangeText={setInChatQuery}
              placeholder="Search in conversation…"
              placeholderTextColor={tc("#888", "fg")}
              autoFocus
              style={{ flex: 1, fontSize: 15, color: tc("#111", "fg"), paddingVertical: 4 }}
            />
            <TouchableOpacity onPress={() => { setSearchOpen(false); setInChatQuery(""); }} hitSlop={8}>
              <Ionicons name="close" size={20} color={tc("#666", "fg")} />
            </TouchableOpacity>
          </View>
        ) : null}
        {pinnedIds.length > 0 ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: tc("#F5F2FA", "bg"), borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tc("#E5E5EA", "line"), zIndex: 10 }}>
            <Ionicons name="pin" size={14} color={tc("#370372", "fg")} />
            <Text style={{ flex: 1, fontSize: 13, color: tc("#222", "fg") }} numberOfLines={1}>
              {messages.find((m) => m._id === pinnedIds[pinnedIds.length - 1])?.text || "Pinned message"}
            </Text>
            {disappearingTtlSec > 0 ? (
              <Ionicons name="timer-outline" size={14} color={tc("#666", "fg")} />
            ) : null}
            <TouchableOpacity
              onPress={() => {
                const lastPin = pinnedIds[pinnedIds.length - 1];
                void getAuthToken().then((tk) => {
                  if (tk && lastPin) void unpinMessage(tk, lastPin);
                });
              }}
              hitSlop={8}
            >
              <Ionicons name="close" size={16} color={tc("#777", "fg")} />
            </TouchableOpacity>
          </View>
        ) : disappearingTtlSec > 0 ? (
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 5, backgroundColor: tc("rgba(0,0,0,0.04)", "bg"), zIndex: 10 }}>
            <Ionicons name="timer-outline" size={13} color={tc("#666", "fg")} />
            <Text style={{ fontSize: 11.5, color: tc("#555", "fg") }}>
              Disappearing messages ({Math.round(disappearingTtlSec / 86400)}d)
            </Text>
          </View>
        ) : null}
        <Modal
          visible={!!quickReactMsg}
          transparent
          animationType="fade"
          onRequestClose={() => setQuickReactMsg(null)}
        >
          <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "center", padding: 24 }} onPress={() => setQuickReactMsg(null)}>
            <View style={{ backgroundColor: tc("#fff", "bg"), borderRadius: 18, padding: 16, gap: 10 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-around", paddingVertical: 4 }}>
                {["❤️", "😂", "😮", "😢", "🙏", "👍"].map((emoji) => (
                  <TouchableOpacity
                    key={emoji}
                    onPress={() => {
                      const target = quickReactMsg;
                      setQuickReactMsg(null);
                      if (target) {
                        void getAuthToken().then((tk) => {
                          if (tk) void toggleMessageReaction(tk, target._id, emoji);
                        });
                      }
                    }}
                  >
                    <Text style={{ fontSize: 26 }}>{emoji}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              {quickReactMsg?.sender === "me" && quickReactMsg.type === "text" && Date.now() - quickReactMsg.createdAt < 15 * 60 * 1000 ? (
                <TouchableOpacity
                  style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8 }}
                  onPress={() => {
                    const target = quickReactMsg;
                    setQuickReactMsg(null);
                    setEditingMsg(target);
                    setEditDraft(target.text || "");
                  }}
                >
                  <Ionicons name="create-outline" size={18} color={tc("#111", "fg")} />
                  <Text style={{ fontSize: 15, fontWeight: "600", color: tc("#111", "fg") }}>Edit message</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity
                style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8 }}
                onPress={() => {
                  const target = quickReactMsg;
                  setQuickReactMsg(null);
                  if (target) {
                    const isPinned = pinnedIds.includes(target._id);
                    void getAuthToken().then((tk) =>
                      tk ? (isPinned ? unpinMessage(tk, target._id) : pinMessage(tk, target._id)) : null,
                    );
                  }
                }}
              >
                <Ionicons name="pin-outline" size={18} color={tc("#111", "fg")} />
                <Text style={{ fontSize: 15, fontWeight: "600", color: tc("#111", "fg") }}>
                  {quickReactMsg && pinnedIds.includes(quickReactMsg._id) ? "Unpin message" : "Pin message"}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8 }}
                onPress={() => {
                  const target = quickReactMsg;
                  setQuickReactMsg(null);
                  if (target && !target.viewOnce) {
                    setForwardingMsg(target);
                  }
                }}
              >
                <Ionicons name="arrow-redo-outline" size={18} color={tc("#111", "fg")} />
                <Text style={{ fontSize: 15, fontWeight: "600", color: tc("#111", "fg") }}>Forward</Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Modal>
        <ForwardMessageModal
          visible={!!forwardingMsg}
          myUserId={String(user?.id || "")}
          message={forwardingMsg}
          onClose={() => setForwardingMsg(null)}
          onForwarded={(targetName) => {
            showAlert({
              title: "Forwarded",
              message: `Message sent to ${targetName}`,
              icon: "checkmark-circle",
            });
          }}
        />
        <Modal
          visible={!!editingMsg}
          transparent
          animationType="fade"
          onRequestClose={() => setEditingMsg(null)}
        >
          <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "center", padding: 20 }} onPress={() => setEditingMsg(null)}>
            <Pressable style={{ backgroundColor: tc("#fff", "bg"), borderRadius: 18, padding: 18, gap: 12 }} onPress={(e) => e.stopPropagation()}>
              <Text style={{ fontSize: 16, fontWeight: "700", color: tc("#111", "fg") }}>Edit message</Text>
              <TextInput
                value={editDraft}
                onChangeText={setEditDraft}
                multiline
                autoFocus
                style={{ borderWidth: 1, borderColor: tc("#E5E5EA", "line"), borderRadius: 12, padding: 12, fontSize: 15, color: tc("#111", "fg"), maxHeight: 120 }}
              />
              <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 10 }}>
                <TouchableOpacity onPress={() => setEditingMsg(null)} style={{ paddingHorizontal: 14, paddingVertical: 8 }}>
                  <Text style={{ color: tc("#666", "fg"), fontWeight: "600" }}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{ backgroundColor: btnBg(), paddingHorizontal: 16, paddingVertical: 8, borderRadius: 10 }}
                  onPress={() => {
                    const target = editingMsg;
                    const text = editDraft.trim();
                    if (!target || !text) return;
                    setEditingMsg(null);
                    const myUid = String(user?.id || "");
                    const editedAt = new Date().toISOString();
                    setMessages((prev) =>
                      prev.map((m) =>
                        m._id === target._id ? { ...m, text, editedAt } : m,
                      ),
                    );
                    if (myUid && target._id) {
                      void cacheSentPlaintext(myUid, target._id, JSON.stringify({ text }));
                    }
                    void getAuthToken().then(async (tk) => {
                      if (!tk) return;
                      const enc = await encryptDirectMessage(myUid, peerId, JSON.stringify({ text }), tk);
                      await editChatMessage(
                        tk,
                        target._id,
                        enc
                          ? {
                              isEncrypted: true,
                              senderDeviceId: enc.senderDeviceId,
                              encryptedPayloads: enc.encryptedPayloads,
                            }
                          : { text },
                      );
                    });
                  }}
                >
                  <Text style={{ color: btnFg(), fontWeight: "700" }}>Save</Text>
                </TouchableOpacity>
              </View>
            </Pressable>
          </Pressable>
        </Modal>
        {chatWallpaperUri ? (
          <Image
            source={{ uri: chatWallpaperUri }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            pointerEvents="none"
          />
        ) : chatScene ? (
          <SceneWallpaper scene={chatScene} dark={isDarkTheme} />
        ) : chatPaper ? (
          <PaperWallpaper paper={chatPaper} width={winW} height={winH} dark={isDarkTheme} />
        ) : chatGradient ? (
          <DeferredMount>
            <ChatGradientWallpaper
              gradient={chatGradient}
              width={winW}
              height={winH}
              dark={isDarkTheme}
            />
          </DeferredMount>
        ) : chatPattern ? (
          <DeferredMount>
            <ChatWallpaperPattern
              pattern={chatPattern}
              width={winW}
              height={winH}
              dark={isDarkTheme || a11yPrefs.wallpaperDark}
            />
          </DeferredMount>
        ) : null}
        {messages.length === 0 && !loading && (
          <View style={styles.emptyChatBanner}>
            <Text style={styles.emptyChatText}>
              No messages yet. Say hi! 👋
            </Text>
          </View>
        )}
        <View style={styles.chatBody}>
        {loading && messages.length === 0 ? (
          <ChatThreadSkeleton />
        ) : (
          <FlatList
            style={flatListStyle}
            ref={flatListRef}
            data={listData}
            extraData={`${messages.length}:${messages[messages.length - 1]?._id || ""}:${messages[messages.length - 1]?.pending ? 1 : 0}:${messages[messages.length - 1]?.delivered ? 1 : 0}:${messages[messages.length - 1]?.read ? 1 : 0}:${isTyping ? 1 : 0}:${mutationTick}:${searchOpen ? 1 : 0}:${inChatQuery}`}
            inverted
            renderItem={renderMessageItem}
            keyExtractor={keyExtractMessage}
            onEndReached={loadOlderMessages}
            onEndReachedThreshold={0.4}
            contentContainerStyle={flatListContentStyle}
            showsVerticalScrollIndicator={false}
            onScroll={handleListScroll}
            scrollEventThrottle={64}
            nestedScrollEnabled
            keyboardShouldPersistTaps="always"
            keyboardDismissMode="none"
            {...adaptiveListProps("chat")}
            onScrollToIndexFailed={handleScrollToIndexFailed}
            maintainVisibleContentPosition={maintainVisibleContentPos}
            ListFooterComponent={listFooterEl}
            ListHeaderComponent={listHeaderEl}
          />
        )}
        {scrolledUp && !loading ? (
          <TouchableOpacity
            style={[
              styles.scrollToBottomBtn,
              {
                bottom: composerHeight + 10,
                right: Math.max(14, insets.right + 14),
              },
            ]}
            onPress={() => scrollToLatest(true)}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel={
              unseenBelowCount > 0
                ? `${unseenBelowCount} new messages, scroll to latest`
                : "Scroll to latest message"
            }
          >
            {unseenBelowCount > 0 ? (
              <View style={styles.scrollToBottomBadge}>
                <Text
                  maxFontSizeMultiplier={1.2}
                  style={styles.scrollToBottomBadgeText}
                >
                  {unseenBelowCount > 99 ? "99+" : unseenBelowCount}
                </Text>
              </View>
            ) : null}
            <Ionicons name="chevron-down" size={20} color="#54656F" />
          </TouchableOpacity>
        ) : null}

        <View pointerEvents="box-none" style={styles.composerFloatHost}>
          <LinearGradient
            pointerEvents="none"
            colors={[...composerFadeColors]}
            locations={[0, 0.32, 0.68, 1]}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 1 }}
            style={styles.composerFadeGradient}
          />
          <View
            pointerEvents="box-none"
            onLayout={(e) => {
              const h = Math.round(e.nativeEvent.layout.height);
              if (h > 0 && Math.abs(h - composerInnerHeight) > 1) {
                setComposerInnerHeight(h);
              }
            }}
          >
        <View
          pointerEvents="box-none"
          style={[
            styles.composerAccessoryDock,
            {
              paddingLeft: insets.left,
              paddingRight: insets.right,
              ...(isWideDevice
                ? { maxWidth: 760, alignSelf: "center" as const }
                : null),
            },
          ]}
        >
          {showCallPrompt && (
            <View style={styles.callPromptBar}>
              <View style={{ flex: 1 }}>
                <Text style={styles.callPromptTitle}>Call them?</Text>
                <Text style={styles.callPromptSub}>
                  You&apos;ve been chatting — try a voice or video call
                </Text>
              </View>
              <TouchableOpacity
                style={styles.callPromptBtn}
                onPress={() => {
                  void dismissCallPrompt();
                  void startMediaCall({
                    userId: String(id),
                    name:
                      (displayName &&
                      displayName !== "User" &&
                      displayName.toLowerCase() !== "unknown"
                        ? displayName
                        : "") ||
                      profileUser?.name ||
                      profileUser?.publicId ||
                      "User",
                    photo:
                      resolveMediaUrl(displayPhoto || profileUser?.photo) || "",
                    gender: profileUser?.gender || "",
                    publicId: profileUser?.publicId || "",
                    callType: "voice",
                  });
                }}
                activeOpacity={0.85}
              >
                <Ionicons name="call" size={16} color={btnFg()} />
                <Text style={styles.callPromptBtnText}>Call</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => void dismissCallPrompt()}
                hitSlop={10}
              >
                <Ionicons name="close" size={18} color={tc("#666", "fg")} />
              </TouchableOpacity>
            </View>
          )}
          {friendshipStatus?.iBlocked && (
            <View style={styles.youBlockedBar}>
              <Text style={styles.youBlockedText}>
                You blocked this person
                {friendshipStatus.blockedAt
                  ? ` on ${new Date(
                      friendshipStatus.blockedAt,
                    ).toLocaleDateString([], {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}`
                  : ""}
              </Text>
            </View>
          )}

          {!friendshipStatus?.iBlocked &&
            !friendshipStatus?.theyBlocked &&
            conversationStatus.consecutiveCount >= 8 &&
            conversationStatus.consecutiveCount < 10 && (
              <View style={styles.warningBar}>
                <Ionicons name="warning" size={16} color="#ff9800" />
                <Text style={styles.warningText}>
                  {10 - conversationStatus.consecutiveCount} message
                  {10 - conversationStatus.consecutiveCount === 1
                    ? ""
                    : "s"}{" "}
                  left before waiting for reply
                </Text>
              </View>
            )}
          {!friendshipStatus?.iBlocked &&
            !friendshipStatus?.theyBlocked &&
            !conversationStatus.canSend &&
            conversationStatus.code === "WAITING_FOR_REPLY" && (
              <View style={styles.blockedBar}>
                <Ionicons name="hand-left" size={16} color="#f44336" />
                <Text style={styles.blockedText}>
                  Please wait for the other user to reply before sending more
                  messages
                </Text>
              </View>
            )}
        </View>

        <View
          pointerEvents="box-none"
          style={[
            styles.composerDock,
            {
              paddingLeft: insets.left,
              paddingRight: insets.right,
              ...(isWideDevice
                ? { maxWidth: 760, alignSelf: "center" as const }
                : null),
            },
          ]}
        >
          {replyingTo && (
            <View
              style={[
                styles.replyingToContainer,
                {
                  backgroundColor: composerPillSurface,
                  marginHorizontal: composerHPad,
                },
              ]}
            >
              <View style={styles.replyingToAccent} />
              <View style={styles.replyingToContent}>
                <Text
                  maxFontSizeMultiplier={1.25}
                  style={styles.replyingToName}
                  numberOfLines={1}
                >
                  {replyingTo.sender === "me" ? "You" : displayName || "User"}
                </Text>
                <Text
                  maxFontSizeMultiplier={1.25}
                  style={styles.replyingToText}
                  numberOfLines={1}
                >
                  {replyPreviewLabel(replyingTo)}
                </Text>
              </View>
              {replyingTo.viewOnce ? (
                <View style={styles.replyingToViewOnceThumb}>
                  <Ionicons name="eye-off" size={18} color={tc("#6750A4", "fg")} />
                </View>
              ) : isAudioReply(replyingTo) ? (
                <View style={styles.replyingToViewOnceThumb}>
                  <Ionicons name="mic" size={18} color={tc("#6750A4", "fg")} />
                </View>
              ) : replyThumbUri(replyingTo) ? (
                <RNImage
                  source={{ uri: replyThumbUri(replyingTo)! }}
                  style={styles.replyingToThumb}
                  resizeMode="cover"
                  fadeDuration={0}
                />
              ) : null}
              <TouchableOpacity
                onPress={() => setReplyingTo(null)}
                style={styles.cancelReplyingToButton}
                hitSlop={8}
              >
                <Ionicons name="close" size={20} color={tc("#667781", "fg")} />
              </TouchableOpacity>
            </View>
          )}

          {selectedImage && (
            <View style={styles.imagePreviewContainer}>
              <Image
                source={{ uri: selectedImage.uri }}
                style={styles.imagePreview}
                contentFit="cover"
              />
              <TouchableOpacity
                onPress={() => setSelectedImage(null)}
                style={styles.cancelImageButton}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                accessibilityRole="button"
                accessibilityLabel="Remove selected image"
              >
                <Ionicons name="close-circle" size={24} color="#ff4444" />
              </TouchableOpacity>
            </View>
          )}

          {friendshipStatus?.iBlocked ? (
            <View
              style={[
                styles.inputContainer,
                { paddingHorizontal: composerHPad, gap: composerGap },
              ]}
            >
              <View
                style={[
                  styles.composerDisabledPill,
                  {
                    backgroundColor: composerPillSurface,
                    minHeight: pillSize,
                    borderRadius: pillRadius,
                  },
                ]}
              >
                <Text
                  maxFontSizeMultiplier={1.25}
                  style={styles.composerDisabledHint}
                >
                  Messaging is unavailable
                </Text>
              </View>
            </View>
          ) : (
            <View style={styles.composerWrap} pointerEvents="box-none">
              <View
                style={[
                  styles.inputContainer,
                  { paddingHorizontal: composerHPad, gap: composerGap },
                ]}
                pointerEvents="box-none"
              >
                <TouchableOpacity
                  onPress={() => {
                    void pickImage();
                  }}
                  style={[
                    styles.attachButton,
                    {
                      backgroundColor: composerPillSurface,
                      width: pillSize,
                      height: pillSize,
                      borderRadius: pillRadius,
                    },
                  ]}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  activeOpacity={
                    friendshipStatus?.theyBlocked || !isMediaUnlocked ? 1 : 0.7
                  }
                  accessibilityRole="button"
                  accessibilityLabel="Attach photo"
                  accessibilityState={{
                    disabled:
                      !!friendshipStatus?.theyBlocked || !isMediaUnlocked,
                  }}
                >
                  <Ionicons
                    name="add"
                    size={attachIconSize}
                    color={
                      friendshipStatus?.theyBlocked || !isMediaUnlocked
                        ? "#B0B0B0"
                        : tc("#111B21", "fg")
                    }
                  />
                </TouchableOpacity>

                <View style={styles.composerCenter} pointerEvents="box-none">
                  <View
                    style={[
                      styles.inputWrapper,
                      {
                        backgroundColor: composerPillSurface,
                        minHeight: pillSize,
                        maxHeight: inputWrapMaxH,
                        borderRadius: pillRadius,
                        paddingHorizontal: isCompactDevice ? 13 : 16,
                      },
                    ]}
                  >
                    <TextInput
                      ref={inputRef}
                      maxFontSizeMultiplier={1.3}
                      style={[
                        styles.input,
                        {
                          maxHeight: inputMaxH,
                          fontSize: isCompactDevice ? 14.5 : 15.5,
                          lineHeight: isCompactDevice ? 19 : 20,
                        },
                        isRecording && styles.inputWhileRecording,
                      ]}
                      placeholder="Message"
                      placeholderTextColor={tc("#999", "fg")}
                      selectionColor="#6750A4"
                      cursorColor="#6750A4"
                      value={inputText}
                      onChangeText={handleTyping}
                      multiline
                      textAlignVertical="center"
                      blurOnSubmit={false}
                      returnKeyType="default"
                      enablesReturnKeyAutomatically={false}
                      showSoftInputOnFocus
                    />
                  </View>

                  {isRecording && (
                    <View
                      style={styles.recordingOverlay}
                      pointerEvents="box-none"
                    >
                      <View
                        style={[
                          styles.recordingWrapper,
                          {
                            backgroundColor: composerPillSurface,
                            minHeight: pillSize,
                            borderRadius: pillRadius,
                            paddingHorizontal: isCompactDevice ? 11 : 14,
                          },
                        ]}
                      >
                        <View style={styles.recordingIndicatorContainer}>
                          <Animated.View
                            style={[
                              styles.recordingDot,
                              { transform: [{ scale: recordingPulse }] },
                            ]}
                          />
                          <Text
                            maxFontSizeMultiplier={1.2}
                            style={styles.recordingTime}
                          >
                            {fmtDuration(recordingDuration)}
                          </Text>
                        </View>
                        <Text
                          maxFontSizeMultiplier={1.2}
                          style={styles.recordingText}
                          numberOfLines={1}
                        >
                          Tap send to send
                        </Text>
                        <TouchableOpacity
                          onPress={cancelRecording}
                          style={styles.deleteRecordingButton}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        >
                          <Ionicons
                            name="trash-outline"
                            size={inputIconSize}
                            color="#ff4444"
                          />
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                </View>

                {!showSendIcon && !isRecording ? (
                  <TouchableOpacity
                    onPress={() => {
                      void takePhoto();
                    }}
                    style={[
                      styles.cameraButton,
                      {
                        backgroundColor: composerPillSurface,
                        width: pillSize,
                        height: pillSize,
                        borderRadius: pillRadius,
                      },
                    ]}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    activeOpacity={
                      friendshipStatus?.theyBlocked || !isMediaUnlocked
                        ? 1
                        : 0.7
                    }
                    accessibilityRole="button"
                    accessibilityLabel="Take photo"
                  >
                    <Ionicons
                      name="camera"
                      size={inputIconSize}
                      color={
                        friendshipStatus?.theyBlocked || !isMediaUnlocked
                          ? "#B0B0B0"
                          : tc("#111B21", "fg")
                      }
                    />
                  </TouchableOpacity>
                ) : null}

                <Pressable
                  onPress={() => {
                    void onMicTap();
                  }}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  accessibilityRole="button"
                  accessibilityLabel={
                    showSendIcon || isRecording || friendshipStatus?.theyBlocked
                      ? "Send message"
                      : "Record voice message"
                  }
                  style={({ pressed }) => [
                    styles.sendButton,
                    {
                      width: pillSize,
                      height: pillSize,
                      borderRadius: pillRadius,
                    },
                    !showSendIcon &&
                      !isRecording &&
                      (!isMediaUnlocked ||
                        (!conversationStatus.canSend &&
                          !friendshipStatus?.theyBlocked)) &&
                      styles.sendButtonDisabled,
                    isRecording && styles.sendButtonRecording,
                    pressed && { opacity: 0.75 },
                  ]}
                >
                  <View
                    style={[
                      styles.sendButtonGradient,
                      {
                        borderRadius: pillRadius,
                        backgroundColor: isDarkTheme ? "#FFFFFF" : "#0F0F0F",
                      },
                    ]}
                  >
                    <Ionicons
                      name={
                        showSendIcon || isRecording
                          ? "send"
                          : friendshipStatus?.theyBlocked
                            ? "send"
                            : "mic"
                      }
                      size={inputIconSize}
                      color={isDarkTheme ? "#0F0F0F" : "#FFFFFF"}
                    />
                  </View>
                </Pressable>
              </View>
            </View>
          )}
          </View>
          </View>
          <Reanimated.View
            pointerEvents="none"
            style={[styles.composerSafeSpacer, safeSpacerStyle]}
          />
        </View>
        </View>
      </KeyboardAvoidingView>

      <Modal visible={!!fullScreenImage} transparent animationType="fade">
        <View style={styles.fullScreenContainer}>
          <TouchableOpacity
            style={styles.closeFullScreenButton}
            onPress={closeFullScreenImage}
          >
            <Ionicons name="close" size={32} color="#fff" />
          </TouchableOpacity>
          {fullScreenImage?.viewOnce ? (
            <View style={styles.viewOnceFullBadge}>
              <Ionicons name="eye" size={14} color="#fff" />
              <Text style={styles.viewOnceFullBadgeText}>View once</Text>
            </View>
          ) : null}
          {fullScreenImage ? (
            <WhatsAppFullScreenPhoto uri={fullScreenImage.uri} />
          ) : null}
        </View>
      </Modal>

      <Modal
        visible={!!pendingPhoto}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => {
          if (!sendingPhoto) setPendingPhoto(null);
        }}
      >
        <View style={styles.pendingPhotoOverlay}>
          <View
            style={[
              styles.pendingPhotoTopBar,
              { paddingTop: Math.max(insets.top, 12) + 8 },
            ]}
          >
            <TouchableOpacity
              onPress={() => !sendingPhoto && setPendingPhoto(null)}
              hitSlop={10}
              disabled={sendingPhoto}
              style={styles.pendingPhotoCloseBtn}
            >
              <Ionicons name="close" size={26} color="#fff" />
            </TouchableOpacity>
          </View>

          {pendingPhoto?.uri ? (
            <Image
              source={{ uri: pendingPhoto.uri }}
              style={styles.pendingPhotoFull}
              contentFit="contain"
            />
          ) : null}

          {/* WhatsApp-style bottom bar: eye toggle + send — above Android nav */}
          <View
            style={[
              styles.pendingPhotoBar,
              {
                paddingBottom:
                  Math.max(
                    insets.bottom,
                    Platform.OS === "android" ? 48 : 16,
                  ) + 12,
              },
            ]}
          >
            <TouchableOpacity
              onPress={() => setPendingViewOnce((v) => !v)}
              disabled={sendingPhoto}
              style={[
                styles.pendingEyeBtn,
                pendingViewOnce && styles.pendingEyeBtnOn,
              ]}
              hitSlop={8}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel={
                pendingViewOnce ? "View once on" : "View once off"
              }
            >
              <Ionicons
                name={pendingViewOnce ? "eye" : "eye-outline"}
                size={22}
                color={pendingViewOnce ? "#fff" : "#E9EDEF"}
              />
              <View
                style={[
                  styles.pendingEyeBadge,
                  pendingViewOnce && styles.pendingEyeBadgeOn,
                ]}
              >
                <Text style={styles.pendingEyeBadgeText}>1</Text>
              </View>
            </TouchableOpacity>

            <View style={{ flex: 1 }} />

            <TouchableOpacity
              style={styles.pendingSendCircle}
              disabled={sendingPhoto}
              onPress={() =>
                pendingPhoto &&
                void sendImageFromUri(pendingPhoto.uri, pendingViewOnce)
              }
              activeOpacity={0.85}
            >
              {sendingPhoto ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <Ionicons name="send" size={20} color="#fff" />
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <UserProfileModal
        visible={profileModalVisible}
        user={
          profileUser ||
          (id
            ? {
                id: String(id),
                name: displayName || "User",
                age: 0,
                bio: displayBio || "",
                photo: resolveMediaUrl(displayPhoto) || displayPhoto || "",
                photos: [],
                gender: displayGender || "",
                interests: [],
                isOnline: otherUserOnline,
                friendshipStatus: friendshipStatus?.status,
                areFriends: friendshipStatus?.areFriends,
                iLiked: friendshipStatus?.iLiked,
                theyLiked: friendshipStatus?.theyLiked,
              }
            : null)
        }
        onClose={() => {
          setProfileModalVisible(false);
          setProfileUser(null);
        }}
        onLike={toggleHeaderLike}
        onUnlike={toggleHeaderLike}
        likingInProgress={likingHeader}
        onBlocked={async () => {
          setProfileModalVisible(false);
          setProfileUser(null);
          try {
            await fetchFriendshipStatus();
          } catch {
            /* ignore */
          }
        }}
      />

      {/* Chat Options — full page (same as profile Options) */}
      <Modal
        visible={menuOpen}
        animationType="none"
        presentationStyle="fullScreen"
        statusBarTranslucent
        onRequestClose={() => {
          if (optionsAlert) setOptionsAlert(null);
          else if (reasonPickerOpen) setReasonPickerOpen(false);
          else if (reportOpen) setReportOpen(false);
          else if (blockSheetOpen) setBlockSheetOpen(false);
          else closeChatMenu();
        }}
      >
        <View
          style={styles.optionsPage}
          collapsable={false}
          renderToHardwareTextureAndroid
          shouldRasterizeIOS
        >
          <View
            style={[
              styles.optionsHeader,
              { paddingTop: Math.max(insets.top, 8) },
            ]}
          >
            <TouchableOpacity
              style={styles.optionsBackBtn}
              onPress={() => closeChatMenu()}
              activeOpacity={0.7}
              hitSlop={8}
            >
              <Ionicons name={NAV_ICON.back} size={24} color={tc("#262626", "fg")} />
            </TouchableOpacity>
            <Text style={styles.optionsTitle} numberOfLines={1}>
              Options
            </Text>
            <View style={styles.optionsHeaderSpacer} />
          </View>

          <View
            style={[
              styles.optionsBody,
              { paddingBottom: getSheetBottomPadding(insets.bottom) },
            ]}
          >
            <View style={styles.optionsAvatarBlock}>
              <WhatsAppAvatar
                photo={
                  resolveMediaUrl(displayPhoto) || displayPhoto || undefined
                }
                name={displayName}
                publicId={profileUser?.publicId}
                size={96}
                online={!!otherUserOnline}
                badge={profileUser?.subscriptionBadge}
                badgeExpiresAt={profileUser?.subscriptionExpiresAt}
                photoVerified={!!profileUser?.photoVerified}
              />
              <Text style={styles.optionsUserName} numberOfLines={1}>
                {getDisplayName(displayName) || displayName || "User"}
              </Text>
            </View>

            <View style={styles.optionsGroup}>
              {!(
                friendshipStatus?.status === "blocked" ||
                friendshipStatus?.iBlocked
              ) ? (
                <>
                  <TouchableOpacity
                    style={styles.optionsRow}
                    onPress={handleMenuLike}
                    activeOpacity={0.65}
                    disabled={likingHeader}
                  >
                    <Text style={styles.optionsRowText}>
                      {friendshipStatus?.areFriends || friendshipStatus?.iLiked
                        ? "Unlike"
                        : "Like"}
                    </Text>
                    <Ionicons
                      name={
                        friendshipStatus?.areFriends || friendshipStatus?.iLiked
                          ? "heart"
                          : "heart-outline"
                      }
                      size={22}
                      color={
                        friendshipStatus?.areFriends || friendshipStatus?.iLiked
                          ? "#ED4956"
                          : tc("#262626", "fg")
                      }
                    />
                  </TouchableOpacity>
                  <View style={styles.optionsDivider} />
                </>
              ) : null}

              <TouchableOpacity
                style={styles.optionsRow}
                onPress={handleMuteChat}
                activeOpacity={0.65}
              >
                <Text style={styles.optionsRowText}>
                  {chatMuted ? "Unmute" : "Mute"}
                </Text>
                <Ionicons
                  name={
                    chatMuted
                      ? "notifications-outline"
                      : "notifications-off-outline"
                  }
                  size={22}
                  color={tc("#262626", "fg")}
                />
              </TouchableOpacity>
              <View style={styles.optionsDivider} />

              <TouchableOpacity
                style={styles.optionsRow}
                onPress={() => setDisappearingPickerOpen((v) => !v)}
                activeOpacity={0.65}
              >
                <Text style={styles.optionsRowText}>
                  {disappearingTtlSec === 86400
                    ? "Disappearing (24h)"
                    : disappearingTtlSec === 604800
                      ? "Disappearing (7d)"
                      : disappearingTtlSec === 7776000
                        ? "Disappearing (90d)"
                        : "Disappearing messages"}
                </Text>
                <Ionicons name="timer-outline" size={22} color={tc("#262626", "fg")} />
              </TouchableOpacity>
              {disappearingPickerOpen ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 16, paddingBottom: 12 }}>
                  {(
                    [
                      { label: "Off", ttl: 0 },
                      { label: "24h", ttl: 86400 },
                      { label: "7d", ttl: 604800 },
                      { label: "90d", ttl: 7776000 },
                    ] as const
                  ).map((opt) => {
                    const active = disappearingTtlSec === opt.ttl;
                    return (
                      <TouchableOpacity
                        key={opt.ttl}
                        onPress={() => {
                          setDisappearingPickerOpen(false);
                          void getAuthToken().then((tk) => {
                            if (!tk) return;
                            void setDisappearingTimer(tk, peerId, opt.ttl)
                              .then(() => setDisappearingTtlSec(opt.ttl))
                              .catch(() => {});
                          });
                        }}
                        style={{
                          paddingHorizontal: 14,
                          paddingVertical: 7,
                          borderRadius: 16,
                          backgroundColor: active ? btnBg() : tc("#F2F2F7", "bg"),
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 13,
                            fontWeight: "600",
                            color: active ? btnFg() : tc("#111111", "fg"),
                          }}
                        >
                          {opt.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              ) : null}
              <View style={styles.optionsDivider} />

              <TouchableOpacity
                style={styles.optionsRow}
                onPress={handleShareFromMenu}
                activeOpacity={0.65}
              >
                <Text style={styles.optionsRowText}>Share</Text>
                <Ionicons name={NAV_ICON.share} size={22} color={tc("#262626", "fg")} />
              </TouchableOpacity>
              <View style={styles.optionsDivider} />
              <TouchableOpacity
                style={styles.optionsRow}
                onPress={
                  friendshipStatus?.iBlocked
                    ? () =>
                        setOptionsAlert({
                          title: "Unblock?",
                          message: `Unblock ${
                            getDisplayName(displayName) || "this user"
                          } so you can message again?`,
                          confirmText: "Unblock",
                          cancelText: "Cancel",
                          onConfirm: () => void runUnblockAction(),
                        })
                    : handleBlockUser
                }
                activeOpacity={0.65}
              >
                <Text style={[styles.optionsRowText, styles.optionsDanger]}>
                  {friendshipStatus?.iBlocked ? "Unblock" : "Block"}
                </Text>
                <Ionicons name="hand-left-outline" size={22} color="#ED4956" />
              </TouchableOpacity>
              <View style={styles.optionsDivider} />
              <TouchableOpacity
                style={styles.optionsRow}
                onPress={handleReportUser}
                activeOpacity={0.65}
              >
                <Text style={[styles.optionsRowText, styles.optionsDanger]}>
                  Report
                </Text>
                <Ionicons name="flag-outline" size={22} color="#ED4956" />
              </TouchableOpacity>
            </View>
          </View>

          {/* In-page confirm alert (Like / Mute / success) */}
          {optionsAlert ? (
            <View style={styles.optOverlay} pointerEvents="box-none">
              <Pressable
                style={styles.optBackdrop}
                onPress={() => setOptionsAlert(null)}
              />
              <View style={styles.optAlertCard}>
                <Text style={styles.optAlertTitle}>{optionsAlert.title}</Text>
                <Text style={styles.optAlertMessage}>
                  {optionsAlert.message}
                </Text>
                <View style={styles.optAlertActions}>
                  <TouchableOpacity
                    style={styles.optAlertBtn}
                    onPress={() => {
                      const fn = optionsAlert.onConfirm;
                      if (fn) void fn();
                      else setOptionsAlert(null);
                    }}
                    activeOpacity={0.55}
                    disabled={optionsActionBusy}
                  >
                    <Text
                      style={[
                        styles.optAlertBtnConfirm,
                        optionsAlert.destructive && styles.optAlertBtnDanger,
                      ]}
                    >
                      {optionsAlert.confirmText}
                    </Text>
                  </TouchableOpacity>
                  {optionsAlert.cancelText ? (
                    <>
                      <View style={styles.optAlertVDivider} />
                      <TouchableOpacity
                        style={styles.optAlertBtn}
                        onPress={() => setOptionsAlert(null)}
                        activeOpacity={0.55}
                      >
                        <Text style={styles.optAlertBtnCancel}>
                          {optionsAlert.cancelText}
                        </Text>
                      </TouchableOpacity>
                    </>
                  ) : null}
                </View>
              </View>
            </View>
          ) : null}

          {/* Block sheet */}
          {blockSheetOpen ? (
            <View style={styles.optSheetOverlay} pointerEvents="box-none">
              <Animated.View
                style={[styles.optBackdrop, { opacity: optionsSheetAnim }]}
              >
                <Pressable
                  style={StyleSheet.absoluteFill}
                  onPress={() => setBlockSheetOpen(false)}
                />
              </Animated.View>
              <Animated.View
                style={[
                  styles.optSheet,
                  {
                    paddingBottom: getSheetBottomPadding(insets.bottom),
                    transform: [
                      {
                        translateY: optionsSheetAnim.interpolate({
                          inputRange: [0, 1],
                          outputRange: [420, 0],
                        }),
                      },
                    ],
                  },
                ]}
              >
                <View style={styles.optHandle} />
                <View style={styles.optSheetHeader}>
                  <Text style={styles.optSheetTitle} numberOfLines={2}>
                    {`Block "${getDisplayName(displayName) || "User"}"?`}
                  </Text>
                  <TouchableOpacity
                    style={styles.optCloseBtn}
                    onPress={() => setBlockSheetOpen(false)}
                    activeOpacity={0.7}
                  >
                    <Ionicons name="close" size={19} color={tc("#000000", "fg")} />
                  </TouchableOpacity>
                </View>
                <View style={styles.optInfoCard}>
                  <Text style={styles.optInfoText}>
                    This person won’t be able to message or call you. They won’t
                    know you blocked or reported them.
                  </Text>
                  <Text style={[styles.optInfoText, { marginTop: 14 }]}>
                    If you block and report, recent messages from this chat may
                    also be sent to Luvstor.
                  </Text>
                </View>
                <View style={styles.optActionCard}>
                  <TouchableOpacity
                    style={styles.optActionRow}
                    activeOpacity={0.55}
                    disabled={optionsActionBusy}
                    onPress={() => openReasonPicker(true)}
                  >
                    <Ionicons
                      name="warning-outline"
                      size={22}
                      color="#FF3B30"
                    />
                    <Text style={styles.optActionText}>Block and report</Text>
                  </TouchableOpacity>
                  <View style={styles.optActionDivider} />
                  <TouchableOpacity
                    style={styles.optActionRow}
                    activeOpacity={0.55}
                    disabled={optionsActionBusy}
                    onPress={() => void doBlockFromOptions()}
                  >
                    <Ionicons name="ban-outline" size={22} color="#FF3B30" />
                    <Text style={styles.optActionText}>Block</Text>
                  </TouchableOpacity>
                </View>
              </Animated.View>
            </View>
          ) : null}

          {/* Report sheet */}
          {reportOpen ? (
            <View style={styles.optSheetOverlay} pointerEvents="box-none">
              <Animated.View
                style={[styles.optBackdrop, { opacity: optionsSheetAnim }]}
              >
                <Pressable
                  style={StyleSheet.absoluteFill}
                  onPress={() => setReportOpen(false)}
                />
              </Animated.View>
              <Animated.View
                style={[
                  styles.optSheet,
                  {
                    paddingBottom: getSheetBottomPadding(insets.bottom),
                    transform: [
                      {
                        translateY: optionsSheetAnim.interpolate({
                          inputRange: [0, 1],
                          outputRange: [420, 0],
                        }),
                      },
                    ],
                  },
                ]}
              >
                <View style={styles.optHandle} />
                <View style={styles.optSheetHeader}>
                  <Text style={styles.optSheetTitle}>Report to Luvstor</Text>
                  <TouchableOpacity
                    style={styles.optCloseBtn}
                    onPress={() => setReportOpen(false)}
                    activeOpacity={0.7}
                  >
                    <Ionicons name="close" size={19} color={tc("#000000", "fg")} />
                  </TouchableOpacity>
                </View>
                <View style={styles.optInfoCard}>
                  <Text style={styles.optInfoText}>
                    Recent messages from this chat may be sent to Luvstor. This
                    person won’t know you blocked or reported them.
                  </Text>
                  <Text style={[styles.optInfoText, { marginTop: 14 }]}>
                    If you report and block, this person won’t be able to
                    message or call you.
                  </Text>
                </View>
                <View style={styles.optActionCard}>
                  <TouchableOpacity
                    style={styles.optActionRow}
                    activeOpacity={0.55}
                    disabled={optionsActionBusy}
                    onPress={() => openReasonPicker(true)}
                  >
                    <Ionicons name="ban-outline" size={22} color="#FF3B30" />
                    <Text style={styles.optActionText}>Report and block</Text>
                  </TouchableOpacity>
                  <View style={styles.optActionDivider} />
                  <TouchableOpacity
                    style={styles.optActionRow}
                    activeOpacity={0.55}
                    disabled={optionsActionBusy}
                    onPress={() => openReasonPicker(false)}
                  >
                    <Ionicons
                      name="warning-outline"
                      size={22}
                      color="#FF3B30"
                    />
                    <Text style={styles.optActionText}>Report</Text>
                  </TouchableOpacity>
                </View>
              </Animated.View>
            </View>
          ) : null}

          {/* Report reasons */}
          {reasonPickerOpen ? (
            <View style={styles.optSheetOverlay} pointerEvents="box-none">
              <Animated.View
                style={[styles.optBackdrop, { opacity: optionsSheetAnim }]}
              >
                <Pressable
                  style={StyleSheet.absoluteFill}
                  onPress={() => setReasonPickerOpen(false)}
                />
              </Animated.View>
              <Animated.View
                style={[
                  styles.optSheet,
                  {
                    paddingBottom: getSheetBottomPadding(insets.bottom),
                    transform: [
                      {
                        translateY: optionsSheetAnim.interpolate({
                          inputRange: [0, 1],
                          outputRange: [520, 0],
                        }),
                      },
                    ],
                  },
                ]}
              >
                <View style={styles.optHandle} />
                <View style={styles.optSheetHeader}>
                  <Text style={styles.optSheetTitle}>
                    {pendingAlsoBlock ? "Report and block" : "Report"}
                  </Text>
                  <TouchableOpacity
                    style={styles.optCloseBtn}
                    onPress={() => setReasonPickerOpen(false)}
                    activeOpacity={0.7}
                  >
                    <Ionicons name="close" size={19} color={tc("#000000", "fg")} />
                  </TouchableOpacity>
                </View>
                <View style={styles.optActionCard}>
                  {(
                    [
                      { key: "spam", label: "Spam" },
                      { key: "harassment", label: "Harassment or bullying" },
                      {
                        key: "inappropriate",
                        label: "Inappropriate content",
                      },
                      { key: "fake_profile", label: "Fake profile" },
                      { key: "underage", label: "Underage user" },
                      { key: "child_safety", label: "Child safety / CSAE" },
                      { key: "other", label: "Other" },
                    ] as { key: ReportReason; label: string }[]
                  ).map((item, index) => (
                    <React.Fragment key={item.key}>
                      {index > 0 ? (
                        <View style={styles.optReasonDivider} />
                      ) : null}
                      <TouchableOpacity
                        style={styles.optReasonRow}
                        activeOpacity={0.55}
                        disabled={optionsActionBusy}
                        onPress={() =>
                          void submitReport(item.key, pendingAlsoBlock)
                        }
                      >
                        <Text style={styles.optReasonText}>{item.label}</Text>
                      </TouchableOpacity>
                    </React.Fragment>
                  ))}
                </View>
              </Animated.View>
            </View>
          ) : null}
        </View>
      </Modal>
      <DailyChatPassModal
        visible={dailyChatPassOpen}
        resetAt={dailyChatLimitInfo?.resetAt}
        remainingResetMs={dailyChatLimitInfo?.remainingResetMs}
        message={dailyChatLimitInfo?.message}
        onClose={() => setDailyChatPassOpen(false)}
        onUnlocked={async () => {
          setDailyChatPassOpen(false);
          try {
            const token = await getAuthToken();
            if (token && id) {
              const fresh = await fetchChatAccess(token, String(id));
              applyChatAccess(fresh);
            }
          } catch {
            setChatAccess((prev) =>
              prev
                ? {
                    ...prev,
                    ok: true,
                    canChat: true,
                    hasActiveSession: true,
                    hasDailyChatPass: true,
                    code: undefined,
                  }
                : prev,
            );
          }
          showAlert({
            title: "24-Hour Chat Pass Active",
            message: "You can now chat with unlimited people for the next 24 hours.",
            icon: "checkmark-circle",
          });
        }}
      />
      </Animated.View>
    </GestureHandlerRootView>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
  container: { flex: 1, backgroundColor: "#ECE5DD", position: "relative" },
  chatLeaveLayer: { flex: 1 },
  inCallBannerSpacer: { height: 62 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#E7E0EC",
    backgroundColor: "#FFFFFF",
  },
  backButton: {
    minWidth: 36,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  userInfo: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    marginLeft: 6,
    paddingRight: 8,
    overflow: "hidden",
  },
  userTextCol: {
    flex: 1,
    minWidth: 0,
    marginLeft: 10,
  },
  avatarContainer: { position: "relative" },
  avatar: {
    width: 45,
    height: 45,
    borderRadius: 22.5,
    backgroundColor: "#F5F5F5",
  },
  onlineIndicator: {
    position: "absolute",
    bottom: 2,
    right: 2,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: "#4CAF50",
    borderWidth: 2,
    borderColor: "#fff",
  },
  userName: { fontSize: 17, fontWeight: "700", color: "#333" },
  userStatus: {
    fontSize: 12,
    color: "#4CAF50",
    fontWeight: "500",
  },
  selectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 15,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#E7E0EC",
    backgroundColor: "#FFFFFF",
  },
  selectionHeaderLeft: { flexDirection: "row", alignItems: "center" },
  selectionCountText: {
    fontSize: 18,
    fontWeight: "bold",
    color: "#333",
    marginLeft: 15,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
    gap: 2,
  },
  actionButton: {
    width: 34,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  optionsPage: {
    flex: 1,
    backgroundColor: "#F2F2F7",
    position: "relative",
  },
  optionsHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingBottom: 10,
    backgroundColor: "#F2F2F7",
  },
  optionsBackBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000000",
    shadowOpacity: 0.06,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  optionsHeaderSpacer: {
    width: 40,
  },
  optionsTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 18,
    fontWeight: "700",
    color: "#000000",
  },
  optionsBody: {
    flex: 1,
    paddingTop: 24,
    paddingHorizontal: 16,
  },
  optionsAvatarBlock: {
    alignItems: "center",
    marginBottom: 26,
    gap: 12,
  },
  optionsUserName: {
    fontSize: 19,
    fontWeight: "700",
    color: "#000000",
  },
  optionsGroup: {
    backgroundColor: "#FFFFFF",
    borderRadius: 24,
    overflow: "hidden",
  },
  optionsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 54,
    paddingVertical: 14,
    paddingHorizontal: 18,
    backgroundColor: "#FFFFFF",
  },
  optionsRowText: {
    flex: 1,
    fontSize: 16.5,
    fontWeight: "400",
    color: "#000000",
  },
  optionsDanger: {
    color: "#FF3B30",
  },
  optionsDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "#E5E5EA",
    marginLeft: 18,
  },
  optOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 50,
    elevation: 50,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 28,
  },
  optSheetOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 40,
    elevation: 40,
    justifyContent: "flex-end",
  },
  optBackdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(0,0,0,0.42)",
  },
  optHandle: {
    alignSelf: "center",
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#C7C7CC",
  },
  optAlertCard: {
    width: "100%",
    maxWidth: 340,
    backgroundColor: "#F2F2F7",
    borderRadius: 28,
    overflow: "hidden",
    zIndex: 51,
  },
  optAlertTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#000000",
    textAlign: "center",
    paddingTop: 20,
    paddingHorizontal: 18,
  },
  optAlertMessage: {
    fontSize: 14,
    lineHeight: 20,
    color: "#8E8E93",
    textAlign: "center",
    paddingHorizontal: 18,
    paddingTop: 8,
    paddingBottom: 18,
  },
  optAlertActions: {
    flexDirection: "row",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#E5E5EA",
    minHeight: 52,
    backgroundColor: "#FFFFFF",
  },
  optAlertBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14,
    paddingHorizontal: 8,
  },
  optAlertVDivider: {
    width: StyleSheet.hairlineWidth,
    backgroundColor: "#E5E5EA",
  },
  optAlertBtnCancel: {
    fontSize: 16,
    fontWeight: "500",
    color: "#8E8E93",
  },
  optAlertBtnConfirm: {
    fontSize: 16,
    fontWeight: "600",
    color: "#6750A4",
  },
  optAlertBtnDanger: {
    color: "#FF3B30",
  },
  optSheet: {
    width: "100%",
    maxWidth: 560,
    alignSelf: "center",
    backgroundColor: "#F2F2F7",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 16,
    paddingTop: 10,
    gap: 12,
    zIndex: 41,
  },
  optSheetHeader: {
    minHeight: 42,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 44,
  },
  optSheetTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#000000",
    textAlign: "center",
  },
  optCloseBtn: {
    position: "absolute",
    right: 2,
    top: 3,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000000",
    shadowOpacity: 0.08,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  optInfoCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 24,
    paddingHorizontal: 18,
    paddingVertical: 16,
  },
  optInfoText: {
    fontSize: 15,
    lineHeight: 21,
    color: "#000000",
  },
  optActionCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 24,
    overflow: "hidden",
  },
  optActionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 54,
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  optActionDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "#E5E5EA",
    marginLeft: 54,
  },
  optActionText: {
    fontSize: 16.5,
    fontWeight: "500",
    color: "#FF3B30",
  },
  optReasonRow: {
    minHeight: 54,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  optReasonDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "#E5E5EA",
  },
  optReasonText: {
    fontSize: 16.5,
    fontWeight: "500",
    color: "#6750A4",
    textAlign: "center",
  },
  reportBackdrop: {
    flex: 1,
    backgroundColor: "transparent",
    justifyContent: "flex-end",
  },
  reportSheet: {
    backgroundColor: "#fff",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingBottom: 20,
    paddingTop: 6,
  },
  reportHandle: {
    alignSelf: "center",
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#D1D7DB",
    marginBottom: 12,
  },
  reportTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: "#111B21",
    paddingHorizontal: 18,
    marginBottom: 2,
  },
  reportSubtitle: {
    fontSize: 13,
    color: "#667781",
    paddingHorizontal: 18,
    marginBottom: 8,
    lineHeight: 18,
  },
  reportRow: {
    paddingHorizontal: 18,
    paddingVertical: 14,
    minHeight: 48,
    justifyContent: "center",
  },
  reportRowBorder: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#E9EDEF",
  },
  reportRowText: {
    fontSize: 16,
    color: "#111B21",
  },
  reportCancel: {
    marginTop: 8,
    marginHorizontal: 16,
    alignItems: "center",
    paddingVertical: 13,
    borderRadius: 24,
    backgroundColor: "#F0F2F5",
  },
  reportCancelText: {
    fontSize: 15,
    fontWeight: "600",
    color: "#667781",
  },
  chatContainer: { flex: 1, backgroundColor: "#ECE5DD" },
  chatBody: { flex: 1, minHeight: 0, position: "relative" },
  composerFloatHost: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 10,
  },
  composerFadeGradient: {
    position: "absolute",
    left: 0,
    right: 0,
    top: -16,
    bottom: 0,
  },
  messagesFlatList: { flex: 1, minHeight: 0, backgroundColor: "#ECE5DD" },
  loadingOlderWrap: {
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  scrollToBottomBtn: {
    position: "absolute",
    right: 14,
    bottom: 84,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.16,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 5,
    zIndex: 12,
  },
  scrollToBottomBadge: {
    position: "absolute",
    top: -6,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: "#370372",
    alignItems: "center",
    justifyContent: "center",
  },
  scrollToBottomBadgeText: {
    color: "#FFFFFF",
    fontSize: 10,
    fontWeight: "700",
  },
  composerAccessoryDock: {
    width: "100%",
    backgroundColor: "transparent",
  },
  composerDock: {
    width: "100%",
    backgroundColor: "transparent",
  },
  composerSafeSpacer: {
    width: "100%",
    backgroundColor: "transparent",
  },
  composerSticky: {
    width: "100%",
    backgroundColor: "transparent",
  },
  messagesList: {
    flexGrow: 1,
    paddingVertical: 8,
  },
  emptyChatBanner: {
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 4,
    alignItems: "center",
  },
  emptyChatText: {
    color: "#54656F",
    fontSize: 13,
    textAlign: "center",
    lineHeight: 18,
  },
  composerWrap: {
    backgroundColor: "transparent",
  },
  tokenStatusBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 6,
    backgroundColor: "#FAFAFA",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#EEEEEE",
  },
  tokenStatusText: {
    fontSize: 11,
    color: "#777",
    fontWeight: "500",
  },
  warningBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: IS_WIDE ? 20 : IS_COMPACT ? 8 : 10,
    marginBottom: 4,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: "#fff3e0",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#ffcc80",
  },
  callPromptBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: IS_WIDE ? 20 : IS_COMPACT ? 8 : 10,
    marginBottom: 4,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: "#F3E8FF",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#E9D5FF",
  },
  callPromptTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: "#4C1D95",
  },
  callPromptSub: {
    fontSize: 13,
    color: "#6B7280",
    marginTop: 2,
  },
  callPromptBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: btnBg(),
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 20,
  },
  callPromptBtnText: {
    color: btnFg(),
    fontWeight: "700",
    fontSize: 14,
  },
  warningText: {
    fontSize: 12,
    color: "#e65100",
    fontWeight: "500",
    flex: 1,
  },
  blockedBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: IS_WIDE ? 20 : IS_COMPACT ? 8 : 10,
    marginBottom: 4,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: "#ffebee",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#ef9a9a",
  },
  blockedText: {
    fontSize: 12,
    color: "#c62828",
    fontWeight: "600",
    flex: 1,
  },
  youBlockedBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: IS_WIDE ? 20 : IS_COMPACT ? 8 : 10,
    marginBottom: 4,
    borderRadius: 16,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(0,0,0,0.06)",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 2,
  },
  youBlockedText: {
    flex: 1,
    fontSize: 13,
    color: "#667781",
    lineHeight: 18,
    textAlign: "center",
  },
  composerDisabledPill: {
    flex: 1,
    minHeight: SEND_BTN,
    borderRadius: SEND_BTN / 2,
    backgroundColor: "#FFFFFF",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(0,0,0,0.06)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  composerDisabledHint: {
    textAlign: "center",
    fontSize: 14,
    color: "#8696A0",
    fontWeight: "500",
  },
  messageRow: {
    width: "100%",
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
  },
  senderChangeRow: {
    marginTop: 10,
  },
  callEventRow: {
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
    paddingHorizontal: 24,
  },
  callEventChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(17, 27, 33, 0.06)",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    maxWidth: "90%",
  },
  callEventText: {
    color: "#667781",
    fontSize: 12.5,
    fontWeight: "600",
  },
  highlightedMessageRow: {
    backgroundColor: "rgba(103, 80, 164, 0.18)",
  },
  selectedMessageRow: { backgroundColor: "rgba(142,45,226,0.06)" },
  mediaSelected: {
    opacity: 0.85,
    borderWidth: 2,
    borderColor: "#8E2DE2",
    borderRadius: 12,
  },
  checkboxContainer: { marginRight: 12 },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: "#ccc",
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "transparent",
  },
  checkboxSelected: { backgroundColor: "#8E2DE2", borderColor: "#8E2DE2" },
  messageContainer: {
    marginBottom: 4,
    maxWidth: "80%",
    flexShrink: 1,
  },
  myMessage: { alignSelf: "flex-end", marginLeft: "auto" },
  otherMessage: { alignSelf: "flex-start", marginRight: "auto" },
  bubbleWrapper: { flexDirection: "row", alignItems: "flex-start" },
  myBubbleWrapper: { flexDirection: "row" },
  otherBubbleWrapper: { flexDirection: "row-reverse" },
  // Luvstor text bubbles
  messageBubble: {
    alignSelf: "flex-start",
    paddingLeft: 13,
    paddingRight: 11,
    paddingTop: 8,
    paddingBottom: 7,
    borderRadius: 18,
    maxWidth: "100%",
  },
  myBubbleBorder: {
    backgroundColor: SENDER_BUBBLE_BLACK,
    borderBottomRightRadius: 4,
    borderWidth: 1,
    borderColor: SENDER_BUBBLE_BLACK,
  },
  otherBubbleBorder: {
    backgroundColor: "#F0F0F0",
    borderBottomLeftRadius: 4,
  },
  messageTextWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "flex-end",
    alignSelf: "flex-start",
    maxWidth: "100%",
  },
  messageText: {
    fontSize: 16,
    lineHeight: 21.5,
    flexShrink: 1,
  },
  messageTextBold: {
    fontWeight: "600",
  },
  messageMetaInline: {
    flexDirection: "row",
    alignItems: "center",
    marginLeft: "auto",
    paddingLeft: 10,
    marginBottom: -1,
    flexShrink: 0,
  },
  messageMetaInlineMultiLine: {
    flexBasis: "100%",
    justifyContent: "flex-end",
    paddingLeft: 0,
    marginTop: 2,
  },
  messageTime: {
    fontSize: 11,
    fontWeight: "400",
    lineHeight: 13,
    includeFontPadding: false,
  },
  myMessageTime: { color: "rgba(255,255,255,0.75)" },
  failedRetryLabel: {
    fontSize: 11,
    fontWeight: "600",
    lineHeight: 14,
    color: "#F15C6D",
  },
  otherMessageTime: { color: "#667781" },
  singleDeliveryTick: {
    marginLeft: 3,
  },
  doubleDeliveryTicks: {
    width: 16,
    height: 12,
    marginLeft: 3,
    position: "relative",
  },
  doubleDeliveryTickBack: {
    position: "absolute",
    left: 0,
    top: 0,
  },
  doubleDeliveryTickFront: {
    position: "absolute",
    left: 5,
    top: -1,
  },
  myMessageText: { color: "#fff" },
  otherMessageText: { color: "#333" },
  myDeletedBubble: {
    backgroundColor: "rgba(17,17,17,0.72)",
    borderBottomRightRadius: 4,
  },
  otherDeletedBubble: {
    backgroundColor: "#F0F0F0",
    borderBottomLeftRadius: 4,
  },
  deletedMessageContent: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 2,
    paddingRight: 2,
  },
  deletedMessageText: { fontSize: 14, fontStyle: "italic", lineHeight: 18 },
  myDeletedMessageText: { color: "rgba(255,255,255,0.75)" },
  otherDeletedMessageText: { color: "#999" },
  typingBubble: {
    backgroundColor: "#F0F0F0",
    minWidth: 52,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  typingDotsRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    height: 9,
  },
  typingDot: {
    width: 4.5,
    height: 4.5,
    borderRadius: 2.25,
    backgroundColor: "#8696A0",
    marginHorizontal: 1.5,
  },
  imageBubble: { borderRadius: 12, overflow: "hidden" },
  myImageBubble: { borderTopRightRadius: 3 },
  otherImageBubble: { borderTopLeftRadius: 3 },
  // WhatsApp-style compact voice note (no overflow)
  voiceBubble: {
    maxWidth: 210,
    minWidth: 160,
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 7,
    paddingLeft: 7,
    paddingRight: 10,
    borderRadius: 12,
  },
  myVoiceBubble: {
    backgroundColor: SENDER_BUBBLE_BLACK,
    borderTopRightRadius: 2,
  },
  otherVoiceBubble: {
    backgroundColor: "#F0F0F0",
    borderTopLeftRadius: 2,
  },
  voicePlayBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 8,
    flexShrink: 0,
  },
  myVoicePlayBtn: { backgroundColor: "#fff" },
  otherVoicePlayBtn: { backgroundColor: "#8E2DE2" },
  voiceBody: {
    flexShrink: 1,
    flexGrow: 1,
    minWidth: 0,
    justifyContent: "center",
  },
  voiceWaveRow: {
    flexDirection: "row",
    alignItems: "center",
    height: 18,
    overflow: "hidden",
    gap: 1.5,
  },
  voiceWaveBar: { width: 2.2, borderRadius: 1.5, flexShrink: 0 },
  voiceMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 3,
  },
  voiceDuration: { fontSize: 10, fontWeight: "500" },
  myVoiceDuration: { color: "rgba(255,255,255,0.9)" },
  otherVoiceDuration: { color: "#667781" },
  voiceTimeRow: { flexDirection: "row", alignItems: "center", marginLeft: 8 },
  voiceTime: { fontSize: 9, fontWeight: "400" },
  myVoiceTime: { color: "rgba(255,255,255,0.75)" },
  otherVoiceTime: { color: "#999" },
  imageTimeOverlay: {
    position: "absolute",
    bottom: 5,
    right: 5,
    backgroundColor: "rgba(0,0,0,0.4)",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 10,
    flexDirection: "row",
    alignItems: "center",
  },
  imageBufferOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: "rgba(0,0,0,0.32)",
    alignItems: "center",
    justifyContent: "center",
  },
  imageBufferRing: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 2.5,
    borderColor: "rgba(255,255,255,0.55)",
    backgroundColor: "rgba(0,0,0,0.35)",
    alignItems: "center",
    justifyContent: "center",
  },
  viewOncePhotoBadge: {
    position: "absolute",
    top: 8,
    left: 8,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(0,0,0,0.5)",
    paddingLeft: 7,
    paddingRight: 6,
    paddingVertical: 4,
    borderRadius: 14,
    gap: 4,
  },
  viewOncePhotoOne: {
    minWidth: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 3,
  },
  viewOncePhotoOneText: {
    color: "#111",
    fontSize: 9,
    fontWeight: "800",
  },
  inputContainer: {
    flexDirection: "row",
    alignItems: "flex-end",
    paddingHorizontal: IS_WIDE ? 20 : IS_COMPACT ? 8 : 10,
    paddingTop: 4,
    paddingBottom: 6,
    backgroundColor: "transparent",
    gap: IS_COMPACT ? 6 : 8,
    width: "100%",
    maxWidth: IS_WIDE ? 720 : undefined,
    alignSelf: "center",
  },
  attachButton: {
    width: SEND_BTN,
    height: SEND_BTN,
    borderRadius: SEND_BTN / 2,
    backgroundColor: "#FFFFFF",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(0,0,0,0.06)",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  cameraButton: {
    width: SEND_BTN,
    height: SEND_BTN,
    borderRadius: SEND_BTN / 2,
    backgroundColor: "#FFFFFF",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(0,0,0,0.06)",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  composerCenter: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "flex-end",
    position: "relative",
  },
  inputWrapper: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderRadius: SEND_BTN / 2,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(0,0,0,0.06)",
    paddingHorizontal: IS_COMPACT ? 14 : 16,
    minHeight: SEND_BTN,
    maxHeight: IS_WIDE ? 120 : 104,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  inputWhileRecording: {
    opacity: 0,
  },
  recordingOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    justifyContent: "center",
  },
  input: {
    flex: 1,
    paddingTop: Platform.OS === "ios" ? 10 : 8,
    paddingBottom: Platform.OS === "ios" ? 10 : 8,
    maxHeight: IS_WIDE ? 110 : 94,
    fontSize: IS_COMPACT ? 15.5 : 16.5,
    lineHeight: IS_COMPACT ? 20 : 21,
    color: "#111",
    includeFontPadding: false,
  },
  sendButton: {
    width: SEND_BTN,
    height: SEND_BTN,
    borderRadius: SEND_BTN / 2,
    marginBottom: 0,
    marginLeft: 0,
    flexShrink: 0,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 5,
    elevation: 3,
  },
  sendButtonDisabled: {
    opacity: 0.4,
  },
  sendButtonRecording: {
    transform: [{ scale: 1.1 }],
  },
  sendButtonGradient: {
    flex: 1,
    borderRadius: SEND_BTN / 2,
    overflow: "hidden",
    justifyContent: "center",
    alignItems: "center",
  },
  recordingWrapper: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderRadius: SEND_BTN / 2,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(0,0,0,0.06)",
    paddingHorizontal: IS_COMPACT ? 12 : 14,
    minHeight: SEND_BTN,
    justifyContent: "space-between",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  recordingIndicatorContainer: { flexDirection: "row", alignItems: "center" },
  recordingDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#ff4444",
    marginRight: 6,
  },
  recordingTime: {
    fontSize: IS_COMPACT ? 13 : 14,
    color: "#333",
    fontWeight: "600",
  },
  recordingText: {
    fontSize: IS_COMPACT ? 12 : 13,
    color: "#666",
    flex: 1,
    marginLeft: 8,
  },
  recordingTextCancel: {
    color: "#ff4444",
    fontWeight: "600",
  },
  deleteRecordingButton: { padding: 4 },
  imagePreviewContainer: {
    marginHorizontal: Math.max(12, SCREEN_WIDTH * 0.04),
    marginBottom: 8,
    borderRadius: 12,
    overflow: "hidden",
    position: "relative",
    height: IMAGE_PREVIEW_SIZE,
    width: IMAGE_PREVIEW_SIZE * 0.85,
    maxWidth: SCREEN_WIDTH * 0.35,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#8E2DE2",
    alignSelf: "flex-start",
  },
  imagePreview: { width: "100%", height: "100%", borderRadius: 12 },
  cancelImageButton: {
    position: "absolute",
    top: 5,
    right: 5,
    backgroundColor: "#fff",
    borderRadius: 15,
  },
  fullScreenContainer: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.9)",
    justifyContent: "center",
    alignItems: "center",
  },
  closeFullScreenButton: {
    position: "absolute",
    top: 50,
    right: 20,
    zIndex: 10,
    padding: 10,
  },
  fullScreenImage: { width: "100%", height: "100%" },
  fullScreenPhotoWrap: {
    flex: 1,
    width: "100%",
    height: "100%",
    backgroundColor: "#000",
  },
  fullScreenBuffer: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.2)",
  },
  viewOnceBubble: {
    minWidth: 158,
    maxWidth: 210,
    paddingVertical: 6,
    paddingHorizontal: 8,
    alignSelf: "flex-start",
  },
  viewOnceRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  viewOnceIconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  viewOnceIconCircleMe: {
    backgroundColor: "rgba(255,255,255,0.22)",
  },
  viewOnceIconCircleOther: {
    backgroundColor: "rgba(103,80,164,0.12)",
  },
  viewOnceOneBadge: {
    position: "absolute",
    right: -3,
    bottom: -2,
    width: 13,
    height: 13,
    borderRadius: 7,
    backgroundColor: "#FF4B6E",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: "#6750A4",
  },
  viewOnceOneBadgeOther: {
    borderColor: "#F0F0F0",
  },
  viewOnceOneBadgeText: {
    color: "#fff",
    fontSize: 8,
    fontWeight: "800",
    lineHeight: 10,
  },
  viewOnceTextCol: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 72,
    justifyContent: "center",
  },
  viewOnceLabel: {
    fontSize: 13.5,
    fontWeight: "600",
    lineHeight: 17,
  },
  viewOnceLabelMe: { color: "#fff" },
  viewOnceLabelOther: { color: "#111" },
  viewOnceMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 0,
    gap: 6,
  },
  viewOnceMeta: {
    fontSize: 11,
    flexShrink: 1,
  },
  viewOnceMetaMe: { color: "rgba(255,255,255,0.75)" },
  viewOnceMetaOther: { color: "#667781" },
  viewOnceTimeWrap: {
    flexDirection: "row",
    alignItems: "center",
    marginLeft: "auto",
    flexShrink: 0,
    gap: 1,
  },
  viewOnceFullBadge: {
    position: "absolute",
    top: 58,
    alignSelf: "center",
    zIndex: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(103,80,164,0.92)",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  viewOnceFullBadgeText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "700",
  },
  pendingPhotoOverlay: {
    flex: 1,
    backgroundColor: "#000",
    justifyContent: "space-between",
  },
  pendingPhotoTopBar: {
    paddingHorizontal: 14,
    paddingBottom: 8,
  },
  pendingPhotoCloseBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  pendingPhotoFull: {
    flex: 1,
    width: "100%",
  },
  pendingPhotoBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingTop: 10,
    gap: 12,
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  pendingEyeBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  pendingEyeBtnOn: {
    backgroundColor: "#6750A4",
  },
  pendingEyeBadge: {
    position: "absolute",
    right: 4,
    bottom: 4,
    minWidth: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: "rgba(255,255,255,0.35)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 3,
  },
  pendingEyeBadgeOn: {
    backgroundColor: "#FF4B6E",
  },
  pendingEyeBadgeText: {
    color: "#fff",
    fontSize: 9,
    fontWeight: "800",
    lineHeight: 11,
  },
  pendingSendCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "#6750A4",
    alignItems: "center",
    justifyContent: "center",
  },
  replyActionContainer: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    justifyContent: "center",
    alignItems: "center",
    width: 56,
    paddingLeft: 8,
  },
  replyActionIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "#8E2DE2",
    justifyContent: "center",
    alignItems: "center",
  },
  replyBubble: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 8,
    marginBottom: 6,
    overflow: "hidden",
    minHeight: 40,
  },
  replyBubbleVoice: {
    minWidth: 158,
  },
  replyBubbleAccent: {
    width: 3,
    alignSelf: "stretch",
  },
  myReplyBubbleAccent: {
    backgroundColor: "rgba(255,255,255,0.9)",
  },
  otherReplyBubbleAccent: {
    backgroundColor: "#6750A4",
  },
  replyBubbleBody: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  replyBubbleThumb: {
    width: 36,
    height: 36,
    borderRadius: 6,
    marginRight: 6,
  },
  replyBubbleViewOnceThumb: {
    width: 36,
    height: 36,
    borderRadius: 6,
    marginRight: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  replyBubbleViewOnceThumbMe: {
    backgroundColor: "rgba(255,255,255,0.18)",
  },
  replyBubbleViewOnceThumbOther: {
    backgroundColor: "rgba(103,80,164,0.12)",
  },
  myReplyBubble: {
    backgroundColor: "rgba(255,255,255,0.14)",
  },
  otherReplyBubble: {
    backgroundColor: "rgba(0,0,0,0.06)",
  },
  replyBubbleName: { fontSize: 12, fontWeight: "700", marginBottom: 2 },
  myReplyBubbleName: { color: "#fff" },
  otherReplyBubbleName: { color: "#6750A4" },
  replyBubbleTextRow: {
    flexDirection: "row",
    alignItems: "center",
    minWidth: 0,
  },
  replyBubbleText: { fontSize: 13, flexShrink: 1 },
  myReplyBubbleText: { color: "rgba(255,255,255,0.85)" },
  otherReplyBubbleText: { color: "#555" },
  replyingToContainer: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: IS_WIDE ? 20 : IS_COMPACT ? 8 : 10,
    marginBottom: 4,
    borderRadius: 16,
    backgroundColor: "#FFFFFF",
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(0,0,0,0.06)",
    gap: 10,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  replyingToAccent: {
    width: 3,
    alignSelf: "stretch",
    borderRadius: 2,
    backgroundColor: "#6750A4",
  },
  replyingToContent: { flex: 1, minWidth: 0 },
  replyingToName: {
    fontSize: 13,
    fontWeight: "700",
    color: "#6750A4",
    marginBottom: 2,
  },
  replyingToText: { fontSize: 13, color: "#667781" },
  replyingToThumb: {
    width: 40,
    height: 40,
    borderRadius: 6,
  },
  replyingToViewOnceThumb: {
    width: 40,
    height: 40,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(103,80,164,0.1)",
  },
  cancelReplyingToButton: { padding: 4 },
}),
);
