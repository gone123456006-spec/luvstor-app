import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  useFonts,
} from "@expo-google-fonts/inter";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import * as ImagePicker from "expo-image-picker";
import { useFocusEffect, useRouter } from "expo-router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
    ActionSheetIOS,
    ActivityIndicator,
    Alert,
    Animated,
    Easing,
    KeyboardAvoidingView,
    Modal,
    Platform,
    Pressable,
    ScrollView,
    StatusBar,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from "react-native";
import {
    SafeAreaView,
    useSafeAreaInsets,
} from "react-native-safe-area-context";
import CopyablePublicId from "../../components/CopyablePublicId";
import FooterTransparentFade from "../../components/FooterTransparentFade";
import MediaImage, { prefetchMedia } from "../../components/MediaImage";
import ProfileInfoModal from "../../components/ProfileInfoModal";
import ProfileInstagramSection from "../../components/ProfileInstagramSection";
import ProfilePhotoViewer from "../../components/ProfilePhotoViewer";
import WhatsAppAvatar, {
    getDisplayName,
} from "../../components/WhatsAppAvatar";
import { MAX_PROFILE_GALLERY } from "../../constants/profile";
import { useAuth } from "../../contexts/AuthContext";
import { useSocket } from "../../contexts/SocketContext";
import { apiRequest, getApiBase } from "../../utils/api";
import {
    getAuthToken,
    getCurrentAuthUser,
    getLocalProfile,
    saveLocalProfile,
} from "../../utils/auth";
import { durableMediaPathFromUrl, resolveMediaUrl } from "../../utils/media";
import { checkBio } from "../../utils/bioFilter";
import {
    getCachedProfile,
    preloadProfile,
    ProfileScreenSnapshot,
    updateCachedProfile,
} from "../../utils/profileCache";
import {
    followGenderChange,
    resolveShowMe,
    SHOW_ME_OPTIONS,
    showMeLabel,
} from "../../utils/showMe";
import { useLiveSubscriptionBadge } from "../../utils/subscriptions";
import { useTabBarOverlayInset } from "../../hooks/useTabBarOverlayInset";
import { openPlayStoreToRate } from "../../utils/rateApp";
import {
  SETTINGS_UI,
  SettingsCard,
  SettingsDivider,
  SettingsFootnote,
  settingsLayout,
  SettingsRow,
  SettingsSectionHeader,
} from "../../components/SettingsGroupedUI";
import {
  btnBg,
  btnFg,
  statusBarStyle,
  tc,
  themedPalette,
  themedStyles,
  themeState,
} from "../../utils/theme";

// ── Luvstor theme + iOS grouped inset-card layout ───────────
const WA = themedPalette({
  bg: "#F2F2F7",
  white: "#FFFFFF",
  text: "#000000",
  secondary: "#8E8E93",
  border: "#E5E5EA",
  teal: "#6750A4",
  green: "#6750A4",
  danger: "#FF4B6E",
  header: "#F2F2F7",
  accent: "#FF4B6E",
  primaryContainer: "#EADDFF",
});

const C = themedPalette({
  primary: "#6750A4",
  primaryContainer: "#EADDFF",
  surface: "#FFFFFF",
  surfaceVariant: "#E7E0EC",
  outline: "#79747E",
  outlineVariant: "#CAC4D0",
  onSurface: "#1C1B1F",
  onSurfaceVariant: "#49454F",
  accent: "#FF4B6E",
  accentLight: "#FFF0F2",
});

type IoniconName = keyof typeof Ionicons.glyphMap;
type MciName = keyof typeof MaterialCommunityIcons.glyphMap;

const INTEREST_OPTIONS: { label: string; icon: IoniconName }[] = [
  { label: "Travel", icon: "airplane-outline" },
  { label: "Music", icon: "musical-notes-outline" },
  { label: "Fitness", icon: "barbell-outline" },
  { label: "Cooking", icon: "restaurant-outline" },
  { label: "Art", icon: "color-palette-outline" },
  { label: "Gaming", icon: "game-controller-outline" },
  { label: "Movies", icon: "film-outline" },
  { label: "Photography", icon: "camera-outline" },
  { label: "Reading", icon: "book-outline" },
  { label: "Dancing", icon: "sparkles-outline" },
  { label: "Nature", icon: "leaf-outline" },
  { label: "Coffee", icon: "cafe-outline" },
  { label: "Yoga", icon: "body-outline" },
  { label: "Sports", icon: "football-outline" },
  { label: "Pets", icon: "paw-outline" },
  { label: "Food", icon: "fast-food-outline" },
  { label: "Cycling", icon: "bicycle-outline" },
  { label: "Hiking", icon: "trail-sign-outline" },
  { label: "Cricket", icon: "baseball-outline" },
  { label: "Singing", icon: "mic-outline" },
  { label: "Fashion", icon: "shirt-outline" },
  { label: "Tech", icon: "laptop-outline" },
  { label: "Startups", icon: "rocket-outline" },
  { label: "Podcasts", icon: "headset-outline" },
  { label: "Writing", icon: "create-outline" },
  { label: "Road Trips", icon: "car-sport-outline" },
  { label: "Beaches", icon: "sunny-outline" },
  { label: "Nightlife", icon: "wine-outline" },
];

const GOAL_OPTIONS: { label: string; icon: IoniconName }[] = [
  { label: "Long-term relationship", icon: "heart-outline" },
  { label: "Casual dating", icon: "wine-outline" },
  { label: "Friendship", icon: "people-outline" },
  { label: "Just vibes", icon: "happy-outline" },
  { label: "See where it goes", icon: "compass-outline" },
  { label: "Meaningful connection", icon: "heart-circle-outline" },
  { label: "Chat & chill", icon: "chatbubble-ellipses-outline" },
  { label: "Friends first", icon: "hand-left-outline" },
  { label: "Exploring", icon: "walk-outline" },
  { label: "Open to possibilities", icon: "star-outline" },
  { label: "Life partner", icon: "diamond-outline" },
  { label: "Coffee & conversations", icon: "cafe-outline" },
  { label: "Weekend hangout", icon: "sparkles-outline" },
  { label: "Travel buddy", icon: "airplane-outline" },
  { label: "Late-night talks", icon: "moon-outline" },
  { label: "Activity partner", icon: "flash-outline" },
];

const GENDER_EDIT_OPTIONS: {
  label: "Man" | "Woman" | "Other";
  subtitle: string;
  icon: MciName;
  tint: string;
  badgeBg: string;
}[] = [
  {
    label: "Man",
    subtitle: "Identify as a man",
    icon: "gender-male",
    tint: "#2563EB",
    badgeBg: "#EFF6FF",
  },
  {
    label: "Woman",
    subtitle: "Identify as a woman",
    icon: "gender-female",
    tint: "#DB2777",
    badgeBg: "#FDF2F8",
  },
  {
    label: "Other",
    subtitle: "Non-binary or prefer to self-describe",
    icon: "gender-non-binary",
    tint: "#7C3AED",
    badgeBg: "#F5F3FF",
  },
];

const DISTANCE_EDIT_OPTIONS = [1, 5, 10, 25, 50, 100];

const RELIGION_OPTIONS: { label: string; icon: IoniconName }[] = [
  { label: "Hindu", icon: "sparkles-outline" },
  { label: "Muslim", icon: "moon-outline" },
  { label: "Christian", icon: "heart-outline" },
  { label: "Sikh", icon: "ribbon-outline" },
  { label: "Buddhist", icon: "leaf-outline" },
  { label: "Jain", icon: "prism-outline" },
  { label: "Jewish", icon: "star-outline" },
  { label: "Spiritual", icon: "planet-outline" },
  { label: "Agnostic", icon: "compass-outline" },
  { label: "Atheist", icon: "bulb-outline" },
  { label: "Other", icon: "ellipsis-horizontal-circle-outline" },
  { label: "Prefer not to say", icon: "eye-off-outline" },
];

const MARITAL_STATUS_OPTIONS: { label: string; icon: IoniconName }[] = [
  { label: "Single", icon: "person-outline" },
  { label: "Divorced", icon: "heart-dislike-outline" },
  { label: "Separated", icon: "walk-outline" },
  { label: "Widowed", icon: "flower-outline" },
  { label: "In an open relationship", icon: "people-outline" },
  { label: "It’s complicated", icon: "compass-outline" },
  { label: "Prefer not to say", icon: "eye-off-outline" },
];

const LANGUAGE_OPTIONS: string[] = [
  "English",
  "Hindi",
  "Bengali",
  "Tamil",
  "Telugu",
  "Marathi",
  "Gujarati",
  "Kannada",
  "Malayalam",
  "Punjabi",
  "Urdu",
  "Odia",
  "Assamese",
  "Spanish",
  "French",
  "German",
  "Japanese",
  "Korean",
  "Arabic",
  "Other",
];

const EDUCATION_OPTIONS: { label: string; icon: IoniconName }[] = [
  { label: "High school", icon: "book-outline" },
  { label: "Diploma", icon: "ribbon-outline" },
  { label: "Undergraduate", icon: "school-outline" },
  { label: "Bachelor’s degree", icon: "school-outline" },
  { label: "Master’s degree", icon: "school-outline" },
  { label: "MBA", icon: "business-outline" },
  { label: "PhD / Doctorate", icon: "bulb-outline" },
  { label: "Medical / MD", icon: "medkit-outline" },
  { label: "Law / LLB", icon: "scale-outline" },
  { label: "Trade / Vocational", icon: "construct-outline" },
  { label: "Currently studying", icon: "pencil-outline" },
  { label: "Other", icon: "ellipsis-horizontal-circle-outline" },
];

const PROFESSION_SUGGESTIONS: { label: string; icon: IoniconName }[] = [
  { label: "Student", icon: "school-outline" },
  { label: "Software Engineer", icon: "code-slash-outline" },
  { label: "Designer", icon: "brush-outline" },
  { label: "Doctor", icon: "medkit-outline" },
  { label: "Entrepreneur", icon: "rocket-outline" },
  { label: "Marketing", icon: "megaphone-outline" },
  { label: "Finance", icon: "trending-up-outline" },
  { label: "Teacher", icon: "book-outline" },
  { label: "Content Creator", icon: "videocam-outline" },
  { label: "Artist", icon: "color-palette-outline" },
  { label: "Lawyer", icon: "scale-outline" },
  { label: "Business", icon: "business-outline" },
  { label: "Freelancer", icon: "laptop-outline" },
];

