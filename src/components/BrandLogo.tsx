import { resolveAssetUrl } from '../domain/rules';

interface BrandLogoProps {
  // Retained for compatibility with stored shop settings; the platform mark is founder-locked.
  logoUrl?: string | null;
  alt: string;
  className?: string;
  loading?: 'eager' | 'lazy';
  decoding?: 'async' | 'sync' | 'auto';
  variant?: 'wordmark' | 'icon';
}

export function BrandLogo({
  className,
  loading = 'eager',
  decoding = 'async',
  variant = 'wordmark',
}: BrandLogoProps) {
  const asset = variant === 'icon' ? 'brand-icon.png' : 'brand-logo.png';
  const src = resolveAssetUrl(asset) || `/${asset}`;

  return (
    <img
      src={src}
      alt="FORSLOG — logo du fondateur"
      className={className}
      loading={loading}
      decoding={decoding}
      data-brand="forslog"
    />
  );
}
