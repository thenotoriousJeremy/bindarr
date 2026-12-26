// A number of bytes as the app's language writes it ("9.6 MB", "9,6 MB").
const appLocale = () => globalThis.document?.documentElement.lang || undefined;

const unit = (n, name, digits, locale) => new Intl.NumberFormat(locale, {
  style: 'unit', unit: name, minimumFractionDigits: digits, maximumFractionDigits: digits,
}).format(n);

export const megabytes = (bytes, digits = 1, locale = appLocale()) => unit(bytes / 1024 / 1024, 'megabyte', digits, locale);

// Below a megabyte in kilobytes: "0.0 MB" would read as nothing to download.
export const byteSize = (bytes, locale = appLocale()) => (bytes < 1024 * 1024
  ? unit(Math.max(1, Math.round(bytes / 1024)), 'kilobyte', 0, locale)
  : megabytes(bytes, 1, locale));

export const count = (n, locale = appLocale()) => Number(n || 0).toLocaleString(locale);
