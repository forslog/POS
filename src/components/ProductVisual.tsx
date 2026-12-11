import { useState } from 'react';
import { resolveAssetUrl } from '../domain/rules';
import type { Product } from '../domain/types';

interface ProductVisualProps {
  product: Product;
  className?: string;
}

function SvgPlumbingSchematic({ sku, name }: { sku: string; name: string }) {
  if (sku.startsWith('TUB-')) {
    return (
      <svg viewBox="0 0 320 240" className="h-full w-full" aria-label={name}>
        <rect width="320" height="240" fill="none" />
        <g stroke="#2F684E" strokeWidth="5" fill="none" opacity="0.85">
          <ellipse cx="160" cy="120" rx="74" ry="52" />
          <ellipse cx="160" cy="120" rx="58" ry="39" stroke="#B85D3B" strokeWidth="4" />
          <ellipse cx="160" cy="120" rx="42" ry="27" />
          <path d="M 225 142 C 258 158, 275 182, 290 198" strokeLinecap="round" />
        </g>
        <text x="20" y="218" className="fill-current text-[11px] opacity-60" fontFamily="monospace">
          {sku} · SCHÉMA TECHNIQUE PEX
        </text>
      </svg>
    );
  }
  if (sku.startsWith('EVAC-')) {
    return (
      <svg viewBox="0 0 320 240" className="h-full w-full" aria-label={name}>
        <g stroke="#3A4740" strokeWidth="2.5" fill="none">
          <rect x="85" y="45" width="150" height="150" rx="12" fill="#E9E5DB" fillOpacity="0.45" />
          <rect x="103" y="63" width="114" height="114" rx="6" />
          <circle cx="160" cy="120" r="32" stroke="#2F684E" strokeWidth="3" />
          <line x1="120" y1="78" x2="200" y2="78" />
          <line x1="120" y1="92" x2="200" y2="92" />
          <line x1="120" y1="148" x2="200" y2="148" />
          <line x1="120" y1="162" x2="200" y2="162" />
        </g>
        <text x="20" y="218" className="fill-current text-[11px] opacity-60" fontFamily="monospace">
          {sku} · INOX 304 · Ø40 MM
        </text>
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 320 240" className="h-full w-full" aria-label={name}>
      <g stroke="#2F684E" strokeWidth="3" fill="none">
        <circle cx="120" cy="115" r="36" fill="#E9E5DB" fillOpacity="0.5" />
        <circle cx="120" cy="115" r="16" stroke="#B85D3B" />
        <circle cx="204" cy="115" r="36" fill="#E9E5DB" fillOpacity="0.5" />
        <circle cx="204" cy="115" r="16" stroke="#B85D3B" />
        <path d="M 156 115 L 168 115" strokeWidth="4" />
      </g>
      <text x="20" y="218" className="fill-current text-[11px] opacity-60" fontFamily="monospace">
        {sku} · ATELIER ÉTANCHÉITÉ
      </text>
    </svg>
  );
}

export function ProductVisual({ product, className = '' }: ProductVisualProps) {
  const [imgFailed, setImgFailed] = useState(false);

  const resolvedSrc = resolveAssetUrl(product.imageUrl);

  if (resolvedSrc && !imgFailed) {
    return (
      <div className={`relative overflow-hidden bg-[#EFECE4] dark:bg-[#1B221E] ${className}`}>
        <img
          src={resolvedSrc}
          alt={product.name}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
        />
      </div>
    );
  }

  return (
    <div
      className={`relative flex items-center justify-center overflow-hidden bg-[#ECE8DD] text-[#2F3A34] dark:bg-[#1A211D] dark:text-[#CBD4CE] ${className}`}
    >
      <SvgPlumbingSchematic sku={product.sku} name={product.name} />
    </div>
  );
}
