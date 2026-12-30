import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import WhatsAppAvatar from './WhatsAppAvatar';
import { getAuthToken } from '../utils/auth';
import { createGroup, type GroupSummary } from '../utils/chatFeatures';
import { btnBg, btnFg, tc, themedStyles } from '../utils/theme';

type FriendOption = {
  otherId: string;
  name: string;
  photo?: string;
};

type Props = {
  visible: boolean;
  friends: FriendOption[];
  onClose: () => void;
  onCreated: (group: GroupSummary) => void;
};

export default function CreateGroupModal({ visible, friends, onClose, onCreated }: Props) {
  const [name, setName] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const toggle = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const submit = async () => {
    if (!name.trim()) return setError('Enter a group name.');
    if (!selected.length) return setError('Select at least 1 friend.');
    setBusy(true);
    setError('');
    try {
      const token = await getAuthToken();
      if (!token) throw new Error('Not signed in');
      const group = await createGroup(token, { name: name.trim(), memberIds: selected });
      setName('');
      setSelected([]);
      onCreated(group);
      onClose();
    } catch (e: any) {
      setError(e?.message || 'Could not create group.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={busy ? undefined : onClose}>
        <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
          <View style={styles.head}>
            <Text style={styles.title}>New Encrypted Group</Text>
            <TouchableOpacity onPress={onClose} disabled={busy} hitSlop={10}>
              <Ionicons name="close" size={22} color={tc('#666', 'fg')} />
            </TouchableOpacity>
          </View>

          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Group name"
            placeholderTextColor={tc('#888', 'fg')}
            maxLength={80}
            style={styles.input}
          />

          <Text style={styles.label}>Select friends ({selected.length} selected)</Text>
          <ScrollView style={styles.list}>
            {friends.map((f) => {
              const active = selected.includes(f.otherId);
              return (
                <TouchableOpacity
                  key={f.otherId}
                  style={styles.row}
                  onPress={() => toggle(f.otherId)}
                >
                  <WhatsAppAvatar name={f.name} photo={f.photo || ''} size={38} />
                  <Text style={styles.rowName} numberOfLines={1}>{f.name}</Text>
                  <Ionicons
                    name={active ? 'checkmark-circle' : 'ellipse-outline'}
                    size={22}
                    color={active ? tc('#1F8A4C', 'fg') : tc('#BBB', 'fg')}
                  />
                </TouchableOpacity>
              );
            })}
            {!friends.length ? (
              <Text style={styles.empty}>Add friends first to start a group chat.</Text>
            ) : null}
          </ScrollView>

          {error ? <Text style={styles.err}>{error}</Text> : null}

          <TouchableOpacity
            style={[styles.cta, (busy || !name.trim() || !selected.length) && { opacity: 0.45 }]}
            disabled={busy || !name.trim() || !selected.length}
            onPress={() => void submit()}
          >
            {busy ? (
              <ActivityIndicator color={btnFg()} size="small" />
            ) : (
              <Text style={styles.ctaText}>Create Group</Text>
            )}
          </TouchableOpacity>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
    sheet: {
      backgroundColor: tc('#fff', 'bg'),
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      padding: 20,
      maxHeight: '80%',
      gap: 12,
    },
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    title: { fontSize: 18, fontWeight: '700', color: tc('#111', 'fg') },
    input: {
      borderWidth: 1,
      borderColor: tc('#E5E5EA', 'line'),
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 11,
      fontSize: 15,
      color: tc('#111', 'fg'),
      backgroundColor: tc('#F8F8FA', 'bg'),
    },
    label: { fontSize: 12, fontWeight: '600', color: tc('#666', 'fg') },
    list: { maxHeight: 280 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 8,
    },
    rowName: { flex: 1, fontSize: 15, fontWeight: '600', color: tc('#111', 'fg') },
    empty: { textAlign: 'center', color: tc('#888', 'fg'), paddingVertical: 20 },
    err: { fontSize: 13, color: '#C62839', fontWeight: '600' },
    cta: {
      backgroundColor: btnBg(),
      borderRadius: 14,
      paddingVertical: 13,
      alignItems: 'center',
    },
    ctaText: { color: btnFg(), fontSize: 15, fontWeight: '700' },
  }),
);
