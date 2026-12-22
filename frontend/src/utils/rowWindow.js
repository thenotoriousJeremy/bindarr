// Windowing for a list whose rows differ in height (the trade pickers: a ticked
// card grows a quantity box, a sealed unit is shorter). utils/windowing.js
// covers the grids whose rows are all one height. Pure, so it is tested without
// a DOM; components/transfers/VirtualRows.jsx measures the rows and feeds it.

// Where each row starts, and at [count] where the list ends. A row that has not
// been drawn yet is taken to be `estimate` high.
export function rowOffsets(count, heightOf, estimate) {
  const offsets = new Array(count + 1);
  offsets[0] = 0;
  for (let row = 0; row < count; row++) offsets[row + 1] = offsets[row] + (heightOf(row) || estimate);
  return offsets;
}

// The row under position y.
function rowAt(offsets, y) {
  let low = 0;
  let high = offsets.length - 2;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (offsets[mid] <= y) low = mid;
    else high = mid - 1;
  }
  return Math.max(0, low);
}

// Rows [first, end) to draw for a viewport `height` high scrolled to `top`.
export function visibleRows(offsets, top, height, overscan = 3) {
  const count = offsets.length - 1;
  if (count <= 0) return { first: 0, end: 0 };
  return {
    first: Math.max(0, rowAt(offsets, top) - overscan),
    end: Math.min(count, rowAt(offsets, top + height) + 1 + overscan),
  };
}

// What to put in the list, in order: rows, and the space standing in for the
// ones between them. The row with keyboard focus stays drawn with its two
// neighbours however far it is scrolled away, or focus would fall to the page
// and Tab would start over.
export function rowPieces(offsets, { first, end }, focusRow = null) {
  const count = offsets.length - 1;
  const wanted = new Set();
  for (let row = first; row < end; row++) wanted.add(row);
  if (focusRow != null && focusRow >= 0 && focusRow < count) {
    for (let row = Math.max(0, focusRow - 1); row <= Math.min(count - 1, focusRow + 1); row++) wanted.add(row);
  }
  const pieces = [];
  let drawnTo = 0;
  for (const row of [...wanted].sort((a, b) => a - b)) {
    if (row > drawnTo) pieces.push({ space: offsets[row] - offsets[drawnTo], before: row });
    pieces.push({ row });
    drawnTo = row + 1;
  }
  if (count > drawnTo) pieces.push({ space: offsets[count] - offsets[drawnTo], before: count });
  return pieces;
}
