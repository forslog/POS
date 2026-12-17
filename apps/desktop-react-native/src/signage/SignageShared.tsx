import React, { useEffect, useState } from 'react';
import {
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  TextInput,
  View,
  ViewStyle,
} from 'react-native';

export const DEFAULT_SECONDS = 10;
export const COVERS = ['#3158c9', '#8a3ffc', '#007d79', '#b8470f', '#9f1853'];
export const WEEKDAYS: [number, string][] = [
  [1, 'Lun'],
  [2, 'Mar'],
  [3, 'Mer'],
  [4, 'Jeu'],
  [5, 'Ven'],
  [6, 'Sam'],
  [7, 'Dim'],
];

export const cover = (id: string) =>
  COVERS[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % COVERS.length];

export const clock = (secs: number) =>
  `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

type ButtonProps = {
  label: string;
  onPress: () => void;
  a11y?: string;
  disabled?: boolean;
  active?: boolean;
  danger?: boolean;
  style?: StyleProp<ViewStyle>;
};

export function Button({ label, onPress, a11y, disabled, active, danger, style }: ButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      accessibilityState={{ disabled, selected: active }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }: { pressed: boolean }) => [
        s.button,
        active && s.buttonActive,
        danger && s.buttonDanger,
        style,
        pressed && s.pressed,
        disabled && s.disabled,
      ]}
    >
      <Text style={s.text}>{label}</Text>
    </Pressable>
  );
}

export function StatTile({ label, value, tone }: { label: string; value: string; tone?: 'ok' | 'warn' | 'err' }) {
  return (
    <View
      style={[
        s.statCard,
        tone === 'ok' && s.statOk,
        tone === 'warn' && s.statWarn,
        tone === 'err' && s.statErr,
      ]}
    >
      <Text style={s.muted}>{label}</Text>
      <Text style={s.statValue}>{value}</Text>
    </View>
  );
}

type DraftDateInputProps = {
  valueUnix: number | null;
  placeholder: string;
  format: (unix: number | null) => string;
  parse: (txt: string) => number | null;
  onCommit: (unix: number | null) => void;
};

export function DraftDateInput({
  valueUnix,
  placeholder,
  format,
  parse,
  onCommit,
}: DraftDateInputProps) {
  const formatted = format(valueUnix);
  const [draft, setDraft] = useState(formatted);

  useEffect(() => {
    setDraft(formatted);
  }, [formatted]);

  return (
    <TextInput
      style={[s.input, { width: 140, paddingVertical: 8 }]}
      value={draft}
      placeholder={placeholder}
      placeholderTextColor="#a7a7b3"
      onChangeText={(txt: string) => {
        setDraft(txt);
        const trimmed = txt.trim();
        if (!trimmed) {
          onCommit(null);
        } else if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
          const parsed = parse(trimmed);
          if (parsed !== null) onCommit(parsed);
        }
      }}
      onBlur={() => {
        const trimmed = draft.trim();
        if (!trimmed) {
          onCommit(null);
          return;
        }
        const parsed = parse(trimmed);
        if (parsed !== null) {
          onCommit(parsed);
        } else {
          setDraft(formatted);
        }
      }}
    />
  );
}

export function DraftIntInput({
  value,
  placeholder,
  width = 84,
  onCommit,
}: {
  value: number;
  placeholder?: string;
  width?: number;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  return (
    <TextInput
      style={[s.input, { width, paddingVertical: 8 }]}
      value={draft}
      placeholder={placeholder}
      placeholderTextColor="#a7a7b3"
      onChangeText={(txt: string) => {
        setDraft(txt);
        if (/^-?\d+$/.test(txt.trim())) {
          onCommit(Number.parseInt(txt.trim(), 10));
        }
      }}
      onBlur={() => {
        if (/^-?\d+$/.test(draft.trim())) {
          onCommit(Number.parseInt(draft.trim(), 10));
        } else {
          setDraft(String(value));
        }
      }}
    />
  );
}

export const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#14141a' },
  login: { alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  columns: { flex: 1, flexDirection: 'row' },
  library: { flexGrow: 0, width: 250, padding: 12, backgroundColor: '#1c1c24', borderRightWidth: 1, borderRightColor: '#2b2b37' },
  main: { padding: 24, gap: 12 },
  grow: { flex: 1, minWidth: 0 },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  tabsBar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: '#2b2b37' },
  card: { gap: 10, padding: 14, borderRadius: 10, backgroundColor: '#1c1c24', borderWidth: 1, borderColor: '#2b2b37' },
  subCard: { gap: 8, padding: 12, borderRadius: 8, backgroundColor: '#23232e', borderWidth: 1, borderColor: '#343445' },
  hero: {
    borderRadius: 12,
    padding: 20,
    minHeight: 120,
    justifyContent: 'flex-end',
    gap: 8,
  },
  title: { color: '#fff', fontSize: 22, fontWeight: '700' },
  heading: { color: '#fff', fontSize: 16, fontWeight: '700', marginTop: 6 },
  name: { color: '#fff', fontSize: 28, fontWeight: '700', padding: 0 },
  text: { color: '#fff', fontSize: 14 },
  muted: { color: '#a7a7b3', fontSize: 12 },
  message: { color: '#ffd479', fontSize: 14 },
  errorText: { color: '#ff8389', fontSize: 13 },
  okText: { color: '#6fdc8c', fontSize: 13 },
  statRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  statCard: { minWidth: 150, flexGrow: 1, padding: 12, borderRadius: 8, backgroundColor: '#1c1c24', borderWidth: 1, borderColor: '#2b2b37', gap: 4 },
  statOk: { borderColor: '#24a148' },
  statWarn: { borderColor: '#f1c21b' },
  statErr: { borderColor: '#da1e28' },
  statValue: { color: '#fff', fontSize: 18, fontWeight: '700' },
  input: {
    color: '#fff',
    borderWidth: 1,
    borderColor: '#525260',
    backgroundColor: '#14141a',
    borderRadius: 8,
    padding: 10,
    width: 300,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 8,
    borderRadius: 8,
    minHeight: 54,
  },
  rowActive: { backgroundColor: '#2b2b37' },
  thumb: {
    width: 42,
    height: 42,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2b2b37',
  },
  button: {
    minWidth: 40,
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#525260',
    backgroundColor: '#1f1f29',
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonActive: { backgroundColor: '#3158c9', borderColor: '#4589ff' },
  buttonDanger: { backgroundColor: '#9f1853', borderColor: '#da1e28' },
  pressed: { opacity: 0.75 },
  disabled: { opacity: 0.4 },
  player: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    backgroundColor: '#1c1c24',
    borderTopWidth: 1,
    borderTopColor: '#2b2b37',
  },
  nowPlaying: { width: 220 },
  time: {
    color: '#fff',
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    minWidth: 40,
    textAlign: 'center',
  },
  progress: { flex: 1, height: 4, borderRadius: 2, backgroundColor: '#44444f' },
  progressFill: { height: 4, borderRadius: 2, backgroundColor: '#fff' },
});
