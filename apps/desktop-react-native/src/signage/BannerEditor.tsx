import React from 'react';
import {
  Image,
  ImageSourcePropType,
  NativeSyntheticEvent,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TextInputEndEditingEventData,
  View,
} from 'react-native';
import { Banner } from '../api/storeApi';
import { interpolateBannerTokens } from '../utils/signage';

const POSITIONS: [Banner['position'], string][] = [
  ['top', 'Haut'],
  ['bottom', 'Bas'],
  ['top_left', 'Haut gauche'],
  ['top_right', 'Haut droite'],
  ['bottom_left', 'Bas gauche'],
  ['bottom_right', 'Bas droite'],
];
const SIZES: [Banner['size'], string][] = [
  ['small', 'Petit'],
  ['medium', 'Moyen'],
  ['large', 'Grand'],
];
const COLORS = ['#ffffff', '#000000', '#3158c9', '#c62828', '#2e7d32', '#ffca28'];
const FONT: Record<Banner['size'], number> = { small: 10, medium: 14, large: 20 };

type Props = {
  banners: Banner[];
  logos: string[];
  source: (id: string) => ImageSourcePropType | null;
  preview: string | null;
  reducedMotion?: boolean;
  onChange: (banners: Banner[]) => void;
};

function Chip({
  label,
  active,
  onPress,
}: {
  label: string;
  active?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[s.chip, active && s.active]}
    >
      <Text style={s.text}>{label}</Text>
    </Pressable>
  );
}

