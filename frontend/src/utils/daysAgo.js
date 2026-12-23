// "today", "yesterday", "3 days ago": how long ago a moment was, in whole days of the
// person's own calendar.
export function daysAgo(moment, locale, now = new Date()) {
  const day = (date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(day(new Date(moment)) - day(now), 'day');
}
