// A count as typed: a whole number from 1 to `most`, and 1 while there is none to read.
export const quantityFrom = (text, most) => Math.min(Math.max(1, Number(most) || 1), Math.max(1, Math.trunc(Number(text)) || 1));
