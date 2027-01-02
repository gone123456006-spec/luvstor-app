import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect, useRouter } from "expo-router";
import React from "react";
import {
    ActivityIndicator,
    Animated,
    FlatList,
    Keyboard,
    Linking,
    Modal,
    PanResponder,
    Platform,
    Pressable,
    RefreshControl,
    StatusBar,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    TouchableWithoutFeedback,
    useWindowDimensions,
    View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppAlert } from "../../components/AppAlert";
import { ListRowSkeleton } from "../../components/ScreenSkeleton";
import MoodMascot from "../../components/MoodMascot";
import SearchModeOverlay, {
  type SearchBarRect,
} from "../../components/SearchModeOverlay";
import DiscoverPremiumModal from "../../components/DiscoverPremiumModal";
import DiscoverInstaCard from "../../components/DiscoverInstaCard";
import { adaptiveListProps } from "../../utils/deviceUi";
import DiscoverInstaPromoCard, {
    INSTA_FEED_PROMOS,
    type InstaFeedPromo,
} from "../../components/DiscoverInstaPromoCard";
import { useAccessibility } from "../../contexts/AccessibilityContext";
import { SmoothBottomSheet } from "../../components/SmoothPopup";
import UserProfileModal from "../../components/UserProfileModal";
import WhatsAppAvatar, {
    getDisplayName,
} from "../../components/WhatsAppAvatar";
import { useAuth } from "../../contexts/AuthContext";
import { useSocket } from "../../contexts/SocketContext";
import { useResponsive } from "../../hooks/useResponsive";
import { useNearbyFeed } from "../../hooks/useNearbyFeed";
import { useStableBottomInset } from "../../hooks/useStableBottomInset";
import { durableMediaPathFromUrl, mediaIdentity } from "../../utils/media";
import {
    getAuthToken,
    getCurrentAuthUser,
    getLocalProfile,
} from "../../utils/auth";
import { fetchForYouPage, loadForYouFeed } from "../../utils/forYou";
import {
    FriendshipStatus,
    getFriendshipStatus,
    sendLike,
    unlikeUser,
} from "../../utils/friends";
import {
    isDailyLikeLimitReachedLocally,
    refreshLikeQuota,
} from "../../utils/likeQuotaCache";
import {
    createTabBarScrollTracker,
    setTabBarCollapsed,
} from "../../utils/tabBarScroll";
import {
    fetchSavedDiscoveryPrefs,
    fetchUserProfile,
    getCachedUserProfile,
    NearbyUser,
    searchUserByPublicId,
    sortNearbyByLane,
    uploadMyLocation,
} from "../../utils/nearby";
import { NEARBY_REFRESH_HINT } from "../../utils/nearbyFeedCache";
import {
    requestLocationAccess,
    useLocationAccess,
} from "../../utils/locationSetup";
import {
    loadMore as loadMoreNearbyFeed,
    NEARBY_AUTO_REFRESH_MS,
    patchUsers as patchNearbyUsers,
    refresh as refreshNearbyFeed,
    refreshAuto as refreshNearbyAuto,
    refreshIfStale as refreshNearbyIfStale,
    removeUser as removeNearbyUser,
    unlockDiscoverPremiumLocally,
} from "../../utils/nearbyStore";
import { scopedKey } from "../../utils/accountStorage";
import {
    addRecentSearch,
    clearRecentSearches,
    getRecentSearches,
    RECENT_SEARCH_HOME,
    type RecentSearchPerson,
} from "../../utils/recentSearches";
import { getCachedProfile, preloadProfile } from "../../utils/profileCache";
import { useAppFeatures } from "../../utils/featureFlags";
import { getSheetBottomPadding } from "../../utils/navigation";
import { apiRequest } from "../../utils/api";
import { btnBg, btnFg, statusBarStyle, tc, themedPalette, themedStyles } from "../../utils/theme";

/** Discover theme — deep purple + black */
const D = themedPalette({
  purple: "#370372",
  purpleSoft: "#EFE8F8",
  purpleTrack: "#E8E0F2",
  black: "#1C1B1F",
  bg: "#F5F5F7",
  surface: "#FFFFFF",
  muted: "#79747E",
  border: "#E7E0EC",
  danger: "#ED4956",
});

const GENDER_OPTIONS = ["All", "Man", "Woman", "Other"];
const DISTANCE_OPTIONS = [
  { label: "All", value: 500 },
  { label: "500m", value: 0.5 },
  { label: "1 km", value: 1 },
  { label: "5 km", value: 5 },
  { label: "50 km", value: 50 },
];
const LOGIN_WITHIN_OPTIONS = [
  { label: "All", minutes: 0 },
  { label: "15 min", minutes: 15 },
  { label: "1 hr", minutes: 60 },
  { label: "1 day", minutes: 1440 },
  { label: "3 days", minutes: 4320 },
];

type DiscoveryPrefs = {
  gender: string;
  radiusKm: number;
  activeWithinMinutes: number;
};

const DEFAULT_PREFS: DiscoveryPrefs = {
  gender: "All",
  radiusKm: 500, // Distance: All
  activeWithinMinutes: 0, // Login within: All
};

const LOCAL_PREFS_KEY = "luvstor.discoveryPrefs.";

async function readLocalDiscoveryPrefs(
  email: string,
): Promise<DiscoveryPrefs | null> {
  try {
    const raw = await AsyncStorage.getItem(LOCAL_PREFS_KEY + email.toLowerCase());
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (!GENDER_OPTIONS.includes(p?.gender)) return null;
    const radiusKm = Number(p.radiusKm);
    if (!Number.isFinite(radiusKm) || radiusKm <= 0) return null;
    return {
      gender: p.gender,
      radiusKm,
      activeWithinMinutes: Number(p.activeWithinMinutes) || 0,
    };
  } catch {
    return null;
  }
}

async function writeLocalDiscoveryPrefs(email: string, prefs: DiscoveryPrefs) {
  try {
    await AsyncStorage.setItem(
      LOCAL_PREFS_KEY + email.toLowerCase(),
      JSON.stringify(prefs),
    );
  } catch {
    /* best effort */
  }
}

/** Build relationship map from nearby API data (no extra requests per user). */
function relationshipsFromUsers(users: NearbyUser[]) {
  return Object.fromEntries(
    users.map((user) => [
      user.id,
      {
        status:
          (user.friendshipStatus as FriendshipStatus["status"]) || "stranger",
        areFriends: !!user.areFriends,
        canSendMedia: false,
        canCall: false,
        iLiked: !!user.iLiked,
        theyLiked: !!user.theyLiked,
      },
    ]),
  ) as Record<string, FriendshipStatus>;
}

function applyRelationships(
  setRelationshipById: React.Dispatch<
    React.SetStateAction<Record<string, FriendshipStatus>>
  >,
  users: NearbyUser[],
) {
  const next = relationshipsFromUsers(users);
  setRelationshipById((prev) => {
    let changed = false;
    const out = { ...prev };
    for (const id of Object.keys(next)) {
      const rel = next[id];
      const cur = prev[id];
      if (
        cur &&
        cur.status === rel.status &&
        cur.iLiked === rel.iLiked &&
        cur.theyLiked === rel.theyLiked &&
        cur.areFriends === rel.areFriends
      ) {
        continue;
      }
      out[id] = rel;
      changed = true;
    }
    return changed ? out : prev;
  });
}

/** Append only — never remove, refresh, or reorder existing rows. */
function appendNewUsers(
  prev: NearbyUser[],
  incoming: NearbyUser[],
): NearbyUser[] {
  if (!incoming.length) return prev;
  const seen = new Set(prev.map((u) => u.id));
  const newOnes = incoming.filter((u) => !seen.has(u.id));
  return newOnes.length ? [...prev, ...newOnes] : prev;
}

const STAGGER_SLOW_MS = 380;
const STAGGER_STEP_MS = 48;

/** Horizontal Nearby row — slides up from bottom when staggered. */
function NearbyListRowBase({
  item,
  index,
  stagger,
  liked,
  areFriends,
  theyLiked,
  liking,
  feedTab,
  onOpenChat,
  onOpenProfile,
  onToggleLike,
}: {
  item: NearbyUser;
  index: number;
  stagger: boolean;
  liked: boolean;
  areFriends: boolean;
  theyLiked: boolean;
  liking: boolean;
  feedTab: "nearby" | "for_you";
  onOpenChat: () => void;
  onOpenProfile: () => void;
  onToggleLike: () => void;
}) {
  const { isCompact, isTablet, rf } = useResponsive();
  const avatarSize = isCompact ? 56 : isTablet ? 64 : 60;
  const anim = React.useRef(new Animated.Value(stagger ? 0 : 1)).current;

  React.useEffect(() => {
    if (!stagger) {
      anim.setValue(1);
      return;
    }
    anim.setValue(0);
    const delay = Math.min(index, 18) * STAGGER_STEP_MS;
    const t = setTimeout(() => {
      Animated.timing(anim, {
        toValue: 1,
        duration: 260,
        useNativeDriver: true,
      }).start();
    }, delay);
    return () => clearTimeout(t);
  }, [stagger, index, item.id, anim]);

  return (
    <Animated.View
      style={{
        opacity: anim,
        transform: [
          {
            translateY: anim.interpolate({
              inputRange: [0, 1],
              outputRange: [28, 0],
            }),
          },
        ],
      }}
    >
      <TouchableOpacity
        style={styles.listItem}
        activeOpacity={0.7}
        onPress={onOpenChat}
      >
        <TouchableOpacity
          style={styles.imageContainer}
          activeOpacity={0.8}
          onPress={onOpenProfile}
        >
          <WhatsAppAvatar
            photo={item.photo}
            name={item.name}
            publicId={item.publicId}
            gender={item.gender}
            size={avatarSize}
            online={!!item.isOnline}
            badge={item.subscriptionBadge}
            badgeExpiresAt={item.subscriptionExpiresAt}
            photoVerified={!!(item as any).photoVerified}
          />
        </TouchableOpacity>

        <View style={styles.textContainer}>
          <View style={styles.nameRow}>
            <Text
              maxFontSizeMultiplier={1.25}
              style={[styles.nameText, { fontSize: rf(16.5) }]}
              numberOfLines={1}
            >
              {getDisplayName(item.name, item.publicId)}
              {item.age ? `, ${item.age}` : ""}
            </Text>
            {(item as any).photoVerified ? (
              <Ionicons
                name="shield-checkmark"
                size={16}
                color="#22C55E"
                style={{ marginLeft: 4 }}
              />
            ) : null}
          </View>
          <Text
            maxFontSizeMultiplier={1.25}
            style={[styles.subtitleText, { fontSize: rf(14) }]}
            numberOfLines={1}
          >
            {feedTab === "nearby" && areFriends
              ? "Friends"
              : feedTab === "nearby" && liked
                ? "Waiting for them"
                : feedTab === "nearby" && theyLiked
                  ? "Liked you"
                  : item.isOnline
                    ? "Active now"
                    : feedTab === "for_you"
                      ? "Suggested for you"
                      : "Nearby"}
            {feedTab !== "nearby" || (!liked && !areFriends && !theyLiked)
              ? `${(item as any).photoVerified ? " · Photo verified" : ""}${
                  item.relationshipGoal ? ` · ${item.relationshipGoal}` : ""
                }`
              : ""}
          </Text>
        </View>

        <TouchableOpacity
          style={[
            styles.matchBtn,
            areFriends
              ? styles.matchBtnFriends
              : liked && styles.matchBtnLiked,
          ]}
          onPress={areFriends ? onOpenChat : onToggleLike}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          activeOpacity={0.7}
          disabled={liking}
        >
          {liking ? (
            <ActivityIndicator
              size="small"
              color={liked ? D.black : "#000000"}
            />
          ) : (
            <Text
              style={[
                styles.matchBtnText,
                (liked || areFriends) && styles.matchBtnTextLiked,
              ]}
              numberOfLines={1}
            >
              {areFriends ? "Say hi" : liked ? "Liked" : "Like"}
            </Text>
          )}
        </TouchableOpacity>
      </TouchableOpacity>
    </Animated.View>
  );
}

/**
 * Memoized so presence/like ticks only repaint the row whose data changed
 * instead of every visible cell.
 */
