import React, { useEffect, useState } from 'react';
import type { VisualIdentityConfig } from '../../types/sis';
import { DEFAULT_VISUAL_IDENTITY, isSafeLogoDataUrl } from '../../utils/branding';

interface BrandMarkProps {
  identity?: Partial<VisualIdentityConfig> | null;
  size?: number;
  inverted?: boolean;
  doubleSealRing?: boolean;
  className?: string;
}

export const BrandMark: React.FC<BrandMarkProps> = ({
  identity,
  size = 40,
  inverted = false,
  doubleSealRing = false,
  className = '',
}) => {
  const merged = { ...DEFAULT_VISUAL_IDENTITY, ...(identity || {}) };
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [merged.customLogoDataUrl, merged.logoMode]);

  const showUploaded =
    merged.logoMode === 'upload' &&
    isSafeLogoDataUrl(merged.customLogoDataUrl) &&
    !imgFailed;

  if (showUploaded && merged.customLogoDataUrl) {
    return (
      <div
        className={`shrink-0 flex items-center justify-center overflow-hidden rounded-md ${
          inverted ? 'bg-white/95 px-1.5 py-1' : 'bg-transparent'
        } ${className}`}
        style={{ height: size, minWidth: size, maxWidth: Math.round(size * 1.85) }}
      >
        <img
          src={merged.customLogoDataUrl}
          alt={merged.institutionNameAr || merged.institutionNameEn || 'University Logo'}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="h-full w-auto max-w-full object-contain"
        />
      </div>
    );
  }

  const strokeMain = inverted ? '#A7F3D0' : merged.primaryColor;
  const strokeInner = inverted ? '#FFFFFF' : merged.primaryColor;
  const ringAccent = inverted ? 'rgba(255,255,255,0.45)' : '#0F172A';

  if (merged.crestPreset === 'shield') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`shrink-0 ${className}`}
        aria-hidden="true"
      >
        <path
          d="M12 12L32 7L52 12V31C52 44.5 42.5 53.5 32 58C21.5 53.5 12 44.5 12 31V12Z"
          stroke={strokeMain}
          strokeWidth="2.8"
        />
        {doubleSealRing && (
          <path
            d="M17 16L32 12L47 16V30.5C47 41 39.5 48 32 52C24.5 48 17 41 17 30.5V16Z"
            stroke={ringAccent}
            strokeWidth="1"
            strokeDasharray="3 2"
          />
        )}
        <path d="M22 24H42M24 24V40M32 21V44M40 24V40" stroke={strokeInner} strokeWidth="2.2" />
        <circle cx="32" cy="18" r="3" fill={strokeMain} />
      </svg>
    );
  }

  if (merged.crestPreset === 'hexagon') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`shrink-0 ${className}`}
        aria-hidden="true"
      >
        <polygon
          points="32,5 55,18 55,46 32,59 9,46 9,18"
          stroke={strokeMain}
          strokeWidth="2.8"
        />
        <polygon
          points="32,12 49,22 49,42 32,52 15,42 15,22"
          stroke={doubleSealRing ? ringAccent : strokeInner}
          strokeWidth={doubleSealRing ? '1.2' : '2'}
          strokeDasharray={doubleSealRing ? '3 2' : undefined}
        />
        <path d="M23 36L32 23L41 36H23Z" stroke={strokeInner} strokeWidth="2.2" />
        <circle cx="32" cy="32" r="3" fill={strokeMain} />
      </svg>
    );
  }

  if (merged.crestPreset === 'book') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`shrink-0 ${className}`}
        aria-hidden="true"
      >
        <circle cx="32" cy="32" r="29" stroke={strokeMain} strokeWidth="2.5" />
        {doubleSealRing && (
          <circle
            cx="32"
            cy="32"
            r="24"
            stroke={ringAccent}
            strokeWidth="1"
            strokeDasharray="3 2"
          />
        )}
        <path
          d="M16 25C22 22 28 23 32 27C36 23 42 22 48 25V44C42 41 36 42 32 46C28 42 22 41 16 44V25Z"
          stroke={strokeInner}
          strokeWidth="2.2"
        />
        <path d="M32 27V46" stroke={strokeInner} strokeWidth="2" />
        <path d="M32 13L35 19H29L32 13Z" fill={strokeMain} />
      </svg>
    );
  }

  // Default: 'crest' (Classic Circular Seal)
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      <circle cx="32" cy="32" r="29" stroke={strokeMain} strokeWidth="2.8" />
      {doubleSealRing && (
        <circle
          cx="32"
          cy="32"
          r="23"
          stroke={ringAccent}
          strokeWidth="1"
          strokeDasharray="3 2"
        />
      )}
      <path d="M18 42V24L32 17L46 24V42L32 48L18 42Z" stroke={strokeInner} strokeWidth="2.2" />
      {doubleSealRing && <path d="M32 17V48" stroke={strokeInner} strokeWidth="1.5" />}
      <circle cx="32" cy="28" r="4" fill={strokeMain} />
    </svg>
  );
};
