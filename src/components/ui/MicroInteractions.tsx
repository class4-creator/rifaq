import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Clock, Flag, ShieldAlert } from 'lucide-react';
import { AttendanceVerificationFlag } from '../../types/sis';

export interface AnimatedTaskCheckmarkProps {
  checked: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  animateOnMount?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AnimatedTaskCheckmarkProps['size']>, string> = {
  xs: 'w-3.5 h-3.5',
  sm: 'w-4 h-4',
  md: 'w-5 h-5',
  lg: 'w-6 h-6',
  xl: 'w-10 h-10',
};

export const AnimatedTaskCheckmark: React.FC<AnimatedTaskCheckmarkProps> = ({
  checked,
  size = 'md',
  animateOnMount = false,
  className = '',
}) => {
  const prevCheckedRef = useRef<boolean>(checked);
  const [playBurst, setPlayBurst] = useState<boolean>(checked && animateOnMount);

  useEffect(() => {
    const wasChecked = prevCheckedRef.current;
    prevCheckedRef.current = checked;

    if (!wasChecked && checked) {
      setPlayBurst(true);
      const timer = window.setTimeout(() => setPlayBurst(false), 520);
      return () => window.clearTimeout(timer);
    }

    if (!checked) {
      setPlayBurst(false);
    }
    return undefined;
  }, [checked]);

  useEffect(() => {
    if (!animateOnMount || !checked) return undefined;
    setPlayBurst(true);
    const timer = window.setTimeout(() => setPlayBurst(false), 520);
    return () => window.clearTimeout(timer);
  }, [animateOnMount, checked]);

  const sizeCls = SIZE_CLASSES[size];

  if (!checked) {
    return (
      <span
        aria-hidden="true"
        className={`relative inline-flex items-center justify-center shrink-0 ${sizeCls} ${className}`}
      >
        <svg viewBox="0 0 24 24" fill="none" className="w-full h-full">
          <circle
            cx="12"
            cy="12"
            r="9.25"
            stroke="currentColor"
            strokeWidth="1.75"
            className="text-slate-300 transition-colors duration-150 group-hover:text-emerald-700"
          />
        </svg>
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`relative inline-flex items-center justify-center shrink-0 ${sizeCls} ${
        playBurst ? 'animate-task-check-pop' : ''
      } ${className}`}
    >
      {playBurst && (
        <span className="pointer-events-none absolute inset-0 rounded-full border-2 border-emerald-500/60 animate-task-check-ring" />
      )}
      <svg viewBox="0 0 24 24" fill="none" className="w-full h-full">
        <circle
          cx="12"
          cy="12"
          r="10"
          className="fill-emerald-700 transition-colors duration-200"
        />
        <path
          d="M7.5 12.4L10.6 15.5L16.7 9.1"
          stroke="#ffffff"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={playBurst ? 'animate-task-check-stroke' : ''}
        />
      </svg>
    </span>
  );
};

export interface AttendanceVerificationBadgeProps {
  flag: AttendanceVerificationFlag;
  isAr: boolean;
  labelOverride?: string;
  compact?: boolean;
  animateOnMount?: boolean;
  className?: string;
}

export const AttendanceVerificationBadge: React.FC<AttendanceVerificationBadgeProps> = ({
  flag,
  isAr,
  labelOverride,
  compact = false,
  animateOnMount = false,
  className = '',
}) => {
  const prevFlagRef = useRef<AttendanceVerificationFlag>(flag);
  const [transitionKey, setTransitionKey] = useState<number>(animateOnMount ? 1 : 0);

  useEffect(() => {
    if (prevFlagRef.current !== flag) {
      prevFlagRef.current = flag;
      setTransitionKey((k) => k + 1);
    }
  }, [flag]);

  const defaultLabel =
    flag === 'PENDING_REVIEW'
      ? isAr
        ? 'بانتظار التأكيد'
        : 'Pending Review'
      : flag === 'FLAGGED'
        ? isAr
          ? 'مرصود للمراجعة'
          : 'Flagged'
        : isAr
          ? 'مؤكد'
          : 'Verified';

  const label = labelOverride || defaultLabel;

  const toneClass =
    flag === 'FLAGGED'
      ? 'border-red-200 bg-red-50/90 text-red-800 hover:bg-red-100/80'
      : flag === 'PENDING_REVIEW'
        ? 'border-amber-200 bg-amber-50/90 text-amber-900 hover:bg-amber-100/80'
        : 'border-emerald-200 bg-emerald-50/90 text-emerald-900 hover:bg-emerald-100/80';

  const sizeClass = compact
    ? 'px-1.5 py-0.5 text-[10px] gap-1'
    : 'px-2 py-0.5 text-[11px] gap-1.5';

  const shouldAnimateEntrance = transitionKey > 0;

  return (
    <span
      key={`${flag}-${transitionKey}`}
      className={`inline-flex items-center rounded-md border font-medium whitespace-nowrap transition-colors duration-200 select-none ${sizeClass} ${toneClass} ${
        shouldAnimateEntrance ? 'animate-verification-enter' : ''
      } ${className}`}
    >
      {flag === 'VERIFIED' && (
        <AnimatedTaskCheckmark
          checked
          size="xs"
          animateOnMount={shouldAnimateEntrance}
          className={compact ? '!w-3 !h-3' : '!w-3.5 !h-3.5'}
        />
      )}

      {flag === 'PENDING_REVIEW' && (
        <span className="relative inline-flex items-center justify-center shrink-0" aria-hidden="true">
          <span className="absolute inset-0 rounded-full bg-amber-400/45 animate-pending-halo" />
          <Clock
            className={`${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} text-amber-700 animate-pending-breathe relative`}
          />
        </span>
      )}

      {flag === 'FLAGGED' && (
        <span className="relative inline-flex items-center justify-center shrink-0" aria-hidden="true">
          <span className="absolute inset-0 rounded-full bg-red-400/40 animate-flag-halo" />
          <Flag
            className={`${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} text-red-700 animate-flag-nudge relative`}
          />
        </span>
      )}

      <span>{label}</span>
    </span>
  );
};

export interface AttendanceStandingBadgeProps {
  tone: 'good' | 'warning' | 'barred';
  label: string;
  compact?: boolean;
  className?: string;
}

export const AttendanceStandingBadge: React.FC<AttendanceStandingBadgeProps> = ({
  tone,
  label,
  compact = false,
  className = '',
}) => {
  const toneClass =
    tone === 'barred'
      ? 'border-red-200 bg-red-50/90 text-red-800'
      : tone === 'warning'
        ? 'border-amber-200 bg-amber-50/90 text-amber-900'
        : 'border-emerald-200 bg-emerald-50/90 text-emerald-900';

  const sizeClass = compact ? 'px-1.5 py-0.5 text-[10px] gap-1' : 'px-2 py-0.5 text-[11px] gap-1.5';

  return (
    <span
      className={`inline-flex items-center rounded-md border font-semibold whitespace-nowrap transition-all duration-200 ${sizeClass} ${toneClass} ${className}`}
    >
      {tone === 'good' && <AnimatedTaskCheckmark checked size="xs" className="!w-3.5 !h-3.5" />}
      {tone === 'warning' && (
        <span className="relative inline-flex items-center justify-center shrink-0" aria-hidden="true">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-700 animate-pending-breathe" />
        </span>
      )}
      {tone === 'barred' && (
        <span className="relative inline-flex items-center justify-center shrink-0" aria-hidden="true">
          <span className="absolute inset-0 rounded-full bg-red-400/35 animate-flag-halo" />
          <ShieldAlert className="w-3.5 h-3.5 text-red-700 animate-flag-nudge relative" />
        </span>
      )}
      <span>{label}</span>
    </span>
  );
};
