import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { getAuthToken, getCurrentAuthUser } from '../utils/auth';
import {
  createEncryptedKeyBackup,
  restoreEncryptedKeyBackup,
} from '../utils/e2ee/backup';
import { btnBg, btnFg, tc, themedStyles } from '../utils/theme';

type Props = {
  visible: boolean;
  onClose: () => void;
};

export default function EncryptedBackupModal({ visible, onClose }: Props) {
  const [mode, setMode] = useState<'backup' | 'restore'>('backup');
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const run = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const [token, user] = await Promise.all([getAuthToken(), getCurrentAuthUser()]);
      const userId = String((user as any)?._id || (user as any)?.id || '');
      if (!token || !userId) throw new Error('Please sign in again.');

      if (mode === 'backup') {
        await createEncryptedKeyBackup(userId, token, passphrase);
        setStatus({
          kind: 'ok',
          text: 'Encrypted backup saved securely. Your passphrase never leaves your device.',
        });
      } else {
        const res = await restoreEncryptedKeyBackup(userId, token, passphrase);
        setStatus({
          kind: 'ok',
          text: `Backup restored (${res.restoredSessions} encrypted sessions recovered).`,
        });
      }
      setPassphrase('');
    } catch (e: any) {
      setStatus({ kind: 'err', text: e?.message || 'Backup operation failed.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={busy ? undefined : onClose}>
        <Pressable style={styles.card} onPress={(e) => e.stopPropagation()}>
          <View style={styles.head}>
            <View style={styles.titleRow}>
              <Ionicons name="lock-closed" size={18} color={tc('#111', 'fg')} />
              <Text style={styles.title}>Encrypted Chat Backup</Text>
            </View>
            <TouchableOpacity onPress={onClose} disabled={busy} hitSlop={10}>
              <Ionicons name="close" size={22} color={tc('#666', 'fg')} />
            </TouchableOpacity>
          </View>

          <Text style={styles.desc}>
            End-to-end encrypted with PBKDF2-SHA256 & AES-256-GCM before upload. Only your
            passphrase can unlock your keys.
          </Text>

          <View style={styles.segment}>
            <TouchableOpacity
              style={[styles.segBtn, mode === 'backup' && styles.segActive]}
              onPress={() => {
                setMode('backup');
                setStatus(null);
              }}
            >
              <Text style={[styles.segText, mode === 'backup' && styles.segTextActive]}>
                Create backup
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.segBtn, mode === 'restore' && styles.segActive]}
              onPress={() => {
                setMode('restore');
                setStatus(null);
              }}
            >
              <Text style={[styles.segText, mode === 'restore' && styles.segTextActive]}>
                Restore backup
              </Text>
            </TouchableOpacity>
          </View>

          <TextInput
            value={passphrase}
            onChangeText={setPassphrase}
            placeholder="Backup passphrase (min 6 chars)"
            placeholderTextColor={tc('#999', 'fg')}
            secureTextEntry
            autoCapitalize="none"
            style={styles.input}
          />

          {status ? (
            <View style={[styles.notice, status.kind === 'err' ? styles.noticeErr : styles.noticeOk]}>
              <Text style={status.kind === 'err' ? styles.noticeErrText : styles.noticeOkText}>
                {status.text}
              </Text>
            </View>
          ) : null}

          <TouchableOpacity
            style={[styles.cta, (busy || passphrase.length < 6) && styles.ctaDisabled]}
            disabled={busy || passphrase.length < 6}
            onPress={() => void run()}
          >
            {busy ? (
              <ActivityIndicator color={btnFg()} size="small" />
            ) : (
              <Text style={styles.ctaText}>
                {mode === 'backup' ? 'Encrypt & save backup' : 'Decrypt & restore'}
              </Text>
            )}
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
      padding: 20,
    },
    card: {
      backgroundColor: tc('#fff', 'bg'),
      borderRadius: 20,
      padding: 20,
      gap: 12,
    },
    head: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    title: { fontSize: 17, fontWeight: '700', color: tc('#111', 'fg') },
    desc: { fontSize: 13, lineHeight: 19, color: tc('#666', 'fg') },
    segment: {
      flexDirection: 'row',
      backgroundColor: tc('#F2F2F7', 'bg'),
      borderRadius: 12,
      padding: 3,
    },
    segBtn: {
      flex: 1,
      paddingVertical: 8,
      borderRadius: 10,
      alignItems: 'center',
    },
    segActive: {
      backgroundColor: tc('#fff', 'bg'),
    },
    segText: { fontSize: 13, fontWeight: '600', color: tc('#666', 'fg') },
    segTextActive: { color: tc('#111', 'fg') },
    input: {
      borderWidth: 1,
      borderColor: tc('#E5E5EA', 'line'),
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 11,
      fontSize: 15,
      color: tc('#111', 'fg'),
      backgroundColor: tc('#F9F9FB', 'bg'),
    },
    notice: { borderRadius: 10, padding: 10 },
    noticeOk: { backgroundColor: 'rgba(31,138,76,0.12)' },
    noticeErr: { backgroundColor: 'rgba(198,40,57,0.12)' },
    noticeOkText: { fontSize: 13, color: '#1F8A4C', fontWeight: '600' },
    noticeErrText: { fontSize: 13, color: '#C62839', fontWeight: '600' },
    cta: {
      backgroundColor: btnBg(),
      borderRadius: 14,
      paddingVertical: 13,
      alignItems: 'center',
      marginTop: 2,
    },
    ctaDisabled: { opacity: 0.45 },
    ctaText: { color: btnFg(), fontSize: 15, fontWeight: '700' },
  }),
);
