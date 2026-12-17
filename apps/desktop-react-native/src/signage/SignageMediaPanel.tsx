import React, { useState } from 'react';
import { Image, ImageSourcePropType, Text, TextInput, View } from 'react-native';
import type { Playlist, SignageConfig, SignageMediaAsset } from '../api/storeApi';
import { filterMediaAssets, formatByteSize, isProtectedMedia } from '../utils/signage';
import { Button, DEFAULT_SECONDS, s } from './SignageShared';

type Props = {
  config: SignageConfig;
  activePlaylist: Playlist | undefined;
  referencedMediaIds: Set<string>;
  busy: boolean;
  dirty: boolean;
  imageSource: (sha: string) => ImageSourcePropType | null;
  onImportFolder: () => void;
  onUploadMedia: (payload: {
    filename: string;
    data_base64: string;
    duration_seconds?: number;
    pinned: boolean;
  }) => Promise<boolean>;
  onTogglePin: (mediaId: string, pinned: boolean) => void;
  onDeleteMedia: (mediaId: string) => void;
  onAddToPlaylist: (asset: SignageMediaAsset, defaultDuration: number) => void;
  onMessage: (msg: string) => void;
};

const FILTERS: ['all' | 'image' | 'video' | 'pinned' | 'orphan', string][] = [
  ['all', 'Tous'],
  ['image', 'Images'],
  ['video', 'Vidéos'],
  ['pinned', 'Épinglés hors-ligne'],
  ['orphan', 'Orphelins'],
];