export function BannerEditor({ banners, logos, source, preview, reducedMotion, onChange }: Props) {
  const add = (logo: string | null) =>
    onChange([
      ...banners,
      {
        id: 'banner-' + Date.now().toString(36),
        enabled: true,
        text: logo ? '' : 'Bienvenue, il est {heure}',
        logo_media_id: logo,
        position: logo ? 'top_right' : 'bottom',
        size: 'medium',
        color: '#ffffff',
        background: '#000000',
        opacity: logo ? 0 : 70,
        scroll: false,
      },
    ]);

  const set = (id: string, values: Partial<Banner>) =>
    onChange(banners.map((b) => (b.id === id ? { ...b, ...values } : b)));

  const previewSrc = preview ? source(preview) : null;

  return (
    <View style={s.root}>
      <View style={s.line}>
        <Text style={s.heading}>Bandeaux et logo</Text>
        {reducedMotion && (
          <Text style={s.notice}>Mouvement réduit actif : défilement et fondu désactivés</Text>
        )}
      </View>
      <View style={s.screen}>
        {previewSrc && <Image source={previewSrc} style={StyleSheet.absoluteFill} resizeMode="contain" />}
        {banners
          .filter((b) => b.enabled)
          .map((b) => {
            const [vertical, side] = b.position.split('_');
            const logoSrc = b.logo_media_id ? source(b.logo_media_id) : null;
            return (
              <View
                key={b.id}
                style={[
                  s.overlay,
                  vertical === 'top' ? { top: 0 } : { bottom: 0 },
                  side === 'left'
                    ? { left: 0 }
                    : side === 'right'
                      ? { right: 0 }
                      : { left: 0, right: 0 },
                ]}
              >
                <View
                  style={[
                    StyleSheet.absoluteFill,
                    { backgroundColor: b.background, opacity: b.opacity / 100 },
                  ]}
                />
                {logoSrc ? (
                  <Image
                    source={logoSrc}
                    resizeMode="contain"
                    style={{ width: FONT[b.size] * 5, height: FONT[b.size] * 2.5 }}
                  />
                ) : (
                  <Text
                    numberOfLines={1}
                    style={{ color: b.color, fontSize: FONT[b.size], textAlign: 'center' }}
                  >
                    {b.logo_media_id ? `[Logo introuvable : ${b.logo_media_id}]` : interpolateBannerTokens(b.text)}
                  </Text>
                )}
              </View>
            );
          })}
      </View>
      <View style={s.line}>
        <Chip label="Ajouter un texte" onPress={() => add(null)} />
        {logos.map((id) => (
          <Chip key={id} label={'Logo : ' + id} onPress={() => add(id)} />
        ))}
      </View>
      {banners.map((b) => (
        <View key={b.id} style={s.card}>
          {b.logo_media_id ? (
            <Text style={s.text}>Logo : {b.logo_media_id}</Text>
          ) : (
            <TextInput
              style={s.input}
              value={b.text}
              maxLength={200}
              accessibilityLabel="Texte du bandeau"
              placeholder="Utilisez {heure} ou {date}"
              placeholderTextColor="#a7a7b3"
              onChangeText={(text: string) => set(b.id, { text })}
            />
          )}
          <View style={s.line}>
            {POSITIONS.map(([v, l]) => (
              <Chip key={v} label={l} active={b.position === v} onPress={() => set(b.id, { position: v })} />
            ))}
          </View>
          <View style={s.line}>
            {SIZES.map(([v, l]) => (
              <Chip key={v} label={l} active={b.size === v} onPress={() => set(b.id, { size: v })} />
            ))}
            {[0, 40, 70, 100].map((v) => (
              <Chip
                key={v}
                label={'Fond ' + v + ' %'}
                active={b.opacity === v}
                onPress={() => set(b.id, { opacity: v })}
              />
            ))}
          </View>
          {(['color', 'background'] as const).map((field) => (
            <View key={field} style={s.line}>
              <Text style={s.text}>{field === 'color' ? 'Texte' : 'Fond'}</Text>
              {COLORS.map((c) => (
                <Pressable
                  key={c}
                  accessibilityRole="button"
                  accessibilityLabel={'Couleur ' + c}
                  onPress={() => set(b.id, { [field]: c })}
                  style={[s.swatch, { backgroundColor: c }, b[field] === c && s.picked]}
                />
              ))}
              <TextInput
                style={s.hex}
                defaultValue={b[field]}
                key={b[field]}
                maxLength={7}
                accessibilityLabel="Code couleur"
                onEndEditing={(e: NativeSyntheticEvent<TextInputEndEditingEventData>) => {
                  const v = e.nativeEvent.text;
                  if (/^#[0-9a-f]{6}$/i.test(v)) set(b.id, { [field]: v });
                }}
              />
            </View>
          ))}
          <View style={s.line}>
            {!b.logo_media_id && (
              <Chip label="Défilement" active={b.scroll} onPress={() => set(b.id, { scroll: !b.scroll })} />
            )}
            <Chip
              label={b.enabled ? 'Visible' : 'Masqué'}
              active={b.enabled}
              onPress={() => set(b.id, { enabled: !b.enabled })}
            />
            <Chip label="Retirer" onPress={() => onChange(banners.filter((x) => x.id !== b.id))} />
          </View>
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  root: { gap: 8 },
  heading: { color: '#fff', fontSize: 16, fontWeight: '700', marginTop: 8 },
  notice: { color: '#ffd479', fontSize: 12, marginTop: 8 },
  screen: { width: '100%', maxWidth: 640, aspectRatio: 16 / 9, backgroundColor: '#000', overflow: 'hidden' },
  overlay: { position: 'absolute', padding: 8, alignItems: 'center' },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  card: { gap: 8, padding: 12, borderRadius: 8, backgroundColor: '#1c1c24' },
  chip: {
    minHeight: 40,
    paddingHorizontal: 12,
    justifyContent: 'center',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#777785',
  },
  active: { backgroundColor: '#3158c9', borderColor: '#3158c9' },
  swatch: { width: 40, height: 40, borderRadius: 8, borderWidth: 1, borderColor: '#777785' },
  picked: { borderWidth: 4, borderColor: '#8fb0ff' },
  text: { color: '#fff', fontSize: 14 },
  input: { color: '#fff', borderWidth: 1, borderColor: '#777785', borderRadius: 8, padding: 12 },
  hex: { color: '#fff', borderWidth: 1, borderColor: '#777785', borderRadius: 8, padding: 8, width: 96 },
});