const NearbyListRow = React.memo(NearbyListRowBase);

const ItemSeparator = () => <View style={styles.separator} />;

export default function DiscoverScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { showAlert } = useAppAlert();
  const { sessionVersion, user } = useAuth();
  const stableBottom = useStableBottomInset();
  const { width: winW, height: winH } = useWindowDimensions();
  const isWideDiscover = winW >= 768;
  const { instaFeedUnlocked } = useAppFeatures();
  const { prefs: a11yPrefs, isDark: appIsDark } = useAccessibility();
  const instaFeedMode = instaFeedUnlocked && !!a11yPrefs.instaFeedMode;
  const [dismissedPromoIds, setDismissedPromoIds] = React.useState<string[]>([]);
  const isInstaWide = winW >= 640;
  const isInstaLandscape = winW > winH;
  const tabScrollTrackerRef = React.useRef(createTabBarScrollTracker());
  const instaCardWidth = isInstaWide ? Math.min(520, winW - 32) : winW;
  const instaPhotoHeight = isInstaLandscape
    ? Math.round(Math.min(instaCardWidth * 0.85, Math.max(280, winH * 0.58)))
    : Math.round(Math.min(instaCardWidth * 1.24, Math.max(360, winH * 0.62)));
  const footerFadeHeight =
    Math.max(stableBottom, 12) + (winH < 480 ? 68 : winW >= 600 ? 104 : 92);
  const {
    profileTick,
    lastProfileUpdate,
    notifUnreadCount,
    subscribePresence,
    friendTick,
    lastFriendUpdate,
  } = useSocket();

  const [profilePhoto, setProfilePhoto] = React.useState<string | null>(() => {
    const cached = getCachedProfile()?.profile?.photo;
    const t = cached ? String(cached).trim() : "";
    if (!t || t.startsWith("file://") || t.startsWith("content://")) return null;
    return t;
  });
  const nearbyFeed = useNearbyFeed(user?.email);
  const nearbyUsers = nearbyFeed.users;
  const freshEmpty = nearbyFeed.freshEmpty;
  const [forYouUsers, setForYouUsers] = React.useState<NearbyUser[]>([]);
  const [feedTab, setFeedTab] = React.useState<"nearby" | "for_you">("nearby");
  const [forYouPage, setForYouPage] = React.useState(1);
  const [forYouHasMore, setForYouHasMore] = React.useState(true);
  const [loading, setLoading] = React.useState(false);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);
  const [staggerReveal, setStaggerReveal] = React.useState(false);
  const [locationError, setLocationError] = React.useState<string | null>(null);
  const [relationshipById, setRelationshipById] = React.useState<
    Record<string, FriendshipStatus>
  >({});
  const [likingId, setLikingId] = React.useState<string | null>(null);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [debouncedSearch, setDebouncedSearch] = React.useState("");
  const [searchMode, setSearchMode] = React.useState(false);
  const [searchInstantClose, setSearchInstantClose] = React.useState(false);
  /** Own bar stays hidden until the overlay pill has flown back into it */
  const [searchBarHidden, setSearchBarHidden] = React.useState(false);
  const [searchBarRect, setSearchBarRect] =
    React.useState<SearchBarRect | null>(null);
  const searchBarRef = React.useRef<any>(null);
  const [recentSearches, setRecentSearches] = React.useState<
    RecentSearchPerson[]
  >([]);
  const [prefs, setPrefs] = React.useState<DiscoveryPrefs>(DEFAULT_PREFS);
  const [prefsVisible, setPrefsVisible] = React.useState(false);
  // The first feed request waits for the saved filters so a restart doesn't
  // briefly show the unfiltered feed and then reload.
  const [prefsHydrated, setPrefsHydrated] = React.useState(false);
  const [searchedUser, setSearchedUser] = React.useState<NearbyUser | null>(
    null,
  );
  const [searchByIdLoading, setSearchByIdLoading] = React.useState(false);
  const [searchByIdError, setSearchByIdError] = React.useState<string | null>(
    null,
  );
  const [selectedUser, setSelectedUser] = React.useState<NearbyUser | null>(
    null,
  );
  const [profileModalVisible, setProfileModalVisible] = React.useState(false);
  const [premiumGateUser, setPremiumGateUser] = React.useState<NearbyUser | null>(
    null,
  );
  const [searchPremiumGateUser, setSearchPremiumGateUser] =
    React.useState<NearbyUser | null>(null);
  const [premiumUnlockedInSession, setPremiumUnlockedInSession] =
    React.useState(false);
  const searchInputRef = React.useRef<any>(null);

  /** Reliable on all Android OEMs — Keyboard.dismiss alone sometimes no-ops */
  const dismissSearchKeyboard = React.useCallback(() => {
    Keyboard.dismiss();
    searchInputRef.current?.blur();
  }, []);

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

  const closeSearchMode = React.useCallback(() => {
    setSearchPremiumGateUser(null);
    setSearchInstantClose(false);
    setSearchMode(false);
    Keyboard.dismiss();
  }, []);

  const closeSearchImmediate = React.useCallback(() => {
    setSearchPremiumGateUser(null);
    setSearchInstantClose(true);
    setSearchMode(false);
    setSearchBarHidden(false);
    Keyboard.dismiss();
  }, []);

  const recentSearchKey = user?.email
    ? scopedKey(RECENT_SEARCH_HOME, user.email)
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

  const searchTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const fetchLockRef = React.useRef(false);
  const forYouUsersRef = React.useRef<NearbyUser[]>([]);
  const prefsKeyRef = React.useRef("");
  /** Next filter change came from the server copy, not a tap in the filter sheet. */
  const prefsFromServerRef = React.useRef(false);

  React.useEffect(() => {
    forYouUsersRef.current = forYouUsers;
  }, [forYouUsers]);

  React.useEffect(() => {
    if (nearbyUsers.length) applyRelationships(setRelationshipById, nearbyUsers);
  }, [nearbyUsers]);

  const prefsKey = `${prefs.gender}|${prefs.radiusKm}|${prefs.activeWithinMinutes}`;
  const lastAccountEmailRef = React.useRef("");

  // Restore filters. Only wipe For You when the account actually changes —
  // Nearby cache/account lives in nearbyStore.
  React.useEffect(() => {
    let cancelled = false;
    const email = String(user?.email || "");
    if (!email) {
      fetchLockRef.current = false;
      setPrefsHydrated(false);
      forYouUsersRef.current = [];
      setForYouUsers([]);
      setRelationshipById({});
      setLocationError(null);
      return () => {
        cancelled = true;
      };
    }
    const previousEmail = lastAccountEmailRef.current;
    const switched = previousEmail !== "" && previousEmail !== email;
    lastAccountEmailRef.current = email;
    setPrefsHydrated(false);
    if (switched) {
      fetchLockRef.current = false;
      forYouUsersRef.current = [];
      setForYouUsers([]);
      setRelationshipById({});
      setLocationError(null);
    }
    (async () => {
      // Filters saved on this phone start Nearby instantly; the server copy
      // (another device / reinstall) is applied when it arrives.
      const local = await readLocalDiscoveryPrefs(email);
      if (cancelled) return;
      if (local) {
        setPrefs(local);
        setPrefsHydrated(true);
      }
      try {
        const token = await getAuthToken();
        if (!token) return;
        const saved = await fetchSavedDiscoveryPrefs(token);
        if (cancelled || !saved) return;
        const gender =
          GENDER_OPTIONS.find(
            (g) => g.toLowerCase() === saved.gender.toLowerCase(),
          ) || DEFAULT_PREFS.gender;
        const next: DiscoveryPrefs = {
          gender,
          radiusKm: saved.radiusKm ?? DEFAULT_PREFS.radiusKm,
          activeWithinMinutes: saved.activeWithinMinutes,
        };
        setPrefs((p) => {
          if (
            p.gender === next.gender &&
            p.radiusKm === next.radiusKm &&
            p.activeWithinMinutes === next.activeWithinMinutes
          ) {
            return p;
          }
          prefsFromServerRef.current = true;
          return next;
        });
      } catch {
        /* defaults are a fine fallback */
      } finally {
        if (!cancelled) setPrefsHydrated(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionVersion, user?.email]);

  // Show me edited on the Profile screen must win over the filter this screen
  // still holds, otherwise the next Discover request would save the old one back.
  const prefsRef = React.useRef(prefs);
  prefsRef.current = prefs;

  React.useEffect(() => {
    if (!prefsHydrated || !user?.email) return;
    void writeLocalDiscoveryPrefs(user.email, prefs);
  }, [prefsHydrated, prefs, user?.email]);

  // New people appear without a pull while Discover stays open
  useFocusEffect(
    React.useCallback(() => {
      if (!prefsHydrated) return;
      const iv = setInterval(
        () => refreshNearbyAuto(prefsRef.current),
        NEARBY_AUTO_REFRESH_MS,
      );
      return () => {
        clearInterval(iv);
        tabScrollTrackerRef.current.reset();
        setTabBarCollapsed(false);
      };
    }, [prefsHydrated]),
  );

  React.useEffect(() => {
    tabScrollTrackerRef.current.reset();
    setTabBarCollapsed(false);
  }, [feedTab, instaFeedMode]);

  useFocusEffect(
    React.useCallback(() => {
      if (!prefsHydrated) return;
      refreshNearbyIfStale(prefsRef.current);
      let cancelled = false;
      (async () => {
        try {
          const token = await getAuthToken();
          if (!token || cancelled) return;
          void refreshLikeQuota(token);
          const saved = await fetchSavedDiscoveryPrefs(token);
          if (cancelled || !saved) return;
          const gender = GENDER_OPTIONS.find(
            (g) => g.toLowerCase() === saved.gender.toLowerCase(),
          );
          if (gender && gender !== prefsRef.current.gender) {
            prefsFromServerRef.current = true;
            setPrefs((p) => ({ ...p, gender }));
          }
        } catch {
          /* keep current filters */
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [prefsHydrated]),
  );

  // Debounced search for better performance
  React.useEffect(() => {
    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current);
    }
    searchTimeoutRef.current = setTimeout(() => {
      setDebouncedSearch(searchQuery);
    }, 150); // 150ms debounce for instant feel

    return () => {
      if (searchTimeoutRef.current) {
        clearTimeout(searchTimeoutRef.current);
      }
    };
  }, [searchQuery]);

  // Search by public ID when format matches ABCD1234
  React.useEffect(() => {
    let cancelled = false;

    const searchById = async () => {
      const query = debouncedSearch.trim().toUpperCase();

      // Check if query matches public ID format (ABCD1234)
      if (!/^[A-Z]{4}[0-9]{4}$/.test(query)) {
        setSearchedUser(null);
        setSearchByIdError(null);
        return;
      }

      setSearchByIdLoading(true);
      setSearchByIdError(null);
      setSearchedUser(null);

      try {
        const token = await getAuthToken();
        if (!token) return;

        const { user, error } = await searchUserByPublicId(token, query);

        if (cancelled) return;

        if (error) {
          setSearchByIdError(error);
        } else if (user) {
          setSearchedUser(user);
          void rememberPerson({
            id: user.id,
            name:
              getDisplayName(user.name, user.publicId) || user.name || query,
            photo: user.photo || "",
            query,
          });
          // Also fetch relationship status for the searched user
          try {
            const status = await getFriendshipStatus(token, user.id);
            setRelationshipById((prev) => ({ ...prev, [user.id]: status }));
          } catch {
            /* best effort */
          }
        }
      } catch (e: any) {
        if (!cancelled) {
          setSearchByIdError(e?.message || "Search failed");
        }
      } finally {
        if (!cancelled) setSearchByIdLoading(false);
      }
    };

    searchById();

    return () => {
      cancelled = true;
    };
  }, [debouncedSearch]);

  // ── Load own profile photo for top-nav DP ───────────────────────
  // Keep relative `/uploads/...` so MediaImage can fail over hosts after reinstall.
  const applyOwnPhoto = React.useCallback((raw?: string | null) => {
    const trimmed = raw ? String(raw).trim() : "";
    if (
      !trimmed ||
      trimmed.startsWith("file://") ||
      trimmed.startsWith("content://")
    ) {
      setProfilePhoto(null);
      return;
    }
    setProfilePhoto(trimmed);
  }, []);

  useFocusEffect(
    React.useCallback(() => {
      let cancelled = false;
      const load = async () => {
        try {
          // Instant: in-memory cache from Profile tab
          const cached = getCachedProfile();
          if (cached?.profile?.photo && !cancelled) {
            applyOwnPhoto(cached.profile.photo);
          }

          const authUser = await getCurrentAuthUser();
          if (!authUser?.email || cancelled) return;

          // Disk: local profile (may be relative /uploads/…)
          const local = await getLocalProfile(authUser.email);
          if (local?.photo && !cancelled) {
            applyOwnPhoto(local.photo);
          }

          // Soft network refresh so Discover stays in sync after DP upload
          const token = await getAuthToken();
          if (!token || cancelled) return;
          const snap = await preloadProfile({ force: !cached?.profile?.photo });
          if (cancelled) return;
          if (snap?.profile?.photo) {
            applyOwnPhoto(snap.profile.photo);
            return;
          }
          // Last resort: /me (handles cache miss / empty local)
          try {
            const me: any = await apiRequest("/api/users/me", token);
            if (!cancelled) applyOwnPhoto(me?.photo || null);
          } catch {
            if (!local?.photo && !cancelled) applyOwnPhoto(null);
          }
        } catch (e) {
          console.error("Failed to load profile photo", e);
        }
      };
      void load();
      return () => {
        cancelled = true;
      };
    }, [sessionVersion, applyOwnPhoto]),
  );

  // Live update when Profile tab changes the DP
  React.useEffect(() => {
    if (profileTick === 0 || !lastProfileUpdate) return;
    const myId = String(user?.id || getCachedProfile()?.profile?.userId || "");
    const updatedId = String(lastProfileUpdate.userId || "");
    if (myId && updatedId && myId !== updatedId) return;
    if (lastProfileUpdate.photo !== undefined) {
      applyOwnPhoto(lastProfileUpdate.photo || null);
    }
  }, [profileTick, lastProfileUpdate, applyOwnPhoto, user?.id]);

  // ── Force reload (Retry / pull-to-refresh) ──────────────────────
  const reloadForYou = React.useCallback(async (forceRefresh = false) => {
    const token = await getAuthToken();
    if (!token) return;
    const hadRows = forYouUsersRef.current.length > 0;
    // WhatsApp: keep list on screen — spinner only when empty
    if (!hadRows) setLoading(true);
    else if (forceRefresh) setRefreshing(true);
    setLocationError(null);
    try {
      // GPS in parallel; feed never waits on a Redis reconnect hang
      void uploadMyLocation(token, {
        preferCached: true,
        timeoutMs: 3500,
      });

      const { users, hasMore } = await loadForYouFeed(token, {
        page: 1,
        refreshFast: !!forceRefresh,
        forceRefresh: false,
      });
      // Instant in-place update (no blank / no stagger)
      setStaggerReveal(false);
      setForYouUsers(users);
      setForYouPage(1);
      setForYouHasMore(hasMore);
      applyRelationships(setRelationshipById, users);
    } catch (err: any) {
      if (
        err?.code === "LOCATION_REQUIRED" ||
        /location/i.test(err?.message || "")
      ) {
        // Retry once after a quick location push
        try {
          await uploadMyLocation(token, {
            preferCached: true,
            timeoutMs: 4500,
          });
          const { users, hasMore } = await loadForYouFeed(token, {
            page: 1,
            refreshFast: true,
          });
          setForYouUsers(users);
          setForYouPage(1);
          setForYouHasMore(hasMore);
          applyRelationships(setRelationshipById, users);
          setLocationError(null);
          return;
        } catch {
          setLocationError(err?.message || "Location needed for For You");
        }
      } else {
        setLocationError(err?.message || "Could not load For You suggestions.");
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const loadMoreForYou = React.useCallback(async () => {
    if (!forYouHasMore || loadingMore || fetchLockRef.current) return;
    const token = await getAuthToken();
    if (!token) return;
    fetchLockRef.current = true;
    setLoadingMore(true);
    try {
      const next = forYouPage + 1;
      const { users, hasMore } = await fetchForYouPage(token, { page: next });
      setForYouUsers((prev) => appendNewUsers(prev, users));
      setForYouPage(next);
      setForYouHasMore(hasMore);
      applyRelationships(setRelationshipById, users);
    } catch {
      /* ignore */
    } finally {
      setLoadingMore(false);
      fetchLockRef.current = false;
    }
  }, [forYouHasMore, loadingMore, forYouPage]);

  React.useEffect(() => {
    if (!prefsHydrated || !user?.email) return;
    const changed = prefsKeyRef.current !== "" && prefsKeyRef.current !== prefsKey;
    prefsKeyRef.current = prefsKey;
    const fromServer = prefsFromServerRef.current;
    prefsFromServerRef.current = false;
    void refreshNearbyFeed({
      prefs,
      reason: changed ? (fromServer ? "sync" : "prefs") : "start",
    });
  }, [prefsHydrated, prefsKey, prefs, user?.email]);

  // Instantly apply name / bio / photo changes (in-place only — no reorder)
  React.useEffect(() => {
    if (profileTick === 0 || !lastProfileUpdate?.userId) return;
    const u = lastProfileUpdate;
    const resolve = (photo?: string) => {
      if (!photo) return "";
      // Keep relative `/api/media/...` or `/uploads/...` — MediaImage resolves + failover
      const t = String(photo).trim();
      if (t.startsWith("file://") || t.startsWith("content://")) return "";
      return durableMediaPathFromUrl(t) || t;
    };
    const patch = (user: NearbyUser): NearbyUser => {
      if (user.id !== u.userId) return user;
      const hidden = !!u.privacyHidden;
      const nextPhoto = hidden
        ? ""
        : u.photo !== undefined
          ? u.photo
            ? resolve(u.photo)
            : ""
          : user.photo;
      const nextCover = hidden
        ? ""
        : u.coverPhoto !== undefined
          ? resolve(u.coverPhoto) || ""
          : user.coverPhoto;
      const nextPhotos = hidden
        ? []
        : Array.isArray(u.photos)
          ? u.photos.map(resolve).filter(Boolean)
          : user.photos;
      const same = (a?: string | null, b?: string | null) => {
        const ia = mediaIdentity(a);
        const ib = mediaIdentity(b);
        if (ia && ib) return ia === ib;
        return String(a || "") === String(b || "");
      };
      return {
        ...user,
        name: u.name != null && u.name !== "" ? u.name : user.name,
        bio: u.bio != null ? u.bio : user.bio,
        photo: same(user.photo, nextPhoto) ? user.photo : nextPhoto,
        coverPhoto: same(user.coverPhoto, nextCover)
          ? user.coverPhoto
          : nextCover,
        photos: nextPhotos,
        age: u.age != null ? u.age : user.age,
        gender: u.gender || user.gender,
        height: u.height !== undefined ? u.height : user.height,
        interests: Array.isArray(u.interests) ? u.interests : user.interests,
        relationshipGoal:
          u.relationshipGoal !== undefined
            ? u.relationshipGoal
            : user.relationshipGoal,
        publicId: u.publicId || user.publicId,
      };
    };
    patchNearbyUsers(patch, { persist: true });
    setSearchedUser((prev) => (prev ? patch(prev) : prev));
    setSelectedUser((prev) => (prev ? patch(prev) : prev));
  }, [profileTick, lastProfileUpdate]);

  // Instant online / offline reflection (Discover list + open profile)
  React.useEffect(() => subscribePresence((presence) => {
    if (!presence.userId) return;
    const uid = String(presence.userId);
    const online = !!presence.isOnline;
    const patch = (user: NearbyUser): NearbyUser =>
      user.id === uid ? { ...user, isOnline: online } : user;
    patchNearbyUsers((u) => {
      if (u.id !== uid || !!u.isOnline === online) return u;
      return patch(u);
    }, { persist: false });
    setSearchedUser((prev) =>
      prev && prev.id === uid && !!prev.isOnline !== online ? patch(prev) : prev,
    );
    // Only touch the open profile when online status actually changes —
    // otherwise every presence tick rebuilds the modal and blinks Options.
    setSelectedUser((prev) => {
      if (!prev || prev.id !== uid || !!prev.isOnline === online) return prev;
      return { ...prev, isOnline: online };
    });
  }), [subscribePresence]);

  // Realtime like / unlike / friends — update hearts without refresh
  React.useEffect(() => {
    if (friendTick === 0 || !lastFriendUpdate) return;

    const payload = lastFriendUpdate;
    const otherId = String(
      payload.silent || payload.action === "sync"
        ? payload.otherUserId || payload.fromUserId
        : payload.fromUserId,
    );
    if (!otherId) return;

    const patchRelationship = (
      prev: FriendshipStatus | undefined,
    ): FriendshipStatus => {
      const base: FriendshipStatus = prev || {
        status: "stranger",
        areFriends: false,
        canSendMedia: false,
        canCall: false,
        iLiked: false,
        theyLiked: false,
      };

      if (payload.action === "like") {
        return {
          ...base,
          status: "pending_like",
          theyLiked: true,
          iLiked: base.iLiked,
        };
      }
      if (payload.action === "friends" || payload.status === "friends") {
        return {
          ...base,
          status: "friends",
          areFriends: true,
          canSendMedia: true,
          canCall: true,
          iLiked: true,
          theyLiked: true,
        };
      }
      if (payload.action === "unlike" || payload.status === "stranger") {
        return {
          status: "stranger",
          areFriends: false,
          canSendMedia: false,
          canCall: false,
          iLiked: false,
          theyLiked: false,
        };
      }
      if (payload.action === "decline" || payload.status === "declined") {
        return {
          status: "declined",
          areFriends: false,
          canSendMedia: false,
          canCall: false,
          iLiked: false,
          theyLiked: false,
        };
      }
      if (payload.action === "sync") {
        if (payload.status === "pending_like") {
          return { ...base, status: "pending_like", iLiked: true };
        }
        if (payload.status === "declined") {
          return {
            status: "declined",
            areFriends: false,
            canSendMedia: false,
            canCall: false,
            iLiked: false,
            theyLiked: false,
          };
        }
        if (payload.status === "friends") {
          return {
            ...base,
            status: "friends",
            areFriends: true,
            canSendMedia: true,
            canCall: true,
            iLiked: true,
            theyLiked: true,
          };
        }
      }
      return base;
    };

    setRelationshipById((prev) => ({
      ...prev,
      [otherId]: patchRelationship(prev[otherId]),
    }));

    const applyUser = (user: NearbyUser): NearbyUser => {
      if (user.id !== otherId) return user;
      const rel = patchRelationship({
        status: (user.friendshipStatus as FriendshipStatus["status"]) || "stranger",
        areFriends: !!user.areFriends,
        canSendMedia: false,
        canCall: false,
        iLiked: !!user.iLiked,
        theyLiked: !!user.theyLiked,
      });
      return {
        ...user,
        iLiked: !!rel.iLiked,
        theyLiked: !!rel.theyLiked,
        areFriends: !!rel.areFriends,
        friendshipStatus: rel.status,
        nearbyLowPriority: rel.status === "declined",
        nearbyLane: undefined,
      };
    };
    patchNearbyUsers(applyUser, { resort: true, persist: true });
    setSearchedUser((u) => (u ? applyUser(u) : u));
    setSelectedUser((u) => (u ? applyUser(u) : u));
  }, [friendTick, lastFriendUpdate]);

  // ── Infinite scroll: append below existing list only ────────────
  const loadMoreNearby = React.useCallback(() => {
    void loadMoreNearbyFeed(prefs);
  }, [prefs]);

  // ── Toggle like / unlike (server-backed) ───────────────────────
  const toggleLike = async (id: string) => {
    if (likingId) return;
    const fromSelected =
      selectedUser?.id === id
        ? {
            status:
              (selectedUser.friendshipStatus as FriendshipStatus["status"]) ||
              "stranger",
            areFriends: !!selectedUser.areFriends,
            canSendMedia: false,
            canCall: false,
            iLiked: !!selectedUser.iLiked,
            theyLiked: !!selectedUser.theyLiked,
          }
        : null;
    const current = relationshipById[id] || fromSelected || undefined;
    const alreadyLiked = !!(current?.iLiked || current?.areFriends);

    const applyLocal = (
      next: Partial<FriendshipStatus> & { iLiked: boolean },
    ) => {
      setRelationshipById((prev) => ({
        ...prev,
        [id]: {
          status: next.status || prev[id]?.status || "stranger",
          areFriends: !!next.areFriends,
          canSendMedia: !!next.canSendMedia,
          canCall: !!next.canCall,
          iLiked: !!next.iLiked,
          theyLiked: next.theyLiked ?? prev[id]?.theyLiked ?? false,
        },
      }));
      setSelectedUser((prev) =>
        prev && prev.id === id
          ? {
              ...prev,
              iLiked: !!next.iLiked,
              areFriends: !!next.areFriends,
              theyLiked: next.theyLiked ?? prev.theyLiked,
              friendshipStatus: next.status || prev.friendshipStatus,
            }
          : prev,
      );
      patchNearbyUsers(
        (u) =>
          u.id === id
            ? {
                ...u,
                iLiked: !!next.iLiked,
                areFriends: !!next.areFriends,
                theyLiked: next.theyLiked ?? u.theyLiked,
                friendshipStatus: next.status || u.friendshipStatus,
                nearbyLowPriority: next.status === "declined",
                nearbyLane: undefined,
              }
            : u,
        { resort: true, persist: true },
      );
    };

    const runUnlike = async () => {
      // Instant unlike UI
      applyLocal({
        status: "stranger",
        areFriends: false,
        canSendMedia: false,
        canCall: false,
        iLiked: false,
        theyLiked: false,
      });
      setLikingId(id);
      try {
        const token = await getAuthToken();
        if (!token) return;
        await unlikeUser(token, id);
      } catch (e: any) {
        // Revert on failure
        applyLocal({
          status: current?.status || "pending_like",
          areFriends: !!current?.areFriends,
          canSendMedia: !!current?.canSendMedia,
          canCall: !!current?.canCall,
          iLiked: true,
          theyLiked: !!current?.theyLiked,
        });
        showAlert({
          title: "Could not unlike",
          message: e?.message || "Please try again.",
          icon: "alert-circle",
        });
      } finally {
        setLikingId(null);
      }
    };

    if (alreadyLiked) {
      if (current?.areFriends) {
        showAlert({
          title: "Remove friend?",
          message: "This will unlike them and remove the friendship.",
          icon: "heart-dislike",
          buttons: [
            { text: "Cancel", style: "cancel" },
            { text: "Unlike", style: "destructive", onPress: runUnlike },
          ],
        });
        return;
      }
      await runUnlike();
      return;
    }

    const theyLiked = !!current?.theyLiked;
    // Instant 0ms gate when the free daily like limit is already exhausted
    // (mutual like-backs stay free and never consume a slot)
    if (!theyLiked && isDailyLikeLimitReachedLocally()) {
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

    // Instant like UI
    applyLocal({
      status: theyLiked ? "friends" : "pending_like",
      areFriends: theyLiked,
      canSendMedia: theyLiked,
      canCall: theyLiked,
      iLiked: true,
      theyLiked,
    });

    setLikingId(id);
    try {
      const token = await getAuthToken();
      if (!token) return;
      const result = await sendLike(token, id);
      const status = await getFriendshipStatus(token, id);
      applyLocal({
        status: status.status,
        areFriends: !!status.areFriends,
        canSendMedia: !!status.canSendMedia,
        canCall: !!status.canCall,
        iLiked: !!status.iLiked,
        theyLiked: !!status.theyLiked,
      });
      if (result.status === "friends") {
        showAlert({
          title: "You're friends!",
          message: "This user is now in your Friend section.",
          icon: "heart",
        });
      }
    } catch (e: any) {
      // Revert on failure
      applyLocal({
        status: current?.status || "stranger",
        areFriends: !!current?.areFriends,
        canSendMedia: !!current?.canSendMedia,
        canCall: !!current?.canCall,
        iLiked: false,
        theyLiked: !!current?.theyLiked,
      });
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
      } else if (e?.code === "DISCOVER_PREMIUM_REQUIRED") {
        const target =
          nearbyUsers.find((u) => u.id === id) ||
          forYouUsers.find((u) => u.id === id) ||
          (selectedUser?.id === id ? selectedUser : null);
        if (target) {
          setPremiumGateUser({ ...target, discoverPremiumLocked: true });
        } else {
          showAlert({
            title: "Discover Plus Required",
            message:
              e?.message ||
              "Subscribe to Discover Plus (₹49/week) or Gold to like this profile.",
            icon: "diamond",
            buttons: [
              { text: "Not now", style: "cancel" },
              {
                text: "View Plans",
                onPress: () =>
                  router.push("/subscription?reason=discover_extra&focus=gold" as any),
              },
            ],
          });
        }
      } else {
        showAlert({
          title: "Could not send like",
          message: e?.message || "Please try again.",
          icon: "alert-circle",
        });
      }
    } finally {
      setLikingId(null);
    }
  };

  // ── Pull to refresh — WhatsApp same technique ───────────────────
  const onRefresh = React.useCallback(async () => {
    tabScrollTrackerRef.current.reset();
    setTabBarCollapsed(false);
    if (feedTab === "for_you") {
      setRefreshing(true);
      try {
        await reloadForYou(true);
      } finally {
        setRefreshing(false);
      }
      return;
    }
    await refreshNearbyFeed({ prefs, reason: "pull" });
  }, [feedTab, prefs, reloadForYou]);

  // ── Nearby location prompt (permission revoked / denied / GPS off) ──
  const { access: locationAccess, setAccess: setLocationAccess } =
    useLocationAccess();
  const locationOff =
    locationAccess.status === "denied" ||
    locationAccess.status === "blocked" ||
    locationAccess.status === "services-off";
  const [enablingLocation, setEnablingLocation] = React.useState(false);
  const prevLocationStatusRef = React.useRef(locationAccess.status);

  // Turned on (here, in Settings, or via GPS toggle) → push a fix and refresh Nearby.
  React.useEffect(() => {
    const prev = prevLocationStatusRef.current;
    prevLocationStatusRef.current = locationAccess.status;
    if (locationAccess.status !== "granted") return;
    if (prev !== "denied" && prev !== "blocked" && prev !== "services-off") {
      return;
    }
    void (async () => {
      const token = await getAuthToken();
      if (token) await uploadMyLocation(token, { timeoutMs: 10000 });
      await refreshNearbyFeed({ prefs: prefsRef.current, reason: "pull" });
    })();
  }, [locationAccess.status]);

  const onEnableLocation = React.useCallback(async () => {
    if (enablingLocation) return;
    setEnablingLocation(true);
    try {
      setLocationAccess(await requestLocationAccess());
    } finally {
      setEnablingLocation(false);
    }
  }, [enablingLocation, setLocationAccess]);

  // Authoritative client-side set of locked extra-50 Discover user IDs across tabs & searches
  const lockedUserIds = React.useMemo(() => {
    const ids = new Set<string>();
    if (premiumUnlockedInSession) return ids;
    for (const u of nearbyUsers) {
      if (u?.id && u.discoverPremiumLocked) ids.add(u.id);
    }
    for (const u of forYouUsers) {
      if (u?.id && u.discoverPremiumLocked) ids.add(u.id);
    }
    if (searchedUser?.id && searchedUser.discoverPremiumLocked) {
      ids.add(searchedUser.id);
    }
    return ids;
  }, [nearbyUsers, forYouUsers, searchedUser, premiumUnlockedInSession]);

  const isUserPremiumLocked = React.useCallback(
    (u?: NearbyUser | null) => {
      if (!u || premiumUnlockedInSession) return false;
      const rel = relationshipById[u.id];
      if (
        rel?.areFriends ||
        u.areFriends ||
        rel?.status === "friends" ||
        rel?.status === "mutual_match" ||
        u.friendshipStatus === "friends" ||
        u.friendshipStatus === "mutual_match"
      ) {
        return false;
      }
      return Boolean(u.discoverPremiumLocked || lockedUserIds.has(u.id));
    },
    [lockedUserIds, premiumUnlockedInSession, relationshipById],
  );

  const unlockAllDiscoverPremium = React.useCallback(() => {
    setPremiumUnlockedInSession(true);
    unlockDiscoverPremiumLocally();
    setForYouUsers((prev) =>
      prev.map((u) =>
        u.discoverPremiumLocked ? { ...u, discoverPremiumLocked: false } : u,
      ),
    );
    setSearchedUser((prev) =>
      prev ? { ...prev, discoverPremiumLocked: false } : prev,
    );
    setSelectedUser((prev) =>
      prev ? { ...prev, discoverPremiumLocked: false } : prev,
    );
    setSearchPremiumGateUser(null);
    setPremiumGateUser(null);
  }, []);

  // ── Open profile modal ─────────────────────────────────────────
  const openProfile = async (user: NearbyUser) => {
    dismissSearchKeyboard();
    const wasInSearch = searchMode;
    if (wasInSearch) {
      closeSearchImmediate();
    }
    void rememberPerson({
      id: user.id,
      name: getDisplayName(user.name, user.publicId) || user.name || "User",
      photo: user.photo || "",
    });
    const rel = relationshipById[user.id];
    const saved = getCachedUserProfile(user.id);
    const initialLocked = isUserPremiumLocked(user);
    setSelectedUser({
      ...user,
      // List rows carry a slim profile; fill gaps from the last full profile seen.
      ...(saved
        ? {
            photos: user.photos?.length ? user.photos : saved.photos,
            coverPhoto: user.coverPhoto || saved.coverPhoto,
            bio: user.bio || saved.bio,
            interests: user.interests?.length ? user.interests : saved.interests,
            height: user.height ?? saved.height,
            relationshipGoal: user.relationshipGoal || saved.relationshipGoal,
          }
        : null),
      discoverPremiumLocked: initialLocked,
      iLiked: rel?.iLiked ?? user.iLiked,
      areFriends: rel?.areFriends ?? user.areFriends,
      theyLiked: rel?.theyLiked ?? user.theyLiked,
      friendshipStatus: rel?.status ?? user.friendshipStatus,
    });
    if (wasInSearch) {
      // Wait 1 frame so SearchModeOverlay's Modal unmounts cleanly before mounting UserProfileModal
      requestAnimationFrame(() => setProfileModalVisible(true));
    } else {
      setProfileModalVisible(true);
    }
    // Refresh full profile so background photos are up to date
    try {
      const token = await getAuthToken();
      if (!token) return;
      const { user: full } = await fetchUserProfile(token, user.id);
      if (full) {
        const latestRel = relationshipById[user.id] || rel;
        setSelectedUser((prev) => {
          const base = prev?.id === full.id ? prev : user;
          const same = (a?: string | null, b?: string | null) => {
            const ia = mediaIdentity(a);
            const ib = mediaIdentity(b);
            if (ia && ib) return ia === ib;
            return String(a || "") === String(b || "");
          };
          const nextPhotos = Array.isArray(full.photos) ? full.photos : null;
          const prevPhotos = Array.isArray(base.photos) ? base.photos : [];
          let photos = prevPhotos;
          if (nextPhotos) {
            if (
              nextPhotos.length === prevPhotos.length &&
              nextPhotos.every((p, i) => same(p, prevPhotos[i]))
            ) {
              photos = prevPhotos;
            } else {
              // Includes [] — deleted posts must clear for viewers
              photos = nextPhotos;
            }
          }
          return {
            ...base,
            ...full,
            photo: same(base.photo, full.photo) ? base.photo : full.photo,
            coverPhoto: same(base.coverPhoto, full.coverPhoto)
              ? base.coverPhoto
              : full.coverPhoto,
            photos,
            discoverPremiumLocked:
              full.discoverPremiumLocked ?? base.discoverPremiumLocked,
            // Prefer list distance; never invent km for non-nearby (random) rows
            distanceKm:
              user.source === "random"
                ? undefined
                : (user.distanceKm && user.distanceKm !== "?"
                    ? user.distanceKm
                    : null) ||
                  (full.distanceKm && full.distanceKm !== "?"
                    ? full.distanceKm
                    : null) ||
                  undefined,
            distance:
              user.source === "random"
                ? undefined
                : (user.distance ?? full.distance),
            friendshipStatus: latestRel?.status || full.friendshipStatus,
            areFriends: latestRel?.areFriends ?? full.areFriends,
            iLiked: latestRel?.iLiked ?? full.iLiked,
            theyLiked: latestRel?.theyLiked ?? full.theyLiked,
          };
        });
      }
    } catch {
      /* keep list data */
    }
  };

  const handleProfileLike = async () => {
    if (!selectedUser) return;
    if (selectedUser.discoverPremiumLocked) {
      setPremiumGateUser(selectedUser);
      return;
    }
    await toggleLike(selectedUser.id);
  };

  const handleProfileUnlike = async () => {
    if (!selectedUser) return;
    if (selectedUser.discoverPremiumLocked) {
      setPremiumGateUser(selectedUser);
      return;
    }
    await toggleLike(selectedUser.id);
  };

  const handleProfileMessage = () => {
    if (!selectedUser || selectedUser.discoverPremiumLocked) return;
    setProfileModalVisible(false);
    const rel = relationshipById[selectedUser.id];
    const matched =
      !!rel?.areFriends ||
      !!selectedUser.areFriends ||
      rel?.status === "friends" ||
      rel?.status === "mutual_match" ||
      selectedUser.friendshipStatus === "friends" ||
      selectedUser.friendshipStatus === "mutual_match";
    router.push({
      pathname: "/messages/[id]",
      params: {
        id: selectedUser.id,
        name: selectedUser.name,
        photo: selectedUser.photo,
        gender: selectedUser.gender,
        isOnline: selectedUser.isOnline ? "true" : "false",
        areFriends: matched ? "true" : "false",
        iLiked: rel?.iLiked || selectedUser.iLiked || matched ? "true" : "false",
        theyLiked:
          rel?.theyLiked || selectedUser.theyLiked || matched ? "true" : "false",
        friendshipStatus:
          rel?.status ||
          selectedUser.friendshipStatus ||
          (matched ? "friends" : ""),
      },
    });
  };

  // ── Render horizontal WhatsApp-style row ───────────────────────
  const renderItem = React.useCallback(
    ({ item, index }: { item: NearbyUser; index: number }) => {
    const rel = relationshipById[item.id];
    const liked = !!(rel?.iLiked || rel?.areFriends || item.iLiked || item.areFriends);
    const areFriends = !!(rel?.areFriends || item.areFriends);
    const theyLiked = !!(rel?.theyLiked || item.theyLiked);
    return (
      <NearbyListRow
        item={item}
        index={index}
        stagger={staggerReveal}
        liked={!!liked}
        areFriends={areFriends}
        theyLiked={theyLiked}
        liking={likingId === item.id}
        feedTab={feedTab}
        onOpenChat={() => {
          dismissSearchKeyboard();
          const locked = isUserPremiumLocked(item);
          if (locked) {
            const lockedTarget = { ...item, discoverPremiumLocked: true };
            if (searchMode) {
              setSearchPremiumGateUser(lockedTarget);
            } else {
              setPremiumGateUser(lockedTarget);
            }
            return;
          }
          if (searchMode) {
            closeSearchImmediate();
          }
          const rel = relationshipById[item.id];
          const matched =
            !!rel?.areFriends ||
            !!item.areFriends ||
            rel?.status === "friends" ||
            rel?.status === "mutual_match" ||
            item.friendshipStatus === "friends" ||
            item.friendshipStatus === "mutual_match";
          router.push({
            pathname: "/messages/[id]",
            params: {
              id: item.id,
              name: item.name,
              photo: item.photo,
              gender: item.gender,
              isOnline: item.isOnline ? "true" : "false",
              areFriends: matched ? "true" : "false",
              iLiked: rel?.iLiked || item.iLiked || matched ? "true" : "false",
              theyLiked:
                rel?.theyLiked || item.theyLiked || matched ? "true" : "false",
              friendshipStatus:
                rel?.status ||
                item.friendshipStatus ||
                (matched ? "friends" : ""),
            },
          });
        }}
        onOpenProfile={() => openProfile(item)}
        onToggleLike={() => {
          dismissSearchKeyboard();
          const locked = isUserPremiumLocked(item);
          if (locked) {
            const lockedTarget = { ...item, discoverPremiumLocked: true };
            if (searchMode) {
              setSearchPremiumGateUser(lockedTarget);
            } else {
              setPremiumGateUser(lockedTarget);
            }
            return;
          }
          toggleLike(item.id);
        }}
      />
    );
    },
    [
      relationshipById,
      staggerReveal,
      likingId,
      feedTab,
      dismissSearchKeyboard,
      router,
      openProfile,
      toggleLike,
      isUserPremiumLocked,
      searchMode,
      closeSearchImmediate,
    ],
  );

  const relationshipByIdRef = React.useRef(relationshipById);
  relationshipByIdRef.current = relationshipById;

  const handleInstaOpenProfile = React.useCallback(
    (item: NearbyUser) => {
      openProfile(item);
    },
    [openProfile],
  );

  const handleInstaOpenChat = React.useCallback(
    (item: NearbyUser) => {
      dismissSearchKeyboard();
      const locked = isUserPremiumLocked(item);
      if (locked) {
        setPremiumGateUser({ ...item, discoverPremiumLocked: true });
        return;
      }
      const rel = relationshipByIdRef.current[item.id];
      const matched =
        !!rel?.areFriends ||
        !!item.areFriends ||
        rel?.status === "friends" ||
        rel?.status === "mutual_match" ||
        item.friendshipStatus === "friends" ||
        item.friendshipStatus === "mutual_match";
      router.push({
        pathname: "/messages/[id]",
        params: {
          id: item.id,
          name: item.name,
          photo: item.photo,
          gender: item.gender,
          isOnline: item.isOnline ? "true" : "false",
          areFriends: matched ? "true" : "false",
          iLiked: rel?.iLiked || item.iLiked || matched ? "true" : "false",
          theyLiked:
            rel?.theyLiked || item.theyLiked || matched ? "true" : "false",
          friendshipStatus:
            rel?.status || item.friendshipStatus || (matched ? "friends" : ""),
        },
      });
    },
    [dismissSearchKeyboard, isUserPremiumLocked, router],
  );

  const handleInstaToggleLike = React.useCallback(
    (item: NearbyUser) => {
      dismissSearchKeyboard();
      const locked = isUserPremiumLocked(item);
      if (locked) {
        setPremiumGateUser({ ...item, discoverPremiumLocked: true });
        return;
      }
      toggleLike(item.id);
    },
    [dismissSearchKeyboard, isUserPremiumLocked, toggleLike],
  );

  const handleFeedScroll = React.useCallback(
    (e: { nativeEvent: { contentOffset: { y: number } } }) => {
      tabScrollTrackerRef.current.onScrollY(e.nativeEvent.contentOffset.y);
    },
    [],
  );

  const handleDismissPromo = React.useCallback((promoId: string) => {
    setDismissedPromoIds((prev) =>
      prev.includes(promoId) ? prev : [...prev, promoId],
    );
  }, []);

  const handlePromoAction = React.useCallback(
    (promo: InstaFeedPromo) => {
      dismissSearchKeyboard();
      if (promo.externalUrl) {
        void Linking.openURL(promo.externalUrl).catch(() => {});
        return;
      }
      if (promo.route) {
        router.push(promo.route as any);
      }
    },
    [dismissSearchKeyboard, router],
  );

  const instaPromoHeight = Math.round(instaPhotoHeight * 0.86);

  const renderFeedEntry = React.useCallback(
    ({
      item: entry,
      index,
    }: {
      item:
        | { kind: "user"; key: string; user: NearbyUser }
        | { kind: "promo"; key: string; promo: InstaFeedPromo };
      index: number;
    }) => {
      if (entry.kind === "promo") {
        return (
          <DiscoverInstaPromoCard
            promo={entry.promo}
            cardWidth={instaCardWidth}
            photoHeight={instaPromoHeight}
            isWide={isInstaWide}
            isDark={appIsDark}
            onAction={handlePromoAction}
            onDismiss={handleDismissPromo}
          />
        );
      }
      const item = entry.user;
      if (!instaFeedMode) {
        return renderItem({ item, index });
      }
      const rel = relationshipById[item.id];
      const liked = !!(rel?.iLiked || rel?.areFriends || item.iLiked || item.areFriends);
      const areFriends = !!(rel?.areFriends || item.areFriends);
      const theyLiked = !!(rel?.theyLiked || item.theyLiked);
      return (
        <DiscoverInstaCard
          item={item}
          cardWidth={instaCardWidth}
          photoHeight={instaPhotoHeight}
          isWide={isInstaWide}
          liked={!!liked}
          areFriends={areFriends}
          theyLiked={theyLiked}
          feedTab={feedTab}
          liking={likingId === item.id}
          onOpenProfile={handleInstaOpenProfile}
          onOpenChat={handleInstaOpenChat}
          onToggleLike={handleInstaToggleLike}
        />
      );
    },
    [
      instaFeedMode,
      instaCardWidth,
      instaPhotoHeight,
      instaPromoHeight,
      isInstaWide,
      appIsDark,
      renderItem,
      relationshipById,
      feedTab,
      likingId,
      handleInstaOpenProfile,
      handleInstaOpenChat,
      handleInstaToggleLike,
      handlePromoAction,
      handleDismissPromo,
    ],
  );

  const keyExtractEntry = React.useCallback(
    (
      entry:
        | { kind: "user"; key: string; user: NearbyUser }
        | { kind: "promo"; key: string; promo: InstaFeedPromo },
    ) => entry.key,
    [],
  );

  /** Stable identity so the list doesn't repaint on every parent render */
  const listExtraData = React.useMemo(
    () =>
      `${feedTab}:${likingId ?? ""}:${staggerReveal}:${nearbyFeed.revision}:${instaFeedMode ? "ig" : "list"}:${instaCardWidth}:${instaPhotoHeight}:${appIsDark ? "d" : "l"}:${dismissedPromoIds.length}`,
    [
      feedTab,
      likingId,
      staggerReveal,
      nearbyFeed.revision,
      instaFeedMode,
      instaCardWidth,
      instaPhotoHeight,
      appIsDark,
      dismissedPromoIds.length,
    ],
  );

  const listLoading = feedTab === "nearby" ? nearbyFeed.loading : loading;
  const listRefreshing =
    feedTab === "nearby" ? nearbyFeed.refreshing : refreshing;
  const listLoadingMore =
    feedTab === "nearby" ? nearbyFeed.loadingMore : loadingMore;
  const showLocationPrompt = feedTab === "nearby" && locationOff;
  const isLocationHint = (hint: string | null | undefined) =>
    !!hint &&
    hint !== NEARBY_REFRESH_HINT &&
    /location|gps|permission/i.test(hint);
  const nearbyHint =
    showLocationPrompt && isLocationHint(nearbyFeed.hint) ? null : nearbyFeed.hint;
  const nearbyErrorHint =
    nearbyHint && !isLocationHint(nearbyHint)
      ? nearbyFeed.error === "offline"
        ? "You're offline — showing saved people"
        : nearbyFeed.error === "server"
          ? "Connection problem — retrying…"
          : nearbyHint
      : nearbyHint;
  const listHint = feedTab === "nearby" ? nearbyErrorHint : locationError;

  const activeUsers = feedTab === "for_you" ? forYouUsers : nearbyUsers;

  // Pool all loaded Discover users for search so searching by Name always finds
  // any extra-50 or For-You user and preserves their discoverPremiumLocked flag.
  const searchableUsers = React.useMemo(() => {
    const map = new Map<string, NearbyUser>();
    for (const u of activeUsers) {
      map.set(u.id, {
        ...u,
        discoverPremiumLocked: isUserPremiumLocked(u),
      });
    }
    const secondary = feedTab === "for_you" ? nearbyUsers : forYouUsers;
    for (const u of secondary) {
      const existing = map.get(u.id);
      if (existing) {
        if (!existing.discoverPremiumLocked && isUserPremiumLocked(u)) {
          map.set(u.id, { ...existing, discoverPremiumLocked: true });
        }
      } else {
        map.set(u.id, {
          ...u,
          discoverPremiumLocked: isUserPremiumLocked(u),
        });
      }
    }
    return Array.from(map.values());
  }, [activeUsers, nearbyUsers, forYouUsers, feedTab, isUserPremiumLocked]);

  // ── Fast search with optimized filtering ──────────────────────
  const filteredUsers = React.useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return activeUsers;

    // If searching by ID format, don't filter nearby users
    if (/^[A-Z]{4}[0-9]{4}$/i.test(q)) {
      return [];
    }

    // Optimized search: early return for better performance
    return searchableUsers.filter((u) => {
      const name = u.name?.toLowerCase() || "";
      if (name.includes(q)) return true;

      const publicId = u.publicId?.toLowerCase() || "";
      if (publicId.includes(q)) return true;

      const bio = u.bio?.toLowerCase() || "";
      if (bio.includes(q)) return true;

      return false;
    });
  }, [activeUsers, searchableUsers, debouncedSearch]);

  // Unfiltered main Discover feed — stays completely stable while SearchModeOverlay opens/closes
  const feedUsers = React.useMemo(
    () =>
      feedTab === "nearby"
        ? sortNearbyByLane(activeUsers, relationshipById)
        : activeUsers,
    [activeUsers, feedTab, relationshipById],
  );

  // Interleave Premium Feature & Sponsored Ad cards strictly in Insta Feed mode only (every 3 users)
  const feedEntries = React.useMemo(() => {
    const out: (
      | { kind: "user"; key: string; user: NearbyUser }
      | { kind: "promo"; key: string; promo: InstaFeedPromo }
    )[] = [];
    if (!instaFeedMode) {
      for (const u of feedUsers) {
        out.push({ kind: "user", key: u.id, user: u });
      }
      return out;
    }
    const activePromos = INSTA_FEED_PROMOS.filter(
      (p) => !dismissedPromoIds.includes(p.id),
    );
    let promoCursor = 0;
    for (let i = 0; i < feedUsers.length; i += 1) {
      const u = feedUsers[i];
      out.push({ kind: "user", key: u.id, user: u });
      if (activePromos.length > 0 && (i + 1) % 3 === 0) {
        const promo = activePromos[promoCursor % activePromos.length];
        out.push({
          kind: "promo",
          key: `promo-${promo.id}-${promoCursor}`,
          promo,
        });
        promoCursor += 1;
      }
    }
    return out;
  }, [feedUsers, instaFeedMode, dismissedPromoIds]);

  // Combine searched user with filtered users (used inside SearchModeOverlay)
  const displayUsers = React.useMemo(() => {
    const list =
      feedTab === "nearby"
        ? sortNearbyByLane(filteredUsers, relationshipById)
        : filteredUsers;
    if (searchedUser) {
      const stampedSearched: NearbyUser = {
        ...searchedUser,
        discoverPremiumLocked: isUserPremiumLocked(searchedUser),
      };
      return [
        stampedSearched,
        ...list.filter((u) => u.id !== stampedSearched.id),
      ];
    }
    return list;
  }, [
    searchedUser,
    filteredUsers,
    feedTab,
    relationshipById,
    isUserPremiumLocked,
  ]);

  const ListEmpty = () => {
    if ((listLoading || !prefsHydrated) && activeUsers.length === 0) {
      return <ListRowSkeleton count={8} />;
    }
    if (feedTab === "nearby" && showLocationPrompt) {
      return (
        <View style={styles.emptyContainer}>
          <MoodMascot mood="location" size={132} />
          <Text style={styles.emptyTitle}>No one to show yet</Text>
          <Text style={styles.emptyText}>
            Nearby people appear here once Location is on.
          </Text>
        </View>
      );
    }
    if (feedTab === "nearby" && nearbyFeed.hint) {
      const isLocation = isLocationHint(nearbyFeed.hint);
      const offline = !isLocation && nearbyFeed.error === "offline";
      const serverDown = !isLocation && nearbyFeed.error === "server";
      return (
        <View style={styles.emptyContainer}>
          <MoodMascot
            mood={isLocation ? "location" : offline ? "offline" : "error"}
            size={132}
          />
          <Text style={styles.emptyTitle}>
            {isLocation
              ? "Location Needed"
              : offline
                ? "You're offline"
                : serverDown
                  ? "Connection problem — retrying…"
                  : "Couldn't refresh"}
          </Text>
          <Text style={styles.emptyText}>
            {offline
              ? "Nearby people will load automatically when you're back online."
              : serverDown
                ? "We'll show nearby people as soon as the server responds."
                : nearbyFeed.hint}
          </Text>
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => {
              void refreshNearbyFeed({ prefs, reason: "pull" });
            }}
            activeOpacity={0.85}
          >
            <Text style={styles.retryBtnText}>Retry</Text>
          </TouchableOpacity>
        </View>
      );
    }
    if (feedTab === "for_you" && locationError) {
      return (
        <View style={styles.emptyContainer}>
          <MoodMascot mood="location" size={132} />
          <Text style={styles.emptyTitle}>Location Needed</Text>
          <Text style={styles.emptyText}>{locationError}</Text>
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => {
              void reloadForYou(true);
            }}
            activeOpacity={0.85}
          >
            <Text style={styles.retryBtnText}>Retry</Text>
          </TouchableOpacity>
        </View>
      );
    }
    if (feedTab === "nearby" && !freshEmpty) {
      return <ListRowSkeleton count={8} />;
    }
    return (
      <View style={styles.emptyContainer}>
        <MoodMascot
          mood={feedTab === "for_you" ? "friends" : "nearby"}
          size={132}
        />
        <Text style={styles.emptyTitle}>
          {feedTab === "for_you" ? "No suggestions yet" : "No one nearby"}
        </Text>
        <Text style={styles.emptyText}>
          {feedTab === "for_you"
            ? "Add interests on your profile and pull to refresh."
            : prefs.gender !== "All"
              ? `No ${prefs.gender === "Man" ? "men" : prefs.gender === "Woman" ? "women" : prefs.gender.toLowerCase()} match your filters. Try Show me: Everyone or a wider distance.`
              : prefs.activeWithinMinutes > 0
                ? "No one matches Last active. Try All in preferences."
                : "Turn on location and pull to refresh. People show up when they also share their location nearby."}
        </Text>
        {prefs.gender !== "All" ? (
          <TouchableOpacity
            style={styles.retryBtn}
            activeOpacity={0.85}
            onPress={() => {
              setPrefs((p) => ({ ...p, gender: "All" }));
            }}
          >
            <Text style={styles.retryBtnText}>Show Everyone</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={styles.retryBtn}
            activeOpacity={0.85}
            onPress={() => {
              if (feedTab === "for_you") void reloadForYou(true);
              else void refreshNearbyFeed({ prefs, reason: "pull" });
            }}
          >
            <Text style={styles.retryBtnText}>Refresh</Text>
          </TouchableOpacity>
        )}
      </View>
    );
  };

  const showFixedChrome =
    !instaFeedMode || ((listLoading || !prefsHydrated) && feedUsers.length === 0);

  const topChrome = (
    <View style={instaFeedMode ? { paddingTop: insets.top } : undefined}>
      {/* ── Header ── */}
      <View style={styles.header}>
        <View style={styles.headerTitleContainer}>
          <Image
            source={require("../../assets/images/luvstoer logo.png")}
            style={[styles.headerLogo, { tintColor: btnBg() }]}
            contentFit="contain"
          />
        </View>
        <View style={styles.headerActions}>
          <TouchableOpacity
            style={styles.notifBtn}
            onPress={() => router.push("/notifications")}
            activeOpacity={0.8}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons
              name={
                notifUnreadCount > 0
                  ? "notifications"
                  : "notifications-outline"
              }
              size={22}
              color={D.black}
            />
            {notifUnreadCount > 0 && (
              <View style={styles.notifBadge}>
                <Text style={styles.notifBadgeText}>
                  {notifUnreadCount > 99 ? "99+" : notifUnreadCount}
                </Text>
              </View>
            )}
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => router.push("/profile")}
            style={styles.profileBtn}
            activeOpacity={0.85}
            accessibilityLabel="Open profile"
          >
            <WhatsAppAvatar
              photo={profilePhoto || ""}
              name="Me"
              size={28}
              style={styles.headerAvatar}
            />
          </TouchableOpacity>
        </View>
      </View>

      {/* ── Search (opens WhatsApp-style search page) ── */}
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
              setDebouncedSearch("");
              setSearchedUser(null);
              setSearchByIdError(null);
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

      {/* Sticky section bar while list scrolls */}
      <View
        style={styles.stickySectionHeader}
        onTouchStart={dismissSearchKeyboard}
      >
        <View style={styles.feedTabs}>
          <TouchableOpacity
            style={[
              styles.feedTab,
              feedTab === "nearby" && styles.feedTabActive,
            ]}
            onPress={() => {
              dismissSearchKeyboard();
              setFeedTab("nearby");
            }}
            activeOpacity={0.85}
          >
            <Text
              style={[
                styles.feedTabText,
                feedTab === "nearby" && styles.feedTabTextActive,
              ]}
            >
              Nearby
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.feedTab,
              feedTab === "for_you" && styles.feedTabActive,
            ]}
            onPress={() => {
              dismissSearchKeyboard();
              setFeedTab("for_you");
              if (!forYouUsers.length) void reloadForYou();
            }}
            activeOpacity={0.85}
          >
            <Text
              style={[
                styles.feedTabText,
                feedTab === "for_you" && styles.feedTabTextActive,
              ]}
            >
              For you
            </Text>
          </TouchableOpacity>
        </View>
        {feedTab === "nearby" && !searchedUser && (
          <Pressable
            style={({ pressed }) => [
              styles.filterBtn,
              pressed && Platform.OS === "ios" && styles.filterBtnPressed,
            ]}
            hitSlop={8}
            android_ripple={{ color: tc("rgba(0,0,0,0.08)", "fg"), radius: 14 }}
            onPress={() => {
              dismissSearchKeyboard();
              setPrefsVisible(true);
            }}
          >
            <Ionicons name="options-outline" size={22} color={D.black} />
          </Pressable>
        )}
      </View>

      {showLocationPrompt && !searchedUser ? (
        <View style={styles.locationPrompt}>
          <Ionicons name="location-outline" size={18} color={D.purple} />
          <Text style={styles.locationPromptText} numberOfLines={2}>
            {locationAccess.status === "services-off"
              ? "Turn on Location to see Nearby users"
              : "Enable Location to see Nearby users"}
          </Text>
          <TouchableOpacity
            style={styles.locationPromptBtn}
            onPress={onEnableLocation}
            disabled={enablingLocation}
            activeOpacity={0.85}
            accessibilityRole="button"
          >
            {enablingLocation ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Text style={styles.locationPromptBtnText}>
                {locationAccess.status === "blocked" ? "Settings" : "Enable"}
              </Text>
            )}
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );

  return (
    <SafeAreaView
      style={styles.container}
      edges={instaFeedMode ? ["left", "right"] : ["top", "left", "right"]}
    >
      <View style={{ flex: 1, backgroundColor: D.bg }}>
        <StatusBar barStyle={statusBarStyle()} />

        {showFixedChrome ? topChrome : null}

        <SearchModeOverlay
          visible={searchMode}
          instantClose={searchInstantClose}
          query={searchQuery}
          onChangeQuery={setSearchQuery}
          onClose={closeSearchMode}
          placeholder="Search"
          recent={recentSearches}
          backgroundColor={D.bg}
          fromY={searchBarRect?.y}
          fromRect={searchBarRect}
          onOpened={() => setSearchBarHidden(true)}
          onRevealBar={() => setSearchBarHidden(false)}
          onInterceptBack={() => {
            if (searchPremiumGateUser) {
              setSearchPremiumGateUser(null);
              return true;
            }
            return false;
          }}
          overlaySlot={
            <DiscoverPremiumModal
              inTree
              visible={!!searchPremiumGateUser}
              targetUser={searchPremiumGateUser}
              onClose={() => setSearchPremiumGateUser(null)}
              onUnlocked={unlockAllDiscoverPremium}
            />
          }
          onClosed={() => {
            setSearchInstantClose(false);
            setSearchPremiumGateUser(null);
            setSearchBarHidden(false);
            setSearchQuery("");
            setDebouncedSearch("");
            setSearchedUser(null);
            setSearchByIdError(null);
          }}
          onClearAll={() => {
            if (!recentSearchKey) return;
            void clearRecentSearches(recentSearchKey).then(setRecentSearches);
          }}
          onSelectRecent={(person) => {
            void rememberPerson(person);
            const match =
              searchableUsers.find((u) => u.id === person.id) ||
              (searchedUser?.id === person.id ? searchedUser : null);
            if (match) {
              void openProfile(match);
              return;
            }
            setSearchQuery(person.query || person.name);
          }}
        >
          <FlatList
            data={displayUsers}
            extraData={listExtraData}
            renderItem={renderItem}
            keyExtractor={(item) => item.id}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={[
              styles.listContent,
              displayUsers.length === 0 ? { flexGrow: 1 } : null,
            ]}
            ListEmptyComponent={
              searchByIdLoading ? (
                <View style={styles.emptyContainer}>
                  <ActivityIndicator color={D.purple} />
                  <Text style={styles.emptyTitle}>Searching…</Text>
                </View>
              ) : searchByIdError ? (
                <View style={styles.emptyContainer}>
                  <MoodMascot mood="error" size={120} />
                  <Text style={styles.emptyTitle}>Search Failed</Text>
                  <Text style={styles.emptyText}>{searchByIdError}</Text>
                </View>
              ) : (
                <View style={styles.emptyContainer}>
                  <MoodMascot mood="search" size={120} />
                  <Text style={styles.emptyTitle}>No results</Text>
                  <Text style={styles.emptyText}>
                    Try a name or public ID (ABCD1234)
                  </Text>
                </View>
              )
            }
          />
        </SearchModeOverlay>

        {/* ── List / horizontal loading rows ── */}
        {(listLoading || !prefsHydrated) && feedUsers.length === 0 ? (
          <TouchableWithoutFeedback onPress={dismissSearchKeyboard}>
            <View style={{ flex: 1 }}>
              <ListRowSkeleton count={8} />
            </View>
          </TouchableWithoutFeedback>
        ) : (
          <FlatList
            key={instaFeedMode ? "insta-feed" : "list-feed"}
            data={feedEntries}
            extraData={listExtraData}
            renderItem={renderFeedEntry}
            keyExtractor={keyExtractEntry}
            contentContainerStyle={[
              styles.listContent,
              {
                paddingBottom: footerFadeHeight + 20,
                ...(isWideDiscover && !instaFeedMode
                  ? { width: "100%", maxWidth: 760, alignSelf: "center" as const }
                  : null),
              },
              feedUsers.length === 0 ? { flexGrow: 1 } : null,
            ]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            onScroll={handleFeedScroll}
            scrollEventThrottle={16}
            onScrollBeginDrag={dismissSearchKeyboard}
            {...(!instaFeedMode ? { onTouchStart: dismissSearchKeyboard } : null)}
            {...adaptiveListProps("feed")}
            {...(instaFeedMode
              ? {
                  maxToRenderPerBatch: 3,
                  windowSize: 5,
                  initialNumToRender: 3,
                }
              : null)}
            refreshControl={
              <RefreshControl
                refreshing={listRefreshing}
                onRefresh={onRefresh}
                colors={[D.purple]}
                tintColor={D.purple}
              />
            }
            ListHeaderComponent={
              <>
                {instaFeedMode ? topChrome : null}
                {listHint && feedUsers.length > 0 ? (
                  <Pressable
                    onPress={() => {
                      if (feedTab === "for_you") void reloadForYou(true);
                      else void refreshNearbyFeed({ prefs, reason: "pull" });
                    }}
                    style={styles.refreshHint}
                  >
                    <Ionicons name="refresh" size={14} color={D.purple} />
                    <Text style={styles.refreshHintText}>{listHint}</Text>
                  </Pressable>
                ) : null}
              </>
            }
            ItemSeparatorComponent={instaFeedMode ? undefined : ItemSeparator}
            ListEmptyComponent={ListEmpty}
            ListFooterComponent={
              feedUsers.length ? (
                <>
                  {listLoadingMore ? (
                    <View style={styles.loadMoreFooter}>
                      <ActivityIndicator size="small" color={D.purple} />
                      <Text style={styles.loadMoreText}>Loading more…</Text>
                    </View>
                  ) : null}
                  <PremiumBanner router={router} />
                </>
              ) : undefined
            }
            onEndReached={() => {
              if (feedTab === "for_you") void loadMoreForYou();
              else void loadMoreNearby();
            }}
            onEndReachedThreshold={0.4}
          />
        )}
      </View>

      <PreferencesModal
        visible={prefsVisible}
        initial={prefs}
        onClose={() => setPrefsVisible(false)}
        onSearch={(next) => {
          setPrefs(next);
          setPrefsVisible(false);
        }}
      />

      <UserProfileModal
        visible={profileModalVisible}
        user={selectedUser}
        onClose={() => setProfileModalVisible(false)}
        onLike={handleProfileLike}
        onUnlike={handleProfileUnlike}
        onMessage={handleProfileMessage}
        likingInProgress={likingId === selectedUser?.id}
        onDiscoverPremiumUnlocked={unlockAllDiscoverPremium}
        onBlocked={(userId) => {
          removeNearbyUser(userId);
          setForYouUsers((prev) => prev.filter((u) => u.id !== userId));
          setSearchedUser((prev) => (prev?.id === userId ? null : prev));
          setSelectedUser((prev) => (prev?.id === userId ? null : prev));
          setProfileModalVisible(false);
        }}
      />

      <DiscoverPremiumModal
        visible={!!premiumGateUser}
        targetUser={premiumGateUser}
        onClose={() => setPremiumGateUser(null)}
        onUnlocked={unlockAllDiscoverPremium}
      />
    </SafeAreaView>
  );
}

function PremiumBanner({ router }: { router: ReturnType<typeof useRouter> }) {
  const { isDark } = useAccessibility();
  return (
    <View style={styles.premiumWrap}>
      <LinearGradient
        colors={isDark ? ["#212121", "#181818"] : ["#370372", "#1C1B1F"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[
          styles.premiumCard,
          isDark && {
            borderWidth: 1,
            borderColor: "rgba(255,255,255,0.10)",
          },
        ]}
      >
        <Ionicons name="diamond-outline" size={18} color="#FFD700" />
        <View style={styles.premiumTextWrap}>
          <Text style={styles.premiumTitle}>Unlock Premium Features</Text>
          <Text style={styles.premiumSubtitle}>
            Longer chats, bonus tokens, extra spins & Discover boost
          </Text>
        </View>
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => router.push("/subscription" as any)}
        >
          <View
            style={[
              styles.premiumBtn,
              { backgroundColor: isDark ? "#9EC5F8" : "#FFFFFF" },
            ]}
          >
            <Text
              style={[
                styles.premiumBtnText,
                { color: isDark ? "#16162A" : "#370372" },
              ]}
            >
              Get Premium
            </Text>
          </View>
        </TouchableOpacity>
      </LinearGradient>
    </View>
  );
}

function PreferencesModal({
  visible,
  initial,
  onClose,
  onSearch,
}: {
  visible: boolean;
  initial: DiscoveryPrefs;
  onClose: () => void;
  onSearch: (next: DiscoveryPrefs) => void;
}) {
  const bottomInset = useStableBottomInset();
  const { prefs: a11yPrefs } = useAccessibility();
  const [gender, setGender] = React.useState(initial.gender);
  const [radiusKm, setRadiusKm] = React.useState(initial.radiusKm);
  const [activeWithinMinutes, setActiveWithinMinutes] = React.useState(
    initial.activeWithinMinutes,
  );

  React.useEffect(() => {
    if (!visible) return;
    setGender(initial.gender);
    setRadiusKm(initial.radiusKm);
    setActiveWithinMinutes(initial.activeWithinMinutes);
  }, [visible, initial]);

  const showMeChips = [
    { label: "All", value: "All" },
    { label: "Men", value: "Man" },
    { label: "Women", value: "Woman" },
    { label: "Other", value: "Other" },
  ];

  return (
    <SmoothBottomSheet visible={visible} onClose={onClose}>
      <View
        style={[
          styles.prefsSheet,
          {
            paddingBottom:
              Platform.OS === "android"
                ? getSheetBottomPadding(
                    bottomInset,
                    a11yPrefs.androidNavBarSpace,
                  )
                : Math.max(24, bottomInset + 16),
          },
        ]}
      >
          <View style={styles.prefsHandle} />
          <Text style={styles.prefsTitle}>Preferences</Text>
          <Text style={styles.prefsSub}>Who you want to see nearby</Text>

          <Text style={styles.prefsSectionLabel}>SHOW ME</Text>
          <View style={styles.prefsChipCard}>
            <View style={styles.prefsChipRow}>
              {showMeChips.map((opt) => {
                const on = gender === opt.value;
                return (
                  <TouchableOpacity
                    key={opt.value}
                    activeOpacity={0.8}
                    onPress={() => setGender(opt.value)}
                    style={[styles.prefsChip, on && styles.prefsChipOn]}
                  >
                    <Text
                      style={[
                        styles.prefsChipText,
                        on && styles.prefsChipTextOn,
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          <View style={styles.prefsSliderCard}>
            <PrefSliderRow
              title="Distance"
              valueLabel={
                DISTANCE_OPTIONS.find((o) => o.value === radiusKm)?.label ||
                `${radiusKm} km`
              }
              index={Math.max(
                0,
                DISTANCE_OPTIONS.findIndex((o) => o.value === radiusKm),
              )}
              steps={DISTANCE_OPTIONS.length}
              onIndexChange={(i) =>
                setRadiusKm(DISTANCE_OPTIONS[i]?.value ?? 500)
              }
            />
            <View style={styles.prefsSliderDivider} />
            <PrefSliderRow
              title="Last active"
              valueLabel={
                LOGIN_WITHIN_OPTIONS.find(
                  (o) => o.minutes === activeWithinMinutes,
                )?.label || "All"
              }
              index={Math.max(
                0,
                LOGIN_WITHIN_OPTIONS.findIndex(
                  (o) => o.minutes === activeWithinMinutes,
                ),
              )}
              steps={LOGIN_WITHIN_OPTIONS.length}
              onIndexChange={(i) =>
                setActiveWithinMinutes(LOGIN_WITHIN_OPTIONS[i]?.minutes ?? 0)
              }
            />
          </View>
          <Text style={styles.prefsFootnote}>
            Adjust who appears in your Discover feed.
          </Text>

          <TouchableOpacity
            activeOpacity={0.85}
            style={styles.prefsSaveBtn}
            onPress={() => onSearch({ gender, radiusKm, activeWithinMinutes })}
          >
            <Text style={styles.prefsSaveBtnText}>Save</Text>
          </TouchableOpacity>
        </View>
      </SmoothBottomSheet>
  );
}

/** Smooth slider: continuous drag + snap to nearest step on release. */
function PrefSliderRow({
  title,
  valueLabel,
  index,
  steps,
  onIndexChange,
}: {
  title: string;
  valueLabel: string;
  index: number;
  steps: number;
  onIndexChange: (index: number) => void;
}) {
  const trackRef = React.useRef<any>(null);
  const trackWidth = React.useRef(1);
  const trackPageX = React.useRef(0);
  const safeSteps = Math.max(2, steps);
  const maxIndex = safeSteps - 1;

  const anim = React.useRef(
    new Animated.Value(clampedRatio(index, maxIndex)),
  ).current;
  const dragRatio = React.useRef(clampedRatio(index, maxIndex));
  const lastEmitted = React.useRef(Math.min(Math.max(index, 0), maxIndex));

  const measureTrack = React.useCallback(() => {
    trackRef.current?.measureInWindow((x: number, _y: number, width: number) => {
      trackPageX.current = x;
      trackWidth.current = Math.max(1, width);
    });
  }, []);

  React.useEffect(() => {
    const next = clampedRatio(index, maxIndex);
    dragRatio.current = next;
    lastEmitted.current = Math.min(Math.max(index, 0), maxIndex);
    Animated.spring(anim, {
      toValue: next,
      useNativeDriver: false,
      friction: 8,
      tension: 80,
    }).start();
  }, [index, maxIndex, anim]);

  const emitNearest = React.useCallback(
    (ratio: number, force = false) => {
      const next = Math.round(Math.min(1, Math.max(0, ratio)) * maxIndex);
      if (force || next !== lastEmitted.current) {
        lastEmitted.current = next;
        onIndexChange(next);
      }
    },
    [maxIndex, onIndexChange],
  );

  const setFromPageX = React.useCallback(
    (pageX: number) => {
      const ratio = Math.min(
        1,
        Math.max(0, (pageX - trackPageX.current) / (trackWidth.current || 1)),
      );
      dragRatio.current = ratio;
      anim.setValue(ratio);
      emitNearest(ratio, false);
    },
    [anim, emitNearest],
  );

  const pan = React.useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => {
          measureTrack();
          setFromPageX(e.nativeEvent.pageX);
        },
        onPanResponderMove: (e) => {
          setFromPageX(e.nativeEvent.pageX);
        },
        onPanResponderRelease: () => {
          const snapped = Math.round(dragRatio.current * maxIndex) / maxIndex;
          Animated.spring(anim, {
            toValue: snapped,
            useNativeDriver: false,
            friction: 7,
            tension: 90,
          }).start();
          emitNearest(dragRatio.current, true);
        },
        onPanResponderTerminate: () => {
          const snapped = Math.round(dragRatio.current * maxIndex) / maxIndex;
          Animated.spring(anim, {
            toValue: snapped,
            useNativeDriver: false,
            friction: 7,
            tension: 90,
          }).start();
          emitNearest(dragRatio.current, true);
        },
      }),
    [anim, emitNearest, maxIndex, measureTrack, setFromPageX],
  );

  const fillWidth = anim.interpolate({
    inputRange: [0, 1],
    outputRange: ["0%", "100%"],
  });
  const thumbLeft = anim.interpolate({
    inputRange: [0, 1],
    outputRange: ["0%", "100%"],
  });

  return (
    <View style={styles.prefsSliderSection}>
      <View style={styles.prefsSliderHeader}>
        <Text style={styles.prefsSliderTitle}>{title}</Text>
        <Text style={styles.prefsSliderValue}>{valueLabel}</Text>
      </View>
      <View
        ref={trackRef}
        style={styles.prefsSliderTrackHit}
        onLayout={measureTrack}
        {...pan.panHandlers}
      >
        <View style={styles.prefsSliderInner}>
          <View style={styles.prefsSliderTrack}>
            <Animated.View
              style={[styles.prefsSliderFill, { width: fillWidth }]}
            />
          </View>
          <Animated.View
            pointerEvents="none"
            style={[
              styles.prefsSliderThumb,
              fixedThumb.white,
              {
                left: thumbLeft,
                transform: [{ translateX: -17 }],
              },
            ]}
          />
        </View>
      </View>
    </View>
  );
}

function clampedRatio(index: number, maxIndex: number) {
  return Math.min(Math.max(index, 0), maxIndex) / maxIndex;
}

const styles = themedStyles(() =>
  StyleSheet.create({
  container: { flex: 1, backgroundColor: D.bg },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingTop: 2,
    paddingBottom: 8,
    backgroundColor: D.bg,
  },
  headerTitleContainer: { flex: 1 },
  headerLogo: { width: 100, height: 34, marginLeft: -2 },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 14 },
  notifBtn: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  notifBadge: {
    position: "absolute",
    top: 0,
    right: -2,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: D.purple,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 3,
    borderWidth: 1.5,
    borderColor: "#fff",
  },
  notifBadgeText: {
    color: "#fff",
    fontSize: 9,
    fontWeight: "800",
  },
  profileBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: "#DFE5E7",
  },
  headerAvatar: { width: 28, height: 28, borderRadius: 14 },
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
    fontSize: 16,
    color: "#050505",
    paddingVertical: 0,
  },
  searchPlaceholder: {
    flex: 1,
    fontSize: 16,
    color: "#65676B",
  },
  listContent: { paddingBottom: 116 },
  footerFade: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 12,
  },
  loadMoreFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 16,
  },
  loadMoreText: {
    fontSize: 13,
    color: D.muted,
  },
  premiumWrap: { paddingHorizontal: 12, paddingTop: 10, paddingBottom: 4 },
  premiumCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    overflow: "hidden",
  },
  premiumIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#FFFFFF",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#DBDBDB",
    alignItems: "center",
    justifyContent: "center",
  },
  premiumTextWrap: { flex: 1, minWidth: 0 },
  premiumTitle: {
    fontSize: 11.5,
    fontWeight: "700",
    color: "#fff",
    marginBottom: 1,
  },
  premiumSubtitle: {
    fontSize: 10,
    color: "rgba(255,255,255,0.7)",
    fontWeight: "400",
    lineHeight: 14,
  },
  premiumBtn: {
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 10,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  premiumBtnText: {
    color: D.purple,
    fontSize: 10.5,
    fontWeight: "700",
  },
  stickySectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingTop: 4,
    backgroundColor: D.bg,
    zIndex: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: D.border,
  },
  feedTabs: {
    flex: 1,
    flexDirection: "row",
  },
  feedTab: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "transparent",
  },
  feedTabActive: {
    borderBottomColor: D.purple,
  },
  feedTabText: {
    fontSize: 15.5,
    fontWeight: "600",
    color: D.muted,
  },
  feedTabTextActive: {
    color: D.purple,
  },
  locationPrompt: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 16,
    marginTop: 8,
    marginBottom: 4,
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: D.purpleSoft,
  },
  locationPromptText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "600",
    color: D.black,
  },
  locationPromptBtn: {
    minWidth: 72,
    height: 32,
    paddingHorizontal: 14,
    borderRadius: 16,
    backgroundColor: btnBg(),
    alignItems: "center",
    justifyContent: "center",
  },
  locationPromptBtnText: { color: btnFg(), fontSize: 13, fontWeight: "700" },
  refreshHint: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 16,
    marginTop: 8,
    marginBottom: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: D.purpleSoft,
  },
  refreshHintText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "600",
    color: D.purple,
  },
  sectionLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: D.black,
  },
  filterBtn: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  filterBtnPressed: {
    opacity: 0.55,
  },
  listItem: {
    flexDirection: "row",
    paddingHorizontal: 16,
    paddingVertical: 12,
    alignItems: "center",
    backgroundColor: "transparent",
  },
  imageContainer: { position: "relative" },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: D.purpleSoft,
  },
  onlineStatus: {
    position: "absolute",
    bottom: 0,
    right: 0,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: "#78DE45",
    borderWidth: 2,
    borderColor: "#fff",
  },
  textContainer: {
    flex: 1,
    marginLeft: 12,
    justifyContent: "center",
    minWidth: 0,
    marginRight: 10,
  },
  nameRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  nameText: {
    flex: 1,
    fontSize: 17,
    fontWeight: "700",
    color: D.black,
  },
  metaText: {
    fontSize: 13.5,
    color: D.muted,
    fontWeight: "600",
    flexShrink: 0,
    marginRight: 8,
  },
  subtitleRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 2,
    gap: 8,
  },
  subtitleText: {
    fontSize: 14.5,
    color: D.muted,
    marginTop: 2,
  },
  onlineNowText: {
    color: D.black,
    fontWeight: "600",
  },
  matchBtn: {
    minWidth: 68,
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: "#9EC5F8",
    justifyContent: "center",
    alignItems: "center",
    flexShrink: 0,
    alignSelf: "center",
  },
  matchBtnLiked: {
    backgroundColor: "#E5E5EA",
  },
  matchBtnFriends: {
    backgroundColor: "#E5E5EA",
  },
  matchBtnText: {
    color: "#16162A",
    fontSize: 13.5,
    fontWeight: "600",
    letterSpacing: -0.1,
  },
  matchBtnTextLiked: {
    color: D.black,
  },
  separator: {
    height: 0,
  },
  emptyContainer: {
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 28,
    paddingBottom: 44,
    paddingHorizontal: 40,
    gap: 10,
  },
  emptyTitle: {
    fontSize: 19,
    fontWeight: "700",
    color: D.black,
    marginTop: 8,
  },
  emptyText: {
    fontSize: 15,
    color: D.muted,
    textAlign: "center",
    lineHeight: 21,
  },
  retryBtn: {
    marginTop: 16,
    backgroundColor: btnBg(),
    paddingHorizontal: 28,
    paddingVertical: 10,
    borderRadius: 8,
  },
  retryBtnText: {
    color: btnFg(),
    fontSize: 14,
    fontWeight: "700",
  },
  prefsOverlay: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  prefsDismissArea: {
    flex: 1,
  },
  prefsSheet: {
    width: "100%",
    maxWidth: 560,
    alignSelf: "center",
    backgroundColor: "#F2F2F7",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 16,
    paddingTop: 10,
    // paddingBottom set dynamically via useStableBottomInset (nav bar safe area)
  },
  prefsHandle: {
    alignSelf: "center",
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#C7C7CC",
    marginBottom: 14,
  },
  prefsTitle: {
    fontSize: 20,
    fontWeight: "700",
    color: "#000000",
    textAlign: "center",
    letterSpacing: -0.3,
  },
  prefsSub: {
    marginTop: 4,
    marginBottom: 18,
    fontSize: 13.5,
    color: "#8E8E93",
    textAlign: "center",
  },
  prefsSectionLabel: {
    fontSize: 12.5,
    fontWeight: "500",
    letterSpacing: 0.4,
    color: "#8E8E93",
    paddingHorizontal: 14,
    marginBottom: 8,
  },
  prefsChipCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 24,
    padding: 12,
    marginBottom: 16,
  },
  prefsChipRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 8,
    width: "100%",
  },
  prefsChip: {
    flex: 1,
    minWidth: 0,
    minHeight: 40,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 16,
    backgroundColor: "#F2F2F7",
    alignItems: "center",
    justifyContent: "center",
  },
  prefsChipOn: {
    backgroundColor: btnBg(),
  },
  prefsChipText: {
    fontSize: 15,
    fontWeight: "600",
    color: "#000000",
    textAlign: "center",
  },
  prefsChipTextOn: {
    color: btnFg(),
  },
  prefsSliderCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 24,
    overflow: "hidden",
  },
  prefsSliderDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "#E5E5EA",
    marginLeft: 18,
  },
  prefsSliderSection: {
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 12,
  },
  prefsSliderHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 6,
  },
  prefsSliderTitle: {
    fontSize: 16.5,
    fontWeight: "400",
    color: "#000000",
  },
  prefsSliderValue: {
    fontSize: 15.5,
    fontWeight: "400",
    color: "#8E8E93",
  },
  prefsSliderTrackHit: {
    height: 32,
    justifyContent: "center",
    marginHorizontal: 17,
  },
  prefsSliderInner: {
    position: "relative",
    justifyContent: "center",
  },
  prefsSliderTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: "#E5E5EA",
    overflow: "hidden",
  },
  prefsSliderFill: {
    height: "100%",
    backgroundColor: tc("#6750A4", "bg"),
    borderRadius: 3,
  },
  prefsSliderThumb: {
    position: "absolute",
    top: "50%",
    marginTop: -11,
    width: 34,
    height: 22,
    borderRadius: 11,
    backgroundColor: "#FFFFFF",
    ...Platform.select({
      ios: {
        shadowColor: "#000000",
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.2,
        shadowRadius: 4,
      },
      android: { elevation: 3 },
    }),
  },
  prefsFootnote: {
    fontSize: 13,
    color: "#8E8E93",
    paddingHorizontal: 14,
    marginTop: 8,
    marginBottom: 18,
  },
  prefsSaveBtn: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 52,
    backgroundColor: btnBg(),
    paddingVertical: 14,
    borderRadius: 24,
  },
  prefsSaveBtnText: {
    color: btnFg(),
    fontSize: 16.5,
    fontWeight: "600",
  },
}),
);

/** Unthemed slider thumb fill so the knob stays crisp white in dark mode. */
const fixedThumb = StyleSheet.create({
  white: {
    backgroundColor: "#FFFFFF",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(0,0,0,0.16)",
  },
});
