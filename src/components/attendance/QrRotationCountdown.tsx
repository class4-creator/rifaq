import React from 'react';
import { Pause, Play, RefreshCw, Timer } from 'lucide-react';
import { formatNumberEn } from '../../utils/numbers';

interface QrRotationCountdownProps {
  secondsLeft: number;
  rotationSeconds: number;
  autoRefresh: boolean;
  onToggleAutoRefresh: () => void;
  onRotateNow: () => void;
  rotating?: boolean;
  isAr: boolean;
  size?: 'compact' | 'projector';
}

export const QrRotationCountdown: React.FC<QrRotationCountdownProps> = ({
  secondsLeft,
  rotationSeconds,
  autoRefresh,
  onToggleAutoRefresh,
  onRotateNow,
  rotating = false,
  isAr,
  size = 'compact',
}) => {
  const safeDuration = Math.max(1, rotationSeconds);
  const clampedSeconds = Math.max(0, Math.min(safeDuration, secondsLeft));
  const fraction = clampedSeconds / safeDuration;

  const isExpired = clampedSeconds <= 0;
  const isUrgent = !isExpired && clampedSeconds <= 5;
  const isWarning = !isExpired && clampedSeconds > 5 && clampedSeconds <= 10;

  const sizePx = size === 'projector' ? 72 : 56;
  const strokeWidth = size === 'projector' ? 5 : 4.5;
  const radius = (sizePx - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - fraction);

  const ringStrokeClass = isExpired || isUrgent
    ? 'stroke-red-600'
    : isWarning
      ? 'stroke-amber-600'
      : 'stroke-emerald-700';

  const barBgClass = isExpired || isUrgent
    ? 'bg-red-600'
    : isWarning
      ? 'bg-amber-600'
      : 'bg-emerald-700';

  const numTextClass = isExpired || isUrgent
    ? 'text-red-700'
    : isWarning
      ? 'text-amber-700'
      : 'text-emerald-800';

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5 text-start">
      <div className="flex items-center gap-3">
        {/* Circular Countdown Ring */}
        <div
          className="relative shrink-0 flex items-center justify-center"
          style={{ width: sizePx, height: sizePx }}
          aria-live="polite"
          aria-label={
            isAr
              ? `المتبقي ${formatNumberEn(clampedSeconds)} ثانية`
              : `${formatNumberEn(clampedSeconds)} seconds remaining`
          }
        >
          <svg
            width={sizePx}
            height={sizePx}
            viewBox={`0 0 ${sizePx} ${sizePx}`}
            className="-rotate-90"
          >
            <circle
              cx={sizePx / 2}
              cy={sizePx / 2}
              r={radius}
              fill="none"
              strokeWidth={strokeWidth}
              className="stroke-slate-200"
            />
            <circle
              cx={sizePx / 2}
              cy={sizePx / 2}
              r={radius}
              fill="none"
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              className={`${ringStrokeClass} transition-[stroke-dashoffset] duration-300 ease-linear motion-reduce:transition-none`}
            />
          </svg>
          <span
            className={`absolute inset-0 flex items-center justify-center font-mono tabular-nums font-bold ${
              size === 'projector' ? 'text-base' : 'text-xs'
            } ${numTextClass}`}
          >
            {formatNumberEn(clampedSeconds)}
            {isAr ? 'ث' : 's'}
          </span>
        </div>

        {/* Exact Countdown Readout & Linear Progress */}
        <div className="flex-1 min-w-0 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 truncate">
              <Timer className={`w-3.5 h-3.5 shrink-0 ${numTextClass}`} />
              <span>
                {isExpired
                  ? isAr
                    ? 'انتهت صلاحية الرمز الحالي'
                    : 'Current code expired'
                  : isAr
                    ? 'الوقت المتبقي لتدوير الرمز'
                    : 'Expires & rotates in'}
              </span>
            </span>
            <span className={`font-mono tabular-nums text-xs font-bold shrink-0 ${numTextClass}`}>
              {formatNumberEn(clampedSeconds)} / {formatNumberEn(safeDuration)}
              {isAr ? ' ث' : 's'}
            </span>
          </div>

          <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
            <div
              className={`h-full ${barBgClass} transition-transform duration-300 ease-linear motion-reduce:transition-none`}
              style={{
                transform: `scaleX(${fraction})`,
                transformOrigin: isAr ? 'right' : 'left',
              }}
            />
          </div>

          <div className="text-[11px] text-slate-500">
            {isExpired && !autoRefresh
              ? isAr
                ? 'التحديث التلقائي متوقف — فعّل التبديل أو اضغط «تحديث الآن» لتوليد رمز جديد'
                : 'Auto-refresh paused — re-enable below or click Rotate Now for a new code'
              : autoRefresh
                ? isAr
                  ? `تدوير تلقائي كل ${formatNumberEn(safeDuration)} ثانية مع مهلة سماح 10 ثوانٍ`
                  : `Auto-rotating every ${formatNumberEn(safeDuration)}s (10s check-in grace)`
                : isAr
                  ? 'التدوير التلقائي متوقف مؤقتاً (يمكن التحقق اليدوي بالرمز الحالي)'
                  : 'Auto-refresh paused by instructor'}
          </div>
        </div>
      </div>

      {/* Instructor Auto-Refresh Switch & Manual Rotate Action */}
      <div className="border-t border-slate-200/80 pt-2.5 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          role="switch"
          aria-checked={autoRefresh}
          onClick={onToggleAutoRefresh}
          className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 hover:text-slate-950 whitespace-nowrap shrink-0"
        >
          <span
            className={`inline-flex items-center w-9 h-5 p-0.5 rounded-full transition-colors duration-200 ${
              autoRefresh
                ? 'bg-emerald-700 justify-end'
                : 'bg-slate-300 justify-start'
            }`}
          >
            <span className="w-4 h-4 rounded-full bg-white shadow-xs" />
          </span>
          <span className="inline-flex items-center gap-1">
            {autoRefresh ? (
              <Play className="w-3 h-3 text-emerald-800 shrink-0" />
            ) : (
              <Pause className="w-3 h-3 text-slate-500 shrink-0" />
            )}
            <span>
              {isAr ? 'التحديث التلقائي:' : 'Auto-Refresh:'}{' '}
              <strong className={autoRefresh ? 'text-emerald-800' : 'text-slate-600'}>
                {autoRefresh
                  ? isAr
                    ? 'مفعّل'
                    : 'On'
                  : isAr
                    ? 'متوقف'
                    : 'Paused'}
              </strong>
            </span>
          </span>
        </button>

        <button
          type="button"
          disabled={rotating}
          onClick={onRotateNow}
          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw
            className={`w-3 h-3 shrink-0 ${
              rotating ? 'animate-spin motion-reduce:animate-none' : ''
            }`}
          />
          <span>{isAr ? 'تحديث الرمز الآن' : 'Rotate Now'}</span>
        </button>
      </div>
    </div>
  );
};
