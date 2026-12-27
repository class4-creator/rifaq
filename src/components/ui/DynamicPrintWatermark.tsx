import React, { useMemo } from 'react';
import { useAuth } from '../../context/AuthContext';
import { ROLE_LABELS } from '../../i18n/translations';
import { VisualIdentityConfig } from '../../types/sis';
import { DEFAULT_VISUAL_IDENTITY } from '../../utils/branding';
import { formatDateTimeEn } from '../../utils/numbers';
import { BrandMark } from './BrandMark';

export type DynamicWatermarkStatus =
  | 'OFFICIAL'
  | 'CONFIDENTIAL'
  | 'ARCHIVE'
  | 'DRAFT'
  | 'REVOKED';

export interface DynamicPrintWatermarkProps {
  identity?: VisualIdentityConfig;
  status?: DynamicWatermarkStatus;
  serialNo?: string | null;
  referenceNo?: string | null;
  verificationHash?: string | null;
  issuedAt?: string | null;
  customLabelAr?: string;
  customLabelEn?: string;
  isAr?: boolean;
  /**
   * When true, uses fixed positioning during browser @media print so the watermark
   * automatically repeats on every printed A4 page of multi-page documents.
   * Keep false inside pdfExportMode (html2canvas captures the full DOM element once).
   */
  fixedInPrint?: boolean;
  /**
   * When true, skips hiding even if identity.showA4WatermarkSeal is toggled off
   * (automatically forced true for DRAFT and REVOKED statutory states).
   */
  forceVisible?: boolean;
  /** Compact density for credential cards / smaller headers */
  compact?: boolean;
}

const STATUS_META: Record<
  DynamicWatermarkStatus,
  {
    labelAr: string;
    labelEn: string;
    color: string;
    tileOpacity: number;
    sealOpacity: number;
    borderColor: string;
  }
> = {
  OFFICIAL: {
    labelAr: 'نسخة رسمية معتمدة',
    labelEn: 'OFFICIAL CERTIFIED COPY',
    color: '#065f46',
    tileOpacity: 0.085,
    sealOpacity: 0.065,
    borderColor: 'rgba(6, 95, 70, 0.25)',
  },
  CONFIDENTIAL: {
    labelAr: 'سري — للاستخدام الداخلي فقط',
    labelEn: 'CONFIDENTIAL · INTERNAL USE',
    color: '#1e3a5f',
    tileOpacity: 0.09,
    sealOpacity: 0.06,
    borderColor: 'rgba(30, 58, 95, 0.24)',
  },
  ARCHIVE: {
    labelAr: 'سجل أرشيف أكاديمي دائم',
    labelEn: 'PERMANENT ARCHIVE RECORD',
    color: '#334155',
    tileOpacity: 0.085,
    sealOpacity: 0.06,
    borderColor: 'rgba(51, 65, 85, 0.24)',
  },
  DRAFT: {
    labelAr: 'مسودة غير معتمدة رسمياً',
    labelEn: 'UNOFFICIAL DRAFT COPY',
    color: '#b45309',
    tileOpacity: 0.12,
    sealOpacity: 0.075,
    borderColor: 'rgba(180, 83, 9, 0.3)',
  },
  REVOKED: {
    labelAr: 'وثيقة ملغاة — لا يُعتد بها',
    labelEn: 'REVOKED · INVALID DOCUMENT',
    color: '#b91c1c',
    tileOpacity: 0.15,
    sealOpacity: 0.08,
    borderColor: 'rgba(185, 28, 28, 0.35)',
  },
};

