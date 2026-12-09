import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, TextInput, View, type TextInputProps, type ViewStyle } from 'react-native';
import { c } from '@/theme';

export function Button({ title, onPress, kind = 'primary', disabled, busy, style }: {
  title: string; onPress: () => void; kind?: 'primary' | 'secondary' | 'danger'; disabled?: boolean; busy?: boolean; style?: ViewStyle;
}) {
  const bg = kind === 'primary' ? c.accent : kind === 'danger' ? '#3a1c1c' : c.card2;
  const fg = kind === 'danger' ? c.bad : c.text;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [s.btn, { backgroundColor: bg, opacity: disabled ? 0.4 : pressed ? 0.7 : 1 }, style]}>
      {busy ? <ActivityIndicator color={fg} /> : <Text style={[s.btnText, { color: fg }]}>{title}</Text>}
    </Pressable>
  );
}

export function Card({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  return <View style={[s.card, style]}>{children}</View>;
}

export function Label({ children }: { children: React.ReactNode }) {
  return <Text style={s.label}>{children}</Text>;
}

export function Muted({ children, style }: { children: React.ReactNode; style?: any }) {
  return <Text style={[s.muted, style]}>{children}</Text>;
}

export function Field(props: TextInputProps) {
  return <TextInput placeholderTextColor={c.muted} {...props} style={[s.field, props.multiline && s.fieldMulti, props.style]} />;
}

export function ToggleRow({ label, value, onChange, hint, disabled }: {
  label: string; value: boolean; onChange: (v: boolean) => void; hint?: string; disabled?: boolean;
}) {
  return (
    <View style={s.row}>
      <View style={{ flex: 1 }}>
        <Text style={s.rowText}>{label}</Text>
        {hint ? <Muted>{hint}</Muted> : null}
      </View>
      <Switch value={value} onValueChange={onChange} disabled={disabled} />
    </View>
  );
}

export function Choice({ label, selected, onPress, disabled, note }: {
  label: string; selected: boolean; onPress: () => void; disabled?: boolean; note?: string;
}) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[s.choice, selected && s.choiceOn, disabled && { opacity: 0.4 }]}>
      <View style={[s.dot, selected && s.dotOn]} />
      <Text style={s.rowText}>{label}</Text>
      {note ? <Muted style={{ marginLeft: 6 }}>({note})</Muted> : null}
    </Pressable>
  );
}

export function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[s.chip, selected && s.chipOn]}>
      <Text style={[s.chipText, selected && { color: '#fff' }]}>{label}</Text>
    </Pressable>
  );
}

export function Progress({ value }: { value: number }) {
  return (
    <View style={s.track}>
      <View style={[s.bar, { width: `${Math.max(0, Math.min(1, value)) * 100}%` }]} />
    </View>
  );
}

export function Pill({ text, color }: { text: string; color: string }) {
  return (
    <View style={[s.pill, { borderColor: color }]}>
      <Text style={[s.pillText, { color }]}>{text}</Text>
    </View>
  );
}

export function ErrorText({ children }: { children: React.ReactNode }) {
  return <Text style={s.error}>{children}</Text>;
}

const s = StyleSheet.create({
  btn: { borderRadius: 12, paddingVertical: 13, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontSize: 16, fontWeight: '600' },
  card: { backgroundColor: c.card, borderRadius: 14, padding: 14, gap: 10 },
  label: { color: c.muted, fontSize: 13, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  muted: { color: c.muted, fontSize: 13 },
  field: { backgroundColor: c.card2, color: c.text, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11, fontSize: 16 },
  fieldMulti: { minHeight: 90, textAlignVertical: 'top' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowText: { color: c.text, fontSize: 16 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  choiceOn: {},
  dot: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: c.muted },
  dotOn: { borderColor: c.accent, backgroundColor: c.accent },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: c.card2 },
  chipOn: { backgroundColor: c.accent },
  chipText: { color: c.text, fontSize: 14 },
  track: { height: 6, borderRadius: 3, backgroundColor: c.card2, overflow: 'hidden' },
  bar: { height: 6, backgroundColor: c.accent },
  pill: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2, alignSelf: 'flex-start' },
  pillText: { fontSize: 12, fontWeight: '600' },
  error: { color: c.bad, fontSize: 14 },
});
