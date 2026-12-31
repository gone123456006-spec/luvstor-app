import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import {
  downloadAndDecryptAttachment,
  type EncryptedMediaDescriptor,
} from "../utils/e2ee/mediaCrypto";
import { resolveMediaUrl } from "../utils/media";
import { tc } from "../utils/theme";

type Props = {
  type: "image" | "video" | "document";
  mediaUrl: string | null | undefined;
  descriptor?: EncryptedMediaDescriptor | null;
  fileName?: string | null;
  fileSize?: number | null;
  isMe?: boolean;
  onPressImage?: (uri: string) => void;
};

function formatBytes(bytes?: number | null): string {
  if (!bytes || !Number.isFinite(bytes)) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function EncryptedMediaView({
  type,
  mediaUrl,
  descriptor,
  fileName,
  fileSize,
  isMe,
  onPressImage,
}: Props) {
  const [localUri, setLocalUri] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ext =
    fileName?.split(".").pop()?.toLowerCase()?.replace(/[^a-z0-9]/g, "") ||
    (type === "image" ? "jpg" : type === "video" ? "mp4" : "bin");

  const resolvedUrl = resolveMediaUrl(mediaUrl) || mediaUrl || "";

  useEffect(() => {
    if (!descriptor || !resolvedUrl || type !== "image") return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    downloadAndDecryptAttachment(resolvedUrl, descriptor, ext)
      .then((uri) => {
        if (!cancelled) setLocalUri(uri);
      })
      .catch(() => {
        if (!cancelled) setError("Could not decrypt photo");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [resolvedUrl, descriptor?.sha256, type, ext]);

  const handleOpen = async () => {
    try {
      let uri = localUri || resolvedUrl;
      if (descriptor && !localUri && resolvedUrl) {
        setLoading(true);
        setError(null);
        uri = await downloadAndDecryptAttachment(resolvedUrl, descriptor, ext);
        setLocalUri(uri);
      }
      if (!uri) return;
      if (type === "image" && onPressImage) {
        onPressImage(uri);
      } else {
        await Linking.openURL(uri);
      }
    } catch {
      setError("Unable to open file");
    } finally {
      setLoading(false);
    }
  };

  if (type === "image") {
    const showUri = descriptor ? localUri : resolvedUrl;
    if (loading && !showUri) {
      return (
        <View style={[styles.placeholder, { backgroundColor: tc("#F2F2F7", "bg") }]}>
          <ActivityIndicator color={tc("#111111", "fg")} />
          <Text style={[styles.meta, { color: tc("#666666", "fg") }]}>Decrypting photo…</Text>
        </View>
      );
    }
    if (error && !showUri) {
      return (
        <TouchableOpacity
          style={[styles.placeholder, { backgroundColor: tc("#F2F2F7", "bg") }]}
          onPress={() => void handleOpen()}
        >
          <Ionicons name="lock-closed-outline" size={20} color="#DC2626" />
          <Text style={[styles.meta, { color: "#DC2626" }]}>{error}</Text>
        </TouchableOpacity>
      );
    }
    if (!showUri) return null;
    return (
      <TouchableOpacity activeOpacity={0.9} onPress={() => void handleOpen()}>
        <Image source={{ uri: showUri }} style={styles.image} contentFit="cover" />
        {descriptor ? (
          <View style={styles.lockBadge}>
            <Ionicons name="lock-closed" size={10} color="#fff" />
          </View>
        ) : null}
      </TouchableOpacity>
    );
  }

  const fg = isMe ? "#FFFFFF" : tc("#111111", "fg");
  const sub = isMe ? "rgba(255,255,255,0.75)" : tc("#666666", "fg");
  const label = fileName || (type === "video" ? "Video" : "Document");
  const sizeLabel = formatBytes(fileSize ?? descriptor?.size);

  return (
    <TouchableOpacity
      style={[
        styles.fileCard,
        {
          backgroundColor: isMe ? "rgba(255,255,255,0.12)" : tc("#F2F2F7", "bg"),
          borderColor: isMe ? "rgba(255,255,255,0.2)" : tc("#E5E5EA", "line"),
        },
      ]}
      onPress={() => void handleOpen()}
      activeOpacity={0.75}
    >
      <View
        style={[
          styles.iconCircle,
          { backgroundColor: isMe ? "rgba(255,255,255,0.2)" : tc("#E5E5EA", "line") },
        ]}
      >
        {loading ? (
          <ActivityIndicator size="small" color={fg} />
        ) : (
          <Ionicons
            name={type === "video" ? "videocam-outline" : "document-text-outline"}
            size={20}
            color={fg}
          />
        )}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.fileName, { color: fg }]} numberOfLines={1}>
          {label}
        </Text>
        <Text style={[styles.meta, { color: sub }]} numberOfLines={1}>
          {[type === "video" ? "Video" : "File", sizeLabel, descriptor ? "E2EE" : null]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        {error ? <Text style={[styles.meta, { color: "#F87171" }]}>{error}</Text> : null}
      </View>
      <Ionicons name="download-outline" size={18} color={fg} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  placeholder: {
    width: 220,
    height: 160,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  image: {
    width: 220,
    height: 220,
    borderRadius: 14,
  },
  lockBadge: {
    position: "absolute",
    top: 8,
    right: 8,
    backgroundColor: "rgba(0,0,0,0.55)",
    borderRadius: 10,
    padding: 4,
  },
  fileCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    minWidth: 210,
    maxWidth: 260,
  },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  fileName: {
    fontSize: 14,
    fontWeight: "600",
  },
  meta: {
    fontSize: 11,
    marginTop: 2,
  },
});
