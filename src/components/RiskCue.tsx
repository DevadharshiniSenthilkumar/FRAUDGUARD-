import { AlertTriangle, CheckCircle2, Eye } from 'lucide-react';
import { cn } from '../lib/utils.ts';

/**
 * Accessible Risk Band cue:
 * Blue = Normal / Low priority
 * Amber = Needs Human Review (never implies guilt)
 * Always pairs color with an icon and explicit text label.
 */
export function RiskBandCue({ band, score }: { band: 'Low' | 'Medium' | 'High' | string; score?: number }) {
  const isHigh = band === 'High';
  const isMed = band === 'Medium';

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 font-medium text-xs whitespace-nowrap',
        isHigh
          ? 'text-amber-700 dark:text-amber-400'
          : isMed
          ? 'text-amber-600 dark:text-amber-300'
          : 'text-sky-700 dark:text-sky-400'
      )}
      aria-label={`Risk band ${band}${typeof score === 'number' ? `, score ${score.toFixed(1)} out of 100` : ''}`}
    >
      {isHigh ? (
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      ) : isMed ? (
        <Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      )}
      <span>{isHigh ? 'Needs Review (High)' : isMed ? 'Watchlist (Medium)' : 'Normal (Low)'}</span>
      {typeof score === 'number' && (
        <span className="font-mono-tabular text-slate-600 dark:text-slate-300">
          · {score.toFixed(1)}
        </span>
      )}
    </span>
  );
}

export function InvestigationStatusLabel({ status }: { status: string }) {
  const map: Record<string, { label: string; tone: string }> = {
    open: { label: 'Open for Triage', tone: 'text-amber-700 dark:text-amber-400' },
    in_review: { label: 'Under Review', tone: 'text-sky-700 dark:text-sky-400' },
    info_requested: { label: 'Info Requested', tone: 'text-amber-600 dark:text-amber-300' },
    confirmed_fraud: { label: 'Confirmed Fraud', tone: 'text-amber-700 dark:text-amber-400 font-semibold' },
    false_positive: { label: 'Verified Normal', tone: 'text-sky-700 dark:text-sky-400' },
    pending: { label: 'Pending Evidence', tone: 'text-slate-600 dark:text-slate-300' },
    closed: { label: 'Closed', tone: 'text-slate-500 dark:text-slate-400' },
    unopened: { label: 'Not Queued', tone: 'text-slate-500 dark:text-slate-400' },
    unassigned: { label: 'Not Queued', tone: 'text-slate-500 dark:text-slate-400' },
  };
  const info = map[status] || { label: status, tone: 'text-slate-600 dark:text-slate-300' };
  return <span className={cn('text-xs whitespace-nowrap', info.tone)}>{info.label}</span>;
}
