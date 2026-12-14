import { useEffect, useState } from 'react';
import { resolveBrandLogoUrl, resolveAssetUrl } from '../domain/rules';

interface BrandLogoProps {
  logoUrl?: string | null;
  alt: string;
  className?: string;
  loading?: 'eager' | 'lazy';
  decoding?: 'async' | 'sync' | 'auto';
}

export function BrandLogo({
  logoUrl,
  alt,
  className,
  loading = 'eager',
  decoding = 'async',
}: BrandLogoProps) {
  const primarySrc = resolveBrandLogoUrl(logoUrl || undefined);
  const fallbackSrc = resolveAssetUrl('brand-logo.png') || '/brand-logo.png';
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
