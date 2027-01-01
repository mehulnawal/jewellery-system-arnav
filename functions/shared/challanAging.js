const DAY = 86400000;
export const CHALLAN_AGING = { day: 1, warning: 3, red: 5 };

export const timestampMs = (value) =>
  value?.toMillis?.() ??
  (value instanceof Date ? value.getTime() : Number(value) || 0);

// Compare local calendar dates using UTC day numbers, including across DST.
const calendarDay = (value) => {
  const date = new Date(value);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY;
};

// Challan dates are calendar dates in the user's local time zone.
export const challanDateStart = (record) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(record.date || ""));
  if (match) {
    const [, year, month, day] = match.map(Number);
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day)
      return date.getTime();
  }
  return timestampMs(record.createdAt) || timestampMs(record.createdAtMs);
};

export const challanAging = (record, now = Date.now()) => {
  const start = challanDateStart(record);
  const days = start ? Math.max(0, calendarDay(now) - calendarDay(start)) : 0;
  const elapsed = days * DAY;
  const status =
    days < CHALLAN_AGING.day
      ? "green"
      : days < CHALLAN_AGING.red
        ? "yellow"
        : "red";
  return {
    status,
    days,
    elapsed,
    label: status.toUpperCase(),
    elapsedLabel: !start ? "--" : days === 0 ? "Today" : days === 1 ? "1 day" : `${days} days`,
  };
};
