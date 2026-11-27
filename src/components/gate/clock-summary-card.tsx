/**
 * Clock Summary Card
 *
 * Displays aggregate gate clock metrics: on-time, late arrivals,
 * early departures, and total staff punches.
 */
import React from 'react';

interface ClockSummaryCardProps {
  totalPunches: number;
  onTimeCount: number;
  lateCount: number;
  earlyDepartureCount: number;
}

export function ClockSummaryCard({
  totalPunches,
  onTimeCount,
  lateCount,
  earlyDepartureCount,
}: ClockSummaryCardProps) {
  // Share of arrivals that were on time (departures are tracked separately).
  const arrivals = onTimeCount + lateCount;
  const onTimePercent = arrivals > 0 ? Math.round((onTimeCount / arrivals) * 100) : 0;

  // Bar segments are proportional to the three categories shown below.
  const barTotal = onTimeCount + lateCount + earlyDepartureCount;
  const pct = (n: number) => (barTotal > 0 ? (n / barTotal) * 100 : 0);

  const breakdown = [
    { label: 'On-time punches', count: onTimeCount, color: 'bg-emerald-700' },
    { label: 'Late arrivals', count: lateCount, color: 'bg-amber-600' },
    { label: 'Early departures', count: earlyDepartureCount, color: 'bg-rose-600' },
  ];

  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white px-6 py-5">
      <div className="flex flex-wrap items-baseline gap-3">
        <span className="text-[32px] font-bold tracking-tight text-slate-900">{totalPunches}</span>
        <span className="text-[13px] text-slate-600">clock events</span>
        {arrivals > 0 && (
          <span className="ml-auto rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-900">
            {onTimePercent}% on time
          </span>
        )}
      </div>

      <div
        role="img"
        aria-label={`${onTimeCount} on time, ${lateCount} late, ${earlyDepartureCount} early departures`}
        className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-slate-100"
      >
        {breakdown.map(
          (b) =>
            b.count > 0 && (
              <div key={b.label} className={b.color} style={{ width: `${pct(b.count)}%` }} />
            )
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
        {breakdown.map((b) => (
          <div key={b.label} className="flex items-center gap-2.5">
            <span className={`h-2.5 w-2.5 rounded-[3px] ${b.color}`} />
            <span className="text-[13px] text-slate-600">{b.label}</span>
            <span className="ml-auto text-base font-bold text-slate-900">{b.count}</span>
          </div>
        ))}
      </div>
    </div>
  );
}