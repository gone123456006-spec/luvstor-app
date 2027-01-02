import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import React from "react";
import {
    ActivityIndicator,
    AppState,
    BackHandler,
    FlatList,
    Keyboard,
    Platform,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAppAlert } from "../../components/AppAlert";
import { useResponsive } from "../../hooks/useResponsive";
import { ListRowSkeleton } from "../../components/ScreenSkeleton";
import MoodMascot from "../../components/MoodMascot";
import SearchModeOverlay, {
  type SearchBarRect,
} from "../../components/SearchModeOverlay";
import CreateGroupModal from "../../components/CreateGroupModal";
import { fetchMyGroups, fetchPendingSenderKeys, type GroupSummary } from "../../utils/chatFeatures";
import DiscoverPremiumModal from "../../components/DiscoverPremiumModal";
import UserProfileModal from "../../components/UserProfileModal";
import WhatsAppAvatar, {
    getDisplayName,
} from "../../components/WhatsAppAvatar";
import { useAuth } from "../../contexts/AuthContext";
import { useSocket } from "../../contexts/SocketContext";
import { apiRequest } from "../../utils/api";
import { runWhenIdle } from "../../utils/idle";
import { resolveMediaUrl } from "../../utils/media";
import {
  getRememberedPeerProfile,
  isUsableName,
  isUsablePhoto,
  mergePeerProfile,
  rememberPeerProfile,
  resolvePeerPhoto,
} from "../../utils/peerProfile";
import { getAuthToken, getCurrentAuthUser } from "../../utils/auth";
import {
    archiveConversation,
    deleteConversationPermanently,
    fetchArchivedConversations,
    unarchiveConversation,
} from "../../utils/chatActions";
import {
    getChatListCache,
    hydrateChatListCache,
    setChatListCache,
    type ChatFilterKey,
    type ConversationItem,
} from "../../utils/chatListCache";
import { pinConversation } from "../../utils/chatFeatures";
import { isGenericChatPreviewPlaceholder } from "../../utils/chatListPreviewPatch";
import { canonicalRoomId } from "../../utils/chatIsolation";
import {
  decryptGroupMessage,
  decryptPayloadText,
  ingestSenderKeyEnvelope,
} from "../../utils/e2ee/sessionManager";
import {
    isIncomingRequestRow,
    patchListsForFriendAction,
    removeConversationFromAllLists,
    removeConversationFromMainLists,
} from "../../utils/friendListPatch";
import {
    acceptFriendRequest,
    declineFriendRequest,
    FriendRequest,
    getFriendRequests,
    getFriendsList,
    sendLike,
    unlikeUser,
} from "../../utils/friends";
import {
    fetchUserProfile,
    getCachedUserProfile,
    prefetchAvatars,
    NearbyUser,
    uploadMyLocation,
} from "../../utils/nearby";
import { scopedKey } from "../../utils/accountStorage";
import {
    addRecentSearch,
    clearRecentSearches,
    getRecentSearches,
    RECENT_SEARCH_CHAT,
    type RecentSearchPerson,
} from "../../utils/recentSearches";
import {
    clearThreadCache,
    getThreadFromMemory,
    preloadRecentThreads,
    setThreadCacheAccount,
    warmThreadsFromDisk,
} from "../../utils/threadCache";
import { formatChatListTime } from "../../utils/timeFormat";
import { btnBg, btnFg, tc, themedPalette, themedStyles } from "../../utils/theme";
import { adaptiveListProps } from "../../utils/deviceUi";

/** Discover-matched theme — deep purple + black */
const C = themedPalette({
  purple: "#370372",
  purpleSoft: "#EFE8F8",
  purpleMid: "#EADDFF",
  black: "#1C1B1F",
  bg: "#F5F5F7",
  surface: "#FFFFFF",
  muted: "#79747E",
  border: "#E7E0EC",
  secondary: "#49454F",
  pill: "#E4E6EB",
  pillActive: "#111111",
});

/**
 * Convert relative photo URL to absolute URL.
 * Resolved at call time so physical devices use the LAN host, not localhost.
 */
function resolvePhotoUrl(photo: string): string {
  if (!photo) return "";
  return resolvePeerPhoto(photo) || resolveMediaUrl(photo) || "";
}

type ChatCategory = "friend" | "request" | "stranger";

/** Online tab row — never reuse yesterday's chat preview as "Online now". */
function toOnlineTabRow(
  seed: ConversationItem,
  subtitle = "Active now",
): ConversationItem {
  return {
    ...seed,
    isOnline: true,
    lastMessage: subtitle,
    lastMessageAt: Date.now(),
    unread: 0,
  };
}

function mapNearbyToOnlineRows(
  nearby: any[],
  removedIds: Set<string>,
): ConversationItem[] {
  return nearby
    .filter(
      (person: any) =>
        !!person.isOnline &&
        !removedIds.has(String(person.id || person._id)),
    )
    .map((person: any): ConversationItem => {
      const category: ChatCategory = person.areFriends
        ? "friend"
        : person.theyLiked
          ? "request"
          : "stranger";
      const subtitle = "Active now";
      return {
        otherId: String(person.id || person._id),
        name: person.name || "User",
        photo: resolvePhotoUrl(person.photo || ""),
        gender: person.gender || "",
        isOnline: true,
        lastMessage: subtitle,
        lastMessageAt: Date.now(),
        unread: 0,
        category,
        relationshipStatus: person.friendshipStatus || "stranger",
        areFriends: !!person.areFriends,
        iLiked: !!person.iLiked,
        theyLiked: !!person.theyLiked,
        requestType: person.theyLiked ? "incoming_like" : undefined,
        discoverPremiumLocked:
          !person.areFriends && !!person.discoverPremiumLocked,
      };
    });
}

