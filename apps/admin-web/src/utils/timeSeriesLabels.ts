import { getAdminTimezone, parseAdminDate } from '@/composables/adminTimezone';
import type { DailyTrendPoint, TimeSeriesGranularity } from '@/api/capability-analytics';

function fmtLocal(date: Date, opts: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: getAdminTimezone(),
    hour12: false,
    ...opts,
  }).format(date);
}

export function formatBucketAxisLabel(pt: DailyTrendPoint, granularity: TimeSeriesGranularity): string {
  if (granularity === 'hour') {
    const endDt = parseAdminDate(pt.bucketEnd);
    if (endDt) {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: getAdminTimezone(),
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(endDt);
      return parts;
    }
    return pt.date;
  }
  if (granularity === 'month') {
    return pt.date;
  }
  const endDt = parseAdminDate(pt.bucketEnd);
  if (endDt) {
    const ymd = fmtLocal(endDt, { year: 'numeric', month: '2-digit', day: '2-digit' });
    return ymd.slice(5);
  }
  return pt.date.length >= 10 ? pt.date.slice(5) : pt.date;
}

export function formatBucketHoverRange(pt: DailyTrendPoint, granularity: TimeSeriesGranularity): string {
  const startDt = parseAdminDate(pt.bucketStart);
  const endDt = parseAdminDate(pt.bucketEnd);
  if (granularity === 'hour' && startDt && endDt) {
    const dayHm = new Intl.DateTimeFormat('en-GB', {
      timeZone: getAdminTimezone(),
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(startDt).replace(',', '');
    const endHm = new Intl.DateTimeFormat('en-GB', {
      timeZone: getAdminTimezone(),
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(endDt);
    return `${dayHm.replace('/', '-')} ~ ${endHm}`;
  }
  if (granularity === 'month') {
    if (startDt && endDt) {
      const sYmd = fmtLocal(startDt, { year: 'numeric', month: '2-digit', day: '2-digit' });
      const eYmd = fmtLocal(endDt, { year: 'numeric', month: '2-digit', day: '2-digit' });
      return `${pt.date} (${sYmd.slice(5)} ~ ${eYmd.slice(5)})`;
    }
    return pt.date;
  }
  if (endDt) {
    return fmtLocal(endDt, { year: 'numeric', month: '2-digit', day: '2-digit' });
  }
  return pt.date;
}

export function pickAxisTicks(
  points: DailyTrendPoint[],
  granularity: TimeSeriesGranularity,
): Array<{ key: string; label: string }> {
  if (!points.length) return [];
  const maxTicks = granularity === 'hour' ? 7 : granularity === 'month' ? 13 : 7;
  if (points.length <= maxTicks) {
    return points.map((p, idx) => ({
      key: `${p.bucketEnd || p.date}-${idx}`,
      label: formatBucketAxisLabel(p, granularity),
    }));
  }
  const step = Math.max(1, Math.floor((points.length - 1) / (maxTicks - 1)));
  const out: Array<{ key: string; label: string; idx: number }> = [];
  for (let i = 0; i < points.length; i += step) {
    const p = points[i];
    out.push({ key: `${p.bucketEnd || p.date}-${i}`, label: formatBucketAxisLabel(p, granularity), idx: i });
  }
  const lastIdx = points.length - 1;
  if (out[out.length - 1]?.idx !== lastIdx) {
    const last = points[lastIdx];
    if (out.length > 1 && lastIdx - out[out.length - 1].idx < Math.ceil(step / 2)) {
      out.pop();
    }
    out.push({
      key: `${last.bucketEnd || last.date}-${lastIdx}`,
      label: formatBucketAxisLabel(last, granularity),
      idx: lastIdx,
    });
  }
  return out.map(({ key, label }) => ({ key, label }));
}