export default function ProfileScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const tabClearance = useTabBarOverlayInset();
  const { sessionVersion } = useAuth();
  const { bumpProfileLocal } = useSocket();
  const initialSnapshot = React.useMemo(() => getCachedProfile(), []);
  const [profile, setProfile] = useState<any>(initialSnapshot?.profile ?? null);
  const [safetyVisible, setSafetyVisible] = useState(false);
  const [supportVisible, setSupportVisible] = useState(false);
  const [supportTab, setSupportTab] = useState<"faq" | "ticket">("faq");
  const [expandedFaq, setExpandedFaq] = useState<number | null>(null);
  const [ticketSubject, setTicketSubject] = useState("");
  const [ticketDescription, setTicketDescription] = useState("");
  const [ticketCategory, setTicketCategory] = useState("Account");
  const supportScrollRef = useRef<any>(null);
  const [photoOptionsVisible, setPhotoOptionsVisible] = useState(false);
  /** All DP UI stays on Edit Profile: menu → remove confirm → notice */
  const [photoSheetStep, setPhotoSheetStep] = useState<
    "menu" | "remove" | "notice"
  >("menu");
  const [photoSheetNotice, setPhotoSheetNotice] = useState<{
    title: string;
    message: string;
  } | null>(null);
  const photoSheetAnim = useRef(new Animated.Value(0)).current;
  const photoSheetClosingRef = useRef(false);
  /** Open DP sheet after Edit Profile finishes presenting */
  const pendingPhotoSheetRef = useRef(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [editVisible, setEditVisible] = useState(false);
  const [infoVisible, setInfoVisible] = useState(false);
  const [editName, setEditName] = useState("");
  const [editBio, setEditBio] = useState("");
  const [editAge, setEditAge] = useState("");
  const [editGender, setEditGender] = useState("");
  const [editShowMe, setEditShowMe] = useState("");
  const [editHeight, setEditHeight] = useState("");
  const [editGoal, setEditGoal] = useState("");
  const [editDistance, setEditDistance] = useState(10);
  const [editInterests, setEditInterests] = useState<string[]>([]);
  const [editReligion, setEditReligion] = useState("");
  const [editMaritalStatus, setEditMaritalStatus] = useState("");
  const [editLanguages, setEditLanguages] = useState<string[]>([]);
  const [editEducation, setEditEducation] = useState("");
  const [editProfession, setEditProfession] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [editFocusedField, setEditFocusedField] = useState<
    "name" | "age" | "height" | "bio" | "profession" | null
  >(null);
  const [editFontsLoaded] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
  });
  const cpLabelFont = editFontsLoaded
    ? { fontFamily: "Inter_600SemiBold" }
    : { fontWeight: "600" as const };
  const cpMediumFont = editFontsLoaded
    ? { fontFamily: "Inter_500Medium" }
    : { fontWeight: "500" as const };
  const cpRegularFont = editFontsLoaded
    ? { fontFamily: "Inter_400Regular" }
    : { fontWeight: "400" as const };
  /** Local/server preview for Edit Profile DP (shows instantly while uploading). */
  const [editPhotoUri, setEditPhotoUri] = useState<string | null>(null);

  // Posts gallery (up to 6) — independent from DP + cover
  const [gallery, setGallery] = useState<string[]>(
    initialSnapshot?.gallery ?? [],
  );
  const [coverPhoto, setCoverPhoto] = useState<string>(
    initialSnapshot?.coverPhoto ?? initialSnapshot?.profile?.coverPhoto ?? "",
  );
  const [coverBusy, setCoverBusy] = useState(false);
  const coverBusyRef = useRef(false);
  const coverPhotoRef = useRef(coverPhoto);
  coverPhotoRef.current = coverPhoto;
  /** After a successful cover save, ignore empty server snapshots briefly */
  const coverStickyUntilRef = useRef(0);
  /** After Edit → Done, ignore older cache/API snapshots so fields don't snap back */
  const profileWriteAtRef = useRef(0);
  const [coverOptionsVisible, setCoverOptionsVisible] = useState(false);
  const [gallerySlotBusy, setGallerySlotBusy] = useState<number | null>(null);
  const [gallerySlot, setGallerySlot] = useState<number>(0);
  const [galleryOptionsVisible, setGalleryOptionsVisible] = useState(false);
  const [subscriptionBadge, setSubscriptionBadge] = useState<string | null>(
    initialSnapshot?.subscriptionBadge ?? null,
  );
  const [subscriptionExpiresAt, setSubscriptionExpiresAt] = useState<
    string | null
  >(initialSnapshot?.subscriptionExpiresAt ?? null);
  const liveSubscriptionBadge = useLiveSubscriptionBadge(
    subscriptionBadge,
    subscriptionExpiresAt,
  );
  const [photoViewerVisible, setPhotoViewerVisible] = useState(false);
  const [photoViewerIndex, setPhotoViewerIndex] = useState(0);
  const [photoViewerUris, setPhotoViewerUris] = useState<string[]>([]);
  const [photoViewerTitle, setPhotoViewerTitle] = useState("Photos");

  const [activeSafetyTab, setActiveSafetyTab] = useState<"tips" | "checklist">(
    "tips",
  );
  const [checklistItems, setChecklistItems] = useState<string[]>([]);

  const CHECKLIST_OPTIONS = [
    { key: "public", text: "Meet in a crowded public space (like a cafe) ☕" },
    {
      key: "friend",
      text: "Let a friend know where you are going & share details 📍",
    },
    {
      key: "transport",
      text: "Have your own transport arranged (Uber/car/transit) 🚗",
    },
    {
      key: "privacy",
      text: "Keep your personal details (address, handles) private 🔒",
    },
    {
      key: "instinct",
      text: "Trust your gut feeling & leave if you feel uncomfortable 💯",
    },
  ];

  const toggleChecklistItem = (key: string) => {
    setChecklistItems((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  // ── Image URL helpers ──
  const toAbsolute = (url?: string | null) => {
    if (!url) return "";
    return resolveMediaUrl(url) || url;
  };

  /** Server stores relative `/api/media/{id}` (or legacy `/uploads/...`). */
  const toRelative = (url?: string | null) => {
    if (!url) return "";
    const clean = String(url).trim().split("?")[0];
    if (
      clean.startsWith("file://") ||
      clean.startsWith("content://") ||
      clean.startsWith("data:")
    ) {
      return "";
    }
    return durableMediaPathFromUrl(clean) || "";
  };

  /** Upload a local image, returns the server-relative `/api/media/{id}` url. */
  const uploadImage = async (uri: string): Promise<string | null> => {
    const token = await getAuthToken();
    if (!token) {
      Alert.alert("Error", "Please log in to upload photo");
      return null;
    }
    const { uploadImageDurable } = await import("../../utils/uploadMedia");
    return uploadImageDurable(uri, token);
  };

  // ── Photo Upload Functions ──
  const uploadPhotoToBackend = async (uri: string) => {
    try {
      setUploadingPhoto(true);
      // Show picked image on Edit Profile immediately
      setEditPhotoUri(uri);

      const token = await getAuthToken();
      if (!token) {
        Alert.alert("Error", "Please log in to upload photo");
        setEditPhotoUri(null);
        setUploadingPhoto(false);
        return null;
      }

      const url = await uploadImage(uri);
      if (!url) {
        setEditPhotoUri(null);
        setUploadingPhoto(false);
        return null;
      }

      // Prefer relative path — resolve at display time against current API host
      const absoluteUrl = toAbsolute(url);
      const busted = absoluteUrl
        ? `${absoluteUrl.split("?")[0]}?t=${Date.now()}`
        : uri;

      // Update profile with new photo URL on backend
      await apiRequest("/api/users/me", token, {
        method: "PUT",
        body: JSON.stringify({ photo: url }),
      });

      // Update local profile immediately (store relative when possible)
      const authUser = await getCurrentAuthUser();
      if (authUser?.email) {
        const currentProfile = await getLocalProfile(authUser.email);
        await saveLocalProfile(authUser.email, {
          ...currentProfile,
          photo: toRelative(url) || url,
        });
      }

      // Keep local file as display until remote is ready — never blank the DP
      const displayPhoto = busted || uri;
      setProfile((prev: any) =>
        prev ? { ...prev, photo: displayPhoto } : prev,
      );
      const prevSnap = getCachedProfile();
      updateCachedProfile({
        profile: {
          ...(prevSnap?.profile || profile || {}),
          photo: displayPhoto,
        } as any,
      });
      setEditPhotoUri(displayPhoto);

      if (authUser) {
        bumpProfileLocal({
          userId: String(authUser.id || profile?.id || ""),
          name: profile?.name,
          photo: displayPhoto,
          gender: profile?.gender,
        });
      }

      setUploadingPhoto(false);
      return busted;
    } catch (error: any) {
      console.error("Upload error:", error);
      setEditPhotoUri(null);
      if (editVisible) {
        showDpNotice(
          "Upload Error",
          error?.message || "Failed to upload photo",
        );
      } else {
        Alert.alert("Upload Error", error?.message || "Failed to upload photo");
      }
      setUploadingPhoto(false);
      return null;
    }
  };

  const showDpNotice = (title: string, message: string) => {
    // DP notices only as Edit Profile bottom sheet — never Profile AppAlert
    setPhotoSheetNotice({ title, message });
    setPhotoSheetStep("notice");
    if (!editVisible) {
      pendingPhotoSheetRef.current = true;
      return;
    }
    photoSheetClosingRef.current = false;
    photoSheetAnim.setValue(0);
    setPhotoOptionsVisible(true);
  };

  const openPhotoSheet = useCallback(() => {
    if (!editVisible) {
      pendingPhotoSheetRef.current = true;
      return;
    }
    photoSheetClosingRef.current = false;
    setPhotoSheetNotice(null);
    setPhotoSheetStep("menu");
    photoSheetAnim.setValue(0);
    setPhotoOptionsVisible(true);
  }, [editVisible, photoSheetAnim]);

  const closePhotoSheet = useCallback(() => {
    if (photoSheetClosingRef.current) return;
    photoSheetClosingRef.current = true;
    Animated.timing(photoSheetAnim, {
      toValue: 0,
      duration: 220,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) {
        setPhotoOptionsVisible(false);
        setPhotoSheetStep("menu");
        setPhotoSheetNotice(null);
        photoSheetClosingRef.current = false;
      }
    });
  }, [photoSheetAnim]);

  useEffect(() => {
    if (!editVisible) {
      setPhotoOptionsVisible(false);
      return;
    }
    if (pendingPhotoSheetRef.current) {
      pendingPhotoSheetRef.current = false;
      photoSheetClosingRef.current = false;
      photoSheetAnim.setValue(0);
      setPhotoOptionsVisible(true);
    }
  }, [editVisible, photoSheetAnim]);

  useEffect(() => {
    if (!(editVisible && photoOptionsVisible)) return;
    photoSheetClosingRef.current = false;
    photoSheetAnim.setValue(0);
    Animated.spring(photoSheetAnim, {
      toValue: 1,
      damping: 18,
      stiffness: 220,
      mass: 0.85,
      useNativeDriver: true,
    }).start();
  }, [editVisible, photoOptionsVisible, photoSheetAnim]);

  const handlePhotoPress = () => {
    openPhotoSheet();
  };

  const takePhoto = async () => {
    setPhotoOptionsVisible(false);
    photoSheetAnim.setValue(0);
    photoSheetClosingRef.current = false;
    setPhotoSheetStep("menu");

    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== "granted") {
      showDpNotice(
        "Permission needed",
        "Please allow camera access to take photos",
      );
      return;
    }

    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 1,
    });

    if (!result.canceled && result.assets[0]) {
      const localUri = result.assets[0].uri;
      setEditPhotoUri(localUri);
      const photoUrl = await uploadPhotoToBackend(localUri);
      if (!photoUrl) {
        showDpNotice(
          "Upload failed",
          "Failed to upload photo. Please try again.",
        );
      }
    }
  };

  const chooseFromGallery = async () => {
    setPhotoOptionsVisible(false);
    photoSheetAnim.setValue(0);
    photoSheetClosingRef.current = false;
    setPhotoSheetStep("menu");

    if (Platform.OS === "ios") {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== "granted") {
        showDpNotice("Permission needed", "Please allow photo library access");
        return;
      }
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 1,
    });

    if (!result.canceled && result.assets[0]) {
      const localUri = result.assets[0].uri;
      setEditPhotoUri(localUri);
      const photoUrl = await uploadPhotoToBackend(localUri);
      if (!photoUrl) {
        showDpNotice(
          "Upload failed",
          "Failed to upload photo. Please try again.",
        );
      }
    }
  };

  const removePhoto = () => {
    // Stay on Edit page — same bottom sheet, confirm step
    setPhotoSheetStep("remove");
  };

  const confirmRemovePhoto = async () => {
    try {
      const token = await getAuthToken();
      if (!token) {
        showDpNotice("Error", "Please sign in again");
        return;
      }

      await apiRequest("/api/users/me", token, {
        method: "PUT",
        body: JSON.stringify({ photo: "" }),
      });

      const authUser = await getCurrentAuthUser();
      if (authUser?.email) {
        const currentProfile = await getLocalProfile(authUser.email);
        await saveLocalProfile(authUser.email, {
          ...currentProfile,
          photo: "",
        });
      }
      setProfile((prev: any) => (prev ? { ...prev, photo: "" } : prev));
      setEditPhotoUri(null);
      updateCachedProfile({
        profile: {
          ...(getCachedProfile()?.profile || {}),
          photo: "",
        } as any,
      });
      if (authUser) {
        bumpProfileLocal({
          userId: String(authUser.id || profile?.id || ""),
          name: profile?.name,
          photo: "",
          gender: profile?.gender,
        });
      }
      closePhotoSheet();
    } catch {
      showDpNotice("Error", "Failed to remove photo");
    }
  };

  const showPhotoViewer = (uris: string[], index: number, title = "Photos") => {
    if (!uris.length) return;
    setPhotoViewerUris(uris);
    setPhotoViewerIndex(Math.min(Math.max(index, 0), uris.length - 1));
    setPhotoViewerTitle(title);
    setPhotoViewerVisible(true);
  };

  const viewPhoto = () => {
    setPhotoOptionsVisible(false);
    photoSheetAnim.setValue(0);
    const avatar = editPhotoUri || profile?.photo;
    if (!avatar) return;
    const uris = gallery.filter(Boolean);
    const idx = uris.findIndex(
      (uri) => String(uri).split("?")[0] === String(avatar).split("?")[0],
    );
    if (idx >= 0) {
      showPhotoViewer(uris, idx, "Profile photo");
      return;
    }
    showPhotoViewer([avatar], 0, "Profile photo");
  };

  // ── Cover (independent from DP + posts) ───────────────────────
  const displayCoverUrl = (url?: string | null) => {
    if (!url) return "";
    return resolveMediaUrl(url) || toAbsolute(url) || url;
  };

  const persistCover = async (next: string) => {
    const token = await getAuthToken();
    if (!token) throw new Error("Please log in");
    const relative = toRelative(next);
    const display = displayCoverUrl(relative || next);
    const res: any = await apiRequest("/api/users/me", token, {
      method: "PUT",
      body: JSON.stringify({ coverPhoto: relative }),
    });
    const saved =
      typeof res?.profile?.coverPhoto === "string"
        ? res.profile.coverPhoto
        : relative;
    const savedDisplay = displayCoverUrl(saved) || display;
    const authUser = await getCurrentAuthUser();
    if (authUser?.email) {
      const current = await getLocalProfile(authUser.email);
      await saveLocalProfile(authUser.email, {
        ...current,
        coverPhoto: saved || relative,
      });
    }
    updateCachedProfile({
      coverPhoto: savedDisplay,
      profile: {
        ...(getCachedProfile()?.profile || profile || {}),
        coverPhoto: saved || relative,
      } as any,
    });
    coverPhotoRef.current = savedDisplay;
    setCoverPhoto(savedDisplay);
    setProfile((prev: any) =>
      prev ? { ...prev, coverPhoto: saved || relative } : prev,
    );
    coverStickyUntilRef.current = Date.now() + 20_000;
    const myId = String(profile?.userId || authUser?.id || "");
    if (myId) {
      bumpProfileLocal({
        userId: myId,
        publicId: profile?.publicId,
        coverPhoto: saved || relative,
        photo: profile?.photo,
        name: profile?.name,
      });
    }
    return savedDisplay;
  };

  const pickCoverImage = async (fromCamera: boolean) => {
    setCoverOptionsVisible(false);
    if (fromCamera) {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (permission.status !== "granted") {
        Alert.alert(
          "Permission needed",
          "Please allow camera access to take photos",
        );
        return;
      }
    } else if (Platform.OS === "ios") {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (permission.status !== "granted") {
        Alert.alert("Permission needed", "Please allow photo library access");
        return;
      }
    }
    const pickerOptions: ImagePicker.ImagePickerOptions = {
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: [16, 9],
      quality: 0.9,
    };
    const result = fromCamera
      ? await ImagePicker.launchCameraAsync(pickerOptions)
      : await ImagePicker.launchImageLibraryAsync(pickerOptions);
    if (result.canceled || !result.assets?.[0]) return;

    const localUri = result.assets[0].uri;
    coverBusyRef.current = true;
    setCoverBusy(true);
    // Instant local preview so cover is visible immediately
    coverPhotoRef.current = localUri;
    setCoverPhoto(localUri);
    try {
      const url = await uploadImage(localUri);
      if (!url) throw new Error("Upload failed");
      await persistCover(url);
    } catch (e: any) {
      coverPhotoRef.current = "";
      setCoverPhoto("");
      Alert.alert("Upload failed", e?.message || "Please try again.");
    } finally {
      coverBusyRef.current = false;
      setCoverBusy(false);
    }
  };

  const removeCoverPhoto = () => {
    setCoverOptionsVisible(false);
    Alert.alert("Remove cover", "Remove your cover photo?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: async () => {
          coverBusyRef.current = true;
          coverStickyUntilRef.current = 0;
          coverPhotoRef.current = "";
          setCoverPhoto("");
          try {
            await persistCover("");
          } catch {
            Alert.alert("Error", "Could not remove cover");
          } finally {
            coverBusyRef.current = false;
          }
        },
      },
    ]);
  };

  const viewCoverPhoto = () => {
    setCoverOptionsVisible(false);
    if (!coverPhoto) return;
    const uri = displayCoverUrl(coverPhoto);
    showPhotoViewer([uri], 0, "Cover photo");
  };

  const openCoverOptions = () => {
    if (Platform.OS === "ios") {
      const hasCover = !!coverPhoto;
      const options = hasCover
        ? [
            "View Cover",
            "Replace with Camera",
            "Replace from Library",
            "Remove Cover",
            "Cancel",
          ]
        : ["Take Photo", "Choose from Library", "Cancel"];
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options,
          cancelButtonIndex: hasCover ? 4 : 2,
          destructiveButtonIndex: hasCover ? 3 : -1,
        },
        (buttonIndex) => {
          if (hasCover) {
            if (buttonIndex === 0) viewCoverPhoto();
            else if (buttonIndex === 1) pickCoverImage(true);
            else if (buttonIndex === 2) pickCoverImage(false);
            else if (buttonIndex === 3) removeCoverPhoto();
          } else {
            if (buttonIndex === 0) pickCoverImage(true);
            else if (buttonIndex === 1) pickCoverImage(false);
          }
        },
      );
    } else {
      setCoverOptionsVisible(true);
    }
  };

  // ── Posts gallery (max 6) — independent from cover + DP ──
  const persistGallery = async (next: string[]) => {
    const token = await getAuthToken();
    if (!token) throw new Error("Not logged in");
    const relative = next
      .map(toRelative)
      .filter(Boolean);

    // Don't wipe server photos if we only have local previews still uploading
    if (!relative.length && next.some((u) => String(u).startsWith("file:"))) {
      throw new Error("Photo is still uploading — try again in a moment");
    }

    const res = await apiRequest("/api/users/me", token, {
      method: "PUT",
      body: JSON.stringify({ photos: relative }),
    });

    // Prefer server-confirmed paths (authoritative after sanitize)
    const savedRelative = Array.isArray(res?.photos)
      ? (res.photos as string[])
          .map(toRelative)
          .filter(Boolean)
      : Array.isArray(res?.profile?.photos)
        ? (res.profile.photos as string[])
            .map(toRelative)
            .filter(Boolean)
        : relative;

    const savedDisplay = savedRelative.map((u) => toAbsolute(u) || u);
    setGallery(savedDisplay);
    const prevSnap = getCachedProfile();
    updateCachedProfile({
      gallery: savedDisplay,
      profile: {
        ...(prevSnap?.profile || {}),
        photos: savedRelative,
      } as any,
    });

    const authUser = await getCurrentAuthUser();
    if (authUser?.email) {
      const current = await getLocalProfile(authUser.email);
      await saveLocalProfile(authUser.email, {
        ...current,
        photos: savedRelative,
      });
    }

    return savedDisplay;
  };

  const pickGalleryImage = async (index: number, fromCamera: boolean) => {
    setGalleryOptionsVisible(false);

    if (fromCamera) {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (permission.status !== "granted") {
        Alert.alert(
          "Permission needed",
          "Please allow camera access to take photos",
        );
        return;
      }
    } else if (Platform.OS === "ios") {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (permission.status !== "granted") {
        Alert.alert("Permission needed", "Please allow photo library access");
        return;
      }
    }

    const pickerOptions: ImagePicker.ImagePickerOptions = {
      mediaTypes: ["images"],
      allowsEditing: true,
      quality: 0.85,
    };
    const result = fromCamera
      ? await ImagePicker.launchCameraAsync(pickerOptions)
      : await ImagePicker.launchImageLibraryAsync(pickerOptions);

    if (result.canceled || !result.assets?.[0]) return;

    const localUri = result.assets[0].uri;
    const previousRemote = gallery[index] || "";
    setGallerySlotBusy(index);
    // Show the picked image immediately (file://) — don't wait on upload
    setGallery((prev) => {
      const optimistic = [...prev];
      while (optimistic.length <= index) optimistic.push("");
      optimistic[index] = localUri;
      return optimistic.filter(Boolean).slice(0, MAX_PROFILE_GALLERY);
    });
    try {
      const url = await uploadImage(localUri);
      if (!url) throw new Error("Upload failed");

      const remote = toAbsolute(url) || url;
      let compact: string[] = [];
      setGallery((prev) => {
        const next = [...prev];
        while (next.length <= index) next.push("");
        next[index] = remote;
        compact = next.filter(Boolean).slice(0, MAX_PROFILE_GALLERY);
        return compact;
      });
      await persistGallery(compact);
    } catch (e: any) {
      // Never leave file:// as the "post" — others can't see device URIs
      setGallery((prev) => {
        const next = [...prev];
        const idx = next.findIndex((u) => u === localUri);
        if (idx >= 0) {
          if (
            previousRemote &&
            !previousRemote.startsWith("file:") &&
            !previousRemote.startsWith("content:")
          ) {
            next[idx] = previousRemote;
          } else {
            next.splice(idx, 1);
          }
        }
        return next.filter(Boolean).slice(0, MAX_PROFILE_GALLERY);
      });
      Alert.alert("Upload failed", e?.message || "Please try again.");
    } finally {
      setGallerySlotBusy(null);
    }
  };

  const removeGalleryPhoto = (index: number) => {
    setGalleryOptionsVisible(false);
    Alert.alert("Remove photo", "Remove this photo from your profile?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: async () => {
          const previous = [...gallery];
          const next = gallery.filter((_, i) => i !== index);
          setGallery(next);
          const prevSnap = getCachedProfile();
          updateCachedProfile({
            gallery: next,
            profile: {
              ...(prevSnap?.profile || {}),
              photos: next.map(toRelative).filter(Boolean),
            } as any,
          });
          try {
            await persistGallery(next);
          } catch {
            setGallery(previous);
            updateCachedProfile({
              gallery: previous,
              profile: {
                ...(getCachedProfile()?.profile || {}),
                photos: previous
                  .map(toRelative)
                  .filter(Boolean),
              } as any,
            });
            Alert.alert("Error", "Could not remove photo");
          }
        },
      },
    ]);
  };

  const openPhotoViewer = (index: number) => {
    if (!gallery[index]) return;
    const uris = gallery.filter(Boolean);
    const startIndex = uris.indexOf(gallery[index]);
    showPhotoViewer(uris, startIndex >= 0 ? startIndex : 0, "Photos");
  };

  const openGalleryOptions = (index: number) => {
    setGallerySlot(index);

    if (Platform.OS === "ios") {
      const hasPhoto = !!gallery[index];
      const options = hasPhoto
        ? [
            "Replace with Camera",
            "Replace from Library",
            "Remove Photo",
            "Cancel",
          ]
        : ["Take Photo", "Choose from Library", "Cancel"];

      ActionSheetIOS.showActionSheetWithOptions(
        {
          options,
          cancelButtonIndex: hasPhoto ? 3 : 2,
          destructiveButtonIndex: hasPhoto ? 2 : -1,
        },
        (buttonIndex) => {
          if (hasPhoto) {
            if (buttonIndex === 0) pickGalleryImage(index, true);
            else if (buttonIndex === 1) pickGalleryImage(index, false);
            else if (buttonIndex === 2) removeGalleryPhoto(index);
          } else {
            if (buttonIndex === 0) pickGalleryImage(index, true);
            else if (buttonIndex === 1) pickGalleryImage(index, false);
          }
        },
      );
    } else {
      setGalleryOptionsVisible(true);
    }
  };

  const handleGallerySlotPress = (index: number) => {
    if (gallery[index]) {
      openPhotoViewer(index);
      return;
    }
    openGalleryOptions(index);
  };

  const handleGallerySlotLongPress = (index: number) => {
    if (!gallery[index]) return;
    openGalleryOptions(index);
  };

  const openEditProfile = () => {
    setEditName(profile?.name || "");
    setEditBio(profile?.bio || "");
    setEditAge(
      profile?.age != null && Number(profile.age) > 0
        ? String(profile.age)
        : "",
    );
    setEditGender(profile?.gender || "");
    setEditShowMe(resolveShowMe(profile?.gender, profile?.showMe) || "");
    setEditHeight(
      profile?.height != null && Number(profile.height) > 0
        ? String(profile.height)
        : "",
    );
    setEditGoal(profile?.relationshipGoal || "");
    const dist = Number(profile?.distance);
    setEditDistance(Number.isFinite(dist) && dist > 0 ? Math.round(dist) : 10);
    setEditInterests(
      Array.isArray(profile?.interests)
        ? profile.interests.filter((i: string) => typeof i === "string")
        : [],
    );
    setEditReligion(profile?.religion || "");
    setEditMaritalStatus(profile?.maritalStatus || "");
    setEditLanguages(
      Array.isArray(profile?.languages)
        ? profile.languages.filter((l: string) => typeof l === "string")
        : [],
    );
    setEditEducation(profile?.education || "");
    setEditProfession(profile?.profession || "");
    setEditPhotoUri(null);
    setEditVisible(true);
  };

  const toggleEditInterest = (label: string) => {
    setEditInterests((prev) =>
      prev.includes(label) ? prev.filter((i) => i !== label) : [...prev, label],
    );
  };

  const toggleEditLanguage = (lang: string) => {
    setEditLanguages((prev) =>
      prev.includes(lang)
        ? prev.filter((l) => l !== lang)
        : prev.length < 12
          ? [...prev, lang]
          : prev,
    );
  };

  const saveEditProfile = async () => {
    const name = editName.trim();
    const bioCheck = checkBio(editBio);
    if (!bioCheck.ok) {
      Alert.alert("About Me", bioCheck.error);
      return;
    }
    const bio = bioCheck.bio;
    const ageNum = editAge.trim() ? parseInt(editAge.trim(), 10) : null;
    const heightNum = editHeight.trim()
      ? parseInt(editHeight.trim(), 10)
      : null;
    const gender = editGender.trim();
    const showMe = editShowMe.trim() || resolveShowMe(gender, "");
    const relationshipGoal = editGoal.trim();
    const interests = editInterests.slice(0, 16);
    const distance = editDistance;
    const religion = editReligion.trim();
    const maritalStatus = editMaritalStatus.trim();
    const languages = editLanguages
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 12);
    const education = editEducation.trim();
    const profession = editProfession.trim();

    if (!name) {
      Alert.alert("Name required", "Please enter your name.");
      return;
    }
    if (bio.length > 300) {
      Alert.alert(
        "About Me too long",
        "Please keep About Me under 300 characters.",
      );
      return;
    }
    if (
      ageNum != null &&
      (!Number.isFinite(ageNum) || ageNum < 18 || ageNum > 100)
    ) {
      Alert.alert("Invalid age", "Please enter an age between 18 and 100.");
      return;
    }
    if (
      heightNum != null &&
      (!Number.isFinite(heightNum) || heightNum < 100 || heightNum > 250)
    ) {
      Alert.alert(
        "Invalid height",
        "Please enter height between 100 and 250 cm.",
      );
      return;
    }
    if (!Number.isFinite(distance) || distance < 1 || distance > 500) {
      Alert.alert("Invalid distance", "Please pick a discovery distance.");
      return;
    }
    if (interests.length < 1) {
      Alert.alert("Interests", "Please select at least 1 interest.");
      return;
    }

    setSavingEdit(true);
    try {
      const token = await getAuthToken();
      if (!token) {
        Alert.alert("Error", "Please sign in again.");
        return;
      }

      const payload: Record<string, unknown> = {
        name,
        bio,
        gender,
        showMe,
        relationshipGoal,
        interests,
        distance,
        height: heightNum,
        religion,
        maritalStatus,
        languages,
        education,
        profession,
      };
      if (ageNum != null) payload.age = ageNum;

      const previous = profile;
      const next = {
        ...(profile || {}),
        name,
        bio,
        age: ageNum ?? profile?.age ?? null,
        gender,
        showMe,
        height: heightNum,
        relationshipGoal,
        interests,
        distance,
        religion,
        maritalStatus,
        languages,
        education,
        profession,
      };

      // Paint the profile page immediately, then persist — never wait on session refresh
      const writeAt = Date.now();
      profileWriteAtRef.current = writeAt;
      setProfile(next);
      const prevSnap = getCachedProfile();
      updateCachedProfile({
        profile: {
          ...(prevSnap?.profile || profile || {}),
          ...next,
        } as any,
      });
      setEditPhotoUri(null);
      setEditVisible(false);

      try {
        await apiRequest("/api/users/me", token, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
      } catch (saveErr) {
        profileWriteAtRef.current = 0;
        setProfile(previous);
        if (prevSnap) {
          updateCachedProfile({ profile: prevSnap.profile as any });
        }
        setEditVisible(true);
        throw saveErr;
      }

      const authUser = await getCurrentAuthUser();
      if (authUser?.email) {
        const current = (await getLocalProfile(authUser.email)) || {};
        await saveLocalProfile(authUser.email, {
          ...current,
          name,
          bio,
          age: ageNum ?? current.age ?? null,
          gender,
          showMe,
          height: heightNum,
          relationshipGoal,
          interests,
          distance,
          religion,
          maritalStatus,
          languages,
          education,
          profession,
        });
      }

      bumpProfileLocal({
        userId: String(authUser?.id || profile?.userId || ""),
        publicId: profile?.publicId || "",
        name,
        bio,
        photo: profile?.photo || "",
        photos: Array.isArray(profile?.photos) ? profile.photos : [],
        age: ageNum ?? profile?.age ?? null,
        gender,
        height: heightNum,
        interests,
        relationshipGoal,
      });
    } catch (e: any) {
      Alert.alert("Could not save", e?.message || "Please try again.");
    } finally {
      setSavingEdit(false);
    }
  };

  const applyProfileSnapshot = useCallback(
    (snapshot: ProfileScreenSnapshot) => {
      if (coverBusyRef.current) return;
      const incomingAt = snapshot.at || 0;
      if (incomingAt && incomingAt < profileWriteAtRef.current) {
        setProfile((prev: any) => {
          if (!prev) return snapshot.profile;
          if (!snapshot.profile) return prev;
          return {
            ...snapshot.profile,
            name: prev.name,
            bio: prev.bio,
            age: prev.age,
            gender: prev.gender,
            showMe: prev.showMe,
            height: prev.height,
            relationshipGoal: prev.relationshipGoal,
            interests: prev.interests,
            distance: prev.distance,
          };
        });
      } else {
        setProfile(snapshot.profile);
      }
      setGallery(snapshot.gallery);
      const raw = snapshot.coverPhoto || snapshot.profile?.coverPhoto || "";
      const next = displayCoverUrl(raw);
      const sticky =
        Date.now() < coverStickyUntilRef.current && !!coverPhotoRef.current;
      // Prefer any real cover; never wipe with empty while sticky/local exists
      if (next) {
        coverPhotoRef.current = next;
        setCoverPhoto(next);
      } else if (!sticky && !coverPhotoRef.current) {
        setCoverPhoto("");
      }
      setSubscriptionBadge(snapshot.subscriptionBadge);
      setSubscriptionExpiresAt(snapshot.subscriptionExpiresAt);

      // Warm disk cache so DP / cover / posts stay visible offline once loaded
      prefetchMedia(snapshot.profile?.photo);
      prefetchMedia(next || raw);
      for (const uri of snapshot.gallery || []) prefetchMedia(uri);
    },
    [],
  );

  // Fetch profile when tab focuses; use preloaded cache first.
  useFocusEffect(
    useCallback(() => {
      if (coverBusyRef.current) return;
      const cached = getCachedProfile();
      if (cached && (cached.at || 0) >= profileWriteAtRef.current) {
        applyProfileSnapshot(cached);
      }

      // Soft refresh — force only if cache is empty / very stale
      void preloadProfile({ force: !cached }).then((snapshot) => {
        if (snapshot && !coverBusyRef.current) {
          applyProfileSnapshot(snapshot);
        }
      });

      // Direct /me cover sync — at most once per minute while hopping tabs
      void (async () => {
        try {
          const now = Date.now();
          const last = (globalThis as any).__luvstorProfileMeAt || 0;
          if (now - last < 60_000 && cached?.profile?.coverPhoto) return;
          (globalThis as any).__luvstorProfileMeAt = now;

          const token = await getAuthToken();
          if (!token || coverBusyRef.current) return;
          const me: any = await apiRequest("/api/users/me", token);
          const raw = typeof me?.coverPhoto === "string" ? me.coverPhoto : "";
          if (!raw) return;
          const next = displayCoverUrl(raw);
          if (!next || coverBusyRef.current) return;
          coverPhotoRef.current = next;
          setCoverPhoto(next);
          setProfile((prev: any) =>
            prev ? { ...prev, coverPhoto: raw } : prev,
          );
          updateCachedProfile({
            coverPhoto: next,
            profile: {
              ...(getCachedProfile()?.profile || {}),
              coverPhoto: raw,
            } as any,
          });
          prefetchMedia(next);
        } catch {
          /* ignore — snapshot path still runs */
        }
      })();
    }, [sessionVersion, applyProfileSnapshot]),
  );

  const isPhotoVerified =
    !!profile?.photoVerification?.photoVerified ||
    profile?.photoVerification?.status === "approved";
  const brandBg = tc("#6750A4", "bg");

  const coverHeight = 148 + Math.max(insets.top, 0);
  const coverUri =
    displayCoverUrl(coverPhoto) || displayCoverUrl(profile?.coverPhoto) || "";

  return (
    <View style={styles.root}>
    <SafeAreaView style={styles.container} edges={["left", "right"]}>
      <StatusBar barStyle="light-content" />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(tabClearance + 28, 120) },
        ]}
        style={styles.scrollView}
        bounces={false}
        overScrollMode="never"
      >
        {/* ── Cover + Avatar (independent sections) ── */}
        <View style={styles.coverBlock}>
          <View style={[styles.coverWrap, { height: coverHeight }]}>
            {coverUri ? (
              <MediaImage
                uri={coverPhoto || profile?.coverPhoto || coverUri}
                style={{ width: "100%", height: coverHeight }}
                contentFit="cover"
                cachePolicy="memory-disk"
              />
            ) : (
              <LinearGradient
                colors={["#370372", "#1C1B1F"]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={{ width: "100%", height: coverHeight }}
              />
            )}
            <TouchableOpacity
              style={StyleSheet.absoluteFill}
              activeOpacity={1}
              onPress={openCoverOptions}
              disabled={coverBusy}
            />
            <TouchableOpacity
              style={[styles.coverEditBtn, styles.profileEditBtn]}
              onPress={openEditProfile}
              activeOpacity={0.8}
            >
              <Ionicons name="pencil" size={11} color="#fff" />
              <Text style={styles.coverEditText}>Edit</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.coverEditBtn, styles.coverAddBtn]}
              onPress={openCoverOptions}
              activeOpacity={0.85}
              disabled={coverBusy}
            >
              {coverBusy ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <>
                  <Ionicons name="camera" size={11} color="#fff" />
                  <Text style={styles.coverEditText}>
                    {coverUri ? "Edit cover" : "Add cover"}
                  </Text>
                </>
              )}
            </TouchableOpacity>
          </View>

          <View style={styles.avatarBlock}>
            <TouchableOpacity
              style={styles.avatarWrap}
              onPress={() => {
                if (editPhotoUri || profile?.photo) {
                  viewPhoto();
                  return;
                }
                // DP add/edit only on Edit Profile — never Profile-tab alerts
                pendingPhotoSheetRef.current = true;
                openEditProfile();
              }}
              activeOpacity={0.85}
              disabled={uploadingPhoto}
            >
              <WhatsAppAvatar
                photo={editPhotoUri || profile?.photo}
                name={profile?.name}
                publicId={profile?.publicId}
                size={78}
                badge={liveSubscriptionBadge}
                badgeExpiresAt={subscriptionExpiresAt}
                photoVerified={
                  !!profile?.photoVerification?.photoVerified ||
                  profile?.photoVerification?.status === "approved"
                }
              />
              {uploadingPhoto ? (
                <View style={styles.uploadingOverlay}>
                  <ActivityIndicator size="small" color="#fff" />
                </View>
              ) : null}
            </TouchableOpacity>
            <View style={styles.userNameRow}>
              <Text style={styles.userName}>
                {getDisplayName(profile?.name, profile?.publicId)}
                {profile?.age ? `, ${profile.age}` : ""}
              </Text>
              {profile?.photoVerification?.photoVerified ||
              profile?.photoVerification?.status === "approved" ? (
                <Ionicons
                  name="shield-checkmark"
                  size={18}
                  color="#22C55E"
                  style={{ marginLeft: 4 }}
                />
              ) : null}
            </View>
            <CopyablePublicId
              publicId={profile?.publicId}
              name={getDisplayName(profile?.name, profile?.publicId)}
            />
          </View>
        </View>

        <View style={settingsLayout.contentWrap}>
          <SettingsCard style={styles.sectionCard}>
            <ProfileInstagramSection
              bio={profile?.bio}
              relationshipGoal={profile?.relationshipGoal}
              interests={profile?.interests}
              gallery={gallery}
              maxSlots={MAX_PROFILE_GALLERY}
              manageGallery
              gallerySlotBusy={gallerySlotBusy}
              onPhotoPress={handleGallerySlotPress}
              onPhotoLongPress={handleGallerySlotLongPress}
              onEditPress={openEditProfile}
              onInfoPress={() => setInfoVisible(true)}
            />
          </SettingsCard>

          {/* ── Grouped Profile Menus ── */}
          <SettingsSectionHeader title="Account & perks" />
          <SettingsCard>
            <SettingsRow
              icon="settings"
              iconBg={brandBg}
              label="Settings"
              subtitle="Account, notifications, theme, privacy"
              onPress={() => router.push("/settings" as any)}
              showChevron
            />
            <SettingsDivider inset="icon" />
            <SettingsRow
              icon="card"
              iconBg="#FF4B6E"
              label="Subscription"
              value={liveSubscriptionBadge || undefined}
              subtitle={
                !liveSubscriptionBadge ? "Upgrade for extra perks" : undefined
              }
              onPress={() => router.push("/subscription" as any)}
              showChevron
            />
            <SettingsDivider inset="icon" />
            <SettingsRow
              icon="shield-checkmark"
              iconBg="#34C759"
              label="Photo verification"
              value={isPhotoVerified ? "Verified" : "Verify"}
              onPress={() => router.push("/photo-verify" as any)}
              showChevron
            />
            <SettingsDivider inset="icon" />
            <SettingsRow
              icon="gift"
              iconBg="#7C3AED"
              label="Refer & Get 50 Tokens"
              onPress={() => router.push("/refer" as any)}
              showChevron
            />
          </SettingsCard>

          <SettingsSectionHeader title="Support & safety" />
          <SettingsCard>
            <SettingsRow
              icon="shield-checkmark"
              iconBg="#34C759"
              label="Safety Center"
              onPress={() => router.push("/safety-center" as any)}
              showChevron
            />
            <SettingsDivider inset="icon" />
            <SettingsRow
              icon="help-circle"
              iconBg="#0A84FF"
              label="Help & Support"
              onPress={() => router.push("/help-support" as any)}
              showChevron
            />
            <SettingsDivider inset="icon" />
            <SettingsRow
              icon="star"
              iconBg="#FF9500"
              label="Rate us"
              onPress={() => void openPlayStoreToRate()}
              showChevron
            />
          </SettingsCard>

          <SettingsFootnote>
            Manage your profile details, subscription, verification, and app
            preferences.
          </SettingsFootnote>
        </View>
      </ScrollView>

      {/* ── Edit Profile (matches Create Profile UI) — DP sheets live inside this page ── */}
      <Modal
        animationType="slide"
        visible={editVisible}
        onRequestClose={() => {
          if (savingEdit) return;
          setPhotoOptionsVisible(false);
          setPhotoSheetStep("menu");
          setPhotoSheetNotice(null);
          setEditPhotoUri(null);
          setEditFocusedField(null);
          setEditVisible(false);
        }}
        presentationStyle="fullScreen"
        statusBarTranslucent
      >
        <View
          style={[
            styles.cpEditRoot,
            themeState.dark && { backgroundColor: "#0F0F0F" },
          ]}
        >
          <StatusBar barStyle={statusBarStyle()} />

          {/* Floating header — matches create-profile.tsx */}
          <View
            style={[
              styles.cpEditHeaderSafe,
              themeState.dark && { backgroundColor: "#0F0F0F" },
              { paddingTop: Math.max(insets.top, 8) + 4 },
            ]}
          >
            <View style={styles.cpEditHeader}>
              <TouchableOpacity
                onPress={() => {
                  if (savingEdit) return;
                  setPhotoOptionsVisible(false);
                  setPhotoSheetStep("menu");
                  setPhotoSheetNotice(null);
                  setEditPhotoUri(null);
                  setEditFocusedField(null);
                  setEditVisible(false);
                }}
                hitSlop={8}
                disabled={savingEdit}
                activeOpacity={0.78}
                style={styles.cpEditBackCircle}
                accessibilityRole="button"
                accessibilityLabel="Back"
              >
                <Ionicons
                  name="chevron-back"
                  size={20}
                  color={tc("#111111", "fg")}
                />
              </TouchableOpacity>

              <Text style={[styles.cpEditTitle, cpLabelFont]}>
                Edit profile
              </Text>

              <TouchableOpacity
                onPress={saveEditProfile}
                hitSlop={8}
                disabled={savingEdit}
                activeOpacity={0.82}
                style={[
                  styles.cpEditDonePill,
                  savingEdit && { opacity: 0.6 },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Done"
              >
                {savingEdit ? (
                  <ActivityIndicator size="small" color="#16162A" />
                ) : (
                  <Text style={[styles.cpEditDoneText, cpLabelFont]}>Done</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>

          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === "ios" ? "padding" : undefined}
          >
            <ScrollView
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={[
                styles.cpEditScroll,
                {
                  paddingBottom:
                    Math.max(insets.bottom, 14) +
                    (Platform.OS === "android" ? 10 : 4) +
                    92,
                },
              ]}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.cpEditCol}>
                {/* Avatar preview + iridescent "Change photo" pill (create-profile photo step) */}
                <View style={styles.cpEditAvatarBlock}>
                  <TouchableOpacity
                    activeOpacity={0.9}
                    onPress={() => !savingEdit && handlePhotoPress()}
                    disabled={savingEdit || uploadingPhoto}
                    style={styles.cpEditAvatarTap}
                    accessibilityRole="button"
                    accessibilityLabel={
                      editPhotoUri || profile?.photo
                        ? "Change profile photo"
                        : "Add profile photo"
                    }
                  >
                    <View style={styles.cpEditAvatarCircle}>
                      <WhatsAppAvatar
                        key={editPhotoUri || profile?.photo || "no-photo"}
                        photo={editPhotoUri || profile?.photo || null}
                        name={editName || profile?.name || "You"}
                        publicId={profile?.publicId}
                        size={126}
                      />
                      {uploadingPhoto ? (
                        <View
                          style={styles.cpEditAvatarBusy}
                          pointerEvents="none"
                        >
                          <ActivityIndicator color="#fff" size="small" />
                        </View>
                      ) : null}
                    </View>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => !savingEdit && handlePhotoPress()}
                    activeOpacity={0.84}
                    disabled={savingEdit || uploadingPhoto}
                    style={styles.cpIridescentShadow}
                  >
                    <LinearGradient
                      colors={["#C5D6FA", "#DDD6FE", "#D5EEDB", "#F5CFA8"]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={styles.cpIridescentBorder}
                    >
                      <View style={styles.cpIridescentInner}>
                        <Text style={styles.cpPillEmoji}>📷</Text>
                        <Text style={[styles.cpPillLabel, cpLabelFont]}>
                          {editPhotoUri || profile?.photo
                            ? "Change photo"
                            : "Choose photo"}
                        </Text>
                      </View>
                    </LinearGradient>
                  </TouchableOpacity>

                  <CopyablePublicId
                    publicId={profile?.publicId}
                    name={
                      editName ||
                      getDisplayName(profile?.name, profile?.publicId)
                    }
                    style={styles.igEditIdRow}
                  />
                </View>

                {/* Double-rim soft-filled inputs (matches create-profile.tsx) */}
                <View style={styles.cpSection}>
                  <Text style={[styles.cpFieldLabel, cpLabelFont]}>
                    First name
                  </Text>
                  <View
                    style={[
                      styles.cpInputOuter,
                      {
                        borderColor:
                          editFocusedField === "name" ||
                          editName.trim().length > 0
                            ? themeState.dark
                              ? "#717171"
                              : "#4A4A4F"
                            : themeState.dark
                              ? "#383838"
                              : "#B8BCC4",
                      },
                    ]}
                  >
                    <View style={styles.cpInputInner}>
                      <TextInput
                        style={[
                          styles.cpTextInput,
                          editName.trim().length > 0
                            ? cpLabelFont
                            : cpMediumFont,
                        ]}
                        value={editName}
                        onChangeText={setEditName}
                        placeholder="First name"
                        placeholderTextColor={tc("#8E8E93", "fg")}
                        maxLength={50}
                        autoCapitalize="words"
                        editable={!savingEdit}
                        onFocus={() => setEditFocusedField("name")}
                        onBlur={() => setEditFocusedField(null)}
                      />
                    </View>
                  </View>
                </View>

                <View style={styles.cpRowTwoCol}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.cpFieldLabel, cpLabelFont]}>Age</Text>
                    <View
                      style={[
                        styles.cpInputOuter,
                        {
                          borderColor:
                            editFocusedField === "age" ||
                            editAge.trim().length > 0
                              ? themeState.dark
                                ? "#717171"
                                : "#4A4A4F"
                              : themeState.dark
                                ? "#383838"
                                : "#B8BCC4",
                        },
                      ]}
                    >
                      <View style={styles.cpInputInner}>
                        <TextInput
                          style={[
                            styles.cpTextInput,
                            editAge.trim().length > 0
                              ? cpLabelFont
                              : cpMediumFont,
                          ]}
                          value={editAge}
                          onChangeText={(t) =>
                            setEditAge(t.replace(/[^0-9]/g, "").slice(0, 3))
                          }
                          placeholder="18+"
                          placeholderTextColor={tc("#8E8E93", "fg")}
                          keyboardType="number-pad"
                          maxLength={3}
                          editable={!savingEdit}
                          onFocus={() => setEditFocusedField("age")}
                          onBlur={() => setEditFocusedField(null)}
                        />
                      </View>
                    </View>
                  </View>

                  <View style={{ flex: 1 }}>
                    <Text style={[styles.cpFieldLabel, cpLabelFont]}>
                      Height (cm)
                    </Text>
                    <View
                      style={[
                        styles.cpInputOuter,
                        {
                          borderColor:
                            editFocusedField === "height" ||
                            editHeight.trim().length > 0
                              ? themeState.dark
                                ? "#717171"
                                : "#4A4A4F"
                              : themeState.dark
                                ? "#383838"
                                : "#B8BCC4",
                        },
                      ]}
                    >
                      <View style={styles.cpInputInner}>
                        <TextInput
                          style={[
                            styles.cpTextInput,
                            editHeight.trim().length > 0
                              ? cpLabelFont
                              : cpMediumFont,
                          ]}
                          value={editHeight}
                          onChangeText={(t) =>
                            setEditHeight(t.replace(/[^0-9]/g, "").slice(0, 3))
                          }
                          placeholder="e.g. 172"
                          placeholderTextColor={tc("#8E8E93", "fg")}
                          keyboardType="number-pad"
                          maxLength={3}
                          editable={!savingEdit}
                          onFocus={() => setEditFocusedField("height")}
                          onBlur={() => setEditFocusedField(null)}
                        />
                      </View>
                    </View>
                  </View>
                </View>

                <View style={styles.cpSection}>
                  <Text style={[styles.cpFieldLabel, cpLabelFont]}>
                    About you
                  </Text>
                  <View
                    style={[
                      styles.cpInputOuter,
                      {
                        borderColor:
                          editFocusedField === "bio" ||
                          editBio.trim().length > 0
                            ? themeState.dark
                              ? "#717171"
                              : "#4A4A4F"
                            : themeState.dark
                              ? "#383838"
                              : "#B8BCC4",
                      },
                    ]}
                  >
                    <View
                      style={[styles.cpInputInner, styles.cpInputInnerMultiline]}
                    >
                      <TextInput
                        style={[
                          styles.cpTextInput,
                          styles.cpTextMultiline,
                          editBio.trim().length > 0
                            ? cpRegularFont
                            : cpMediumFont,
                        ]}
                        value={editBio}
                        onChangeText={setEditBio}
                        placeholder="Write a short bio about yourself..."
                        placeholderTextColor={tc("#8E8E93", "fg")}
                        maxLength={300}
                        multiline
                        textAlignVertical="top"
                        editable={!savingEdit}
                        onFocus={() => setEditFocusedField("bio")}
                        onBlur={() => setEditFocusedField(null)}
                      />
                    </View>
                  </View>
                  <Text style={[styles.cpCharCount, cpRegularFont]}>
                    {editBio.length}/300
                  </Text>
                </View>

                {/* Gender cards with tinted icons + sky-blue checkmark */}
                <View style={styles.cpSection}>
                  <Text style={[styles.cpSectionTitle, cpLabelFont]}>
                    Gender
                  </Text>
                  <View style={styles.cpRefCardList}>
                    {GENDER_EDIT_OPTIONS.map((g) => {
                      const selected = editGender === g.label;
                      return (
                        <TouchableOpacity
                          key={g.label}
                          activeOpacity={0.84}
                          disabled={savingEdit}
                          onPress={() => {
                            if (savingEdit) return;
                            setEditShowMe((prev) =>
                              followGenderChange(editGender, prev, g.label),
                            );
                            setEditGender(g.label);
                          }}
                          accessibilityRole="radio"
                          accessibilityState={{ selected }}
                          style={[
                            styles.cpRefCard,
                            selected && [
                              styles.cpRefCardSelected,
                              themeState.dark && { borderColor: "#FFFFFF" },
                            ],
                          ]}
                        >
                          <View style={styles.cpRefCardLeft}>
                            <View
                              style={[
                                styles.cpGenderAvatar,
                                {
                                  backgroundColor: themeState.dark
                                    ? `${g.tint}2B`
                                    : g.badgeBg,
                                },
                              ]}
                            >
                              <MaterialCommunityIcons
                                name={g.icon}
                                size={26}
                                color={g.tint}
                              />
                            </View>
                            <View style={styles.cpRefCardTextWrap}>
                              <Text style={[styles.cpRefCardTitle, cpLabelFont]}>
                                {g.label}
                              </Text>
                              <Text
                                style={[styles.cpRefCardSub, cpRegularFont]}
                              >
                                {g.subtitle}
                              </Text>
                            </View>
                          </View>
                          <View
                            style={[
                              styles.cpSkyCheckCircle,
                              selected
                                ? styles.cpSkyCheckCircleActive
                                : styles.cpSkyCheckCircleIdle,
                            ]}
                          >
                            {selected ? (
                              <Ionicons
                                name="checkmark"
                                size={16}
                                color="#16162A"
                              />
                            ) : null}
                          </View>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                {/* Show me cards with sky-blue checkmark */}
                <View style={styles.cpSection}>
                  <Text style={[styles.cpSectionTitle, cpLabelFont]}>
                    Show me
                  </Text>
                  <Text style={[styles.cpSectionSub, cpRegularFont]}>
                    Nearby will only show people who match this
                  </Text>
                  <View style={styles.cpRefCardList}>
                    {SHOW_ME_OPTIONS.map((option) => {
                      const selected = editShowMe === option.value;
                      return (
                        <TouchableOpacity
                          key={option.value}
                          activeOpacity={0.84}
                          disabled={savingEdit}
                          onPress={() =>
                            !savingEdit && setEditShowMe(option.value)
                          }
                          accessibilityRole="radio"
                          accessibilityState={{ selected }}
                          style={[
                            styles.cpRefCard,
                            styles.cpRefCardCompact,
                            selected && [
                              styles.cpRefCardSelected,
                              themeState.dark && { borderColor: "#FFFFFF" },
                            ],
                          ]}
                        >
                          <Text style={[styles.cpRefCardTitle, cpLabelFont]}>
                            {option.label}
                          </Text>
                          <View
                            style={[
                              styles.cpSkyCheckCircle,
                              selected
                                ? styles.cpSkyCheckCircleActive
                                : styles.cpSkyCheckCircleIdle,
                            ]}
                          >
                            {selected ? (
                              <Ionicons
                                name="checkmark"
                                size={16}
                                color="#16162A"
                              />
                            ) : null}
                          </View>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                {/* Religion — floating monochrome pills */}
                <View style={styles.cpSection}>
                  <Text style={[styles.cpSectionTitle, cpLabelFont]}>
                    Religion
                  </Text>
                  <View style={styles.cpMonoPillsGrid}>
                    {RELIGION_OPTIONS.map(({ label, icon }) => {
                      const selected = editReligion === label;
                      return (
                        <TouchableOpacity
                          key={label}
                          activeOpacity={0.82}
                          disabled={savingEdit}
                          onPress={() =>
                            !savingEdit &&
                            setEditReligion(selected ? "" : label)
                          }
                          accessibilityRole="radio"
                          accessibilityState={{ selected }}
                          style={[
                            styles.cpMonoPill,
                            selected && [
                              styles.cpMonoPillSelected,
                              themeState.dark && {
                                backgroundColor: "#FFFFFF",
                                borderColor: "#FFFFFF",
                              },
                            ],
                          ]}
                        >
                          <Ionicons
                            name={icon}
                            size={17}
                            color={selected ? btnFg() : tc("#111111", "fg")}
                          />
                          <Text
                            style={[
                              styles.cpMonoPillText,
                              cpMediumFont,
                              {
                                color: selected ? btnFg() : tc("#111111", "fg"),
                              },
                            ]}
                          >
                            {label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                {/* Relationship status — floating monochrome pills */}
                <View style={styles.cpSection}>
                  <Text style={[styles.cpSectionTitle, cpLabelFont]}>
                    Relationship status
                  </Text>
                  <View style={styles.cpMonoPillsGrid}>
                    {MARITAL_STATUS_OPTIONS.map(({ label, icon }) => {
                      const selected = editMaritalStatus === label;
                      return (
                        <TouchableOpacity
                          key={label}
                          activeOpacity={0.82}
                          disabled={savingEdit}
                          onPress={() =>
                            !savingEdit &&
                            setEditMaritalStatus(selected ? "" : label)
                          }
                          accessibilityRole="radio"
                          accessibilityState={{ selected }}
                          style={[
                            styles.cpMonoPill,
                            selected && [
                              styles.cpMonoPillSelected,
                              themeState.dark && {
                                backgroundColor: "#FFFFFF",
                                borderColor: "#FFFFFF",
                              },
                            ],
                          ]}
                        >
                          <Ionicons
                            name={icon}
                            size={17}
                            color={selected ? btnFg() : tc("#111111", "fg")}
                          />
                          <Text
                            style={[
                              styles.cpMonoPillText,
                              cpMediumFont,
                              {
                                color: selected ? btnFg() : tc("#111111", "fg"),
                              },
                            ]}
                          >
                            {label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                {/* Languages known — floating monochrome pills (multi-select) */}
                <View style={styles.cpSection}>
                  <Text style={[styles.cpSectionTitle, cpLabelFont]}>
                    Languages known
                  </Text>
                  <Text style={[styles.cpSectionSub, cpRegularFont]}>
                    Select all that apply
                  </Text>
                  <View style={styles.cpMonoPillsGrid}>
                    {LANGUAGE_OPTIONS.map((lang) => {
                      const selected = editLanguages.includes(lang);
                      return (
                        <TouchableOpacity
                          key={lang}
                          activeOpacity={0.82}
                          disabled={savingEdit}
                          onPress={() =>
                            !savingEdit && toggleEditLanguage(lang)
                          }
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: selected }}
                          style={[
                            styles.cpMonoPill,
                            selected && [
                              styles.cpMonoPillSelected,
                              themeState.dark && {
                                backgroundColor: "#FFFFFF",
                                borderColor: "#FFFFFF",
                              },
                            ],
                          ]}
                        >
                          <Ionicons
                            name={
                              selected
                                ? "checkmark-outline"
                                : "language-outline"
                            }
                            size={17}
                            color={selected ? btnFg() : tc("#111111", "fg")}
                          />
                          <Text
                            style={[
                              styles.cpMonoPillText,
                              cpMediumFont,
                              {
                                color: selected ? btnFg() : tc("#111111", "fg"),
                              },
                            ]}
                          >
                            {lang}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                {/* Education — floating monochrome pills */}
                <View style={styles.cpSection}>
                  <Text style={[styles.cpSectionTitle, cpLabelFont]}>
                    Education
                  </Text>
                  <View style={styles.cpMonoPillsGrid}>
                    {EDUCATION_OPTIONS.map(({ label, icon }) => {
                      const selected = editEducation === label;
                      return (
                        <TouchableOpacity
                          key={label}
                          activeOpacity={0.82}
                          disabled={savingEdit}
                          onPress={() =>
                            !savingEdit &&
                            setEditEducation(selected ? "" : label)
                          }
                          accessibilityRole="radio"
                          accessibilityState={{ selected }}
                          style={[
                            styles.cpMonoPill,
                            selected && [
                              styles.cpMonoPillSelected,
                              themeState.dark && {
                                backgroundColor: "#FFFFFF",
                                borderColor: "#FFFFFF",
                              },
                            ],
                          ]}
                        >
                          <Ionicons
                            name={icon}
                            size={17}
                            color={selected ? btnFg() : tc("#111111", "fg")}
                          />
                          <Text
                            style={[
                              styles.cpMonoPillText,
                              cpMediumFont,
                              {
                                color: selected ? btnFg() : tc("#111111", "fg"),
                              },
                            ]}
                          >
                            {label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                {/* Profession — double-rim input + quick-pick pills */}
                <View style={styles.cpSection}>
                  <Text style={[styles.cpSectionTitle, cpLabelFont]}>
                    Profession
                  </Text>
                  <View
                    style={[
                      styles.cpInputOuter,
                      {
                        borderColor:
                          editFocusedField === "profession" ||
                          editProfession.trim().length > 0
                            ? themeState.dark
                              ? "#717171"
                              : "#4A4A4F"
                            : themeState.dark
                              ? "#383838"
                              : "#B8BCC4",
                        marginBottom: 12,
                      },
                    ]}
                  >
                    <View style={styles.cpInputInner}>
                      <TextInput
                        style={[
                          styles.cpTextInput,
                          editProfession.trim().length > 0
                            ? cpLabelFont
                            : cpMediumFont,
                        ]}
                        value={editProfession}
                        onChangeText={setEditProfession}
                        placeholder="e.g. Software Engineer, Student"
                        placeholderTextColor={tc("#8E8E93", "fg")}
                        maxLength={80}
                        editable={!savingEdit}
                        onFocus={() => setEditFocusedField("profession")}
                        onBlur={() => setEditFocusedField(null)}
                      />
                    </View>
                  </View>
                  <View style={styles.cpMonoPillsGrid}>
                    {PROFESSION_SUGGESTIONS.map(({ label, icon }) => {
                      const selected =
                        editProfession.trim().toLowerCase() ===
                        label.toLowerCase();
                      return (
                        <TouchableOpacity
                          key={label}
                          activeOpacity={0.82}
                          disabled={savingEdit}
                          onPress={() =>
                            !savingEdit &&
                            setEditProfession(selected ? "" : label)
                          }
                          accessibilityRole="radio"
                          accessibilityState={{ selected }}
                          style={[
                            styles.cpMonoPill,
                            selected && [
                              styles.cpMonoPillSelected,
                              themeState.dark && {
                                backgroundColor: "#FFFFFF",
                                borderColor: "#FFFFFF",
                              },
                            ],
                          ]}
                        >
                          <Ionicons
                            name={icon}
                            size={17}
                            color={selected ? btnFg() : tc("#111111", "fg")}
                          />
                          <Text
                            style={[
                              styles.cpMonoPillText,
                              cpMediumFont,
                              {
                                color: selected ? btnFg() : tc("#111111", "fg"),
                              },
                            ]}
                          >
                            {label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                {/* Looking for — floating monochrome pills */}
                <View style={styles.cpSection}>
                  <Text style={[styles.cpSectionTitle, cpLabelFont]}>
                    Looking for
                  </Text>
                  <Text style={[styles.cpSectionSub, cpRegularFont]}>
                    Pick one
                  </Text>
                  <View style={styles.cpMonoPillsGrid}>
                    {GOAL_OPTIONS.map(({ label, icon }) => {
                      const selected = editGoal === label;
                      return (
                        <TouchableOpacity
                          key={label}
                          activeOpacity={0.82}
                          disabled={savingEdit}
                          onPress={() => !savingEdit && setEditGoal(label)}
                          accessibilityRole="radio"
                          accessibilityState={{ selected }}
                          style={[
                            styles.cpMonoPill,
                            selected && [
                              styles.cpMonoPillSelected,
                              themeState.dark && {
                                backgroundColor: "#FFFFFF",
                                borderColor: "#FFFFFF",
                              },
                            ],
                          ]}
                        >
                          <Ionicons
                            name={icon}
                            size={17}
                            color={selected ? btnFg() : tc("#111111", "fg")}
                          />
                          <Text
                            style={[
                              styles.cpMonoPillText,
                              cpMediumFont,
                              {
                                color: selected ? btnFg() : tc("#111111", "fg"),
                              },
                            ]}
                          >
                            {label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                {/* Discovery distance — floating monochrome pills */}
                <View style={styles.cpSection}>
                  <Text style={[styles.cpSectionTitle, cpLabelFont]}>
                    Discovery distance
                  </Text>
                  <View style={styles.cpMonoPillsGrid}>
                    {DISTANCE_EDIT_OPTIONS.map((km) => {
                      const selected = editDistance === km;
                      return (
                        <TouchableOpacity
                          key={km}
                          activeOpacity={0.82}
                          disabled={savingEdit}
                          onPress={() => !savingEdit && setEditDistance(km)}
                          accessibilityRole="radio"
                          accessibilityState={{ selected }}
                          style={[
                            styles.cpMonoPill,
                            selected && [
                              styles.cpMonoPillSelected,
                              themeState.dark && {
                                backgroundColor: "#FFFFFF",
                                borderColor: "#FFFFFF",
                              },
                            ],
                          ]}
                        >
                          <Ionicons
                            name="location-outline"
                            size={17}
                            color={selected ? btnFg() : tc("#111111", "fg")}
                          />
                          <Text
                            style={[
                              styles.cpMonoPillText,
                              cpMediumFont,
                              {
                                color: selected ? btnFg() : tc("#111111", "fg"),
                              },
                            ]}
                          >
                            {km} km
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                {/* Interests — floating monochrome pills with icons */}
                <View style={styles.cpSection}>
                  <Text style={[styles.cpSectionTitle, cpLabelFont]}>
                    Interests
                  </Text>
                  <Text style={[styles.cpSectionSub, cpRegularFont]}>
                    Pick at least 1 to help matches connect with you
                  </Text>
                  <View style={styles.cpMonoPillsGrid}>
                    {INTEREST_OPTIONS.map(({ label, icon }) => {
                      const selected = editInterests.includes(label);
                      return (
                        <TouchableOpacity
                          key={label}
                          activeOpacity={0.82}
                          disabled={savingEdit}
                          onPress={() =>
                            !savingEdit && toggleEditInterest(label)
                          }
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: selected }}
                          style={[
                            styles.cpMonoPill,
                            selected && [
                              styles.cpMonoPillSelected,
                              themeState.dark && {
                                backgroundColor: "#FFFFFF",
                                borderColor: "#FFFFFF",
                              },
                            ],
                          ]}
                        >
                          <Ionicons
                            name={icon}
                            size={17}
                            color={selected ? btnFg() : tc("#111111", "fg")}
                          />
                          <Text
                            style={[
                              styles.cpMonoPillText,
                              cpMediumFont,
                              {
                                color: selected ? btnFg() : tc("#111111", "fg"),
                              },
                            ]}
                          >
                            {label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              </View>
            </ScrollView>
          </KeyboardAvoidingView>

          {/* Sticky sky-blue pill CTA (matches create-profile.tsx) */}
          <View
            pointerEvents="box-none"
            style={[
              styles.cpBottomBar,
              {
                paddingBottom:
                  Math.max(insets.bottom, 14) +
                  (Platform.OS === "android" ? 10 : 4),
              },
            ]}
          >
            <FooterTransparentFade
              lightRgb="255, 255, 255"
              darkRgb="15, 15, 15"
              topExtend={30}
            />
            <View style={styles.cpBottomBarInner}>
              <TouchableOpacity
                onPress={saveEditProfile}
                disabled={savingEdit}
                activeOpacity={0.85}
                style={[
                  styles.cpPrimaryBtn,
                  savingEdit && { opacity: 0.65 },
                ]}
              >
                {savingEdit ? (
                  <ActivityIndicator size="small" color="#16162A" />
                ) : (
                  <Text style={[styles.cpPrimaryBtnText, cpLabelFont]}>
                    Save changes
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>

          {/* DP bottom sheet — only on Edit Profile (tabs stay hidden) */}
          {photoOptionsVisible ? (
            <View
              style={styles.photoSheetHost}
              pointerEvents="box-none"
              collapsable={false}
            >
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.photoModalDimFill,
                  {
                    opacity: photoSheetAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0, 1],
                    }),
                  },
                ]}
              />
              <Pressable
                style={StyleSheet.absoluteFill}
                onPress={closePhotoSheet}
              />
              <Animated.View
                style={[
                  styles.photoOptionsContainer,
                  {
                    paddingBottom: 12 + Math.max(insets.bottom, 0),
                    transform: [
                      {
                        translateY: photoSheetAnim.interpolate({
                          inputRange: [0, 1],
                          outputRange: [420, 0],
                        }),
                      },
                    ],
                  },
                ]}
              >
                <View style={styles.photoSheetHandle} />
                {photoSheetStep === "remove" ? (
                  <>
                    <Text style={styles.photoOptionsTitle}>Remove Photo</Text>
                    <Text style={styles.photoSheetMessage}>
                      Are you sure you want to remove your profile picture?
                    </Text>
                    <View style={styles.dpConfirmDivider} />
                    <View style={styles.dpConfirmRow}>
                      <TouchableOpacity
                        style={styles.dpConfirmBtn}
                        onPress={confirmRemovePhoto}
                        activeOpacity={0.55}
                      >
                        <Text style={styles.dpConfirmRemove}>Remove</Text>
                      </TouchableOpacity>
                      <View style={styles.dpConfirmVDivider} />
                      <TouchableOpacity
                        style={styles.dpConfirmBtn}
                        onPress={() => setPhotoSheetStep("menu")}
                        activeOpacity={0.55}
                      >
                        <Text style={styles.dpConfirmCancel}>Cancel</Text>
                      </TouchableOpacity>
                    </View>
                  </>
                ) : photoSheetStep === "notice" ? (
                  <>
                    <Text style={styles.photoOptionsTitle}>
                      {photoSheetNotice?.title || "Notice"}
                    </Text>
                    {!!photoSheetNotice?.message && (
                      <Text style={styles.photoSheetMessage}>
                        {photoSheetNotice.message}
                      </Text>
                    )}
                    <View style={styles.dpConfirmDivider} />
                    <TouchableOpacity
                      style={styles.dpConfirmBtn}
                      onPress={closePhotoSheet}
                      activeOpacity={0.55}
                    >
                      <Text style={styles.dpConfirmCancel}>OK</Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <>
                    <Text style={styles.photoOptionsTitle}>Profile Photo</Text>

                    {(editPhotoUri || profile?.photo) && (
                      <TouchableOpacity
                        style={styles.photoOption}
                        onPress={viewPhoto}
                        activeOpacity={0.7}
                      >
                        <Ionicons
                          name="eye-outline"
                          size={22}
                          color={C.primary}
                        />
                        <Text style={styles.photoOptionText}>View Photo</Text>
                      </TouchableOpacity>
                    )}

                    <TouchableOpacity
                      style={styles.photoOption}
                      onPress={takePhoto}
                      activeOpacity={0.7}
                    >
                      <Ionicons
                        name="camera-outline"
                        size={22}
                        color={C.primary}
                      />
                      <Text style={styles.photoOptionText}>Take Photo</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.photoOption}
                      onPress={chooseFromGallery}
                      activeOpacity={0.7}
                    >
                      <Ionicons
                        name="images-outline"
                        size={22}
                        color={C.primary}
                      />
                      <Text style={styles.photoOptionText}>
                        Choose from Gallery
                      </Text>
                    </TouchableOpacity>

                    {(editPhotoUri || profile?.photo) && (
                      <TouchableOpacity
                        style={[styles.photoOption, styles.photoOptionDanger]}
                        onPress={removePhoto}
                        activeOpacity={0.7}
                      >
                        <Ionicons
                          name="trash-outline"
                          size={22}
                          color="#f44336"
                        />
                        <Text
                          style={[
                            styles.photoOptionText,
                            styles.photoOptionDangerText,
                          ]}
                        >
                          Remove Photo
                        </Text>
                      </TouchableOpacity>
                    )}

                    <TouchableOpacity
                      style={styles.photoOptionCancel}
                      onPress={closePhotoSheet}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.photoOptionCancelText}>Cancel</Text>
                    </TouchableOpacity>
                  </>
                )}
              </Animated.View>
            </View>
          ) : null}
        </View>
      </Modal>

      {/* ── Safety Center Modal (Luvstor Shield & Safety Hub) ── */}
      <Modal
        animationType="slide"
        transparent={true}
        visible={safetyVisible}
        onRequestClose={() => setSafetyVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            {/* Modal Header */}
            <View style={styles.modalHeader}>
              <View style={styles.modalHeaderLeft}>
                <View style={styles.shieldIconBox}>
                  <Ionicons
                    name="shield-checkmark"
                    size={24}
                    color={C.accent}
                  />
                </View>
                <View>
                  <Text style={styles.modalTitle}>Shield & Safety Hub</Text>
                  <Text style={styles.modalSubtitle}>
                    Your safety is our top priority
                  </Text>
                </View>
              </View>
              <TouchableOpacity
                onPress={() => setSafetyVisible(false)}
                style={styles.modalCloseBtn}
                activeOpacity={0.8}
              >
                <Ionicons name="close" size={20} color={C.onSurfaceVariant} />
              </TouchableOpacity>
            </View>

            {/* Segmented Button (M3 Navigation Tabs) */}
            <View style={styles.tabContainer}>
              <TouchableOpacity
                style={[
                  styles.tabButton,
                  activeSafetyTab === "tips" && styles.tabButtonActive,
                ]}
                onPress={() => setActiveSafetyTab("tips")}
                activeOpacity={0.8}
              >
                <Ionicons
                  name="book-outline"
                  size={16}
                  color={
                    activeSafetyTab === "tips" ? "#fff" : C.onSurfaceVariant
                  }
                />
                <Text
                  style={[
                    styles.tabButtonText,
                    activeSafetyTab === "tips" && styles.tabButtonTextActive,
                  ]}
                >
                  Safety Rules
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.tabButton,
                  activeSafetyTab === "checklist" && styles.tabButtonActive,
                ]}
                onPress={() => setActiveSafetyTab("checklist")}
                activeOpacity={0.8}
              >
                <Ionicons
                  name="checkbox-outline"
                  size={16}
                  color={
                    activeSafetyTab === "checklist"
                      ? "#fff"
                      : C.onSurfaceVariant
                  }
                />
                <Text
                  style={[
                    styles.tabButtonText,
                    activeSafetyTab === "checklist" &&
                      styles.tabButtonTextActive,
                  ]}
                >
                  Date Checklist
                </Text>
              </TouchableOpacity>
            </View>

            <ScrollView
              contentContainerStyle={styles.modalScroll}
              showsVerticalScrollIndicator={false}
            >
              {activeSafetyTab === "tips" ? (
                <>
                  {/* SOS Emergency Helpline Card */}
                  <View style={styles.sosCard}>
                    <View style={styles.sosLeft}>
                      <Ionicons name="alert-circle" size={24} color="#D32F2F" />
                      <View style={styles.sosTextContainer}>
                        <Text style={styles.sosTitle}>
                          Need Immediate Help?
                        </Text>
                        <Text style={styles.sosText}>
                          Connect with Luvstor Response Team
                        </Text>
                      </View>
                    </View>
                    <TouchableOpacity
                      style={styles.sosButton}
                      onPress={() => {
                        Alert.alert(
                          "Emergency Contact",
                          "Directing to safety support services. If you are in immediate danger, please contact your local police department (911/112) immediately.",
                          [
                            { text: "Dismiss" },
                            {
                              text: "Call Helpline",
                              onPress: () =>
                                Alert.alert(
                                  "Dialing support...",
                                  "Connecting you with safety specialists...",
                                ),
                            },
                          ],
                        );
                      }}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.sosButtonText}>SOS</Text>
                    </TouchableOpacity>
                  </View>

                  {/* Safety Rule Items */}
                  <Text style={styles.sectionHeading}>Dating Safety Rules</Text>

                  {[
                    {
                      icon: "chatbubble-ellipses-outline",
                      title: "Keep Chats on Luvstor",
                      desc: "Do not share phone numbers, social handles, or personal addresses early on. Keep your chats protected inside our secure system.",
                      color: C.accent,
                    },
                    {
                      icon: "location-outline",
                      title: "Private Boundaries",
                      desc: "Location is completely removed from your profiles. Never share your exact home or work location with new matches.",
                      color: "#FF9800",
                    },
                    {
                      icon: "cafe-outline",
                      title: "Meet in Public & Tell a Friend",
                      desc: "For first dates, always choose busy public locations (like coffee shops). Always notify a friend of your location and plans.",
                      color: "#4CAF50",
                    },
                    {
                      icon: "cash-outline",
                      title: "Zero Financial Requests",
                      desc: "Never send money, wire transfers, or financial help to matches. Report anyone asking you for monetary support immediately.",
                      color: "#2196F3",
                    },
                    {
                      icon: "shield-outline",
                      title: "Block and Report Anytime",
                      desc: "If a match behaves suspiciously or makes you uncomfortable, block them instantly. Our support team reviews reports 24/7.",
                      color: "#f44336",
                    },
                  ].map((rule, i) => (
                    <View key={i} style={styles.ruleCard}>
                      <View
                        style={[
                          styles.ruleIconBox,
                          { backgroundColor: rule.color + "12" },
                        ]}
                      >
                        <Ionicons
                          name={rule.icon as any}
                          size={22}
                          color={rule.color}
                        />
                      </View>
                      <View style={styles.ruleContent}>
                        <Text style={styles.ruleTitle}>{rule.title}</Text>
                        <Text style={styles.ruleDesc}>{rule.desc}</Text>
                      </View>
                    </View>
                  ))}
                </>
              ) : (
                <>
                  {/* Interactive Checklist Intro */}
                  <View style={styles.checklistIntroCard}>
                    <Ionicons name="sparkles" size={20} color="#FF9800" />
                    <Text style={styles.checklistIntroText}>
                      Tap each checkmark to prepare safely for your upcoming
                      physical date!
                    </Text>
                  </View>

                  <Text style={styles.sectionHeading}>
                    First Date Preparations
                  </Text>

                  {CHECKLIST_OPTIONS.map(({ key, text }) => {
                    const checked = checklistItems.includes(key);
                    return (
                      <TouchableOpacity
                        key={key}
                        style={[
                          styles.checklistCard,
                          checked && styles.checklistCardActive,
                        ]}
                        onPress={() => toggleChecklistItem(key)}
                        activeOpacity={0.8}
                      >
                        <View
                          style={[
                            styles.checkbox,
                            checked && styles.checkboxActive,
                          ]}
                        >
                          {checked && (
                            <Ionicons name="checkmark" size={14} color="#fff" />
                          )}
                        </View>
                        <Text
                          style={[
                            styles.checklistText,
                            checked && styles.checklistTextActive,
                          ]}
                        >
                          {text}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </>
              )}
            </ScrollView>

            {/* Bottom Button */}
            <TouchableOpacity
              style={styles.modalDoneBtn}
              onPress={() => setSafetyVisible(false)}
              activeOpacity={0.8}
            >
              <Text style={styles.modalDoneBtnText}>I understand</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
      {/* ── Help & Support Modal (Luvstor Help & Support Hub) ── */}
      <Modal
        animationType="slide"
        transparent={true}
        visible={supportVisible}
        onRequestClose={() => setSupportVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={{ flex: 1 }}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.modalContent}>
              {/* Modal Header */}
              <View style={styles.modalHeader}>
                <View style={styles.modalHeaderLeft}>
                  <View
                    style={[
                      styles.shieldIconBox,
                      { backgroundColor: C.accentLight },
                    ]}
                  >
                    <Ionicons name="help-circle" size={24} color={C.accent} />
                  </View>
                  <View>
                    <Text style={styles.modalTitle}>Help & Support Hub</Text>
                    <Text style={styles.modalSubtitle}>
                      How can we assist you today?
                    </Text>
                  </View>
                </View>
                <TouchableOpacity
                  onPress={() => setSupportVisible(false)}
                  style={styles.modalCloseBtn}
                  activeOpacity={0.8}
                >
                  <Ionicons name="close" size={20} color={C.onSurfaceVariant} />
                </TouchableOpacity>
              </View>

              {/* Segmented Button (Tabs switcher) */}
              <View style={styles.tabContainer}>
                <TouchableOpacity
                  style={[
                    styles.tabButton,
                    supportTab === "faq" && { backgroundColor: C.accent },
                  ]}
                  onPress={() => setSupportTab("faq")}
                  activeOpacity={0.8}
                >
                  <Ionicons
                    name="help-buoy-outline"
                    size={16}
                    color={supportTab === "faq" ? "#fff" : C.onSurfaceVariant}
                  />
                  <Text
                    style={[
                      styles.tabButtonText,
                      supportTab === "faq" && styles.tabButtonTextActive,
                    ]}
                  >
                    FAQ
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.tabButton,
                    supportTab === "ticket" && { backgroundColor: C.accent },
                  ]}
                  onPress={() => setSupportTab("ticket")}
                  activeOpacity={0.8}
                >
                  <Ionicons
                    name="create-outline"
                    size={16}
                    color={
                      supportTab === "ticket" ? "#fff" : C.onSurfaceVariant
                    }
                  />
                  <Text
                    style={[
                      styles.tabButtonText,
                      supportTab === "ticket" && styles.tabButtonTextActive,
                    ]}
                  >
                    Raise Issue
                  </Text>
                </TouchableOpacity>
              </View>

              <ScrollView
                ref={supportScrollRef}
                contentContainerStyle={styles.modalScroll}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                {supportTab === "faq" && (
                  <>
                    <Text style={styles.sectionHeading}>
                      Frequently Asked Questions
                    </Text>
                    {[
                      {
                        q: "How do I delete my account permanently?",
                        a: 'Go to Profile > Settings > Account > Personal details > Account ownership and control > Deactivation or deletion. All your chats, matches, and images will be permanently wiped from our database.',
                      },
                      {
                        q: "Is Luvstor completely free to use?",
                        a: "Yes! Texting, matching, and audio chat inside Luvstor is 100% free. We offer premium Gold subscriptions for elevated discovery modes.",
                      },
                      {
                        q: "How do I block or report a user?",
                        a: 'Open the user\'s profile or chat bubble, tap the shield icon in the top right, and select "Block & Report". Our team reviews reports 24/7.',
                      },
                      {
                        q: "Why am I not getting any matches?",
                        a: 'Make sure your "About Me" description is engaging and you have selected at least 3 interests (with emojis) to help matches vibe with you!',
                      },
                    ].map((faq, i) => {
                      const isOpen = expandedFaq === i;
                      return (
                        <TouchableOpacity
                          key={i}
                          style={styles.faqCard}
                          onPress={() => setExpandedFaq(isOpen ? null : i)}
                          activeOpacity={0.9}
                        >
                          <View style={styles.faqHeader}>
                            <Text style={styles.faqQuestion}>{faq.q}</Text>
                            <Ionicons
                              name={isOpen ? "chevron-up" : "chevron-down"}
                              size={18}
                              color={tc("#49454F", "fg")}
                            />
                          </View>
                          {isOpen && (
                            <View style={styles.faqAnswerContainer}>
                              <Text style={styles.faqAnswer}>{faq.a}</Text>
                            </View>
                          )}
                        </TouchableOpacity>
                      );
                    })}
                  </>
                )}

                {supportTab === "ticket" && (
                  <>
                    <Text style={styles.sectionHeading}>
                      Raise a Problem / Issue
                    </Text>

                    {/* Category select pills */}
                    <Text style={styles.inputLabel}>Issue Category</Text>
                    <View style={styles.categoryPillRow}>
                      {["Account", "Billing", "Safety", "Bug Report"].map(
                        (cat) => {
                          const isSel = ticketCategory === cat;
                          return (
                            <TouchableOpacity
                              key={cat}
                              style={[
                                styles.categoryPill,
                                isSel && styles.categoryPillActiveSupport,
                              ]}
                              onPress={() => setTicketCategory(cat)}
                              activeOpacity={0.8}
                            >
                              <Text
                                style={[
                                  styles.categoryPillText,
                                  isSel && styles.categoryPillTextActive,
                                ]}
                              >
                                {cat}
                              </Text>
                            </TouchableOpacity>
                          );
                        },
                      )}
                    </View>

                    {/* Outlined Subject input */}
                    <Text style={styles.inputLabel}>Subject</Text>
                    <TextInput
                      style={styles.supportInput}
                      placeholder="Brief summary of the issue..."
                      placeholderTextColor={tc("#79747E", "fg")}
                      value={ticketSubject}
                      onChangeText={setTicketSubject}
                      onFocus={() => {
                        setTimeout(() => {
                          supportScrollRef.current?.scrollTo({
                            y: 120,
                            animated: true,
                          });
                        }, 100);
                      }}
                    />

                    {/* Outlined Description Input */}
                    <Text style={styles.inputLabel}>Describe your problem</Text>
                    <TextInput
                      style={[styles.supportInput, styles.supportInputLarge]}
                      placeholder="Please explain the details of the problem..."
                      placeholderTextColor={tc("#79747E", "fg")}
                      multiline={true}
                      numberOfLines={4}
                      value={ticketDescription}
                      onChangeText={setTicketDescription}
                      onFocus={() => {
                        setTimeout(() => {
                          supportScrollRef.current?.scrollToEnd({
                            animated: true,
                          });
                        }, 100);
                      }}
                    />

                    {/* Spacing cushion to allow scrolling past keyboard */}
                    <View
                      style={{ height: Platform.OS === "ios" ? 140 : 100 }}
                    />

                    {/* Submit Button */}
                    <TouchableOpacity
                      style={[
                        styles.submitTicketBtn,
                        (!ticketSubject.trim() || !ticketDescription.trim()) &&
                          styles.submitTicketBtnDisabled,
                      ]}
                      onPress={() => {
                        if (!ticketSubject.trim() || !ticketDescription.trim())
                          return;
                        Alert.alert(
                          "Ticket Submitted!",
                          `Thank you! Your ticket #${Math.floor(100000 + Math.random() * 900000)} has been raised under category "${ticketCategory}".\n\nOur support specialists will email you back within 2 hours.`,
                          [
                            {
                              text: "OK",
                              onPress: () => {
                                setTicketSubject("");
                                setTicketDescription("");
                                setSupportVisible(false);
                              },
                            },
                          ],
                        );
                      }}
                      activeOpacity={0.8}
                      disabled={
                        !ticketSubject.trim() || !ticketDescription.trim()
                      }
                    >
                      <Text style={styles.submitTicketText}>
                        Submit Problem
                      </Text>
                    </TouchableOpacity>
                  </>
                )}
              </ScrollView>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <ProfilePhotoViewer
        visible={photoViewerVisible}
        uris={photoViewerUris}
        initialIndex={photoViewerIndex}
        title={photoViewerTitle}
        onClose={() => setPhotoViewerVisible(false)}
      />

      <ProfileInfoModal
        visible={infoVisible}
        onClose={() => setInfoVisible(false)}
        onEditPress={openEditProfile}
        info={{
          name: profile?.name,
          publicId: profile?.publicId,
          age: profile?.age,
          photo: profile?.photo,
          gender: profile?.gender,
          height: profile?.height,
          relationshipGoal: profile?.relationshipGoal,
          showMeLabel: showMeLabel(profile?.gender, profile?.showMe),
          distanceLabel: profile?.distance ? `${profile.distance} km` : "10 km",
          interests: profile?.interests,
          subscriptionBadge: liveSubscriptionBadge,
          subscriptionExpiresAt: subscriptionExpiresAt,
          photoVerified:
            !!profile?.photoVerification?.photoVerified ||
            profile?.photoVerification?.status === "approved",
        }}
      />
    </SafeAreaView>

      {coverOptionsVisible ? (
        <View style={styles.photoSheetHost} pointerEvents="box-none">
          <Pressable
            style={[styles.photoModalDim, { bottom: tabClearance }]}
            onPress={() => setCoverOptionsVisible(false)}
          />
          <View
            style={[
              styles.photoOptionsContainer,
              { marginBottom: tabClearance },
            ]}
          >
            <Text style={styles.photoOptionsTitle}>Cover Photo</Text>

            {!!coverPhoto && (
              <TouchableOpacity
                style={styles.photoOption}
                activeOpacity={0.7}
                onPress={viewCoverPhoto}
              >
                <Ionicons name="eye-outline" size={22} color={C.primary} />
                <Text style={styles.photoOptionText}>View Cover</Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.photoOption}
              activeOpacity={0.7}
              onPress={() => pickCoverImage(true)}
            >
              <Ionicons name="camera-outline" size={22} color={C.primary} />
              <Text style={styles.photoOptionText}>
                {coverPhoto ? "Replace with Camera" : "Take Photo"}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.photoOption}
              activeOpacity={0.7}
              onPress={() => pickCoverImage(false)}
            >
              <Ionicons name="images-outline" size={22} color={C.primary} />
              <Text style={styles.photoOptionText}>
                {coverPhoto ? "Replace from Gallery" : "Choose from Gallery"}
              </Text>
            </TouchableOpacity>

            {!!coverPhoto && (
              <TouchableOpacity
                style={[styles.photoOption, styles.photoOptionDanger]}
                activeOpacity={0.7}
                onPress={removeCoverPhoto}
              >
                <Ionicons name="trash-outline" size={22} color="#f44336" />
                <Text
                  style={[styles.photoOptionText, styles.photoOptionDangerText]}
                >
                  Remove Cover
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.photoOptionCancel}
              activeOpacity={0.7}
              onPress={() => setCoverOptionsVisible(false)}
            >
              <Text style={styles.photoOptionCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {galleryOptionsVisible ? (
        <View style={styles.photoSheetHost} pointerEvents="box-none">
          <Pressable
            style={[styles.photoModalDim, { bottom: tabClearance }]}
            onPress={() => setGalleryOptionsVisible(false)}
          />
          <View
            style={[
              styles.photoOptionsContainer,
              { marginBottom: tabClearance },
            ]}
          >
            <Text style={styles.photoOptionsTitle}>
              {`Post ${gallerySlot + 1}`}
            </Text>

            {!!gallery[gallerySlot] && (
              <TouchableOpacity
                style={styles.photoOption}
                activeOpacity={0.7}
                onPress={() => {
                  setGalleryOptionsVisible(false);
                  openPhotoViewer(gallerySlot);
                }}
              >
                <Ionicons name="eye-outline" size={22} color={C.primary} />
                <Text style={styles.photoOptionText}>View Photo</Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.photoOption}
              activeOpacity={0.7}
              onPress={() => pickGalleryImage(gallerySlot, true)}
            >
              <Ionicons name="camera-outline" size={22} color={C.primary} />
              <Text style={styles.photoOptionText}>
                {gallery[gallerySlot] ? "Replace with Camera" : "Take Photo"}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.photoOption}
              activeOpacity={0.7}
              onPress={() => pickGalleryImage(gallerySlot, false)}
            >
              <Ionicons name="images-outline" size={22} color={C.primary} />
              <Text style={styles.photoOptionText}>
                {gallery[gallerySlot]
                  ? "Replace from Gallery"
                  : "Choose from Gallery"}
              </Text>
            </TouchableOpacity>

            {!!gallery[gallerySlot] && (
              <TouchableOpacity
                style={[styles.photoOption, styles.photoOptionDanger]}
                activeOpacity={0.7}
                onPress={() => removeGalleryPhoto(gallerySlot)}
              >
                <Ionicons name="trash-outline" size={22} color="#f44336" />
                <Text
                  style={[styles.photoOptionText, styles.photoOptionDangerText]}
                >
                  Remove Photo
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.photoOptionCancel}
              activeOpacity={0.7}
              onPress={() => setGalleryOptionsVisible(false)}
            >
              <Text style={styles.photoOptionCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: WA.bg,
  },
  container: {
    flex: 1,
    backgroundColor: WA.bg,
  },
  scrollView: {
    flex: 1,
    backgroundColor: WA.bg,
  },
  scrollContent: {
    paddingBottom: 120,
    backgroundColor: WA.bg,
    flexGrow: 1,
  },
  coverBlock: {
    backgroundColor: SETTINGS_UI.card,
    paddingBottom: 18,
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
    overflow: "hidden",
  },
  sectionCard: {
    marginTop: 16,
  },
  coverWrap: {
    width: "100%",
    overflow: "hidden",
    backgroundColor: WA.border,
    position: "relative",
  },
  coverImage: {
    width: "100%",
  },
  coverEditBtn: {
    position: "absolute",
    bottom: 12,
    minHeight: 32,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 100,
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  coverEditText: {
    color: "#fff",
    fontSize: 10,
    fontWeight: "600",
  },
  profileEditBtn: {
    left: 12,
    zIndex: 6,
  },
  coverAddBtn: {
    right: 12,
  },
  avatarBlock: {
    alignItems: "center",
    marginTop: -40,
  },
  avatarWrap: {
    position: "relative",
    marginBottom: 10,
    borderRadius: 40,
    borderWidth: 3,
    borderColor: WA.white,
    backgroundColor: WA.white,
    overflow: "visible",
  },
  userNameRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    maxWidth: "90%",
  },
  userName: {
    fontSize: 24,
    fontWeight: "700",
    color: WA.text,
    letterSpacing: -0.3,
  },
  subBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: "#DCF8C6",
  },
  subBadgeText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#075E54",
  },
  cameraIconBadge: {
    position: "absolute",
    bottom: 0,
    right: 0,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: WA.teal,
    justifyContent: "center",
    alignItems: "center",
    borderWidth: 2,
    borderColor: WA.white,
  },
  uploadingOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.45)",
    borderRadius: 39,
    justifyContent: "center",
    alignItems: "center",
  },
  waSectionHint: {
    fontSize: 14,
    color: WA.secondary,
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 8,
  },
  waListGroup: {
    backgroundColor: WA.white,
  },
  waListRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 14,
    paddingHorizontal: 16,
    gap: 16,
  },
  waIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: "center",
    alignItems: "center",
  },
  waRowContent: {
    flex: 1,
  },
  waRowLabel: {
    flex: 1,
    fontSize: 17.5,
    color: WA.text,
    fontWeight: "400",
  },
  waRowSub: {
    fontSize: 14,
    color: WA.secondary,
    marginTop: 2,
  },
  waDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: WA.border,
    marginLeft: 72,
  },
  photoGrid: {
    flexDirection: "row",
    flexWrap: "nowrap",
    gap: 8,
    padding: 16,
  },
  photoSlot: {
    flex: 1,
    aspectRatio: 1,
    minHeight: 72,
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: WA.bg,
    justifyContent: "center",
    alignItems: "center",
  },
  photoSlotLocked: {
    opacity: 0.55,
  },
  photoSlotImage: {
    width: "100%",
    height: "100%",
  },
  photoSlotEmpty: {
    ...StyleSheet.absoluteFill,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: WA.bg,
  },
  addIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: WA.teal,
    justifyContent: "center",
    alignItems: "center",
  },
  addIconCircleLocked: {
    backgroundColor: "#D1D7DB",
  },
  photoSlotBusy: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "center",
    alignItems: "center",
  },
  coverTag: {
    position: "absolute",
    left: 6,
    top: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 100,
    backgroundColor: "rgba(0,0,0,0.6)",
  },
  coverTagText: {
    color: "#fff",
    fontSize: 9,
    fontWeight: "700",
  },
  interestEmoji: {
    fontSize: 14,
  },
  interestsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  interestChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: WA.bg,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
  },
  interestChipText: {
    fontSize: 14,
    color: WA.text,
    fontWeight: "500",
  },
  editOverlay: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  editDismiss: {
    flex: 1,
  },
  editSheet: {
    backgroundColor: "#fff",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: Platform.OS === "ios" ? 34 : 20,
  },
  editHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  editTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: C.onSurface,
  },
  editHint: {
    fontSize: 12,
    color: C.onSurfaceVariant,
    marginBottom: 16,
  },
  editLabel: {
    fontSize: 13,
    fontWeight: "700",
    color: C.onSurface,
    marginBottom: 6,
  },
  editInput: {
    borderWidth: 1,
    borderColor: WA.border,
    backgroundColor: WA.bg,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: C.onSurface,
    marginBottom: 14,
  },
  editBioInput: {
    minHeight: 110,
    paddingTop: 12,
  },
  editCharCount: {
    alignSelf: "flex-end",
    fontSize: 11,
    color: "#999",
    marginTop: -8,
    marginBottom: 16,
  },
  editActions: {
    flexDirection: "row",
    gap: 10,
  },
  editCancelBtn: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: WA.bg,
  },
  igEditRoot: {
    flex: 1,
    backgroundColor: SETTINGS_UI.bg,
    position: "relative",
    overflow: "hidden",
  },
  igEditHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 12,
    minHeight: 48,
    backgroundColor: SETTINGS_UI.bg,
  },
  igEditHeaderBtn: {
    minWidth: 64,
    minHeight: 36,
    justifyContent: "center",
    paddingHorizontal: 4,
    paddingVertical: 4,
  },
  igEditCancel: {
    fontSize: 16,
    color: SETTINGS_UI.secondary,
    fontWeight: "500",
  },
  igEditTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: SETTINGS_UI.text,
  },
  igEditDone: {
    fontSize: 16,
    fontWeight: "700",
    color: SETTINGS_UI.primary,
    textAlign: "right",
  },
  igEditScroll: {
    paddingBottom: 40,
  },
  igEditAvatarBlock: {
    alignItems: "center",
    paddingTop: 22,
    paddingBottom: 20,
  },
  igEditAvatarTap: {
    width: 96,
    height: 96,
    position: "relative",
  },
  igEditAvatarCircle: {
    width: 96,
    height: 96,
    borderRadius: 48,
    overflow: "hidden",
    position: "relative",
  },
  igEditAvatarBusy: {
    ...StyleSheet.absoluteFill,
    borderRadius: 48,
    backgroundColor: "rgba(0,0,0,0.45)",
    alignItems: "center",
    justifyContent: "center",
  },
  igEditAvatarPencil: {
    position: "absolute",
    right: 2,
    bottom: 2,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: tc("#6750A4", "bg"),
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: SETTINGS_UI.bg,
    zIndex: 2,
  },
  igEditIdRow: {
    marginTop: 14,
  },
  cpEditRoot: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    position: "relative",
    overflow: "hidden",
  },
  cpEditHeaderSafe: {
    backgroundColor: "#FFFFFF",
    zIndex: 2,
  },
  cpEditHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingBottom: 10,
    minHeight: 52,
  },
  cpEditBackCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(255,255,255,0.92)",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(0,0,0,0.08)",
    ...Platform.select({
      ios: {
        shadowColor: "#000000",
        shadowOpacity: 0.08,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 2 },
      },
      android: { elevation: 2 },
      default: {},
    }),
  },
  cpEditTitle: {
    fontSize: 20,
    color: "#111111",
    letterSpacing: -0.4,
  },
  cpEditDonePill: {
    minHeight: 40,
    minWidth: 72,
    paddingHorizontal: 18,
    borderRadius: 999,
    backgroundColor: "#9EC5F8",
    alignItems: "center",
    justifyContent: "center",
  },
  cpEditDoneText: {
    fontSize: 15,
    color: "#16162A",
    letterSpacing: -0.2,
  },
  cpEditScroll: {
    paddingHorizontal: 22,
    paddingTop: 10,
  },
  cpEditCol: {
    width: "100%",
    maxWidth: 480,
    alignSelf: "center",
  },
  cpEditAvatarBlock: {
    alignItems: "center",
    paddingTop: 10,
    paddingBottom: 22,
  },
  cpEditAvatarTap: {
    width: 126,
    height: 126,
    borderRadius: 63,
    overflow: "hidden",
    backgroundColor: "#F7F7F8",
    ...Platform.select({
      ios: {
        shadowColor: "#000000",
        shadowOpacity: 0.08,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 4 },
      },
      android: { elevation: 3 },
      default: {},
    }),
  },
  cpEditAvatarCircle: {
    width: 126,
    height: 126,
    borderRadius: 63,
    overflow: "hidden",
    position: "relative",
  },
  cpEditAvatarBusy: {
    ...StyleSheet.absoluteFill,
    borderRadius: 63,
    backgroundColor: "rgba(0,0,0,0.45)",
    alignItems: "center",
    justifyContent: "center",
  },
  cpIridescentShadow: {
    marginTop: 16,
    borderRadius: 999,
    ...Platform.select({
      ios: {
        shadowColor: "#000000",
        shadowOpacity: 0.08,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 3 },
      },
      android: { elevation: 2 },
      default: {},
    }),
  },
  cpIridescentBorder: {
    borderRadius: 999,
    padding: 2,
  },
  cpIridescentInner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "#FFFFFF",
    borderRadius: 999,
    paddingHorizontal: 22,
    minHeight: 44,
  },
  cpPillEmoji: {
    fontSize: 16,
  },
  cpPillLabel: {
    fontSize: 15.5,
    color: "#111111",
    letterSpacing: -0.2,
  },
  cpSection: {
    marginBottom: 22,
  },
  cpRowTwoCol: {
    flexDirection: "row",
    gap: 12,
    marginBottom: 22,
  },
  cpFieldLabel: {
    fontSize: 14,
    color: "#111111",
    letterSpacing: -0.2,
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  cpSectionTitle: {
    fontSize: 22,
    color: "#111111",
    letterSpacing: -0.6,
    marginBottom: 6,
  },
  cpSectionSub: {
    fontSize: 14.5,
    lineHeight: 20,
    color: "#6B7280",
    letterSpacing: -0.15,
    marginBottom: 12,
  },
  cpInputOuter: {
    borderWidth: 1.8,
    borderRadius: 20,
    padding: 2.5,
    backgroundColor: "#FFFFFF",
  },
  cpInputInner: {
    borderRadius: 17,
    backgroundColor: "#F7F7F8",
    minHeight: 54,
    paddingHorizontal: 18,
    justifyContent: "center",
  },
  cpInputInnerMultiline: {
    minHeight: 118,
    paddingVertical: 14,
    justifyContent: "flex-start",
  },
  cpTextInput: {
    fontSize: 17,
    color: "#111111",
    paddingVertical: 10,
    letterSpacing: -0.25,
  },
  cpTextMultiline: {
    fontSize: 16,
    lineHeight: 22,
    minHeight: 90,
    paddingVertical: 0,
    textAlignVertical: "top",
  },
  cpCharCount: {
    alignSelf: "flex-end",
    fontSize: 12.5,
    color: "#6B7280",
    marginTop: 6,
    paddingHorizontal: 4,
  },
  cpRefCardList: {
    gap: 12,
    marginTop: 4,
  },
  cpRefCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: 22,
    paddingHorizontal: 18,
    paddingVertical: 16,
    minHeight: 74,
    backgroundColor: "#FFFFFF",
    borderWidth: 1.5,
    borderColor: "rgba(0,0,0,0.06)",
    ...Platform.select({
      ios: {
        shadowColor: "#000000",
        shadowOpacity: 0.05,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 3 },
      },
      android: { elevation: 1.5 },
      default: {},
    }),
  },
  cpRefCardCompact: {
    minHeight: 62,
    paddingVertical: 14,
  },
  cpRefCardSelected: {
    borderColor: btnBg(),
    borderWidth: 2,
  },
  cpRefCardLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    flex: 1,
    paddingRight: 10,
  },
  cpGenderAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  cpRefCardTextWrap: {
    flex: 1,
  },
  cpRefCardTitle: {
    fontSize: 17.5,
    color: "#111111",
    letterSpacing: -0.3,
  },
  cpRefCardSub: {
    fontSize: 13,
    color: "#6B7280",
    marginTop: 2,
    letterSpacing: -0.1,
  },
  cpSkyCheckCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  cpSkyCheckCircleIdle: {
    borderWidth: 1.6,
    borderColor: "#CAC4D0",
    backgroundColor: "#FFFFFF",
  },
  cpSkyCheckCircleActive: {
    backgroundColor: "#8AB8F7",
  },
  cpMonoPillsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginTop: 4,
  },
  cpMonoPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 999,
    paddingHorizontal: 18,
    minHeight: 46,
    backgroundColor: "#FFFFFF",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(0,0,0,0.08)",
    ...Platform.select({
      ios: {
        shadowColor: "#000000",
        shadowOpacity: 0.06,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 2 },
      },
      android: { elevation: 1.5 },
      default: {},
    }),
  },
  cpMonoPillSelected: {
    backgroundColor: btnBg(),
    borderColor: btnBg(),
  },
  cpMonoPillText: {
    fontSize: 15,
    letterSpacing: -0.2,
  },
  cpBottomBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 12,
    paddingHorizontal: 22,
    backgroundColor: "transparent",
  },
  cpBottomBarInner: {
    width: "100%",
    maxWidth: 480,
    alignSelf: "center",
  },
  cpPrimaryBtn: {
    width: "100%",
    borderRadius: 999,
    minHeight: 54,
    backgroundColor: "#9EC5F8",
    paddingVertical: 14,
    paddingHorizontal: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  cpPrimaryBtnText: {
    fontSize: 17,
    color: "#16162A",
    letterSpacing: -0.2,
    ...Platform.select({
      android: { includeFontPadding: false },
      default: {},
    }),
  },
  igEditFields: {
    paddingHorizontal: 18,
    backgroundColor: SETTINGS_UI.card,
  },
  igEditRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 52,
    paddingHorizontal: 18,
    paddingVertical: 4,
  },
  igEditRowBio: {
    alignItems: "flex-start",
    paddingTop: 12,
    paddingBottom: 10,
  },
  igEditLabel: {
    width: 82,
    fontSize: 16.5,
    color: SETTINGS_UI.text,
    fontWeight: "500",
  },
  igEditInput: {
    flex: 1,
    fontSize: 16.5,
    color: SETTINGS_UI.text,
    paddingVertical: 12,
    paddingRight: 4,
  },
  igEditBioInput: {
    minHeight: 72,
    paddingTop: 0,
    lineHeight: 22,
  },
  igEditCharCount: {
    alignSelf: "flex-end",
    fontSize: 12.5,
    color: SETTINGS_UI.secondary,
    marginTop: 4,
  },
  igEditChipCard: {
    padding: 14,
  },
  igEditSection: {
    fontSize: 14,
    fontWeight: "700",
    color: WA.text,
    paddingHorizontal: 16,
    paddingTop: 22,
    paddingBottom: 8,
  },
  igEditHint: {
    fontSize: 13,
    color: WA.secondary,
    paddingHorizontal: 16,
    marginTop: -4,
    marginBottom: 6,
  },
  igEditChipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  igEditChip: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 18,
    backgroundColor: SETTINGS_UI.bg,
    borderWidth: 0,
  },
  igEditChipOn: {
    backgroundColor: btnBg(),
    borderWidth: 0,
  },
  igEditChipText: {
    fontSize: 14.5,
    color: SETTINGS_UI.text,
    fontWeight: "500",
  },
  igEditChipTextOn: {
    color: btnFg(),
    fontWeight: "600",
  },
  waEditRoot: {
    flex: 1,
    backgroundColor: WA.bg,
  },
  waEditHeaderWrap: {
    zIndex: 2,
    overflow: "hidden",
    backgroundColor: Platform.OS === "ios" ? "transparent" : WA.bg,
    ...Platform.select({
      ios: {
        shadowColor: "#1C1B1F",
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.06,
        shadowRadius: 4,
      },
      android: {
        elevation: 0,
      },
      default: {},
    }),
  },
  waEditHeaderFrost: {
    ...StyleSheet.absoluteFill,
    backgroundColor: WA.bg,
  },
  waEditHeaderFrostIos: {
    backgroundColor: "rgba(253, 248, 255, 0.72)",
  },
  waEditHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 8,
    paddingTop: 6,
    paddingBottom: 10,
    minHeight: 44,
    backgroundColor: "transparent",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(231, 224, 236, 0.85)",
  },
  waEditHeaderBtn: {
    minWidth: 64,
    paddingHorizontal: 8,
    paddingVertical: 6,
    alignItems: "center",
  },
  waEditCancel: {
    fontSize: 16,
    color: WA.secondary,
    fontWeight: "500",
  },
  waEditTitle: {
    fontSize: 17,
    fontWeight: "600",
    color: WA.text,
  },
  waEditSave: {
    fontSize: 16,
    fontWeight: "700",
    color: WA.teal,
  },
  waEditScroll: {
    paddingBottom: 40,
  },
  waEditSectionHint: {
    fontSize: 13,
    color: WA.secondary,
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 8,
    lineHeight: 18,
  },
  waEditGroup: {
    backgroundColor: WA.white,
  },
  waEditRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 4,
    minHeight: 52,
    gap: 12,
  },
  waEditRowLabel: {
    width: 64,
    fontSize: 15,
    color: WA.text,
    fontWeight: "500",
  },
  waEditRowInput: {
    flex: 1,
    fontSize: 16,
    color: WA.text,
    paddingVertical: 12,
  },
  waEditDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: WA.border,
    marginLeft: 16,
  },
  waEditAboutInput: {
    minHeight: 100,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 8,
    fontSize: 16,
    color: WA.text,
    lineHeight: 22,
  },
  waEditCharCount: {
    alignSelf: "flex-end",
    fontSize: 12,
    color: WA.secondary,
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  waEditChipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  waEditChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: WA.bg,
    borderWidth: 1,
    borderColor: WA.border,
  },
  waEditChipSelected: {
    backgroundColor: WA.primaryContainer,
    borderColor: WA.teal,
  },
  waEditChipEmoji: {
    fontSize: 13,
  },
  waEditChipText: {
    fontSize: 13,
    color: WA.text,
    fontWeight: "500",
  },
  waEditChipTextSelected: {
    color: WA.teal,
    fontWeight: "700",
  },
  editCancelText: {
    fontSize: 15,
    fontWeight: "600",
    color: C.onSurfaceVariant,
  },
  editSaveBtn: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: WA.teal,
  },
  editSaveBtnDisabled: {
    opacity: 0.7,
  },
  editSaveText: {
    fontSize: 15,
    fontWeight: "700",
    color: "#fff",
  },
  // ── Safety Center Modal Styles ──────────────────────────
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "flex-end",
  },
  modalContent: {
    backgroundColor: "#F5F6F8",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    maxHeight: "90%",
    paddingTop: 20,
    paddingHorizontal: 20,
    paddingBottom: 24,
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: "#E7E0EC",
  },
  modalHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  shieldIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: "#EADDFF",
    justifyContent: "center",
    alignItems: "center",
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#1C1B1F",
  },
  modalSubtitle: {
    fontSize: 13,
    color: "#49454F",
    marginTop: 2,
  },
  modalCloseBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#E7E0EC",
    justifyContent: "center",
    alignItems: "center",
  },
  modalScroll: {
    paddingVertical: 20,
  },

  // SOS helpline card
  sosCard: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#FFF0F0",
    borderWidth: 1,
    borderColor: "#FFCDCD",
    borderRadius: 16,
    padding: 16,
    marginBottom: 24,
  },
  sosLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flex: 1,
  },
  sosTextContainer: {
    flex: 1,
  },
  sosTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: "#B71C1C",
  },
  sosText: {
    fontSize: 12,
    color: "#D32F2F",
    marginTop: 2,
  },
  sosButton: {
    backgroundColor: "#D32F2F",
    width: 48,
    height: 48,
    borderRadius: 24,
    justifyContent: "center",
    alignItems: "center",
    shadowColor: "#D32F2F",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.3,
    shadowRadius: 5,
    elevation: 4,
  },
  sosButtonText: {
    color: "#FFFFFF",
    fontWeight: "800",
    fontSize: 13,
  },

  sectionHeading: {
    fontSize: 16,
    fontWeight: "700",
    color: "#1C1B1F",
    marginBottom: 16,
  },
  ruleCard: {
    flexDirection: "row",
    gap: 16,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E7E0EC",
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
  },
  ruleIconBox: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: "center",
    alignItems: "center",
  },
  ruleContent: {
    flex: 1,
  },
  ruleTitle: {
    fontSize: 16.5,
    fontWeight: "700",
    color: "#1C1B1F",
  },
  ruleDesc: {
    fontSize: 14.5,
    color: "#49454F",
    lineHeight: 20,
    marginTop: 4,
  },

  modalDoneBtn: {
    backgroundColor: btnBg(),
    borderRadius: 100,
    height: 48,
    justifyContent: "center",
    alignItems: "center",
    marginTop: 12,
  },
  modalDoneBtnText: {
    color: btnFg(),
    fontSize: 16,
    fontWeight: "700",
  },

  // Premium Navigation & Interactive Checklist Styles
  tabContainer: {
    flexDirection: "row",
    backgroundColor: "#EAE2F8",
    borderRadius: 100,
    padding: 4,
    marginTop: 16,
    marginHorizontal: 4,
  },
  tabButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 10,
    borderRadius: 100,
  },
  tabButtonActive: {
    backgroundColor: btnBg(),
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 4,
    elevation: 2,
  },
  tabButtonText: {
    fontSize: 14.5,
    fontWeight: "600",
    color: "#49454F",
  },
  tabButtonTextActive: {
    color: btnFg(),
  },
  checklistIntroCard: {
    flexDirection: "row",
    gap: 12,
    alignItems: "center",
    backgroundColor: "#FFF8E1",
    borderColor: "#FFE082",
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    marginBottom: 20,
  },
  checklistIntroText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    color: "#E65100",
    fontWeight: "600",
  },
  checklistCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    backgroundColor: "#FFFFFF",
    borderColor: "#E7E0EC",
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 1,
  },
  checklistCardActive: {
    borderColor: "#EADDFF",
    backgroundColor: "#F3EDF7",
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: "#79747E",
    justifyContent: "center",
    alignItems: "center",
  },
  checkboxActive: {
    borderColor: "#6750A4",
    backgroundColor: "#6750A4",
  },
  checklistText: {
    flex: 1,
    fontSize: 15.5,
    color: "#1C1B1F",
    fontWeight: "600",
  },
  checklistTextActive: {
    color: "#6750A4",
  },

  // FAQ Accordion styles
  faqCard: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E7E0EC",
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 1,
  },
  faqHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  faqQuestion: {
    flex: 1,
    fontSize: 14,
    fontWeight: "700",
    color: "#1C1B1F",
  },
  faqAnswerContainer: {
    borderTopWidth: 1,
    borderTopColor: "#E7E0EC",
    marginTop: 12,
    paddingTop: 12,
  },
  faqAnswer: {
    fontSize: 13,
    color: "#49454F",
    lineHeight: 18,
  },

  // Raise problem form inputs
  inputLabel: {
    fontSize: 13,
    fontWeight: "700",
    color: "#1C1B1F",
    marginTop: 16,
    marginBottom: 8,
  },
  categoryPillRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 12,
  },
  categoryPill: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 100,
    backgroundColor: "#F3EDF7",
    borderWidth: 1,
    borderColor: "#E7E0EC",
  },
  categoryPillActiveSupport: {
    backgroundColor: "#F3EDF7",
    borderColor: "#6750A4",
  },
  categoryPillText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#49454F",
  },
  categoryPillTextActive: {
    color: "#6750A4",
  },
  supportInput: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#79747E",
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 14,
    color: "#1C1B1F",
    marginBottom: 12,
  },
  supportInputLarge: {
    height: 120,
    textAlignVertical: "top",
  },
  submitTicketBtn: {
    backgroundColor: btnBg(),
    borderRadius: 100,
    height: 48,
    justifyContent: "center",
    alignItems: "center",
    marginTop: 20,
    shadowColor: "#6750A4",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.3,
    shadowRadius: 5,
    elevation: 4,
  },
  submitTicketBtnDisabled: {
    backgroundColor: "#E0E0E0",
    elevation: 0,
  },
  submitTicketText: {
    color: btnFg(),
    fontSize: 16,
    fontWeight: "700",
  },

  // Contact support channel cards
  contactCard: {
    flexDirection: "row",
    gap: 16,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E7E0EC",
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
    alignItems: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 1,
  },
  contactIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: "center",
    alignItems: "center",
  },
  contactDetails: {
    flex: 1,
  },
  contactLabel: {
    fontSize: 12,
    color: "#79747E",
    fontWeight: "500",
  },
  contactValue: {
    fontSize: 15,
    fontWeight: "700",
    color: "#1C1B1F",
    marginTop: 2,
  },
  contactSub: {
    fontSize: 11,
    color: "#49454F",
    marginTop: 2,
  },

  // User ID styling
  userIdContainer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#F3EDF7",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 100,
    marginTop: 6,
    alignSelf: "center",
    borderWidth: 1,
    borderColor: "#E7E0EC",
  },
  userIdText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#49454F",
    letterSpacing: 0.5,
  },

  // Demographics row
  demographicsRow: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 8,
    marginTop: 8,
  },
  demographicBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: C.accentLight,
    borderWidth: 1,
    borderColor: "#FFF0F2",
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 100,
  },
  demographicText: {
    fontSize: 12,
    fontWeight: "700",
    color: C.accent,
  },

  // Photo options sheet — full window, flush toward footer tabs
  photoSheetHost: {
    ...StyleSheet.absoluteFill,
    zIndex: 100000,
    elevation: 100000,
    justifyContent: "flex-end",
  },
  /** Modal root must use flex:1 so the sheet pins to the bottom */
  photoSheetModalRoot: {
    flex: 1,
    justifyContent: "flex-end",
  },
  photoModalDim: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(0,0,0,0.5)",
  },
  photoModalDimFill: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.5)",
  },
  photoSheetHandle: {
    alignSelf: "center",
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#C7C7CC",
    marginBottom: 12,
  },
  photoSheetMessage: {
    fontSize: 14,
    lineHeight: 20,
    color: C.onSurfaceVariant,
    textAlign: "center",
    marginBottom: 16,
    paddingHorizontal: 8,
  },
  dpConfirmCard: {
    backgroundColor: "#F5F6F8",
    borderRadius: 22,
    overflow: "hidden",
    marginBottom: 4,
  },
  dpConfirmDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "rgba(60, 60, 67, 0.29)",
    marginHorizontal: -16,
  },
  dpConfirmRow: {
    flexDirection: "row",
    minHeight: 56,
    alignItems: "stretch",
    marginHorizontal: -16,
    marginBottom: -8,
  },
  dpConfirmBtn: {
    flex: 1,
    minHeight: 56,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
    backgroundColor: "#FFFFFF",
  },
  dpConfirmVDivider: {
    width: StyleSheet.hairlineWidth,
    alignSelf: "stretch",
    backgroundColor: "rgba(60, 60, 67, 0.29)",
  },
  dpConfirmRemove: {
    fontSize: 17,
    fontWeight: "600",
    color: "#FF3B30",
  },
  dpConfirmCancel: {
    fontSize: 17,
    fontWeight: "600",
    color: "#007AFF",
  },
  photoOptionsContainer: {
    backgroundColor: SETTINGS_UI.bg,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingTop: 10,
    paddingHorizontal: 16,
    paddingBottom: 8,
    zIndex: 1,
    elevation: 8,
    width: "100%",
    alignSelf: "stretch",
  },
  photoOptionsTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: SETTINGS_UI.text,
    textAlign: "center",
    marginBottom: 16,
  },
  photoOption: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    paddingVertical: 15,
    paddingHorizontal: 18,
    borderRadius: 22,
    backgroundColor: SETTINGS_UI.card,
    marginBottom: 8,
  },
  photoOptionText: {
    fontSize: 15,
    fontWeight: "600",
    color: C.onSurface,
    flex: 1,
  },
  photoOptionDanger: {
    backgroundColor: "#FFEBEE",
  },
  photoOptionDangerText: {
    color: "#f44336",
  },
  photoOptionCancel: {
    paddingVertical: 16,
    alignItems: "center",
    marginTop: 8,
    borderTopWidth: 1,
    borderTopColor: "#E0E0E0",
  },
  photoOptionCancelText: {
    fontSize: 15,
    fontWeight: "600",
    color: C.onSurfaceVariant,
  },

  // Full-screen viewer
  viewerOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.95)",
    justifyContent: "center",
    alignItems: "center",
  },
  viewerImage: {
    width: "100%",
    height: "80%",
  },
  viewerCloseBtn: {
    position: "absolute",
    top: 50,
    right: 20,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.15)",
    justifyContent: "center",
    alignItems: "center",
    zIndex: 10,
  },
}),
);
