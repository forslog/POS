import { useEffect, useState } from 'react';
import { resolveBrandLogoUrl, resolveAssetUrl } from '../domain/rules';

interface BrandLogoProps {
  logoUrl?: string | null;
  forceFounder?: boolean;
  alt: string;
  className?: string;
  loading?: 'eager' | 'lazy';
  decoding?: 'async' | 'sync' | 'auto';
  variant?: 'wordmark' | 'icon';
}

export function BrandLogo({
  logoUrl,
  forceFounder = false,
  alt,
  className,
  loading = 'eager',
  decoding = 'async',
  variant = 'wordmark',
}: BrandLogoProps) {
  const fallbackAsset = variant === 'icon' ? 'brand-icon.png' : 'brand-logo.png';
  const fallbackSrc = resolveAssetUrl(fallbackAsset) || `/${fallbackAsset}`;
  const primarySrc = forceFounder
    ? fallbackSrc
    : resolveBrandLogoUrl(logoUrl || undefined, undefined, fallbackAsset);
  const [usingFallback, setUsingFallback] = useState(primarySrc === fallbackSrc);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    setUsingFallback(primarySrc === fallbackSrc);
    setHidden(false);
  }, [primarySrc, fallbackSrc]);

  if (hidden) return null;

  return (
    <img
      src={usingFallback ? fallbackSrc : primarySrc}
      alt={alt}
      className={className}
      loading={loading}
      decoding={decoding}
      onError={() => {
        if (usingFallback) {
          setHidden(true);
          return;
        }
        setUsingFallback(true);
      }}
    />
  );
}
