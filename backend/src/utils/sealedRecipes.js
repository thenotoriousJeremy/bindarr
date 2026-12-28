// What is inside a sealed product: the shared recipes (sealed_templates and their
// components), which one opening a purchase applies, and the limits a recipe keeps,
// whether it is typed in (routes/sealed.js) or comes out of a backup (routes/backup.js).
const db = require('../db');
const { Refusal } = require('./route');

const COMPONENT_TYPES = ['card', 'product'];
const MAX_QUANTITY = 1000;
const MAX_TEMPLATE_COMPONENTS = 100;

const componentsOf = (templateId) => db.all(`SELECT * FROM sealed_template_components WHERE template_id = ?`, [templateId]);

// The recipe for a product, by product identity: by product_id when the purchase
// is catalog-linked, else an exact product_name match. Returns the template plus
// its components, or null.
//
// Recipes are shared, one per product, so reading one is anyone's. Applying one
// without being asked is not: with `trustedBy`, only a recipe that user created,
// or an admin did, is returned. Opening a unit passes the purchase's buyer, so
// another member's recipe can no longer decide which cards land in their
// collection; they still see it, and get it by saving the purchase with it.
async function matchTemplate(productId, productName, game, { trustedBy = null } = {}) {
  const trust = trustedBy == null ? '' : ` AND (user_id = ? OR user_id IN (SELECT id FROM users WHERE role = 'admin'))`;
  const trustParams = trustedBy == null ? [] : [trustedBy];
  const template = productId
    ? await db.get(`SELECT * FROM sealed_templates WHERE product_id = ? AND game = ?${trust}`, [productId, game || 'pokemon', ...trustParams])
    : await db.get(`SELECT * FROM sealed_templates WHERE product_id IS NULL AND product_name = ? COLLATE NOCASE AND game = ?${trust}`, [productName, game || 'pokemon', ...trustParams]);
  return template ? { ...template, components: await componentsOf(template.id) } : null;
}

// Which state of a recipe's contents somebody was shown. Saving a recipe writes its
// components anew and their ids are never used again, so the highest one names it.
const versionOf = (template) => `${template.id}.${template.components.reduce((top, c) => Math.max(top, c.id), 0)}`;

// Whether `userId` gets a recipe's contents without being asked: their own, an admin's,
// or one whose maker is gone, which only an admin can change.
async function trusts(userId, template) {
  if (template.user_id == null || Number(template.user_id) === Number(userId)) return true;
  return !!(await db.get(`SELECT 1 FROM users WHERE id = ? AND role = 'admin'`, [template.user_id]));
}

// Another member's recipe is applied as its buyer saw it when they saved the purchase:
// `recipe_seen` holds those components, so a later edit reaches no purchase already made.
const seenJson = (components) => JSON.stringify(components.map(c => ({
  component_type: c.component_type, quantity: c.quantity, card_id: c.card_id ?? null, product_name: c.product_name ?? null,
  sealed_type: c.sealed_type ?? null, product_id: c.product_id ?? null, game: c.game ?? null, expected_cards: c.expected_cards ?? null,
})));

// Whether a list of components is one the app would have saved.
function withinLimits(components) {
  if (!Array.isArray(components) || components.length > MAX_TEMPLATE_COMPONENTS) return false;
  let total = 0;
  for (const c of components) {
    if (!c || !COMPONENT_TYPES.includes(c.component_type)) return false;
    const quantity = c.quantity == null ? 1 : Number(c.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) return false;
    total += quantity;
  }
  return total <= MAX_QUANTITY;
}

// The components in `recipe_seen`, or null when there are none to go by.
function readSeen(json) {
  if (!json) return null;
  try {
    const components = JSON.parse(json);
    return withinLimits(components) ? components : null;
  } catch { return null; }
}

// The recipe opening a unit of `purchase` applies: the one the purchase was saved
// with, as its buyer saw it, else one its buyer may be given without asking.
async function recipeForOpening(purchase) {
  if (!purchase) return { template: null, attach: false };
  const seen = readSeen(purchase.recipe_seen);
  if (seen) return { template: { id: purchase.template_id, components: seen }, attach: false };
  if (purchase.template_id) {
    const template = await db.get(`SELECT * FROM sealed_templates WHERE id = ?`, [purchase.template_id]);
    if (!template || !(await trusts(purchase.user_id, template))) return { template: null, attach: false };
    return { template: { ...template, components: await componentsOf(template.id) }, attach: false };
  }
  const template = await matchTemplate(purchase.product_id, purchase.product_name, purchase.game, { trustedBy: purchase.user_id });
  return { template, attach: !!template };
}

// Every recipe, to follow what is inside what. Read once for a whole restore, which
// adds the recipes it makes as it goes (`add`).
async function recipeGraph() {
  const templates = await db.all(`SELECT id, product_id, product_name, game FROM sealed_templates`);
  const nameOf = (name) => String(name || '').trim().toLowerCase();
  const keyOf = (productId, name, game) => (productId != null && productId !== '' ? `${game}:id:${Number(productId)}` : `${game}:name:${nameOf(name)}`);
  const byKey = new Map();
  const componentsById = new Map();
  const add = (template, components) => {
    byKey.set(keyOf(template.product_id, template.product_name, template.game), template);
    componentsById.set(template.id, components);
  };
  const byTemplate = new Map();
  for (const c of await db.all(`SELECT * FROM sealed_template_components`)) {
    if (!byTemplate.has(c.template_id)) byTemplate.set(c.template_id, []);
    byTemplate.get(c.template_id).push(c);
  }
  for (const template of templates) add(template, byTemplate.get(template.id) || []);

  // Whether a recipe for this product with these components would hold itself.
  // `existingId` is the recipe they replace.
  const loops = (productId, productName, game, existingId, components) => {
    const root = keyOf(productId, productName, game);
    const visited = new Set();
    const queue = [[components, game]];
    while (queue.length) {
      const [parts, partsGame] = queue.pop();
      for (const part of parts) {
        if (part.component_type !== 'product') continue;
        const key = keyOf(part.product_id, part.product_name, part.game || partsGame);
        if (key === root) return true;
        const child = byKey.get(key);
        if (!child || visited.has(child.id)) continue;
        if (existingId != null && Number(child.id) === Number(existingId)) return true;
        visited.add(child.id);
        queue.push([componentsById.get(child.id) || [], child.game]);
      }
    }
    return false;
  };
  return { add, loops };
}

async function assertNoRecipeCycle(productId, productName, game, existingId, components) {
  if ((await recipeGraph()).loops(productId, productName, game, existingId, components)) {
    throw new Refusal(400, "A product can't contain itself");
  }
}

module.exports = {
  COMPONENT_TYPES, MAX_QUANTITY, MAX_TEMPLATE_COMPONENTS,
  matchTemplate, versionOf, trusts, seenJson, readSeen, withinLimits, recipeForOpening, recipeGraph, assertNoRecipeCycle,
};