export const DynamicPrintWatermark: React.FC<DynamicPrintWatermarkProps> = ({
  identity = DEFAULT_VISUAL_IDENTITY,
  status = 'OFFICIAL',
  serialNo,
  referenceNo,
  verificationHash,
  issuedAt,
  customLabelAr,
  customLabelEn,
  isAr = true,
  fixedInPrint = true,
  forceVisible = false,
  compact = false,
}) => {
  const { actor } = useAuth();

  // Security rule: DRAFT and REVOKED watermarks cannot be disabled by branding settings.
  const isMandatorySecurityStatus = status === 'DRAFT' || status === 'REVOKED';
  const enabled = forceVisible || isMandatorySecurityStatus || identity.showA4WatermarkSeal !== false;

  const meta = STATUS_META[status];
  const effectiveColor =
    status === 'OFFICIAL' && identity.primaryColor ? identity.primaryColor : meta.color;

  const timestampStr = useMemo(() => {
    const raw = issuedAt || new Date().toISOString();
    return formatDateTimeEn(raw, false);
  }, [issuedAt]);

  if (!enabled) return null;

  const actorName = actor
    ? isAr
      ? actor.fullNameAr || actor.fullNameEn
      : actor.fullNameEn || actor.fullNameAr
    : isAr
      ? 'النظام الجامعي المعتمد'
      : 'Authorized Portal';

  const actorRole = actor?.activeRole
    ? isAr
      ? ROLE_LABELS[actor.activeRole]?.ar || actor.activeRole
      : ROLE_LABELS[actor.activeRole]?.en || actor.activeRole
    : '';

  const primaryLine = isAr
    ? customLabelAr || `${identity.institutionNameAr} · ${meta.labelAr}`
    : customLabelEn || `${identity.institutionNameEn} · ${meta.labelEn}`;

  const hashSnippet = verificationHash
    ? `#${String(verificationHash).replace(/[^A-Za-z0-9]/g, '').slice(0, 10).toUpperCase()}`
    : null;

  const metaTokens = [
    serialNo ? `${isAr ? 'المرجع' : 'REF'}: ${serialNo}` : null,
    referenceNo ? referenceNo : null,
    hashSnippet,
    actorRole ? `${actorName} (${actorRole})` : actorName,
    timestampStr,
  ].filter(Boolean);

  const secondaryLine = metaTokens.join(' · ');

  const tileCount = compact ? 6 : 12;
  const tiles = Array.from({ length: tileCount }, (_, i) => i);

  const edgeStamp = [
    meta.labelEn,
    serialNo || referenceNo || identity.sealMonogram,
    hashSnippet,
    timestampStr,
    actor?.email || actorName,
  ]
    .filter(Boolean)
    .join('  ·  ');

  return (
    <div
      aria-hidden="true"
      data-dynamic-watermark="true"
      data-watermark-status={status}
      className={`print-watermark-layer ${fixedInPrint ? 'print-watermark-layer--fixed' : 'print-watermark-layer--absolute'}`}
    >
      {/* 1. Central Institutional Seal Watermark */}
      <div
        className="absolute inset-0 flex items-center justify-center"
        style={{ opacity: meta.sealOpacity }}
      >
        <div className="flex flex-col items-center gap-2 -rotate-12">
          <BrandMark identity={identity} size={compact ? 120 : 210} doubleSealRing />
          <div
            className="text-center font-mono font-bold tracking-[0.18em] uppercase"
            style={{
              color: effectiveColor,
              fontSize: compact ? '10px' : '14px',
            }}
          >
            {meta.labelEn}
          </div>
        </div>
      </div>

      {/* 2. Repeating Diagonal Security Text Mesh (DOM-based for crisp print + html2canvas PDF capture) */}
      <div
        className="absolute -inset-24 grid content-center justify-items-center"
        style={{
          gridTemplateColumns: compact ? 'repeat(2, minmax(0, 1fr))' : 'repeat(3, minmax(0, 1fr))',
          rowGap: compact ? '48px' : '92px',
          columnGap: compact ? '28px' : '40px',
          opacity: meta.tileOpacity,
        }}
      >
        {tiles.map((idx) => (
          <div
            key={idx}
            className="-rotate-[30deg] text-center whitespace-nowrap px-2"
            style={{ color: effectiveColor }}
          >
            <div
              className="font-bold tracking-wide"
              style={{ fontSize: compact ? '9px' : '11.5px' }}
            >
              {primaryLine}
            </div>
            <div
              dir="ltr"
              className="font-mono tracking-tight mt-0.5"
              style={{ fontSize: compact ? '7px' : '8.2px' }}
            >
              {secondaryLine}
            </div>
          </div>
        ))}
      </div>

      {/* 3. Subtle Edge Anti-Tamper Attribution Ribbon */}
      {!compact && (
        <div
          dir="ltr"
          className="print-watermark-edge hidden sm:flex print:flex"
          style={{ color: effectiveColor, borderColor: meta.borderColor }}
        >
          <span>{edgeStamp}</span>
        </div>
      )}
    </div>
  );
};
