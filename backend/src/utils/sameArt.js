// Whether rows of two scan catalogs are the same picture: one card, in two languages.
//
// Measured on the Portuguese and the English catalog: 95% of the pairs that are one card
// are above 0.87, and the nearest other card is at 0.68 as a rule. One above 0.80 is a
// reprint, of the same art.
const SAME_ART = 0.80;

function sameArt(a, b) {
  const { dim } = a.c;
  let dot = 0;
  for (let k = 0; k < dim; k++) dot += a.c.cat[a.i * dim + k] * b.c.cat[b.i * dim + k];
  return dot >= SAME_ART;
}

// Tells each English candidate which of those from the scanned language's catalog (`own`)
// it is the picture of, for scanCandidates.settleLanguages. `rows` has the hit behind each
// candidate: { c: its catalog, i: its row }.
function markSameArt(candidates, rows, own) {
  candidates.forEach((candidate, i) => {
    if (rows[i].c === own) return;
    candidate.sameArt = candidates.filter((_, j) => rows[j].c === own && sameArt(rows[i], rows[j])).map(c => c.cardId);
  });
}

module.exports = { markSameArt, SAME_ART };
