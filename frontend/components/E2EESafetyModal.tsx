import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { getAuthToken } from '../utils/auth';
import { getSafetyNumberForPeer } from '../utils/e2ee/sessionManager';
import { btnBg, btnFg, tc, themedStyles } from '../utils/theme';

type Props = {
  visible: boolean;
  myUserId: string;
  peerUserId: string;
  peerName: string;
  onClose: () => void;
};

export default function E2EESafetyModal({
  visible,
  myUserId,
  peerUserId,
  peerName,
  onClose,
}: Props) {
  const [safetyNumber, setSafetyNumber] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!visible || !myUserId || !peerUserId) return;
    let alive = true;
    setLoading(true);
    void getAuthToken()
      .then((token) => (token ? getSafetyNumberForPeer(myUserId, peerUserId, token) : null))
      .then((num) => {
        if (alive) setSafetyNumber(num);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [visible, myUserId, peerUserId]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.card} onPress={(e) => e.stopPropagation()}>
          <View style={styles.iconWrap}>
            <Ionicons name="shield-checkmark" size={32} color="#1F8A4C" />
          </View>
          <Text style={styles.title}>End-to-End Encrypted</Text>
          <Text style={styles.desc}>
            Messages, voice notes, and encrypted attachments with {peerName || 'this person'} are
            secured with the Signal Protocol (X3DH + Double Ratchet, AES-256-GCM). Only you and{' '}
            {peerName || 'your contact'} can read them.
          </Text>

          <View style={styles.box}>
            <Text style={styles.boxLabel}>Safety Number</Text>
            {loading ? (
              <ActivityIndicator size="small" color={tc('#370372', 'fg')} />
            ) : safetyNumber ? (
              <Text style={styles.code}>{safetyNumber}</Text>
            ) : (
              <Text style={styles.pending}>
                Keys will activate automatically once {peerName || 'this user'} opens the updated app.
              </Text>
            )}
          </View>

          <TouchableOpacity style={styles.btn} onPress={onClose}>
            <Text style={styles.btnText}>Done</Text>
          </TouchableOpacity>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.5)',
      justifyContent: 'center',
      padding: 22,
    },
    card: {
      backgroundColor: tc('#fff', 'bg'),
      borderRadius: 22,
      padding: 22,
      alignItems: 'center',
      gap: 12,
    },
    iconWrap: {
      width: 58,
      height: 58,
      borderRadius: 29,
      backgroundColor: 'rgba(31,138,76,0.12)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    title: { fontSize: 18, fontWeight: '700', color: tc('#111', 'fg') },
    desc: { fontSize: 13, lineHeight: 19, color: tc('#555', 'fg'), textAlign: 'center' },
    box: {
      width: '100%',
      borderRadius: 14,
      padding: 14,
      backgroundColor: tc('#F5F5F7', 'bg'),
      alignItems: 'center',
      gap: 6,
    },
    boxLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5, color: tc('#777', 'fg'), textTransform: 'uppercase' },
    code: {
      fontSize: 15,
      fontWeight: '700',
      letterSpacing: 1.1,
      color: tc('#111', 'fg'),
      textAlign: 'center',
      lineHeight: 23,
    },
    pending: { fontSize: 12.5, color: tc('#666', 'fg'), textAlign: 'center' },
    btn: {
      width: '100%',
      backgroundColor: btnBg(),
      borderRadius: 14,
      paddingVertical: 12,
      alignItems: 'center',
      marginTop: 4,
    },
    btnText: { color: btnFg(), fontSize: 15, fontWeight: '700' },
  }),
);