export function SignageMediaPanel({
  config,
  activePlaylist,
  referencedMediaIds,
  busy,
  dirty,
  imageSource,
  onImportFolder,
  onUploadMedia,
  onTogglePin,
  onDeleteMedia,
  onAddToPlaylist,
  onMessage,
}: Props) {
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'image' | 'video' | 'pinned' | 'orphan'>('all');
  const [showUploadForm, setShowUploadForm] = useState(false);
  const [uploadFilename, setUploadFilename] = useState('');
  const [uploadDuration, setUploadDuration] = useState('10');
  const [uploadBase64, setUploadBase64] = useState('');
  const [uploadPinned, setUploadPinned] = useState(false);

  const visibleMedia = filterMediaAssets(config.media, query, kindFilter, referencedMediaIds);

  const submitUpload = async () => {
    const filename = uploadFilename.trim();
    const b64 = uploadBase64.trim();
    if (!filename || !b64) {
      onMessage('Saisissez un nom de fichier et un contenu base64.');
      return;
    }
    const parsedDuration = Number.parseInt(uploadDuration, 10);
    const ok = await onUploadMedia({
      filename,
      data_base64: b64,
      duration_seconds:
        Number.isFinite(parsedDuration) && parsedDuration > 0 ? parsedDuration : undefined,
      pinned: uploadPinned,
    });
    if (ok) {
      setUploadFilename('');
      setUploadBase64('');
      setUploadPinned(false);
      setShowUploadForm(false);
    }
  };

  return (
    <View style={s.card}>
      <View style={s.toolbar}>
        <Text style={[s.heading, { marginTop: 0, flex: 1 }]}>
          Médiathèque ({config.media.filter((m) => m.enabled).length} actif(s))
        </Text>
        <Button
          label="Importer le dossier serveur"
          disabled={busy || dirty}
          onPress={onImportFolder}
        />
        <Button
          label={showUploadForm ? 'Fermer téléversement' : 'Téléverser (base64 HTTP)'}
          active={showUploadForm}
          disabled={busy || dirty}
          onPress={() => setShowUploadForm(!showUploadForm)}
        />
      </View>

      {dirty && (
        <Text style={s.message}>
          Enregistrez vos modifications avant d’importer, téléverser, épingler ou supprimer un média.
        </Text>
      )}

      {showUploadForm && (
        <View style={s.subCard}>
          <View style={s.toolbar}>
            <TextInput
              style={[s.input, { width: 220, paddingVertical: 8 }]}
              value={uploadFilename}
              onChangeText={setUploadFilename}
              placeholder="Nom (ex: promo.png)"
              placeholderTextColor="#a7a7b3"
            />
            <TextInput
              style={[s.input, { width: 90, paddingVertical: 8 }]}
              value={uploadDuration}
              onChangeText={setUploadDuration}
              placeholder="Durée s"
              placeholderTextColor="#a7a7b3"
            />
            <Button
              label={uploadPinned ? 'Épinglé hors-ligne' : 'Épingler hors-ligne'}
              active={uploadPinned}
              onPress={() => setUploadPinned(!uploadPinned)}
            />
          </View>
          <TextInput
            style={[s.input, { width: '100%', paddingVertical: 8 }]}
            value={uploadBase64}
            onChangeText={setUploadBase64}
            placeholder="Base64 (ou data:image/png;base64,…)"
            placeholderTextColor="#a7a7b3"
          />
          <Button
            label="Envoyer vers le serveur magasin"
            active
            disabled={busy}
            onPress={() => void submitUpload()}
          />
        </View>
      )}

      <View style={s.toolbar}>
        <TextInput
          style={[s.input, { width: 260, paddingVertical: 8 }]}
          value={query}
          onChangeText={setQuery}
          placeholder="Rechercher nom, MIME, codec, SHA…"
          placeholderTextColor="#a7a7b3"
        />
        {FILTERS.map(([key, label]) => (
          <Button
            key={key}
            label={label}
            active={kindFilter === key}
            onPress={() => setKindFilter(key)}
          />
        ))}
      </View>

      {visibleMedia.length === 0 && (
        <Text style={s.muted}>
          Aucun média ne correspond au filtre. Déposez des images ou MP4 dans POS_SIGNAGE_MEDIA_DIR ou téléversez ci-dessus.
        </Text>
      )}

      {visibleMedia.map((m) => {
        const inUse = referencedMediaIds.has(m.id);
        const isProtected = isProtectedMedia(m, referencedMediaIds);
        const src = m.kind === 'image' ? imageSource(m.content_sha256) : null;
        const meta = [
          m.mime_type,
          m.codec ? `codec ${m.codec}` : null,
          m.width && m.height ? `${m.width}×${m.height}` : null,
          m.byte_size ? formatByteSize(m.byte_size) : null,
          m.source === 'http_upload' ? 'Upload HTTP' : m.source === 'folder_scan' ? 'Dossier' : null,
          `SHA ${m.content_sha256.slice(0, 8)}`,
          inUse ? 'Utilisé' : m.pinned ? 'Épinglé' : 'Orphelin',
        ]
          .filter(Boolean)
          .join(' · ');

        return (
          <View key={m.id} style={s.row}>
            {src ? (
              <Image source={src} accessibilityIgnoresInvertColors style={s.thumb} />
            ) : (
              <View style={s.thumb}>
                <Text style={s.text}>{m.kind === 'video' ? '▶' : 'IMG'}</Text>
              </View>
            )}
            <View style={s.grow}>
              <Text numberOfLines={1} style={s.text}>
                {m.id}
              </Text>
              <Text style={s.muted}>{meta}</Text>
            </View>
            {activePlaylist && (
              <Button
                label={`+ ${activePlaylist.name}`}
                onPress={() => onAddToPlaylist(m, m.duration_seconds ?? DEFAULT_SECONDS)}
              />
            )}
            <Button
              label={m.pinned ? 'Épinglé ★' : 'Épingler'}
              active={Boolean(m.pinned)}
              disabled={busy || dirty}
              onPress={() => onTogglePin(m.id, !m.pinned)}
            />
            {!isProtected && (
              <Button
                label="Supprimer"
                danger
                disabled={busy || dirty}
                onPress={() => onDeleteMedia(m.id)}
              />
            )}
          </View>
        );
      })}
    </View>
  );
}