/** Build Online tab from live isOnline flags only (never disk cache). */
function buildOnlineFromLiveLists(
  lists: ConversationItem[][],
  removedIds: Set<string>,
): ConversationItem[] {
  const map = new Map<string, ConversationItem>();
  for (const list of lists) {
    for (const row of list) {
      if (
        !row?.otherId ||
        !row.isOnline ||
        row.privacyHidden ||
        row.theyBlocked ||
        row.iBlocked ||
        removedIds.has(row.otherId)
      ) {
        continue;
      }
      if (!map.has(row.otherId)) {
        map.set(row.otherId, toOnlineTabRow(row));
      }
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => b.lastMessageAt - a.lastMessageAt,
  );
}

function isGenericPlaceholderPreview(text?: string): boolean {
  return isGenericChatPreviewPlaceholder(text);
}

function archivedApiToItem(c: any, myId: string): ConversationItem | null {
  const fromApi = apiConversationToItem(c, myId);
  if (fromApi) {
    return {
      ...fromApi,
      unread:
        typeof c.unreadCount === "number" ? c.unreadCount : fromApi.unread,
    };
  }
  const other = c.otherUser || {};
  const msg = c.lastMessage;
  let otherId = String(other.id || other._id || "");
  if (!otherId && msg) {
    otherId =
      String(msg.senderId) === myId
        ? String(msg.receiverId)
        : String(msg.senderId);
  }
  if (!otherId) return null;
  const privacyHidden = !!c.theyBlocked || !!c.privacyHidden;
  const profileId = String(other.id || other._id || "");
  const safeOther =
    !profileId || profileId === otherId ? other : {};
  const remembered = getRememberedPeerProfile(otherId);
  const clearPhoto =
    privacyHidden ||
    ("photo" in safeOther &&
      safeOther.photo !== undefined &&
      !isUsablePhoto(safeOther.photo));
  const peer = mergePeerProfile(
    otherId,
    remembered || {},
    otherId,
    {
      name: safeOther.name,
      photo: privacyHidden || clearPhoto ? "" : safeOther.photo,
      gender: safeOther.gender,
      clearPhoto,
    },
  );
  if (
    !privacyHidden &&
    (clearPhoto || isUsableName(peer.name) || isUsablePhoto(peer.photo))
  ) {
    rememberPeerProfile(otherId, { ...peer, clearPhoto });
  }
  return {
    otherId,
    name: peer.name || "User",
    photo: privacyHidden || clearPhoto ? "" : peer.photo || "",
    gender: peer.gender || "",
    isOnline: !!safeOther.isOnline,
    lastMessage:
      msg?.type === "call"
        ? msg?.text || "📞 Voice call"
        : msg?.text ||
          (msg?.type === "image"
            ? "📷 Photo"
            : msg?.type === "video"
              ? "🎥 Video"
              : msg?.type === "document"
                ? "📄 Document"
                : msg?.type === "audio"
                  ? "🎤 Voice message"
              : "Archived chat"),
    lastMessageAt: new Date(
      msg?.createdAt || c.archivedAt || Date.now(),
    ).getTime(),
    lastMessageId: msg?._id ? String(msg._id) : undefined,
    lastMessageFromMe: msg ? String(msg.senderId) === myId : false,
    lastMessageDelivered: !!(msg && (msg.delivered || msg.read) && !msg.undelivered),
    lastMessageRead: !!(msg && msg.read && !msg.undelivered),
    lastMessageUndelivered: !!msg?.undelivered,
    unread: typeof c.unreadCount === "number" ? c.unreadCount : 0,
    category: (c.category as ChatCategory) || "stranger",
    relationshipStatus: c.friendshipStatus || "none",
    areFriends: !!c.areFriends,
    iLiked: !!c.iLiked,
    privacyHidden,
    iBlocked: !!c.iBlocked,
    theyBlocked: !!c.theyBlocked,
  };
}

export type { ConversationItem };

function isPlaceholderRow(row: ConversationItem): boolean {
  return (
    !isUsableName(row.name) &&
    !isUsablePhoto(row.photo) &&
    !getRememberedPeerProfile(row.otherId)
  );
}

type FilterKey = ChatFilterKey;

function apiConversationToItem(c: any, myId: string): ConversationItem | null {
  const msg = c.lastMessage;
  if (!msg) return null;
  if (
    myId &&
    String(msg.senderId) !== myId &&
    String(msg.receiverId) !== myId
  ) {
    return null;
  }
  const other = c.otherUser || {};
  // Conversation participant = other party on the last message
  const otherId =
    String(msg.senderId) === myId
      ? String(msg.receiverId)
      : String(msg.senderId);
  if (!otherId || (myId && otherId === myId)) return null;
  // Only use otherUser fields when they belong to this participant
  const profileId = String(other.id || other._id || "");
  const safeOther =
    !profileId || profileId === otherId ? other : {};

  const category: ChatCategory =
    c.category === "friend"
      ? "friend"
      : c.category === "request"
        ? "request"
        : "stranger";

  const privacyHidden = !!c.theyBlocked || !!c.privacyHidden;
  const blockedEither = !!c.iBlocked || !!c.theyBlocked;

  const remembered = getRememberedPeerProfile(otherId);
  const clearPhoto =
    privacyHidden ||
    ("photo" in safeOther &&
      safeOther.photo !== undefined &&
      !isUsablePhoto(safeOther.photo));
  const peer = mergePeerProfile(
    otherId,
    remembered || {},
    otherId,
    {
      name: safeOther.name,
      photo: privacyHidden || clearPhoto ? "" : safeOther.photo,
      gender: safeOther.gender,
      clearPhoto,
    },
  );
  if (
    !privacyHidden &&
    (clearPhoto || isUsableName(peer.name) || isUsablePhoto(peer.photo))
  ) {
    rememberPeerProfile(otherId, { ...peer, clearPhoto });
  }

  return {
    otherId,
    name: peer.name || "User",
    photo: privacyHidden || clearPhoto ? "" : peer.photo || "",
    gender: peer.gender || "",
    isOnline: blockedEither ? false : !!safeOther.isOnline,
    lastMessage:
      msg.type === "call"
        ? msg.text || "📞 Voice call"
        : msg.isEncrypted && !msg.text
          ? msg.type === "image"
            ? "📷 Photo"
            : msg.type === "video"
              ? "🎥 Video"
              : msg.type === "audio"
                ? "🎤 Voice message"
                : msg.type === "document"
                  ? "📄 Document"
                  : "Tap to chat"
          : msg.text
            ? String(msg.senderId) === myId && !/^you:\s*/i.test(String(msg.text))
              ? `You: ${msg.text}`
              : msg.text
            : msg.type === "image"
              ? "📷 Photo"
              : msg.type === "video"
                ? "🎥 Video"
                : msg.type === "document"
                  ? "📄 Document"
                  : msg.type === "audio"
                    ? "🎤 Voice message"
                    : "Tap to chat",
    lastMessageAt: Number.isFinite(new Date(msg.createdAt).getTime())
      ? new Date(msg.createdAt).getTime()
      : Date.now(),
    lastMessageId: msg?._id ? String(msg._id) : undefined,
    lastMessageFromMe: String(msg.senderId) === myId,
    lastMessageDelivered: !!(msg && (msg.delivered || msg.read) && !msg.undelivered),
    lastMessageRead: !!(msg && msg.read && !msg.undelivered),
    lastMessageUndelivered: !!msg?.undelivered,
    unread: c.unreadCount || 0,
    pinned: !!c.pinned,
    pinnedAt: c.pinnedAt || null,
    muted: !!c.muted,
    disappearingTtlSec: Number(c.disappearingTtlSec) || 0,
    category,
    relationshipStatus: c.friendshipStatus || "none",
    areFriends: !!c.areFriends,
    iLiked: !!c.iLiked || !!c.areFriends,
    theyLiked:
      !!c.theyLiked ||
      !!c.areFriends ||
      c.category === "request" ||
      c.friendshipStatus === "mutual_match",
    privacyHidden,
    iBlocked: !!c.iBlocked,
    theyBlocked: !!c.theyBlocked,
    requestType:
      c.friendshipStatus === "mutual_match"
        ? "mutual_match"
        : c.friendshipStatus === "pending_like" && !c.iLiked
          ? "incoming_like"
          : c.friendshipStatus === "pending_like" && c.iLiked
            ? "outgoing_like"
            : undefined,
  };
}

type ChatRowItemProps = {
  item: ConversationItem;
  activeFilter: FilterKey;
  updating: boolean;
  selectionMode?: boolean;
  isSelected?: boolean;
  onPress: (item: ConversationItem) => void;
  onPressIn: (otherId: string) => void;
  onLongPress: (item: ConversationItem) => void;
  onAvatarPress: (item: ConversationItem) => void;
  onDecline: (item: ConversationItem) => void;
  onAccept: (item: ConversationItem) => void;
};

const ChatRowItem = React.memo(function ChatRowItem({
  item,
  activeFilter,
  updating,
  selectionMode = false,
  isSelected = false,
  onPress,
  onPressIn,
  onLongPress,
  onAvatarPress,
  onDecline,
  onAccept,
}: ChatRowItemProps) {
  const badge =
    item.unread && item.unread > 0 ? (
      <View style={styles.badge}>
        <Text style={styles.badgeText}>
          {item.unread > 99 ? "99+" : item.unread}
        </Text>
      </View>
    ) : null;

  const requestActions = (
    <View style={styles.requestActions}>
      <TouchableOpacity
        style={styles.likeBackButton}
        onPress={() => onAccept(item)}
        disabled={updating}
        activeOpacity={0.75}
      >
        {updating ? (
          <ActivityIndicator size="small" color="#000000" />
        ) : (
          <>
            <Ionicons name="heart-outline" size={14} color="#000000" />
            <Text style={styles.likeBackText}>
              {item.requestType === "mutual_match" ? "Accept" : "Like back"}
            </Text>
          </>
        )}
      </TouchableOpacity>
      <TouchableOpacity
        style={styles.declineButton}
        onPress={() => onDecline(item)}
        disabled={updating}
        activeOpacity={0.7}
      >
        <Ionicons name="close" size={16} color={C.muted} />
      </TouchableOpacity>
    </View>
  );

  const trailing =
    activeFilter === "Request" ? (
      requestActions
    ) : activeFilter === "Archive" ? (
      <View style={styles.trailingMeta}>
        {badge || <Ionicons name="archive-outline" size={16} color={C.muted} />}
      </View>
    ) : (
      badge
    );

  return (
    <TouchableOpacity
      style={[styles.chatItem, isSelected && styles.chatItemSelected]}
      activeOpacity={0.55}
      onPressIn={() => onPressIn(item.otherId)}
      onPress={() => onPress(item)}
      onLongPress={() => onLongPress(item)}
      delayLongPress={260}
    >
      {selectionMode ? (
        <View style={styles.selectCheckWrap}>
          <View
            style={[
              styles.selectCheckCircle,
              isSelected
                ? { backgroundColor: btnBg(), borderColor: btnBg() }
                : { borderColor: C.muted },
            ]}
          >
            {isSelected ? (
              <Ionicons name="checkmark" size={14} color={btnFg()} />
            ) : null}
          </View>
        </View>
      ) : null}
      <TouchableOpacity
        style={styles.avatarWrap}
        activeOpacity={0.85}
        onPress={() => (selectionMode ? onPress(item) : onAvatarPress(item))}
      >
        <WhatsAppAvatar
          photo={item.photo}
          name={item.name}
          gender={item.gender}
          size={52}
          recyclingKey={item.otherId}
          online={
            !!item.isOnline &&
            !item.privacyHidden &&
            !item.theyBlocked &&
            !item.iBlocked
          }
          privacyHidden={!!item.privacyHidden || !!item.theyBlocked}
        />
      </TouchableOpacity>

      <View style={styles.chatInfo}>
        <View style={styles.chatRow}>
          <View style={styles.nameRow}>
            <Text style={styles.chatName} numberOfLines={1}>
              {getDisplayName(item.name)}
            </Text>
            {item.pinned ? (
              <Ionicons
                name="pin"
                size={12}
                color={tc("#79747E", "fg")}
                style={{ marginLeft: 4 }}
              />
            ) : null}
            {item.category === "request" && activeFilter !== "Request" && (
              <View style={styles.requestTag}>
                <Text style={styles.requestTagText}>Request</Text>
              </View>
            )}
          </View>
          {activeFilter !== "Request" ? (
            <Text
              style={[
                styles.chatTime,
                item.unread > 0 && styles.chatTimeUnread,
              ]}
            >
              {formatChatListTime(item.lastMessageAt)}
            </Text>
          ) : null}
        </View>
        <View style={styles.chatRow}>
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center", marginRight: 6 }}>
            {item.lastMessageFromMe && activeFilter !== "Request" ? (
              item.lastMessageUndelivered ||
              (!item.lastMessageDelivered && !item.lastMessageRead) ? (
                <Ionicons
                  name="checkmark"
                  size={14}
                  color={tc("#8696A0", "fg")}
                  style={{ marginRight: 3 }}
                />
              ) : (
                <Ionicons
                  name="checkmark-done"
                  size={15}
                  color={item.lastMessageRead ? "#53BDEB" : tc("#8696A0", "fg")}
                  style={{ marginRight: 3 }}
                />
              )
            ) : null}
            <Text
              style={[
                styles.lastMessage,
                item.unread > 0 && styles.lastMessageUnread,
                { flex: 1, marginRight: 0 },
              ]}
              numberOfLines={1}
            >
              {item.lastMessage}
            </Text>
          </View>
          {activeFilter !== "Request" ? trailing : null}
        </View>
      </View>

      {activeFilter === "Request" ? (
        <View style={styles.requestActionsCenter}>{requestActions}</View>
      ) : null}
    </TouchableOpacity>
  );
});

export default function ChatScreen() {
  const router = useRouter();
  const { isTablet, tabBarClearance } = useResponsive();
  const { showAlert } = useAppAlert();
  const { sessionVersion, user } = useAuth();
  const {
    unreadCount: globalUnreadCount,
    chatListTick,
    chatPreviewTick,
    lastChatListPreview,
    friendTick,
    lastFriendUpdate,
    conversationDeletedTick,
    lastConversationDeleted,
    refreshUnread,
    subscribeChatPreview,
    subscribePresence,
    syncUnreadFromChats,
    profileTick,
    lastProfileUpdate,
  } = useSocket();

  const cached = getChatListCache(sessionVersion);
  const [conversations, setConversations] = React.useState<ConversationItem[]>(
    cached.conversations,
  );
  const [friendRows, setFriendRows] = React.useState<ConversationItem[]>(
    cached.friendRows,
  );
  const [requestRows, setRequestRows] = React.useState<ConversationItem[]>(
    cached.requestRows,
  );
  const [onlineRows, setOnlineRows] = React.useState<ConversationItem[]>(
    [], // never seed Online from memory cache — always live
  );
  const [archiveRows, setArchiveRows] = React.useState<ConversationItem[]>(
    cached.archiveRows || [],
  );
  const [loading, setLoading] = React.useState(!cached.loaded);
  const [updatingId, setUpdatingId] = React.useState<string | null>(null);
  const { filter: filterParam } = useLocalSearchParams<{ filter?: string }>();
  const [activeFilter, setActiveFilter] = React.useState<FilterKey>(
    cached.activeFilter,
  );
  const activeFilterRef = React.useRef(activeFilter);
  activeFilterRef.current = activeFilter;

  React.useEffect(() => {
    const allowed: FilterKey[] = [
      "All",
      "Unread",
      "Friend",
      "Request",
      "Groups",
      "Online",
      "Archive",
    ];
    if (filterParam && allowed.includes(filterParam as FilterKey)) {
      setActiveFilter(filterParam as FilterKey);
    }
  }, [filterParam]);
  const [groupModalOpen, setGroupModalOpen] = React.useState(false);
  const [selectionMode, setSelectionMode] = React.useState(false);
  const [selectedOtherIds, setSelectedOtherIds] = React.useState<string[]>([]);
  const selectedOtherIdSet = React.useMemo(
    () => new Set(selectedOtherIds),
    [selectedOtherIds],
  );
  React.useEffect(() => {
    setSelectionMode(false);
    setSelectedOtherIds([]);
  }, [activeFilter]);
  React.useEffect(() => {
    if (!selectionMode) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setSelectionMode(false);
      setSelectedOtherIds([]);
      return true;
    });
    return () => sub.remove();
  }, [selectionMode]);
  const [groups, setGroups] = React.useState<GroupSummary[]>([]);
  const loadGroups = React.useCallback(async () => {
    try {
      const token = await getAuthToken();
      if (!token) return;
      const authUser = await getCurrentAuthUser();
      const myId = String(authUser?.id || user?.id || "");
      const list = await fetchMyGroups(token);
      setGroups(list);
      if (!myId || !list.length) return;
      const encryptedGroups = list.filter(
        (g) =>
          g.lastMessage?.isEncrypted &&
          g.lastMessage?.senderKeyEnvelope &&
          !g.lastMessage.text,
      );
      if (!encryptedGroups.length) return;
      runWhenIdle(() => {
        void (async () => {
          const updates = new Map<string, string>();
          for (const g of encryptedGroups) {
            let pt = await decryptGroupMessage(myId, g._id, g.lastMessage as any).catch(
              () => null,
            );
            if (!pt) {
              const pending = await fetchPendingSenderKeys(token, g._id).catch(() => []);
              for (const env of pending) {
                await ingestSenderKeyEnvelope(myId, env);
              }
              pt = await decryptGroupMessage(myId, g._id, g.lastMessage as any).catch(
                () => null,
              );
            }
            if (pt) {
              let display = pt;
              try {
                const parsed = JSON.parse(pt);
                if (parsed && typeof parsed === "object" && "text" in parsed) {
                  display = String(parsed.text || "");
                }
              } catch {
                /* plain string */
              }
              if (display) {
                updates.set(
                  g._id,
                  String(g.lastMessage?.senderId || "") === myId
                    ? `You: ${display}`
                    : display,
                );
              }
            }
          }
          if (!updates.size) return;
          setGroups((prev) =>
            prev.map((g) => {
              const text = updates.get(g._id);
              if (!text || !g.lastMessage) return g;
              return { ...g, lastMessage: { ...g.lastMessage, text } };
            }),
          );
        })();
      });
    } catch {
      /* non-fatal */
    }
  }, [user?.id]);
  React.useEffect(() => {
    void loadGroups();
  }, [loadGroups, chatListTick]);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [searchMode, setSearchMode] = React.useState(false);
  const [searchInstantClose, setSearchInstantClose] = React.useState(false);
  /** Own bar stays hidden until the overlay pill has flown back into it */
  const [searchBarHidden, setSearchBarHidden] = React.useState(false);
  const [chatPremiumGateUser, setChatPremiumGateUser] =
    React.useState<NearbyUser | null>(null);
  const [chatSearchPremiumGateUser, setChatSearchPremiumGateUser] =
    React.useState<NearbyUser | null>(null);
  const [chatPremiumUnlocked, setChatPremiumUnlocked] = React.useState(false);
  const [searchBarRect, setSearchBarRect] =
    React.useState<SearchBarRect | null>(null);
  const [recentSearches, setRecentSearches] = React.useState<
    RecentSearchPerson[]
  >([]);
  const searchInputRef = React.useRef<TextInput>(null);
  const searchBarRef = React.useRef<any>(null);

  const measureSearchBar = React.useCallback(
    (after?: (rect: SearchBarRect | null) => void) => {
      const node = searchBarRef.current as any;
      if (!node?.measureInWindow) {
        after?.(null);
        return;
      }
      node.measureInWindow(
        (x: number, y: number, width: number, height: number) => {
          if (typeof y === "number" && y > 0 && width > 0) {
            const rect = { x, y, width, height };
            setSearchBarRect((prev) =>
              prev &&
              Math.abs(prev.x - x) < 0.5 &&
              Math.abs(prev.y - y) < 0.5 &&
              Math.abs(prev.width - width) < 0.5 &&
              Math.abs(prev.height - height) < 0.5
                ? prev
                : rect,
            );
            after?.(rect);
          } else {
            after?.(null);
          }
        },
      );
    },
    [],
  );

  const recentSearchKey = user?.email
    ? scopedKey(RECENT_SEARCH_CHAT, user.email)
    : null;

  const rememberPerson = React.useCallback(
    async (person: RecentSearchPerson) => {
      if (!recentSearchKey) return;
      const next = await addRecentSearch(recentSearchKey, person);
      setRecentSearches(next);
    },
    [recentSearchKey],
  );

  React.useEffect(() => {
    if (!recentSearchKey) {
      setRecentSearches([]);
      return;
    }
    let cancelled = false;
    setRecentSearches([]);
    void getRecentSearches(recentSearchKey).then((rows) => {
      if (!cancelled) setRecentSearches(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [recentSearchKey]);

  const closeSearchMode = React.useCallback(() => {
    setChatSearchPremiumGateUser(null);
    setSearchInstantClose(false);
    setSearchMode(false);
    Keyboard.dismiss();
  }, []);

  const closeSearchImmediate = React.useCallback(() => {
    setChatSearchPremiumGateUser(null);
    setSearchInstantClose(true);
    setSearchMode(false);
    setSearchBarHidden(false);
    Keyboard.dismiss();
  }, []);

  const unlockChatDiscoverPremium = React.useCallback(() => {
    setChatPremiumUnlocked(true);
    setOnlineRows((prev) =>
      prev.map((r) =>
        r.discoverPremiumLocked ? { ...r, discoverPremiumLocked: false } : r,
      ),
    );
    setProfileUser((prev) =>
      prev ? { ...prev, discoverPremiumLocked: false } : prev,
    );
    setChatSearchPremiumGateUser(null);
    setChatPremiumGateUser(null);
  }, []);

  React.useEffect(() => {
    if (!searchMode) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      closeSearchMode();
      return true;
    });
    return () => sub.remove();
  }, [searchMode, closeSearchMode]);

  const hasLoadedOnce = React.useRef(cached.loaded);
  const lastLoadTime = React.useRef(cached.at);
  const pendingDeletedRef = React.useRef(new Set<string>());
  /** User explicitly removed these — never restore on API merge. */
  const locallyRemovedIdsRef = React.useRef(new Set<string>());
  /** Chats the user archived — Archive tab is independent of main-list merges. */
  const locallyArchivedIdsRef = React.useRef(new Set<string>());
  const loadGenRef = React.useRef(0);
  const loadInFlightRef = React.useRef<Promise<void> | null>(null);
  const lastNearbyAtRef = React.useRef(0);
  const lastFullSyncRef = React.useRef(0);
  const [refreshing, setRefreshing] = React.useState(false);
  const [profileModalVisible, setProfileModalVisible] = React.useState(false);
  const [profileUser, setProfileUser] = React.useState<NearbyUser | null>(null);
  const [profileLiking, setProfileLiking] = React.useState(false);
  /** Guards against a slow profile fetch overwriting a newer selection */
  const profileRequestIdRef = React.useRef(0);
  const refreshInterval = React.useRef<ReturnType<typeof setInterval> | null>(
    null,
  );
  const listSnapshotRef = React.useRef({
    conversations,
    friendRows,
    requestRows,
    onlineRows,
    archiveRows,
  });

  React.useEffect(() => {
    listSnapshotRef.current = {
      conversations,
      friendRows,
      requestRows,
      onlineRows,
      archiveRows,
    };
  }, [conversations, friendRows, requestRows, onlineRows, archiveRows]);

  const applyLocalFriendPatch = React.useCallback(
    (
      otherId: string,
      item: ConversationItem,
      action: Parameters<typeof patchListsForFriendAction>[3],
    ) => {
      if (action === "decline" || action === "unlike") {
        locallyRemovedIdsRef.current.add(otherId);
      }
      if (
        action === "incoming_like" ||
        action === "like_sent" ||
        action === "friends" ||
        action === "like_back"
      ) {
        locallyRemovedIdsRef.current.delete(otherId);
        pendingDeletedRef.current.delete(otherId);
      }
      const next = patchListsForFriendAction(
        listSnapshotRef.current,
        otherId,
        item,
        action,
      );
      listSnapshotRef.current = {
        ...listSnapshotRef.current,
        ...next,
      };
      setConversations(next.conversations);
      setFriendRows(next.friendRows);
      setRequestRows(next.requestRows);
      setOnlineRows(next.onlineRows);
      setChatListCache({ ...next, sessionVersion, loaded: true });
    },
    [sessionVersion],
  );

  const mergeKeepLocalRows = React.useCallback(
    (prev: ConversationItem[], next: ConversationItem[]) => {
      const skip = locallyRemovedIdsRef.current;
      const deleted = pendingDeletedRef.current;
      const prevMap = new Map(prev.map((row) => [row.otherId, row]));
      const map = new Map<string, ConversationItem>();
      for (const row of next) {
        if (skip.has(row.otherId) || deleted.has(row.otherId)) continue;
        const local = prevMap.get(row.otherId);
        // Profile: server row is authoritative — clear DP when server returns empty
        const clearPhoto = !!row.privacyHidden || !isUsablePhoto(row.photo);
        const peer = mergePeerProfile(
          row.otherId,
          { name: local?.name, photo: local?.photo, gender: local?.gender },
          row.otherId,
          {
            name: row.name,
            photo: clearPhoto ? "" : row.photo,
            gender: row.gender,
            clearPhoto,
          },
        );
        if (
          !row.privacyHidden &&
          (clearPhoto || isUsableName(peer.name) || isUsablePhoto(peer.photo))
        ) {
          rememberPeerProfile(row.otherId, { ...peer, clearPhoto });
        }

        if (local && (local.lastMessageAt || 0) > (row.lastMessageAt || 0)) {
          // Socket patch newer than API — keep instant preview + unread badge
          map.set(row.otherId, {
            ...row,
            lastMessage: local.lastMessage || row.lastMessage,
            lastMessageAt: local.lastMessageAt,
            lastMessageId: local.lastMessageId || row.lastMessageId,
            lastMessageFromMe:
              local.lastMessageFromMe ?? row.lastMessageFromMe,
            lastMessageDelivered:
              local.lastMessageFromMe
                ? !!(local.lastMessageDelivered || local.lastMessageRead)
                : row.lastMessageDelivered,
            lastMessageRead:
              local.lastMessageFromMe
                ? !!local.lastMessageRead
                : row.lastMessageRead,
            lastMessageUndelivered:
              local.lastMessageFromMe
                ? local.lastMessageUndelivered
                : row.lastMessageUndelivered,
            unread: Math.max(local.unread || 0, row.unread || 0),
            name: peer.name || row.name,
            photo: clearPhoto ? "" : peer.photo || row.photo,
            gender: peer.gender || row.gender,
            isOnline: row.isOnline,
          });
        } else if (local) {
          const sameMsg =
            !!local.lastMessageId &&
            !!row.lastMessageId &&
            local.lastMessageId === row.lastMessageId;
          const nextRead = sameMsg
            ? !!(local.lastMessageRead || row.lastMessageRead)
            : !!row.lastMessageRead;
          const nextDelivered = sameMsg
            ? !!(local.lastMessageDelivered || row.lastMessageDelivered || nextRead)
            : !!(row.lastMessageDelivered || nextRead);
          const preserveLocalPreview =
            isGenericPlaceholderPreview(row.lastMessage) &&
            !!local.lastMessage &&
            !isGenericPlaceholderPreview(local.lastMessage);
          map.set(row.otherId, {
            ...row,
            lastMessage: preserveLocalPreview ? local.lastMessage : row.lastMessage,
            lastMessageFromMe: preserveLocalPreview
              ? sameMsg
                ? local.lastMessageFromMe
                : local.lastMessageFromMe ?? row.lastMessageFromMe
              : row.lastMessageFromMe,
            lastMessageDelivered: nextDelivered,
            lastMessageRead: nextRead,
            name: peer.name || row.name,
            photo: clearPhoto ? "" : peer.photo || row.photo,
            gender: peer.gender || row.gender,
            // API caught up on time — still never drop a higher live unread
            unread: Math.max(local.unread || 0, row.unread || 0),
          });
        } else {
          map.set(row.otherId, {
            ...row,
            name: peer.name || row.name,
            photo: clearPhoto ? "" : peer.photo || row.photo,
            gender: peer.gender || row.gender,
          });
        }
      }
      for (const row of prev) {
        if (skip.has(row.otherId) || deleted.has(row.otherId)) continue;
        if (map.has(row.otherId)) continue;
        // Local-only row the server doesn't know and we can't identify: a stale
        // placeholder from an old mark-read patch — drop it.
        if (isPlaceholderRow(row)) continue;
        map.set(row.otherId, row);
      }
      return Array.from(map.values()).sort((a, b) => {
        const ap = !!a.pinned;
        const bp = !!b.pinned;
        if (ap !== bp) return ap ? -1 : 1;
        if (ap && bp) {
          const pa = a.pinnedAt ? new Date(a.pinnedAt).getTime() : 0;
          const pb = b.pinnedAt ? new Date(b.pinnedAt).getTime() : 0;
          if (pa !== pb) return pb - pa;
        }
        return b.lastMessageAt - a.lastMessageAt;
      });
    },
    [],
  );

  // Restore last chats/friends for this account from disk, then refresh from API
  React.useEffect(() => {
    setThreadCacheAccount(user?.email);
  }, [user?.email]);
  React.useEffect(() => {
    let cancelled = false;
    locallyRemovedIdsRef.current.clear();
    locallyArchivedIdsRef.current.clear();
    pendingDeletedRef.current.clear();
    (async () => {
      const email = user?.email;
      if (!email) {
        if (cancelled) return;
        listSnapshotRef.current = {
          conversations: [],
          friendRows: [],
          requestRows: [],
          onlineRows: [],
          archiveRows: [],
        };
        setConversations([]);
        setFriendRows([]);
        setRequestRows([]);
        setOnlineRows([]);
        setArchiveRows([]);
        hasLoadedOnce.current = false;
        lastLoadTime.current = 0;
        setLoading(true);
        return;
      }
      const hydrated = await hydrateChatListCache(email, sessionVersion);
      if (cancelled) return;
      if (hydrated.loaded) {
        const fix = (rows: ConversationItem[]) =>
          rows.map((row) => {
            // Re-resolve media URLs; seed memory only when name+photo look consistent
            const photo = row.privacyHidden
              ? ""
              : resolvePhotoUrl(row.photo || "");
            let lastMessage = row.lastMessage;
            if (isGenericPlaceholderPreview(lastMessage)) {
              const myUid = String(user?.id || "");
              const memMsgs =
                myUid && row.otherId
                  ? getThreadFromMemory(
                      row.otherId,
                      canonicalRoomId(myUid, row.otherId),
                      email,
                    )
                  : undefined;
              const latestReal = memMsgs
                ? [...memMsgs]
                    .reverse()
                    .find(
                      (m) =>
                        !m.isDeleted &&
                        m.text &&
                        !isGenericPlaceholderPreview(m.text),
                    )
                : undefined;
              lastMessage = latestReal
                ? latestReal.sender === "me"
                  ? `You: ${latestReal.text}`
                  : latestReal.text
                : "Tap to chat";
            }
            const next = { ...row, photo, lastMessage };
            if (
              !row.privacyHidden &&
              isUsableName(row.name) &&
              isUsablePhoto(photo)
            ) {
              rememberPeerProfile(row.otherId, {
                name: row.name,
                photo,
                gender: row.gender,
              });
            }
            return next;
          });
        setConversations(
          fix(hydrated.conversations).filter(
            (row) => !(isPlaceholderRow(row) && row.lastMessage === "Message"),
          ),
        );
        setFriendRows(fix(hydrated.friendRows));
        setRequestRows(fix(hydrated.requestRows).filter(isIncomingRequestRow));
        // Never restore Online tab from disk — it goes stale and shows fake "Online now"
        setOnlineRows([]);
        setArchiveRows(fix(hydrated.archiveRows || []));
        setActiveFilter(hydrated.activeFilter);
        hasLoadedOnce.current = true;
        setLoading(false);
        listSnapshotRef.current = {
          ...listSnapshotRef.current,
          conversations: fix(hydrated.conversations),
          friendRows: fix(hydrated.friendRows),
          requestRows: fix(hydrated.requestRows).filter(isIncomingRequestRow),
          onlineRows: [],
          archiveRows: fix(hydrated.archiveRows || []),
        };
      } else {
        listSnapshotRef.current = {
          conversations: [],
          friendRows: [],
          requestRows: [],
          onlineRows: [],
          archiveRows: [],
        };
        setConversations([]);
        setFriendRows([]);
        setRequestRows([]);
        setOnlineRows([]);
        setArchiveRows([]);
        setActiveFilter("All");
        hasLoadedOnce.current = false;
        lastLoadTime.current = 0;
        setLoading(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.email, sessionVersion]);

  // ── Load real conversations from backend ────────────────────────
  const loadConversations = React.useCallback(
    async (silent = false, opts?: { includeNearby?: boolean; fresh?: boolean }) => {
      if (loadInFlightRef.current) return loadInFlightRef.current;

      const run = (async () => {
      const showSkeleton = !silent && !hasLoadedOnce.current;
      if (showSkeleton) setLoading(true);
      const loadId = ++loadGenRef.current;
      const prev = listSnapshotRef.current;
      const nearbyStale = Date.now() - lastNearbyAtRef.current > 5 * 60_000;
      const includeNearby =
        opts?.includeNearby === true ||
        !hasLoadedOnce.current ||
        (activeFilterRef.current === "Online" && nearbyStale);

    try {
      const token = await getAuthToken();
        if (!token) {
          if (showSkeleton) setLoading(false);
          return;
        }

        const convUrl = opts?.fresh
          ? "/api/chat/conversations?fresh=1"
          : "/api/chat/conversations";
        // Each source is independent — one failure must not wipe chats/friends.
        // Nearby/GPS is expensive and not needed for All/Unread silent syncs.
        const [convRes, reqRes, friendsRes, likesRes, nearbyRes, archivedRes] =
          await Promise.allSettled([
            apiRequest(convUrl, token),
            getFriendRequests(token),
            getFriendsList(token),
            apiRequest("/api/friends/likes", token),
            includeNearby
              ? (async () => {
                  void uploadMyLocation(token, {
                    preferCached: true,
                    timeoutMs: 3500,
                  }).catch(() => {});
                  return apiRequest(
                    "/api/users/online-nearby?radius=50&limit=40",
                    token,
                  );
                })()
              : Promise.resolve(undefined),
            fetchArchivedConversations(token),
          ]);

        if (loadId !== loadGenRef.current) return;

        const dataRaw =
          convRes.status === "fulfilled" ? (convRes.value as any) : null;
        const data: any[] =
          convRes.status === "fulfilled"
            ? Array.isArray(dataRaw)
              ? dataRaw
              : Array.isArray(dataRaw?.conversations)
                ? dataRaw.conversations
                : []
            : null;

        const requests: FriendRequest[] | null =
          reqRes.status === "fulfilled" && Array.isArray(reqRes.value)
            ? reqRes.value
            : null;
        const friends: FriendRequest[] | null =
          friendsRes.status === "fulfilled" && Array.isArray(friendsRes.value)
            ? friendsRes.value
            : null;
        const outgoingLikes: FriendRequest[] | null =
          likesRes.status === "fulfilled"
            ? Array.isArray(likesRes.value)
              ? likesRes.value
              : Array.isArray((likesRes.value as any)?.likes)
                ? (likesRes.value as any).likes
                : null
            : null;

        const nearbyRaw =
          nearbyRes.status === "fulfilled" ? (nearbyRes.value as any) : null;
        const nearby: any[] | null =
          nearbyRaw == null
            ? null
            : Array.isArray(nearbyRaw)
              ? nearbyRaw
              : Array.isArray(nearbyRaw?.users)
                ? nearbyRaw.users
                : [];

        if (convRes.status === "rejected") {
          console.warn("conversations fetch failed:", convRes.reason);
        }
        if (reqRes.status === "rejected") {
          console.warn("friend requests fetch failed:", reqRes.reason);
        }
        if (friendsRes.status === "rejected") {
          console.warn("friends list fetch failed:", friendsRes.reason);
        }
        if (likesRes.status === "rejected") {
          console.warn("outgoing likes fetch failed:", likesRes.reason);
        }

      const authUser = await getCurrentAuthUser();
        if (loadId !== loadGenRef.current) return;
        const myId = String(authUser?.id || "");

        const freshSnap = listSnapshotRef.current;
        const freshCache = getChatListCache(sessionVersion);
        const prevDecryptedByKey = new Map<string, string>();
        const prevDecryptedByPeer = new Map<string, { at: number; text: string }>();
        for (const r of [
          ...freshSnap.conversations,
          ...freshSnap.friendRows,
          ...freshSnap.requestRows,
          ...(freshSnap.archiveRows || []),
          ...(freshCache.conversations || []),
          ...(freshCache.friendRows || []),
          ...(freshCache.requestRows || []),
          ...(freshCache.archiveRows || []),
        ]) {
          if (r.lastMessage && !isGenericPlaceholderPreview(r.lastMessage)) {
            if (r.lastMessageId) {
              prevDecryptedByKey.set(`id:${r.lastMessageId}`, r.lastMessage);
            }
            prevDecryptedByKey.set(`at:${r.otherId}:${r.lastMessageAt}`, r.lastMessage);
            const prevPeer = prevDecryptedByPeer.get(r.otherId);
            if (!prevPeer || (r.lastMessageAt || 0) >= prevPeer.at) {
              prevDecryptedByPeer.set(r.otherId, {
                at: r.lastMessageAt || 0,
                text: r.lastMessage,
              });
            }
          }
        }
        const restoreCachedPreview = (row: ConversationItem): ConversationItem => {
          if (!isGenericPlaceholderPreview(row.lastMessage)) return row;
          const byId = row.lastMessageId
            ? prevDecryptedByKey.get(`id:${row.lastMessageId}`)
            : undefined;
          if (byId) return { ...row, lastMessage: byId };
          const byAt = prevDecryptedByKey.get(`at:${row.otherId}:${row.lastMessageAt}`);
          if (byAt) return { ...row, lastMessage: byAt };
          if (myId && row.otherId) {
            const memMsgs = getThreadFromMemory(
              row.otherId,
              canonicalRoomId(myId, row.otherId),
              user?.email,
            );
            if (memMsgs?.length) {
              const matched = row.lastMessageId
                ? memMsgs.find(
                    (m) =>
                      m._id === row.lastMessageId &&
                      !m.isDeleted &&
                      m.text &&
                      !isGenericPlaceholderPreview(m.text),
                  )
                : undefined;
              const best =
                matched ||
                [...memMsgs]
                  .reverse()
                  .find(
                    (m) =>
                      !m.isDeleted &&
                      m.text &&
                      !isGenericPlaceholderPreview(m.text),
                  );
              if (best) {
                return {
                  ...row,
                  lastMessage:
                    best.sender === "me" ? `You: ${best.text}` : best.text,
                };
              }
            }
          }
          const byPeer = prevDecryptedByPeer.get(row.otherId);
          return byPeer ? { ...row, lastMessage: byPeer.text } : row;
        };

        const items: ConversationItem[] =
          data !== null
            ? (data
                .map((c: any) => apiConversationToItem(c, myId))
                .filter(Boolean) as ConversationItem[]
              ).map(restoreCachedPreview)
            : [...prev.conversations];

        const archivedData =
          archivedRes.status === "fulfilled" && Array.isArray(archivedRes.value)
            ? archivedRes.value
            : null;
        const nextArchivedFromApi =
          archivedData !== null
            ? (archivedData
                .map((c: any) => archivedApiToItem(c, myId))
                .filter(Boolean) as ConversationItem[]
              ).map(restoreCachedPreview)
            : null;

        // Batch-decrypt E2EE chat-list lastMessage previews after interactions settle
        // so the list shows real WhatsApp-style previews across all filter tabs & cache
        if ((data !== null || archivedData !== null) && myId) {
          const allRawRows = [...(data || []), ...(archivedData || [])];
          const encryptedRows = allRawRows.filter((raw) => !!raw?.lastMessage?.isEncrypted);
          if (encryptedRows.length > 0) {
            runWhenIdle(() => {
              void (async () => {
                const updates = new Map<string, { at: number; text: string }>();
                const fallbackHistoryRows: { raw: any; targetOtherId: string; at: number }[] = [];
                for (const raw of encryptedRows) {
                  if (loadId !== loadGenRef.current) return;
                  const msg = raw.lastMessage;
                  const fromMe = String(msg.senderId) === myId;
                  const targetOtherId = fromMe
                    ? String(msg.receiverId)
                    : String(msg.senderId);
                  const msgAt = new Date(msg.createdAt).getTime();
                  const dec = await decryptPayloadText(myId, {
                    _id: String(msg._id || ""),
                    senderId: String(msg.senderId || ""),
                    receiverId: String(msg.receiverId || ""),
                    roomId: raw?._id ? String(raw._id) : undefined,
                    senderDeviceId: msg.senderDeviceId || null,
                    clientMsgId: msg.clientMsgId ? String(msg.clientMsgId) : null,
                    editedAt: msg.editedAt || null,
                    isEncrypted: true,
                    encryptedPayloads: Array.isArray(msg.encryptedPayloads)
                      ? msg.encryptedPayloads
                      : [],
                  });
                  let previewText = "";
                  if (dec?.text) {
                    previewText = fromMe ? `You: ${dec.text}` : dec.text;
                  } else if (msg.type === "image") {
                    previewText = "📷 Photo";
                  } else if (msg.type === "video") {
                    previewText = "🎥 Video";
                  } else if (msg.type === "audio") {
                    previewText = "🎤 Voice message";
                  } else if (msg.type === "document") {
                    previewText = "📄 Document";
                  }
                  if (previewText) {
                    updates.set(targetOtherId, {
                      at: msgAt,
                      text: previewText,
                    });
                  } else {
                    fallbackHistoryRows.push({ raw, targetOtherId, at: msgAt });
                  }
                }
                // For pre-fix undecryptable lastMessage rows still showing a placeholder,
                // inspect the last 8 messages (no markRead) to recover the latest readable preview.
                if (fallbackHistoryRows.length > 0 && token) {
                  const snapNow = getChatListCache(sessionVersion);
                  const placeholderTargets = fallbackHistoryRows
                    .filter(({ targetOtherId }) => {
                      const existingRow =
                        snapNow.conversations.find((r) => r.otherId === targetOtherId) ||
                        (snapNow.archiveRows || []).find((r) => r.otherId === targetOtherId);
                      return !existingRow || isGenericPlaceholderPreview(existingRow.lastMessage);
                    })
                    .slice(0, 8);
                  for (const { raw, targetOtherId, at } of placeholderTargets) {
                    if (loadId !== loadGenRef.current) return;
                    try {
                      const hist: any[] = await apiRequest(
                        `/api/chat/history/${targetOtherId}?limit=8`,
                        token,
                      );
                      if (!Array.isArray(hist) || !hist.length) continue;
                      for (let i = hist.length - 1; i >= 0; i -= 1) {
                        const hm = hist[i];
                        if (!hm || hm.isDeleted) continue;
                        const hFromMe = String(hm.senderId) === myId;
                        let candidate = "";
                        if (hm.isEncrypted) {
                          const hDec = await decryptPayloadText(myId, {
                            _id: String(hm._id || ""),
                            senderId: String(hm.senderId || ""),
                            receiverId: String(hm.receiverId || ""),
                            roomId: raw?._id ? String(raw._id) : canonicalRoomId(myId, targetOtherId),
                            senderDeviceId: hm.senderDeviceId || null,
                            clientMsgId: hm.clientMsgId ? String(hm.clientMsgId) : null,
                            editedAt: hm.editedAt || null,
                            isEncrypted: true,
                            encryptedPayloads: Array.isArray(hm.encryptedPayloads)
                              ? hm.encryptedPayloads
                              : [],
                          });
                          if (hDec?.text && !isGenericPlaceholderPreview(hDec.text)) {
                            candidate = hFromMe ? `You: ${hDec.text}` : hDec.text;
                          } else if (hm.type === "image") {
                            candidate = "📷 Photo";
                          } else if (hm.type === "video") {
                            candidate = "🎥 Video";
                          } else if (hm.type === "audio") {
                            candidate = "🎤 Voice message";
                          } else if (hm.type === "document") {
                            candidate = "📄 Document";
                          }
                        } else if (hm.text && !isGenericPlaceholderPreview(hm.text)) {
                          candidate = hFromMe ? `You: ${hm.text}` : String(hm.text);
                        }
                        if (candidate) {
                          updates.set(targetOtherId, { at, text: candidate });
                          break;
                        }
                      }
                    } catch {
                      /* non-fatal */
                    }
                  }
                }
                if (!updates.size || loadId !== loadGenRef.current) return;
                const applyUpdates = (rows: ConversationItem[]) => {
                  let changed = false;
                  const next = rows.map((row) => {
                    const u = updates.get(row.otherId);
                    if (
                      u &&
                      (row.lastMessageAt === u.at || isGenericPlaceholderPreview(row.lastMessage)) &&
                      row.lastMessage !== u.text
                    ) {
                      changed = true;
                      return { ...row, lastMessage: u.text };
                    }
                    return row;
                  });
                  return changed ? next : rows;
                };
                const snap = getChatListCache(sessionVersion);
                const nextConv = applyUpdates(snap.conversations);
                const nextFr = applyUpdates(snap.friendRows);
                const nextReq = applyUpdates(snap.requestRows);
                const nextOn = applyUpdates(snap.onlineRows);
                const nextArc = applyUpdates(snap.archiveRows || []);
                setConversations(applyUpdates);
                setFriendRows(applyUpdates);
                setRequestRows(applyUpdates);
                setOnlineRows(applyUpdates);
                setArchiveRows(applyUpdates);
                setChatListCache({
                  conversations: nextConv,
                  friendRows: nextFr,
                  requestRows: nextReq,
                  onlineRows: nextOn,
                  archiveRows: nextArc,
                  sessionVersion,
                  loaded: true,
                });
              })();
            });
          }
        }

        // Merge request-only / friend / outgoing likes into All
        const byId = new Map(items.map((item) => [item.otherId, item]));
        const requestList = requests ?? [];
        const friendList = friends ?? [];
        const likesList = outgoingLikes ?? [];

        if (requests !== null) {
          for (const request of requestList) {
            if (myId && String((request as any).initiatedBy || "") === myId) {
              continue;
            }
            const row = relationshipToRow(request, "request");
            const existing = byId.get(row.otherId);
            if (existing) {
              existing.category = "request";
              existing.requestType = row.requestType;
              existing.relationshipStatus = row.relationshipStatus;
              existing.iLiked = false;
              existing.areFriends = false;
              if (!existing.lastMessage) existing.lastMessage = row.lastMessage;
            } else {
              byId.set(row.otherId, row);
            }
          }
        }
        if (friends !== null) {
          for (const friend of friendList) {
            const row = relationshipToRow(friend, "friend");
            const existing = byId.get(row.otherId);
            if (existing) {
              existing.category = "friend";
              existing.areFriends = true;
              existing.iLiked = true;
              existing.relationshipStatus = "friends";
            } else {
              byId.set(row.otherId, row);
            }
          }
        }
        if (outgoingLikes !== null) {
          for (const like of likesList) {
            const row = relationshipToRow(like, "stranger");
            row.iLiked = true;
            row.requestType = "outgoing_like";
            row.lastMessage = "You liked them";
            const existing = byId.get(row.otherId);
            if (existing) {
              existing.iLiked = true;
              if (!existing.areFriends && existing.category === "stranger") {
                existing.requestType = existing.requestType || "outgoing_like";
              }
            } else {
              byId.set(row.otherId, row);
            }
          }
        }

        // Keep prior All rows if a relationship fetch failed (don't drop likes/requests)
        if (
          requests === null ||
          friends === null ||
          outgoingLikes === null ||
          data === null
        ) {
          for (const row of listSnapshotRef.current.conversations) {
            if (!byId.has(row.otherId)) byId.set(row.otherId, row);
          }
        }

        if (loadId !== loadGenRef.current) return;

        const live = listSnapshotRef.current;
        const removedIds = new Set([
          ...pendingDeletedRef.current,
          ...locallyRemovedIdsRef.current,
        ]);
        // Archived chats are independent — never treat as "removed"
        for (const id of locallyArchivedIdsRef.current) {
          removedIds.delete(id);
        }

        const mergedRaw = Array.from(byId.values()).filter(
          (row) =>
            !removedIds.has(row.otherId) &&
            !locallyArchivedIdsRef.current.has(row.otherId),
        );

        // Archive merge: keep local archived rows; never drop due to main-list skips
        const apiArchiveRows =
          nextArchivedFromApi !== null
            ? nextArchivedFromApi.filter(
                (row) => !pendingDeletedRef.current.has(row.otherId),
              )
            : [];
        let nextArchived = mergeKeepLocalRows(
          (live.archiveRows || []).filter(
            (row) => !pendingDeletedRef.current.has(row.otherId),
          ),
          nextArchivedFromApi !== null
            ? apiArchiveRows
            : (live.archiveRows || []).filter(
                (row) => !pendingDeletedRef.current.has(row.otherId),
              ),
        );
        // Guarantee locally archived IDs survive even if API was empty/raced
        for (const id of locallyArchivedIdsRef.current) {
          if (pendingDeletedRef.current.has(id)) continue;
          if (nextArchived.some((r) => r.otherId === id)) continue;
          const local = (live.archiveRows || []).find((r) => r.otherId === id);
          if (local) nextArchived = [local, ...nextArchived];
        }
        // Sync ref from successful API archive list
        if (nextArchivedFromApi !== null) {
          for (const row of nextArchived) {
            locallyArchivedIdsRef.current.add(row.otherId);
          }
        }

        const archivedIds = new Set([
          ...nextArchived.map((row) => row.otherId),
          ...locallyArchivedIdsRef.current,
        ]);
        const hideArchived = (rows: ConversationItem[]) =>
          rows.filter(
            (row) =>
              !archivedIds.has(row.otherId) && !removedIds.has(row.otherId),
          );

        const apiRequests =
          requests !== null
            ? hideArchived(
                requestList
                  .filter(
                    (request) =>
                      !myId ||
                      String((request as any).initiatedBy || "") !== myId,
                  )
                  .map((request) => relationshipToRow(request, "request")),
              ).filter(isIncomingRequestRow)
            : hideArchived(live.requestRows).filter(isIncomingRequestRow);
        const apiFriends =
          friends !== null
            ? hideArchived(
                friendList.map((friend) => relationshipToRow(friend, "friend")),
              )
            : hideArchived(live.friendRows);

        const friendIds = new Set(
          (friends !== null ? apiFriends : live.friendRows).map(
            (r) => r.otherId,
          ),
        );

        // Incoming likes I received only. API list is source of truth so a
        // like I sent never stays in my Request tab from cache/socket.
        let nextRequests: ConversationItem[];
        if (requests !== null) {
          const apiReqIds = new Set(apiRequests.map((r) => r.otherId));
          nextRequests = apiRequests.filter((row) => !friendIds.has(row.otherId));
          for (const row of hideArchived(live.requestRows)) {
            if (friendIds.has(row.otherId) || apiReqIds.has(row.otherId)) continue;
            if (!isIncomingRequestRow(row)) continue;
            if (Date.now() - (row.lastMessageAt || 0) > 20_000) continue;
            nextRequests = [row, ...nextRequests];
            apiReqIds.add(row.otherId);
          }
          nextRequests = nextRequests.map((row) => ({
            ...row,
            category: "request" as ChatCategory,
            theyLiked: true,
            requestType:
              row.requestType === "mutual_match"
                ? "mutual_match"
                : "incoming_like",
          }));
        } else {
          nextRequests = apiRequests.filter(
            (row) => !friendIds.has(row.otherId) && isIncomingRequestRow(row),
          );
        }

        const nextFriends = mergeKeepLocalRows(
          hideArchived(live.friendRows),
          apiFriends,
        );
        const requestIds = new Set(nextRequests.map((r) => r.otherId));
        // Union listSnapshotRef with latest chatListCache so live socket patches arriving during this API call are never overwritten
        const latestCache = getChatListCache(sessionVersion);
        const mergedLocalConvs = [
          ...hideArchived(live.conversations),
          ...hideArchived(latestCache.conversations || []).filter(
            (r) => !live.conversations.some((x) => x.otherId === r.otherId),
          ),
        ].map((r) => {
          const cachedRow = (latestCache.conversations || []).find(
            (c) => c.otherId === r.otherId,
          );
          if (
            cachedRow &&
            (cachedRow.lastMessageAt || 0) > (r.lastMessageAt || 0)
          ) {
            return {
              ...r,
              ...cachedRow,
              unread: Math.max(r.unread || 0, cachedRow.unread || 0),
            };
          }
          return r;
        });
        const nextConversations = mergeKeepLocalRows(
          mergedLocalConvs,
          hideArchived(mergedRaw),
        ).map((row): ConversationItem => {
          if (row.areFriends) return row;
          if (requestIds.has(row.otherId)) {
            return {
              ...row,
              category: "request" as ChatCategory,
              theyLiked: true,
              requestType:
                row.requestType === "mutual_match"
                  ? "mutual_match"
                  : "incoming_like",
            };
          }
          if (row.category === "request" && !isIncomingRequestRow(row)) {
            return {
              ...row,
              category: "stranger" as ChatCategory,
              requestType: row.iLiked ? "outgoing_like" : undefined,
            };
          }
          return row;
        });

        const nextOnline =
          nearby !== null
            ? hideArchived(
                mapNearbyToOnlineRows(nearby, removedIds),
              )
            : hideArchived(
                buildOnlineFromLiveLists(
                  [nextConversations, nextFriends, nextRequests],
                  removedIds,
                ),
              );

        if (nearby !== null) lastNearbyAtRef.current = Date.now();

        if (loadId !== loadGenRef.current) return;

        listSnapshotRef.current = {
          conversations: nextConversations,
          requestRows: nextRequests,
          friendRows: nextFriends,
          onlineRows: nextOnline,
          archiveRows: nextArchived,
        };
        setConversations(nextConversations);
        setRequestRows(nextRequests);
        setFriendRows(nextFriends);
        setOnlineRows(nextOnline);
        setArchiveRows(nextArchived);
        setChatListCache({
          conversations: nextConversations,
          requestRows: nextRequests,
          friendRows: nextFriends,
          onlineRows: nextOnline,
          archiveRows: nextArchived,
          sessionVersion,
          loaded: true,
        });
        // Keep bottom nav badge strictly derived from the reconciled Chats list
        syncUnreadFromChats(
          nextConversations.reduce(
            (sum, r) => sum + Math.max(0, Number(r.unread) || 0),
            0,
          ),
        );

        // DPs on disk ahead of time → rows show photos instantly and offline.
        runWhenIdle(() => {
          prefetchAvatars(
            [...nextConversations, ...nextFriends, ...nextRequests]
              .filter((row) => !row.privacyHidden)
              .map((row) => row.photo),
          );
        });

        if (user?.email) {
          const email = user.email;
          // Saved threads → memory (disk only, no network) so taps open instantly
          const diskIds = nextConversations.slice(0, 12).map((c) => c.otherId);
          runWhenIdle(() => {
            void warmThreadsFromDisk(email, diskIds);
          });
          if (!silent) {
            // Warm a few threads, but only after the list has settled — eight
            // parallel history fetches during paint starved the UI.
            const warmIds = nextConversations.slice(0, 3).map((c) => c.otherId);
            runWhenIdle(() => {
              void preloadRecentThreads(email, warmIds, token, 3, myId);
            });
          }
        }
    } catch (e) {
        console.error("Failed to load conversations", e);
    } finally {
        if (loadId === loadGenRef.current) {
          hasLoadedOnce.current = true;
          lastLoadTime.current = Date.now();
      setLoading(false);
    }
      }
      })();

      loadInFlightRef.current = run;
      try {
        await run;
      } finally {
        if (loadInFlightRef.current === run) loadInFlightRef.current = null;
      }
    },
    [sessionVersion, user?.email, mergeKeepLocalRows],
  );

  // Chat is mounted hidden in the background right after Discover; fetch the
  // list then so the first tap shows fresh rows with no skeleton.
  const warmedSessionRef = React.useRef("");
  React.useEffect(() => {
    const key = `${user?.email || ""}|${sessionVersion}`;
    if (!user?.email || warmedSessionRef.current === key) return;
    const task = runWhenIdle(() => {
      if (warmedSessionRef.current === key) return;
      warmedSessionRef.current = key;
      void loadConversations(hasLoadedOnce.current);
    });
    return () => task.cancel();
  }, [user?.email, sessionVersion, loadConversations]);

  const onPullRefresh = React.useCallback(async () => {
    setRefreshing(true);
    try {
      await loadConversations(true, { includeNearby: true });
      refreshUnread();
    } finally {
      setRefreshing(false);
    }
  }, [loadConversations, refreshUnread]);

  const relationshipToRow = (
    relationship: FriendRequest,
    category: "friend" | "request" | "stranger",
  ): ConversationItem => ({
    otherId: relationship.otherId,
    name: relationship.otherUser?.name || "User",
    photo: resolvePhotoUrl(relationship.otherUser?.photo || ""),
    gender: relationship.otherUser?.gender || "",
    isOnline: !!relationship.otherUser?.isOnline,
    lastMessage:
      category === "friend"
        ? "Friend"
        : relationship.requestType === "incoming_like"
          ? "Liked you"
          : relationship.requestType === "outgoing_like"
            ? "You liked them"
            : category === "request"
              ? "Mutual match"
              : "You liked them",
    lastMessageAt: new Date(
      relationship.friendsSince ||
        relationship.matchedAt ||
        relationship.likedAt ||
        relationship.updatedAt ||
        Date.now(),
    ).getTime(),
    unread: 0,
    category,
    relationshipStatus: relationship.status,
    requestType: relationship.requestType,
    areFriends: category === "friend",
    theyLiked:
      category === "request" ||
      relationship.requestType === "incoming_like" ||
      relationship.status === "mutual_match" ||
      category === "friend",
    iLiked:
      category === "friend" ||
      relationship.status === "mutual_match" ||
      relationship.requestType === "outgoing_like" ||
      !!relationship.iLiked,
  });

  useFocusEffect(
    React.useCallback(() => {
      // Pull latest socket patches from cache the moment Chat tab opens
      const cached = getChatListCache(sessionVersion);
      if (cached.loaded) {
        const liveOnline = buildOnlineFromLiveLists(
          [
            cached.conversations,
            cached.friendRows,
            cached.requestRows,
          ],
          locallyRemovedIdsRef.current,
        );
        listSnapshotRef.current = {
          conversations: cached.conversations,
          friendRows: cached.friendRows,
          requestRows: cached.requestRows,
          onlineRows: liveOnline,
          archiveRows: cached.archiveRows || [],
        };
        for (const row of cached.archiveRows || []) {
          locallyArchivedIdsRef.current.add(row.otherId);
        }
        setConversations(cached.conversations);
        setFriendRows(cached.friendRows);
        setRequestRows(cached.requestRows);
        setOnlineRows(liveOnline);
        setArchiveRows(cached.archiveRows || []);
        hasLoadedOnce.current = true;
        setLoading(false);
      }

      // Show cached list instantly; silently refetch if stale (> 3s) so nav badge & list stay locked in sync
      const stale = Date.now() - lastLoadTime.current > 3_000;
      if (!hasLoadedOnce.current || stale) {
        loadConversations(hasLoadedOnce.current);
      }

      // Rare safety net only — realtime comes from sockets
      refreshInterval.current = setInterval(() => {
        loadConversations(true);
      }, 180_000);

      return () => {
        if (refreshInterval.current) {
          clearInterval(refreshInterval.current);
          refreshInterval.current = null;
        }
      };
    }, [loadConversations, sessionVersion]),
  );

  // App returned to foreground — silent sync if list is more than 10s old
  React.useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      const stale = Date.now() - lastLoadTime.current > 10_000;
      if (stale) loadConversations(true);
    });
    return () => sub.remove();
  }, [loadConversations]);

  React.useEffect(() => {
    setChatListCache({ activeFilter, searchQuery, sessionVersion });
  }, [activeFilter, searchQuery, sessionVersion]);

  // Instant patch on like / unlike / request — then silent sync
  React.useEffect(() => {
    if (friendTick === 0 || !lastFriendUpdate) return;

    const payload = lastFriendUpdate;
    const otherId = String(
      payload.silent || payload.action === "sync"
        ? payload.otherUserId || payload.fromUserId
        : payload.fromUserId,
    );
    if (!otherId) return;

    const existing =
      listSnapshotRef.current.conversations.find(
        (c) => c.otherId === otherId,
      ) ||
      listSnapshotRef.current.requestRows.find((c) => c.otherId === otherId) ||
      listSnapshotRef.current.friendRows.find((c) => c.otherId === otherId) ||
      ({
        otherId,
        name: payload.fromName || "User",
        photo: resolvePhotoUrl(payload.fromPhoto || ""),
        gender: payload.fromGender || "",
        isOnline: false,
        lastMessage: "",
        lastMessageAt: Date.now(),
        unread: 0,
        category: "stranger" as ChatCategory,
      } satisfies ConversationItem);

    let action: Parameters<typeof patchListsForFriendAction>[3] | null = null;
    if (payload.action === "like") action = "incoming_like";
    else if (payload.action === "friends") action = "friends";
    else if (payload.action === "unlike" || payload.action === "decline") {
      // Soft remote withdraw — keep rows until THIS user deletes / declines / archives
      action = "soft_withdraw";
    } else if (payload.action === "sync") {
      if (payload.status === "friends") action = "friends";
      else if (payload.status === "pending_like") {
        // friend:sync is only sent to the actor who just liked.
        // Never treat my own outgoing like as an incoming Request.
        const theyLiked =
          !!(payload as any).theyLiked ||
          existing.requestType === "incoming_like" ||
          existing.requestType === "mutual_match" ||
          (existing.category === "request" && !!existing.theyLiked);
        action = theyLiked ? "like_back" : "like_sent";
      } else if (
        payload.status === "stranger" ||
        payload.status === "declined"
      ) {
        action = "soft_withdraw";
      }
    }

    if (action) {
      applyLocalFriendPatch(otherId, existing, action);
    }

    // Soft remote withdraw: keep local rows — no refetch race.
    if (action === "soft_withdraw") return;
  }, [
    friendTick,
    lastFriendUpdate,
    applyLocalFriendPatch,
  ]);

  // Synchronous real-time preview/unread updates (single writer = SocketContext, zero double-increment)
  React.useEffect(
    () =>
      subscribeChatPreview((next, payload) => {
        const otherId = String(payload?.otherUserId || "");
        if (otherId) {
          pendingDeletedRef.current.delete(otherId);
          locallyRemovedIdsRef.current.delete(otherId);
        }
        const liveOnline = buildOnlineFromLiveLists(
          [next.conversations, next.friendRows, next.requestRows],
          locallyRemovedIdsRef.current,
        );
        const existedBefore =
          !!otherId &&
          (listSnapshotRef.current.conversations.some((r) => r.otherId === otherId) ||
            (listSnapshotRef.current.archiveRows || []).some((r) => r.otherId === otherId));
        listSnapshotRef.current = {
          conversations: next.conversations,
          friendRows: next.friendRows,
          requestRows: next.requestRows,
          onlineRows: liveOnline,
          archiveRows: next.archiveRows || [],
        };
        setConversations(next.conversations);
        setFriendRows(next.friendRows);
        setRequestRows(next.requestRows);
        setOnlineRows(liveOnline);
        setArchiveRows(next.archiveRows || []);
        if (
          next.conversations.length > 0 ||
          next.friendRows.length > 0 ||
          next.requestRows.length > 0 ||
          (next.archiveRows || []).length > 0
        ) {
          hasLoadedOnce.current = true;
          setLoading(false);
        }
        // Brand-new or reopened conversation → fetch full metadata/category bypassing cache
        if (otherId && !existedBefore && payload.lastMessage !== undefined) {
          void loadConversations(true, { fresh: true });
        }
      }),
    [subscribeChatPreview, loadConversations],
  );

  // Instant preview/unread fallback — hydrate from cache when tick advances
  React.useEffect(() => {
    if (chatPreviewTick === 0) return;
    const otherId = String(lastChatListPreview?.otherUserId || "");
    if (otherId) {
      pendingDeletedRef.current.delete(otherId);
      locallyRemovedIdsRef.current.delete(otherId);
    }
    const cached = getChatListCache(sessionVersion);
    if (!cached.loaded) return;
    const liveOnline = buildOnlineFromLiveLists(
      [cached.conversations, cached.friendRows, cached.requestRows],
      locallyRemovedIdsRef.current,
    );
    listSnapshotRef.current = {
      conversations: cached.conversations,
      friendRows: cached.friendRows,
      requestRows: cached.requestRows,
      onlineRows: liveOnline,
      archiveRows: cached.archiveRows || [],
    };
    setConversations(cached.conversations);
    setFriendRows(cached.friendRows);
    setRequestRows(cached.requestRows);
    setOnlineRows(liveOnline);
    setArchiveRows(cached.archiveRows || []);
    if (
      cached.conversations.length > 0 ||
      cached.friendRows.length > 0 ||
      cached.requestRows.length > 0 ||
      (cached.archiveRows || []).length > 0
    ) {
      hasLoadedOnce.current = true;
      setLoading(false);
    }
  }, [chatPreviewTick, lastChatListPreview, sessionVersion]);

  // Reconcile immediately on socket reconnect (2s debounce avoids storms)
  React.useEffect(() => {
    if (chatListTick === 0) return;
    const now = Date.now();
    if (now - lastFullSyncRef.current < 2_000) return;
    lastFullSyncRef.current = now;
    loadConversations(true, { fresh: true });
  }, [chatListTick, loadConversations]);

  // Instant DP / name updates across All · Unread · Friend · Request · Online · Archive
  React.useEffect(() => {
    if (profileTick === 0 || !lastProfileUpdate?.userId) return;
    const uid = String(lastProfileUpdate.userId);
    const patch = (item: ConversationItem): ConversationItem => {
      if (item.otherId !== uid) return item;
      const privacy =
        !!item.privacyHidden ||
        !!item.theyBlocked ||
        !!lastProfileUpdate.privacyHidden;
      const clearPhoto =
        privacy ||
        (lastProfileUpdate.photo !== undefined &&
          lastProfileUpdate.photo !== null &&
          !String(lastProfileUpdate.photo || "").trim());
      const peer = mergePeerProfile(uid, item, uid, {
        name: lastProfileUpdate.name,
        photo: lastProfileUpdate.photo,
        gender: lastProfileUpdate.gender,
        // Only clear DP when server explicitly sent empty photo (removal)
        clearPhoto,
      });
      if (
        !privacy &&
        (clearPhoto || isUsableName(peer.name) || isUsablePhoto(peer.photo))
      ) {
        rememberPeerProfile(uid, { ...peer, clearPhoto });
      }
      return {
        ...item,
        name: peer.name || item.name,
        photo: privacy || clearPhoto ? "" : peer.photo || item.photo,
        gender: peer.gender || item.gender,
      };
    };
    // Always merge presence onto the latest chatListCache so online ticks never clobber newer chat:message rows
    const latestCached = getChatListCache(sessionVersion);
    const snap = latestCached.loaded ? latestCached : listSnapshotRef.current;
    const next = {
      conversations: snap.conversations.map(patch),
      friendRows: snap.friendRows.map(patch),
      requestRows: snap.requestRows.map(patch),
      onlineRows: snap.onlineRows.map(patch),
      archiveRows: (snap.archiveRows || []).map(patch),
    };
    listSnapshotRef.current = { ...snap, ...next };
    setConversations(next.conversations);
    setFriendRows(next.friendRows);
    setRequestRows(next.requestRows);
    setOnlineRows(next.onlineRows);
    setArchiveRows(next.archiveRows);
    setChatListCache({ ...next, sessionVersion, loaded: true });
  }, [profileTick, lastProfileUpdate, sessionVersion]);

  // Chat deleted on this or another device — remove instantly
  React.useEffect(() => {
    if (
      conversationDeletedTick === 0 ||
      !lastConversationDeleted?.otherUserId
    ) {
      return;
    }
    removeUserFromLists(lastConversationDeleted.otherUserId);
    void clearThreadCache(user?.email, lastConversationDeleted.otherUserId);
    refreshUnread();
  }, [
    conversationDeletedTick,
    lastConversationDeleted,
    user?.email,
    refreshUnread,
  ]);

  // Instant online / offline across every category + Online tab
  React.useEffect(() => subscribePresence((presence) => {
    if (!presence.userId) return;
    const uid = String(presence.userId);
    const online = !!presence.isOnline;
    const patch = (item: ConversationItem): ConversationItem =>
      item.otherId === uid
        ? {
            ...item,
            isOnline:
              item.privacyHidden || item.theyBlocked || item.iBlocked
                ? false
                : online,
          }
        : item;

    // Always merge presence onto the latest chatListCache so online ticks never clobber newer chat:message rows
    const latestCached = getChatListCache(sessionVersion);
    const snap = latestCached.loaded ? latestCached : listSnapshotRef.current;
    const already = [
      ...snap.conversations,
      ...snap.friendRows,
      ...snap.requestRows,
      ...(snap.archiveRows || []),
    ].find((r) => r.otherId === uid);
    const onOnlineTab = snap.onlineRows.some((r) => r.otherId === uid);
    if (already && !!already.isOnline === online && onOnlineTab === online) {
      return;
    }

    let nextOnline = snap.onlineRows.map(patch).filter((r) => r.isOnline);
    if (!online) {
      nextOnline = nextOnline.filter((r) => r.otherId !== uid);
    } else if (!nextOnline.some((r) => r.otherId === uid)) {
      const seed =
        snap.conversations.find((c) => c.otherId === uid) ||
        snap.friendRows.find((c) => c.otherId === uid) ||
        snap.requestRows.find((c) => c.otherId === uid) ||
        (snap.archiveRows || []).find((c) => c.otherId === uid);
      if (seed && !seed.privacyHidden && !seed.theyBlocked && !seed.iBlocked) {
        nextOnline = [toOnlineTabRow(seed), ...nextOnline];
      }
    }

    const next = {
      conversations: snap.conversations.map(patch),
      friendRows: snap.friendRows.map(patch),
      requestRows: snap.requestRows.map(patch),
      archiveRows: (snap.archiveRows || []).map(patch),
      onlineRows: nextOnline,
    };
    listSnapshotRef.current = { ...snap, ...next };
    setConversations(next.conversations);
    setFriendRows(next.friendRows);
    setRequestRows(next.requestRows);
    setArchiveRows(next.archiveRows);
    setOnlineRows(next.onlineRows);
    setChatListCache({ ...next, sessionVersion, loaded: true });
  }), [subscribePresence, sessionVersion]);

  const goToChat = (
    otherId: string,
    name: string,
    photo: string,
    gender: string,
    isOnline: boolean,
    privacyHidden = false,
    friendship?: {
      areFriends?: boolean;
      iLiked?: boolean;
      theyLiked?: boolean;
      relationshipStatus?: string;
    },
  ) => {
    void rememberPerson({
      id: otherId,
      name: name || "User",
      photo: privacyHidden ? "" : photo || "",
    });
    // Badge clears from the chat screen's mount — re-rendering this list in the
    // tap frame delayed the push animation.
    closeSearchMode();
    const matched =
      !!friendship?.areFriends ||
      friendship?.relationshipStatus === "friends" ||
      friendship?.relationshipStatus === "mutual_match";
    router.push({
      pathname: "/messages/[id]",
      params: {
        id: otherId,
        name,
        photo: privacyHidden ? "" : photo,
        gender,
        isOnline: privacyHidden ? "false" : isOnline ? "true" : "false",
        privacyHidden: privacyHidden ? "true" : "false",
        areFriends: matched ? "true" : "false",
        iLiked: friendship?.iLiked || matched ? "true" : "false",
        theyLiked: friendship?.theyLiked || matched ? "true" : "false",
        friendshipStatus:
          friendship?.relationshipStatus || (matched ? "friends" : ""),
      },
    });
  };

  const openPremiumFromRow = (item: ConversationItem) => {
    Keyboard.dismiss();
    const target: NearbyUser = {
      id: item.otherId,
      name: item.name || "User",
      age: 0,
      bio: "",
      photo: item.photo || "",
      gender: item.gender || "",
      interests: [],
      isOnline: !!item.isOnline,
      discoverPremiumLocked: true,
    };
    if (searchMode) {
      setChatSearchPremiumGateUser(target);
    } else {
      setChatPremiumGateUser(target);
    }
  };

  const openUserProfile = async (item: ConversationItem) => {
    const seedPhoto = item.photo || "";
    const wasInSearch = searchMode;
    if (wasInSearch) {
      closeSearchImmediate();
    }
    // Only the most recent open may apply its late fetch result
    const requestId = ++profileRequestIdRef.current;
    // Last full profile seen → gallery / bio show instantly (and offline).
    const saved = item.privacyHidden ? null : getCachedUserProfile(item.otherId);
    setProfileUser({
      ...(saved || {}),
      id: item.otherId,
      name: item.name || saved?.name || "",
      age: saved?.age || 0,
      bio: saved?.bio || "",
      photo: seedPhoto || saved?.photo || "",
      coverPhoto: saved?.coverPhoto || "",
      photos: Array.isArray(saved?.photos) ? saved.photos : [],
      gender: item.gender || saved?.gender || "",
      interests: saved?.interests || [],
      isOnline: item.isOnline,
      areFriends: item.areFriends,
      iLiked: item.iLiked,
      theyLiked: item.theyLiked,
      friendshipStatus: item.relationshipStatus,
      discoverPremiumLocked:
        !chatPremiumUnlocked &&
        !item.areFriends &&
        Boolean(item.discoverPremiumLocked || saved?.discoverPremiumLocked),
    });
    if (wasInSearch) {
      requestAnimationFrame(() => setProfileModalVisible(true));
    } else {
      setProfileModalVisible(true);
    }

    try {
      const token = await getAuthToken();
      if (!token) return;
      const { user } = await fetchUserProfile(token, item.otherId);
      if (user && requestId === profileRequestIdRef.current) {
        setProfileUser({
          ...user,
          isOnline: item.isOnline,
          areFriends: item.areFriends ?? user.areFriends,
          iLiked: item.iLiked ?? user.iLiked,
          theyLiked: item.theyLiked ?? user.theyLiked,
          friendshipStatus: item.relationshipStatus ?? user.friendshipStatus,
        });
      }
    } catch {
      /* keep list data */
    }
  };

  const handleProfileMessage = () => {
    if (!profileUser || profileUser.discoverPremiumLocked) return;
    setProfileModalVisible(false);
    goToChat(
      profileUser.id,
      profileUser.name,
      profileUser.photo,
      profileUser.gender,
      !!profileUser.isOnline,
      false,
      {
        areFriends: profileUser.areFriends,
        iLiked: profileUser.iLiked,
        theyLiked: profileUser.theyLiked,
        relationshipStatus: profileUser.friendshipStatus,
      },
    );
  };

  const handleProfileLikeToggle = async () => {
    if (!profileUser || profileLiking) return;
    setProfileLiking(true);
    try {
      const token = await getAuthToken();
      if (!token) return;
      const liked =
        profileUser.areFriends ||
        profileUser.iLiked ||
        profileUser.friendshipStatus === "friends" ||
        profileUser.friendshipStatus === "mutual_match";
      const row: ConversationItem = {
        otherId: profileUser.id,
        name: profileUser.name || "User",
        photo: profileUser.photo || "",
        gender: profileUser.gender || "",
        isOnline: !!profileUser.isOnline,
        lastMessage: "",
        lastMessageAt: Date.now(),
        unread: 0,
        category: profileUser.areFriends ? "friend" : "stranger",
        areFriends: !!profileUser.areFriends,
        iLiked: !!profileUser.iLiked,
        theyLiked: !!profileUser.theyLiked,
      };
      if (liked) {
        applyLocalFriendPatch(profileUser.id, row, "unlike");
        await unlikeUser(token, profileUser.id);
        setProfileUser((prev) =>
          prev
            ? {
                ...prev,
                areFriends: false,
                iLiked: false,
                friendshipStatus: "stranger",
              }
            : prev,
        );
      } else {
        applyLocalFriendPatch(
          profileUser.id,
          row,
          profileUser.theyLiked ? "like_back" : "like_sent",
        );
        await sendLike(token, profileUser.id);
        setProfileUser((prev) =>
          prev
            ? {
                ...prev,
                iLiked: true,
                friendshipStatus: prev.theyLiked
                  ? "friends"
                  : "pending_like",
                areFriends: !!prev.theyLiked,
              }
            : prev,
        );
      }
      loadConversations(true);
    } catch (e: any) {
      showAlert({
        title: "Could not update",
        message: e?.message || "Please try again.",
        icon: "alert-circle",
      });
    } finally {
      setProfileLiking(false);
    }
  };

  const incomingRequestRows = React.useMemo(
    () => requestRows.filter(isIncomingRequestRow),
    [requestRows],
  );
  const friendCount = friendRows.length;
  const requestCount = incomingRequestRows.length;
  const unreadRows = React.useMemo(
    () => conversations.filter((row) => (row.unread || 0) > 0),
    [conversations],
  );
  const unreadCount = unreadRows.reduce(
    (sum, row) => sum + (row.unread > 0 ? row.unread : 0),
    0,
  );

  // Self-heal: if bottom nav badge differs from visible Chats list unread, reconcile immediately
  const driftTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => {
    if (globalUnreadCount <= 0 || globalUnreadCount === unreadCount) {
      if (driftTimerRef.current) {
        clearTimeout(driftTimerRef.current);
        driftTimerRef.current = null;
      }
      return;
    }
    if (driftTimerRef.current) return;
    driftTimerRef.current = setTimeout(() => {
      driftTimerRef.current = null;
      void loadConversations(true, { fresh: true });
    }, 1_500);
    return () => {
      if (driftTimerRef.current) {
        clearTimeout(driftTimerRef.current);
        driftTimerRef.current = null;
      }
    };
  }, [globalUnreadCount, unreadCount, loadConversations]);
  const archiveUnread = archiveRows.reduce(
    (sum, row) => sum + (row.unread > 0 ? row.unread : 0),
    0,
  );
  const archiveCount = archiveUnread > 0 ? archiveUnread : 0;

  const removeUserFromLists = (otherId: string) => {
    pendingDeletedRef.current.add(otherId);
    locallyRemovedIdsRef.current.add(otherId);
    locallyArchivedIdsRef.current.delete(otherId);
    const next = removeConversationFromAllLists(
      listSnapshotRef.current,
      otherId,
    );
    listSnapshotRef.current = {
      ...listSnapshotRef.current,
      ...next,
    };
    setConversations(next.conversations);
    setFriendRows(next.friendRows);
    setRequestRows(next.requestRows);
    setOnlineRows(next.onlineRows);
    setArchiveRows(next.archiveRows);
    setChatListCache({ ...next, sessionVersion, loaded: true });
  };

  const removeUserFromMainLists = (otherId: string) => {
    // Do NOT mark as locallyRemoved — that wiped Archive on the next sync.
    const next = removeConversationFromMainLists(
      listSnapshotRef.current,
      otherId,
    );
    listSnapshotRef.current = {
      ...listSnapshotRef.current,
      ...next,
    };
    setConversations(next.conversations);
    setFriendRows(next.friendRows);
    setRequestRows(next.requestRows);
    setOnlineRows(next.onlineRows);
    setChatListCache({
      ...listSnapshotRef.current,
      sessionVersion,
      loaded: true,
    });
  };

  const confirmDeleteChat = (item: ConversationItem) => {
    showAlert({
      title: `Delete chat with ${getDisplayName(item.name)} ?`,
      message: "All messages will be permanently removed.",
      icon: "trash",
      actionsLayout: "horizontal",
      buttons: [
        {
          text: "Delete",
          icon: "trash-outline",
          style: "destructive",
          onPress: () => void handleDeleteChat(item),
        },
        { text: "Cancel", icon: "close-circle-outline" },
      ],
    });
  };

  const handleTogglePin = async (item: ConversationItem) => {
    const nextPinned = !item.pinned;
    try {
      const token = await getAuthToken();
      if (!token) return;
      await pinConversation(token, item.otherId, nextPinned);
      const nextPinnedAt = nextPinned ? new Date().toISOString() : null;
      const sortRows = (rows: ConversationItem[]) =>
        rows
          .map((r) =>
            r.otherId === item.otherId
              ? { ...r, pinned: nextPinned, pinnedAt: nextPinnedAt }
              : r,
          )
          .sort((a, b) => {
            const ap = !!a.pinned;
            const bp = !!b.pinned;
            if (ap !== bp) return ap ? -1 : 1;
            if (ap && bp) {
              const pa = a.pinnedAt ? new Date(a.pinnedAt).getTime() : 0;
              const pb = b.pinnedAt ? new Date(b.pinnedAt).getTime() : 0;
              if (pa !== pb) return pb - pa;
            }
            return b.lastMessageAt - a.lastMessageAt;
          });
      setConversations((prev) => sortRows(prev));
      setChatListCache({
        conversations: sortRows(listSnapshotRef.current.conversations),
      });
    } catch (e: any) {
      showAlert({
        title: "Pin failed",
        message: e?.message || "Could not update pinned state.",
        icon: "pin-outline",
      });
    }
  };

  const showChatActions = (item: ConversationItem) => {
    const inArchive = activeFilter === "Archive";
    showAlert({
      title: `Delete chat with ${getDisplayName(item.name)} ?`,
      icon: "chatbubbles",
      actionsLayout: "horizontal",
      buttons: [
        {
          text: item.pinned ? "Unpin" : "Pin",
          icon: item.pinned ? "pin" : "pin-outline",
          onPress: () => void handleTogglePin(item),
        },
        {
          text: "Delete",
          icon: "trash-outline",
          style: "destructive",
          onPress: () => confirmDeleteChat(item),
        },
        inArchive
          ? {
              text: "Unarchive",
              icon: "archive",
              onPress: () => void handleUnarchive(item),
            }
          : {
              text: "Archive",
              icon: "archive-outline",
              onPress: () => void handleArchive(item),
            },
        { text: "Cancel", style: "cancel" },
      ],
    });
  };

  const handleArchive = async (item: ConversationItem) => {
    const otherId = item.otherId;
    locallyArchivedIdsRef.current.add(otherId);
    locallyRemovedIdsRef.current.delete(otherId);
    pendingDeletedRef.current.delete(otherId);

    removeUserFromMainLists(otherId);

    const archivedItem: ConversationItem = {
      ...item,
      lastMessage: item.lastMessage || "Archived chat",
      lastMessageAt: item.lastMessageAt || Date.now(),
    };
    const nextArchive = [
      archivedItem,
      ...(listSnapshotRef.current.archiveRows || []).filter(
        (row) => row.otherId !== otherId,
      ),
    ];
    listSnapshotRef.current = {
      ...listSnapshotRef.current,
      archiveRows: nextArchive,
    };
    setArchiveRows(nextArchive);
    setChatListCache({
      ...listSnapshotRef.current,
      sessionVersion,
      loaded: true,
    });
    // Jump to Archive so the user sees it stayed (WhatsApp-style confirmation)
    setActiveFilter("Archive");

    try {
      const token = await getAuthToken();
      if (!token) return;
      await archiveConversation(token, otherId);
      // No full reload — Archive is independent; reload was wiping the row
    } catch (e: any) {
      locallyArchivedIdsRef.current.delete(otherId);
      loadConversations(true);
      showAlert({
        title: "Could not archive",
        message: e?.message || "Please try again.",
        icon: "alert-circle",
      });
    }
  };

  const handleUnarchive = async (item: ConversationItem) => {
    const otherId = item.otherId;
    locallyArchivedIdsRef.current.delete(otherId);

    const nextArchive = (listSnapshotRef.current.archiveRows || []).filter(
      (row) => row.otherId !== otherId,
    );
    const restored: ConversationItem = {
      ...item,
      lastMessage: item.lastMessage || "Chat",
    };
    const nextConversations = [
      restored,
      ...listSnapshotRef.current.conversations.filter(
        (row) => row.otherId !== otherId,
      ),
    ];
    listSnapshotRef.current = {
      ...listSnapshotRef.current,
      archiveRows: nextArchive,
      conversations: nextConversations,
    };
    setArchiveRows(nextArchive);
    setConversations(nextConversations);
    setChatListCache({
      ...listSnapshotRef.current,
      sessionVersion,
      loaded: true,
    });
    setActiveFilter("All");

    try {
      const token = await getAuthToken();
      if (!token) return;
      await unarchiveConversation(token, otherId);
    } catch (e: any) {
      locallyArchivedIdsRef.current.add(otherId);
      loadConversations(true);
      showAlert({
        title: "Could not unarchive",
        message: e?.message || "Please try again.",
        icon: "alert-circle",
      });
    }
  };

  const handleDeleteChat = async (item: ConversationItem) => {
    removeUserFromLists(item.otherId);
    void clearThreadCache(user?.email, item.otherId);
    try {
      const token = await getAuthToken();
      if (!token) {
        pendingDeletedRef.current.delete(item.otherId);
        loadConversations(true);
        return;
      }
      await deleteConversationPermanently(token, item.otherId);
      pendingDeletedRef.current.delete(item.otherId);
      refreshUnread();
    } catch (e: any) {
      pendingDeletedRef.current.delete(item.otherId);
      loadConversations(true);
      showAlert({
        title: "Could not delete",
        message: e?.message || "Please try again.",
        icon: "alert-circle",
      });
    }
  };

  const source = React.useMemo(
    () =>
      activeFilter === "Friend"
        ? friendRows
        : activeFilter === "Request"
          ? incomingRequestRows
          : activeFilter === "Online"
            ? onlineRows
            : activeFilter === "Unread"
              ? unreadRows
              : activeFilter === "Archive"
                ? archiveRows
                : conversations,
    [
      activeFilter,
      friendRows,
      incomingRequestRows,
      onlineRows,
      unreadRows,
      archiveRows,
      conversations,
    ],
  );

  const filtered = React.useMemo(() => {
    const q = searchQuery.toLowerCase();
    if (!q) return source;
    return source.filter((c) => c.name.toLowerCase().includes(q));
  }, [source, searchQuery]);

  const emptyCopy = () => {
    if (activeFilter === "Online") return { title: "No one online", text: "" };
    if (activeFilter === "Unread") {
      return {
        title: "No unread chats",
        text: "You're all caught up.",
      };
    }
    if (activeFilter === "Archive") {
      return {
        title: "No archived chats",
        text: "Long-press a chat to archive it.",
      };
    }
    if (activeFilter === "Friend") {
      return {
        title: "No friends yet",
        text: "Like someone back from Requests to add them here.",
      };
    }
    if (activeFilter === "Request") {
      return {
        title: "No requests",
        text: "People who liked you will show here.",
      };
    }
    return {
      title: "No conversations yet",
      text: "Find someone nearby and start chatting!",
    };
  };

  const handleRequestAction = async (item: ConversationItem) => {
    if (updatingId) return;
    if (!isIncomingRequestRow(item)) {
      applyLocalFriendPatch(item.otherId, item, "like_sent");
      return;
    }
    setUpdatingId(item.otherId);
    applyLocalFriendPatch(item.otherId, item, "friends");
    try {
      const token = await getAuthToken();
      if (!token) return;
      if (item.requestType === "mutual_match") {
        await acceptFriendRequest(token, item.otherId);
      } else {
        try {
          await acceptFriendRequest(token, item.otherId);
        } catch {
          await sendLike(token, item.otherId);
        }
      }
      loadConversations(true);
      showAlert({
        title: "You're friends!",
        message: "Moved to the Friend section.",
        icon: "heart",
      });
    } catch (e: any) {
      loadConversations(true);
      showAlert({
        title: "Could not update request",
        message: e?.message || "Please try again.",
        icon: "alert-circle",
      });
    } finally {
      setUpdatingId(null);
    }
  };

  const handleDecline = async (item: ConversationItem) => {
    if (updatingId) return;
    setUpdatingId(item.otherId);
    applyLocalFriendPatch(item.otherId, item, "decline");
    try {
      const token = await getAuthToken();
      if (!token) return;
      await declineFriendRequest(token, item.otherId);
      loadConversations(true);
    } catch (e: any) {
      loadConversations(true);
      showAlert({
        title: "Could not decline request",
        message: e?.message || "Please try again.",
        icon: "alert-circle",
      });
    } finally {
      setUpdatingId(null);
    }
  };

  const renderRequestActions = (item: ConversationItem) => (
    <View style={styles.requestActions}>
      <TouchableOpacity
        style={styles.likeBackButton}
        onPress={() => handleRequestAction(item)}
        disabled={updatingId === item.otherId}
        activeOpacity={0.75}
      >
        {updatingId === item.otherId ? (
          <ActivityIndicator size="small" color="#000000" />
        ) : (
          <>
            <Ionicons name="heart-outline" size={14} color="#000000" />
            <Text style={styles.likeBackText}>
              {item.requestType === "mutual_match" ? "Accept" : "Like back"}
            </Text>
          </>
        )}
      </TouchableOpacity>
      <TouchableOpacity
        style={styles.declineButton}
        onPress={() => handleDecline(item)}
        disabled={updatingId === item.otherId}
        activeOpacity={0.7}
      >
        <Ionicons name="close" size={16} color={C.muted} />
      </TouchableOpacity>
    </View>
  );

  const renderUnreadBadge = (item: ConversationItem) => {
    if (!item.unread || item.unread <= 0) return null;
    return (
      <View style={styles.badge}>
        <Text style={styles.badgeText}>
          {item.unread > 99 ? "99+" : item.unread}
        </Text>
      </View>
    );
  };

  const renderTrailing = (item: ConversationItem) => {
    if (activeFilter === "Request") {
      return renderRequestActions(item);
    }
    if (activeFilter === "Archive") {
      return (
        <View style={styles.trailingMeta}>
          {renderUnreadBadge(item) || (
            <Ionicons name="archive-outline" size={16} color={C.muted} />
          )}
        </View>
      );
    }
    return renderUnreadBadge(item);
  };

  const exitSelectionMode = React.useCallback(() => {
    setSelectionMode(false);
    setSelectedOtherIds([]);
  }, []);

  const toggleSelectChat = React.useCallback((otherId: string) => {
    setSelectedOtherIds((prev) =>
      prev.includes(otherId)
        ? prev.filter((id) => id !== otherId)
        : [...prev, otherId],
    );
  }, []);

  const startSelectMode = React.useCallback(() => {
    setSelectionMode(true);
    setSelectedOtherIds([]);
  }, []);

  const visibleOtherIds = React.useMemo(
    () => source.map((r) => r.otherId),
    [source],
  );

  const allVisibleSelected =
    visibleOtherIds.length > 0 &&
    visibleOtherIds.every((id) => selectedOtherIdSet.has(id));

  const toggleSelectAllVisible = React.useCallback(() => {
    if (!visibleOtherIds.length) return;
    if (allVisibleSelected) {
      setSelectedOtherIds([]);
    } else {
      setSelectedOtherIds(visibleOtherIds);
    }
  }, [visibleOtherIds, allVisibleSelected]);

  const singleSelectedItem = React.useMemo(() => {
    if (selectedOtherIds.length !== 1) return null;
    const targetId = selectedOtherIds[0];
    return source.find((r) => r.otherId === targetId) || null;
  }, [selectedOtherIds, source]);

  const deleteSelectedChats = () => {
    if (!selectedOtherIds.length) return;
    const idsToDelete = [...selectedOtherIds];
    const count = idsToDelete.length;
    showAlert({
      title: `Delete ${count} chat${count > 1 ? "s" : ""}?`,
      message: "All selected conversations and messages will be permanently removed.",
      icon: "trash",
      actionsLayout: "horizontal",
      buttons: [
        {
          text: "Delete",
          icon: "trash-outline",
          style: "destructive",
          onPress: async () => {
            setSelectionMode(false);
            setSelectedOtherIds([]);
            for (const oid of idsToDelete) {
              removeUserFromLists(oid);
              void clearThreadCache(user?.email, oid);
            }
            try {
              const token = await getAuthToken();
              if (!token) {
                for (const oid of idsToDelete) pendingDeletedRef.current.delete(oid);
                loadConversations(true);
                return;
              }
              const results = await Promise.allSettled(
                idsToDelete.map((oid) => deleteConversationPermanently(token, oid)),
              );
              for (const oid of idsToDelete) pendingDeletedRef.current.delete(oid);
              refreshUnread();
              if (results.some((r) => r.status === "rejected")) {
                loadConversations(true);
                showAlert({
                  title: "Some chats could not be deleted",
                  message: "Please try again.",
                  icon: "alert-circle",
                });
              }
            } catch (e: any) {
              for (const oid of idsToDelete) pendingDeletedRef.current.delete(oid);
              loadConversations(true);
              showAlert({
                title: "Could not delete",
                message: e?.message || "Please try again.",
                icon: "alert-circle",
              });
            }
          },
        },
        { text: "Cancel", icon: "close-circle-outline" },
      ],
    });
  };

  const rowHandlersRef = React.useRef({
    goToChat,
    openPremiumFromRow,
    closeSearchImmediate,
    searchMode,
    chatPremiumUnlocked,
    showChatActions,
    openUserProfile,
    handleDecline,
    handleRequestAction,
    selectionMode,
    toggleSelectChat,
    email: user?.email,
  });
  rowHandlersRef.current = {
    goToChat,
    openPremiumFromRow,
    closeSearchImmediate,
    searchMode,
    chatPremiumUnlocked,
    showChatActions,
    openUserProfile,
    handleDecline,
    handleRequestAction,
    selectionMode,
    toggleSelectChat,
    email: user?.email,
  };

  const handleRowPress = React.useCallback((item: ConversationItem) => {
    if (rowHandlersRef.current.selectionMode) {
      rowHandlersRef.current.toggleSelectChat(item.otherId);
      return;
    }
    if (
      !rowHandlersRef.current.chatPremiumUnlocked &&
      !item.areFriends &&
      item.discoverPremiumLocked
    ) {
      rowHandlersRef.current.openPremiumFromRow(item);
      return;
    }
    if (rowHandlersRef.current.searchMode) {
      rowHandlersRef.current.closeSearchImmediate();
    }
    rowHandlersRef.current.goToChat(
      item.otherId,
      item.name,
      item.photo,
      item.gender,
      item.isOnline,
      !!item.privacyHidden || !!item.theyBlocked,
      {
        areFriends: item.areFriends,
        iLiked: item.iLiked,
        theyLiked: item.theyLiked,
        relationshipStatus: item.relationshipStatus,
      },
    );
  }, []);
  const handleRowPressIn = React.useCallback((otherId: string) => {
    void warmThreadsFromDisk(rowHandlersRef.current.email, [otherId]);
  }, []);
  const handleRowLongPress = React.useCallback((item: ConversationItem) => {
    if (!rowHandlersRef.current.selectionMode) {
      setSelectionMode(true);
      setSelectedOtherIds([item.otherId]);
    } else {
      rowHandlersRef.current.toggleSelectChat(item.otherId);
    }
  }, []);
  const handleRowAvatarPress = React.useCallback((item: ConversationItem) => {
    rowHandlersRef.current.openUserProfile(item);
  }, []);
  const handleRowDecline = React.useCallback((item: ConversationItem) => {
    void rowHandlersRef.current.handleDecline(item);
  }, []);
  const handleRowAccept = React.useCallback((item: ConversationItem) => {
    void rowHandlersRef.current.handleRequestAction(item);
  }, []);

  const renderConversation = React.useCallback(
    (item: ConversationItem) => (
      <ChatRowItem
        item={item}
        activeFilter={activeFilter}
        updating={updatingId === item.otherId}
        selectionMode={selectionMode}
        isSelected={selectionMode && selectedOtherIdSet.has(item.otherId)}
        onPress={handleRowPress}
        onPressIn={handleRowPressIn}
        onLongPress={handleRowLongPress}
        onAvatarPress={handleRowAvatarPress}
        onDecline={handleRowDecline}
        onAccept={handleRowAccept}
      />
    ),
    [
      activeFilter,
      updatingId,
      selectionMode,
      selectedOtherIdSet,
      handleRowPress,
      handleRowPressIn,
      handleRowLongPress,
      handleRowAvatarPress,
      handleRowDecline,
      handleRowAccept,
    ],
  );

  const renderConversationItem = React.useCallback(
    ({ item }: { item: ConversationItem }) => renderConversation(item),
    [renderConversation],
  );

  /** Remount rows only when list identity / unread / preview change — not every presence tick */
  const listContentContainerStyle = React.useMemo(
    () => ({ paddingBottom: tabBarClearance }),
    [tabBarClearance],
  );

  const listExtraData = React.useMemo(
    () =>
      `${activeFilter}:${selectionMode ? 1 : 0}:${selectedOtherIds.length}:${selectedOtherIds.join(",")}:${source.length}:${chatPreviewTick}:${archiveUnread}:${source.reduce(
        (s, r) => s + (r.unread || 0),
        0,
      )}:${source[0]?.otherId || ""}:${source[0]?.lastMessageAt || 0}:${source[0]?.isOnline ? 1 : 0}`,
    [activeFilter, selectionMode, selectedOtherIds, source, chatPreviewTick, archiveUnread],
  );

  const keyExtractConversation = React.useCallback(
    (item: ConversationItem) => item.otherId,
    [],
  );

  const empty = emptyCopy();

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <View style={[styles.responsiveShell, isTablet && styles.responsiveShellWide]}>
        <View style={[styles.header, { flexDirection: "row", alignItems: "center", justifyContent: "space-between" }]}>
          {selectionMode ? (
            <>
              <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
                <TouchableOpacity
                  onPress={exitSelectionMode}
                  style={styles.headerActionBtn}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityLabel="Cancel selection"
                >
                  <Ionicons name="close" size={24} color={tc("#111", "fg")} />
                </TouchableOpacity>
                <Text style={[styles.headerTitle, { marginLeft: 4 }]} numberOfLines={1}>
                  {selectedOtherIds.length > 0
                    ? `${selectedOtherIds.length} selected`
                    : "Select"}
                </Text>
              </View>
              <View style={styles.headerActionsRow}>
                <TouchableOpacity
                  onPress={toggleSelectAllVisible}
                  style={styles.headerActionBtn}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  disabled={!visibleOtherIds.length}
                  accessibilityRole="button"
                  accessibilityLabel={
                    allVisibleSelected ? "Deselect all" : "Select all"
                  }
                >
                  <Ionicons
                    name={
                      allVisibleSelected
                        ? "checkmark-done"
                        : "checkmark-done-outline"
                    }
                    size={22}
                    color={visibleOtherIds.length ? tc("#111", "fg") : C.muted}
                  />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={deleteSelectedChats}
                  style={styles.headerActionBtn}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  disabled={!selectedOtherIds.length}
                  accessibilityRole="button"
                  accessibilityLabel="Delete selected chats"
                >
                  <Ionicons
                    name="trash-outline"
                    size={22}
                    color={selectedOtherIds.length ? "#DC2626" : C.muted}
                  />
                </TouchableOpacity>
              </View>
            </>
          ) : (
            <Text style={styles.headerTitle}>Chats</Text>
          )}
        </View>
      <View style={styles.container}>
        {/* ── Search (opens search page) ── */}
        <View style={styles.searchOuter}>
          <View
            ref={searchBarRef}
            collapsable={false}
            style={styles.searchMeasureWrap}
            onLayout={() => measureSearchBar()}
          >
            <TouchableOpacity
              style={[
                styles.searchContainer,
                searchBarHidden && styles.searchContainerHidden,
              ]}
              activeOpacity={0.85}
              onPress={() => {
                setSearchQuery("");
                setSearchInstantClose(false);
                if (searchBarRect) {
                  setSearchMode(true);
                  measureSearchBar();
                } else {
                  measureSearchBar(() => setSearchMode(true));
                }
              }}
            >
              <Ionicons
                name="search"
                size={18}
                color={tc("#65676B", "fg")}
                style={styles.searchIcon}
              />
              <Text style={styles.searchPlaceholder}>Search</Text>
            </TouchableOpacity>
          </View>
        </View>

        <SearchModeOverlay
          visible={searchMode}
          instantClose={searchInstantClose}
          query={searchQuery}
          onChangeQuery={setSearchQuery}
          onClose={closeSearchMode}
          placeholder="Search"
          recent={recentSearches}
          backgroundColor={C.bg}
          fromY={searchBarRect?.y}
          fromRect={searchBarRect}
          onOpened={() => setSearchBarHidden(true)}
          onRevealBar={() => setSearchBarHidden(false)}
          onInterceptBack={() => {
            if (chatSearchPremiumGateUser) {
              setChatSearchPremiumGateUser(null);
              return true;
            }
            return false;
          }}
          overlaySlot={
            <DiscoverPremiumModal
              inTree
              visible={!!chatSearchPremiumGateUser}
              targetUser={chatSearchPremiumGateUser}
              onClose={() => setChatSearchPremiumGateUser(null)}
              onUnlocked={unlockChatDiscoverPremium}
            />
          }
          onClosed={() => {
            setSearchInstantClose(false);
            setChatSearchPremiumGateUser(null);
            setSearchBarHidden(false);
            setSearchQuery("");
          }}
          onClearAll={() => {
            if (!recentSearchKey) return;
            void clearRecentSearches(recentSearchKey).then(setRecentSearches);
          }}
          onSelectRecent={(person) => {
            const match =
              conversations.find((c) => c.otherId === person.id) ||
              friendRows.find((c) => c.otherId === person.id) ||
              onlineRows.find((c) => c.otherId === person.id) ||
              archiveRows.find((c) => c.otherId === person.id) ||
              requestRows.find((c) => c.otherId === person.id);
            if (match) {
              if (
                !chatPremiumUnlocked &&
                !match.areFriends &&
                match.discoverPremiumLocked
              ) {
                openPremiumFromRow(match);
                return;
              }
              closeSearchImmediate();
              goToChat(
                match.otherId,
                match.name,
                match.photo,
                match.gender,
                !!match.isOnline,
                !!match.privacyHidden || !!match.theyBlocked,
                {
                  areFriends: match.areFriends,
                  iLiked: match.iLiked,
                  theyLiked: match.theyLiked,
                  relationshipStatus: match.relationshipStatus,
                },
              );
              return;
            }
            setSearchQuery(person.query || person.name);
          }}
        >
          {filtered.length === 0 ? (
            <View style={styles.emptyWrap}>
              <MoodMascot mood="search" size={116} />
              <Text style={styles.emptyTitle}>No results</Text>
            </View>
          ) : (
            <FlatList
              data={filtered}
              keyExtractor={(item) => item.otherId}
              renderItem={({ item }) => renderConversation(item)}
              keyboardShouldPersistTaps="handled"
            />
          )}
        </SearchModeOverlay>

        {/* ── Filter tabs (same size as Notifications) ── */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filtersRow}
          style={styles.filtersScroll}
        >
          {(
            [
              "All",
              "Unread",
              "Friend",
              "Request",
              "Groups",
              "Online",
              "Archive",
            ] as const
          ).map((f) => {
            const active = activeFilter === f;
            const count =
              f === "Friend"
                ? friendCount
                : f === "Request"
                  ? requestCount
                  : f === "Groups"
                    ? groups.length
                    : f === "Online"
                      ? onlineRows.length
                      : f === "Unread"
                        ? unreadCount
                        : f === "Archive"
                          ? archiveCount
                          : 0;
            const showCount =
              f === "Archive"
                ? archiveUnread > 0
                : f === "Unread"
                  ? unreadCount > 0
                  : f === "Friend" || f === "Request" || f === "Groups" || f === "Online"
                    ? count > 0
                    : false;
            return (
              <TouchableOpacity
                key={f}
                style={[styles.filterPill, active && styles.filterPillActive]}
                hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                onPress={() => {
                  setActiveFilter(f);
                  if (f === "Online") {
                    lastNearbyAtRef.current = 0;
                    void loadConversations(true, { includeNearby: true });
                  }
                }}
                activeOpacity={1}
              >
                <Text
                  style={[styles.filterText, active && styles.filterTextActive]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.25}
                >
                  {showCount ? `${f} ${count > 99 ? "99+" : count}` : f}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* ── Content ── */}
        {activeFilter === "Groups" ? (
          groups.length === 0 ? (
            <View style={styles.centered}>
              <Ionicons name="people-outline" size={48} color={tc("#999", "fg")} />
              <Text style={styles.emptyTitle}>No groups yet</Text>
              <Text style={styles.emptyText}>
                Create an end-to-end encrypted group chat with your friends.
              </Text>
              <TouchableOpacity
                style={[styles.filterPill, styles.filterPillActive, { marginTop: 10 }]}
                onPress={() => setGroupModalOpen(true)}
              >
                <Text style={styles.filterTextActive}>New Group</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList
              data={groups}
              keyExtractor={(g) => g._id}
              contentContainerStyle={{ paddingBottom: tabBarClearance }}
              renderItem={({ item: g }) => (
                <TouchableOpacity
                  style={styles.chatItem}
                  activeOpacity={0.75}
                  onPress={() => router.push(`/groups/${g._id}` as any)}
                >
                  <WhatsAppAvatar name={g.name} photo={g.avatar} size={52} />
                  <View style={{ flex: 1, marginLeft: 12 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flex: 1 }}>
                        <Text style={{ fontSize: 16, fontWeight: "700", color: tc("#111", "fg") }} numberOfLines={1}>
                          {g.name}
                        </Text>
                      </View>
                      {g.lastMessageAt ? (
                        <Text style={{ fontSize: 12, color: tc("#777", "fg") }}>
                          {formatChatListTime(new Date(g.lastMessageAt).getTime())}
                        </Text>
                      ) : null}
                    </View>
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 2 }}>
                      <Text style={{ fontSize: 14, color: tc("#666", "fg"), flex: 1 }} numberOfLines={1}>
                        {g.lastMessage?.text || `${g.members.length} members`}
                      </Text>
                      {!!g.unreadCount && g.unreadCount > 0 ? (
                        <View style={{ backgroundColor: btnBg(), borderRadius: 999, minWidth: 20, height: 20, paddingHorizontal: 6, alignItems: "center", justifyContent: "center", marginLeft: 8 }}>
                          <Text style={{ color: btnFg(), fontSize: 11, fontWeight: "700" }}>{g.unreadCount}</Text>
                        </View>
                      ) : null}
                    </View>
                  </View>
                </TouchableOpacity>
              )}
            />
          )
        ) : loading &&
        conversations.length === 0 &&
        friendRows.length === 0 &&
        requestRows.length === 0 ? (
          <ListRowSkeleton count={7} />
        ) : source.length === 0 ? (
          <View style={styles.centered}>
            <MoodMascot
              mood={
                activeFilter === "Online"
                  ? "online"
                  : activeFilter === "Unread"
                    ? "caught_up"
                    : activeFilter === "Friend"
                      ? "friends"
                      : activeFilter === "Request"
                        ? "requests"
                        : activeFilter === "Archive"
                          ? "archive"
                          : "chat"
              }
              size={132}
            />
            <Text style={styles.emptyTitle}>{empty.title}</Text>
            {!!empty.text && <Text style={styles.emptyText}>{empty.text}</Text>}
          </View>
        ) : (
          <FlatList
            data={source}
            keyExtractor={keyExtractConversation}
            extraData={listExtraData}
            renderItem={renderConversationItem}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={listContentContainerStyle}
            {...adaptiveListProps("chatList")}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onPullRefresh}
                tintColor={C.purple}
                colors={[C.purple]}
              />
            }
          />
        )}
      </View>
      </View>

      <UserProfileModal
        visible={profileModalVisible}
        user={profileUser}
        onClose={() => {
          setProfileModalVisible(false);
          setProfileUser(null);
        }}
        onLike={handleProfileLikeToggle}
        onUnlike={handleProfileLikeToggle}
        onMessage={handleProfileMessage}
        likingInProgress={profileLiking}
        onDiscoverPremiumUnlocked={unlockChatDiscoverPremium}
        onBlocked={() => {
          setProfileModalVisible(false);
          setProfileUser(null);
        }}
      />

      <DiscoverPremiumModal
        visible={!!chatPremiumGateUser}
        targetUser={chatPremiumGateUser}
        onClose={() => setChatPremiumGateUser(null)}
        onUnlocked={unlockChatDiscoverPremium}
      />

      <CreateGroupModal
        visible={groupModalOpen}
        friends={friendRows.map((r) => ({ otherId: r.otherId, name: r.name, photo: r.photo }))}
        onClose={() => setGroupModalOpen(false)}
        onCreated={(grp) => {
          setGroups((prev) => [grp, ...prev.filter((x) => x._id !== grp._id)]);
          router.push(`/groups/${grp._id}` as any);
        }}
      />
    </SafeAreaView>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  responsiveShell: { flex: 1, width: "100%" },
  responsiveShellWide: { maxWidth: 760, alignSelf: "center" },
  container: { flex: 1, backgroundColor: C.bg },
  headerActionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  headerActionBtn: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 20,
  },
  selectCheckWrap: {
    justifyContent: "center",
    alignItems: "center",
    marginRight: 10,
  },
  selectCheckCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  chatItemSelected: {
    backgroundColor: tc("#EFE8F8", "bg"),
  },
  header: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 8,
    backgroundColor: C.bg,
  },
  headerTitle: {
    fontSize: 30,
    fontWeight: "700",
    color: C.black,
    letterSpacing: -0.4,
  },
  searchOuter: {
    marginHorizontal: 16,
    marginTop: 4,
    marginBottom: 10,
  },
  searchMeasureWrap: {
    width: "100%",
  },
  searchContainer: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#E4E6EB",
    paddingHorizontal: 14,
    height: 40,
    borderRadius: 20,
  },
  searchContainerHidden: {
    opacity: 0,
  },
  searchIcon: { marginRight: 10 },
  searchInput: {
    flex: 1,
    fontSize: 16.5,
    color: "#050505",
    paddingVertical: 0,
  },
  searchPlaceholder: {
    flex: 1,
    fontSize: 16.5,
    color: "#65676B",
  },
  filtersScroll: {
    flexGrow: 0,
    flexShrink: 0,
    marginBottom: 6,
  },
  filtersRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 2,
    gap: 8,
  },
  filterPill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 38,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 19,
    backgroundColor: C.pill,
    flexShrink: 0,
  },
  filterPillActive: {
    backgroundColor: btnBg(),
  },
  filterText: {
    fontSize: 14,
    fontWeight: "600",
    color: C.muted,
    includeFontPadding: false,
  },
  filterTextActive: {
    color: btnFg(),
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingBottom: 60,
  },
  emptyWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 48,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: "600",
    color: C.secondary,
    marginTop: 8,
  },
  emptyText: {
    fontSize: 14.5,
    color: C.muted,
    textAlign: "center",
    paddingHorizontal: 40,
    lineHeight: 20,
  },
  chatItem: {
    flexDirection: "row",
    paddingHorizontal: 14,
    paddingVertical: 8,
    alignItems: "center",
    backgroundColor: "transparent",
  },
  avatarWrap: { position: "relative" },
  avatar: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: C.purpleSoft,
  },
  onlineStatusDot: {
    position: "absolute",
    bottom: 1,
    right: 1,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: "#4CAF50",
    borderWidth: 2,
    borderColor: "#fff",
  },
  chatInfo: {
    flex: 1,
    marginLeft: 12,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.border,
    minHeight: 52,
    justifyContent: "center",
    gap: 2,
  },
  chatRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    flex: 1,
    marginRight: 8,
  },
  chatName: {
    fontSize: 17.5,
    fontWeight: "600",
    color: C.black,
    flexShrink: 1,
  },
  chatNameUnread: {
    fontWeight: "700",
  },
  requestTag: {
    backgroundColor: C.purpleSoft,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  requestTagText: {
    fontSize: 9.5,
    fontWeight: "600",
    color: C.purple,
  },
  friendTag: {
    backgroundColor: C.purpleSoft,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  friendTagText: {
    fontSize: 9.5,
    fontWeight: "600",
    color: C.purple,
  },
  trailingMeta: {
    minWidth: 22,
    alignItems: "flex-end",
    justifyContent: "center",
    marginLeft: 8,
  },
  likeBtn: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  requestActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  requestActionsCenter: {
    marginLeft: 8,
    justifyContent: "center",
    alignItems: "center",
    alignSelf: "stretch",
  },
  declineButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: C.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  likeBackButton: {
    height: 32,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: "#9EC5F8",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  likeBackText: {
    color: "#16162A",
    fontSize: 12.5,
    fontWeight: "600",
    letterSpacing: -0.1,
  },
  unlikeButton: {
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 16,
    backgroundColor: "#FFF0F3",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  unlikeText: {
    color: "#FF4B6E",
    fontSize: 12,
    fontWeight: "600",
  },
  chatTime: {
    fontSize: 13,
    color: C.muted,
    fontWeight: "400",
  },
  chatTimeUnread: {
    color: C.purple,
    fontWeight: "600",
  },
  lastMessage: {
    fontSize: 15,
    color: C.muted,
    flex: 1,
    marginRight: 10,
  },
  lastMessageUnread: {
    color: C.black,
    fontWeight: "500",
  },
  badge: {
    backgroundColor: C.purple,
    borderRadius: 11,
    minWidth: 22,
    height: 22,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 6,
    marginLeft: 8,
  },
  badgeText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "700",
  },
}),
);
