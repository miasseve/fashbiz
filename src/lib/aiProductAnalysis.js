import OpenAI from "openai";
import dbConnect from "@/lib/db";
import FabricOption from "@/models/FabricOption";
import { normalizeProductResponse } from "@/lib/normalize";
import { CATEGORIES, SUBCATEGORIES, NORMALIZED_FABRICS } from "@/lib/taxonomy";
import { retrieveSimilarProducts, buildEmbeddingText } from "@/lib/embeddings";
import { getStoreCollectionsForUser } from "@/lib/storeCollections";
import { tagRulesForCollection } from "@/lib/collectionTagRules";
import { isLightPhotosOn, lightPhotoUrl } from "@/lib/aiPhotoSize";

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// The model every upload uses. Others can only be picked from the admin
// compare tool, to test them before any switch (speed step 3).
export const DEFAULT_AI_MODEL = "gpt-4o-mini";
export const AI_MODEL_CHOICES = ["gpt-4o-mini", "gpt-4.1-mini", "gpt-4.1-nano", "gpt-4o"];

// The second "polish" round: look up similar approved listings, then a second
// AI call that rewrites the answer in their style. OFF since Dec 2026 — it
// added a few seconds, and because it can't see the photos it could turn a
// correct detail into a wrong one. With it off, the similar-listings lookup
// is skipped too (it only fed the polish), so the form fills straight after
// the AI has read the photos. Set to true to bring both back.
export const USE_POLISH_ROUND = false;

// When the polish round is on, it runs only when the first answer's
// confidence is below this (and similar listings were found). Was 0.85,
// then 0.7.
export const REFINE_BELOW_CONFIDENCE = 0.7;

// ── Required response schema for Structured Outputs ──
//
// Built fresh per request so the store's own collections can be injected as a
// closed enum. With no collections (guest, or a store with no connected
// Shopify) the result is byte-identical to the schema this was before the
// per-store work — no extra property, no extra `required` entry — so those
// callers are provably unchanged.
const PRODUCT_RESPONSE_SCHEMA = {
  type: "json_schema",
  json_schema: {
    name: "product_analysis",
    strict: true,
    schema: {
      type: "object",
      properties: {
        title: {
          type: "string",
          description:
            "Merchant-facing clean title. Specific, not generic — name the garment type, its most distinctive design detail (shape, hardware, print), and color. If the brand field is Unbranded but the silhouette alone is unmistakably a well-known design house's signature shape, name that style in the title with a '-Style' qualifier (never claim authenticity). If the brand field is set to a real name, use it plainly in the title — no '-Style' qualifier needed.",
        },
        brand: {
          type: "string",
          description:
            "Brand name. Set from a clearly legible label/logo, OR from a trademarked signature print/pattern (e.g. a monogram canvas, a house check) that is itself a recognized brand mark — that counts as confirmed, not a guess. 'Unbranded' only when neither a label nor a signature pattern is visible; a generic silhouette/shape alone is NOT enough evidence for this field.",
        },
        size: {
          type: "string",
          description:
            'Normalized size format (S, M, L, EU 38, etc.) read from a visible size label. Empty string "" when no size is readable — never guessed.',
        },
        category: {
          type: "string",
          enum: CATEGORIES,
          description: "Top-level category",
        },
        subcategory: { type: "string", description: "Store taxonomy subcategory" },
        color: {
          type: "object",
          description: "Dominant color of the product",
          properties: {
            name: { type: "string", description: "Color name (e.g. navy, cream, burgundy). Use 'multicolor' for patterns or multiple distinct colors." },
            hex: { type: "string", description: "Hex color code for the dominant color (e.g. #1A2B3C). Use #FFFFFF for multicolor." },
          },
          required: ["name", "hex"],
          additionalProperties: false,
        },
        fabric: {
          type: "array",
          items: { type: "string" },
          description:
            "Allowed material vocabulary. From a readable care label, or a fabric unmistakable from the photo (denim, leather, …). Empty [] when unknown — never guessed.",
        },
        description: { type: "string", description: "Short resale-ready copy" },
        condition_grade: {
          type: "string",
          enum: ["A", "B", "C"],
          description: "A = like new, B = good, C = fair",
        },
        condition_notes: { type: "string", description: "Visible wear or defects" },
        shopify_tags: {
          type: "array",
          items: { type: "string" },
          description: "REe + store tags for Shopify",
        },
        confidence_score: {
          type: "number",
          description: "0 to 1 confidence in the analysis",
        },
        price_tag_amount: {
          type: ["number", "null"],
          description:
            "The numeric price read directly off a visible physical price tag in the image, in the tag's own currency units (e.g. a tag reading '59 KR' → 59). Only set this when a price is clearly and unambiguously legible — null if no price tag is visible, or if it's blurry, handwritten and unclear, partially obscured, or otherwise not confidently readable. Never guess or estimate a price.",
        },
      },
      required: [
        "title",
        "brand",
        "size",
        "category",
        "subcategory",
        "color",
        "fabric",
        "description",
        "condition_grade",
        "condition_notes",
        "shopify_tags",
        "confidence_score",
        "price_tag_amount",
      ],
      additionalProperties: false,
    },
  },
};

// Prefix for the opaque per-request collection refs handed to the model.
const COLLECTION_REF_PREFIX = "c";

/**
 * Gives each of the store's collections a short, opaque ref (`c1`, `c2`, …) for
 * this request only.
 *
 * The model is never shown a title, handle or GID to return, because none of
 * them is safe to match on: handles contradict titles on real stores, and
 * titles are not unique either — one live store has two separate collections
 * both titled "Jakker". A ref maps back to exactly one GID, so an ambiguous
 * title can no longer resolve to the wrong collection.
 *
 * @param {Array} collections  from getStoreCollectionsForUser()
 * @returns {Map<string, object>} ref -> collection
 */
function buildCollectionRefMap(collections) {
  const map = new Map();
  collections.filter(canBeSuggested).forEach((c, i) => {
    if (c?.id) map.set(`${COLLECTION_REF_PREFIX}${i + 1}`, c);
  });
  return map;
}

/**
 * Whether a collection may be put in front of the model at all.
 *
 * Two reasons to withhold one, both of them about the collection rather than
 * about any particular shop — nothing here knows a store name, a brand or a
 * language:
 *
 *  1. The store's owner marked it "don't suggest". That is how a shop's brand
 *     categories and its catch-all buckets ("all products", "our favourites",
 *     "archive") are kept away from the model: they cannot be recognised from
 *     their names (one real store's are in Danish) nor from how many products
 *     they hold (catch-alls and real categories overlap in size). The owner can
 *     still choose one by hand — only the model's list is filtered (FR-06, D1).
 *  2. It fills itself from rules we cannot satisfy by tagging the product — a
 *     rule about price or title, say. Nothing we do could put a product in it,
 *     so suggesting it would promise a placement that silently never happens
 *     (FR-04, AC-13). The form still shows it, carrying the "automatic" marker
 *     it already had.
 */
function canBeSuggested(collection) {
  if (!collection?.id) return false;
  if (collection.isExcluded) return false;

  const tagPlan = tagRulesForCollection(collection.ruleSet);
  // null = a hand-kept collection, which we can always add a product to.
  if (tagPlan === null) return true;
  return tagPlan.eligible === true;
}

/**
 * The response schema for one request.
 *
 * @param {Map<string, object>} refMap  empty -> the unmodified base schema
 */
function buildProductResponseSchema(refMap) {
  if (!refMap || refMap.size === 0) return PRODUCT_RESPONSE_SCHEMA;

  const base = PRODUCT_RESPONSE_SCHEMA.json_schema.schema;
  const refs = [...refMap.keys()];

  return {
    ...PRODUCT_RESPONSE_SCHEMA,
    json_schema: {
      ...PRODUCT_RESPONSE_SCHEMA.json_schema,
      schema: {
        ...base,
        properties: {
          ...base.properties,
          store_collection_ref: {
            // Nullable on purpose: declining is better than a forced wrong pick.
            type: ["string", "null"],
            enum: [...refs, null],
            description:
              "The ref of the ONE store collection this garment belongs in, chosen by garment type only, or null if none fits.",
          },
        },
        required: [...base.required, "store_collection_ref"],
      },
    },
  };
}

/**
 * The collection list shown to the model.
 *
 * Both title and handle are included because the title alone can be ambiguous
 * (two collections titled "Jakker" differ only by handle), and a human reading
 * the same list in the form has the same problem.
 */
function buildCollectionPromptBlock(refMap) {
  if (refMap.size === 0) return "";

  // The URL handle is deliberately NOT shown. It was, and it lies: on a real
  // store the collection titled "PRADA" has the handle "skjorter" ("shirts"),
  // "SUPREME" has "t-shirts" and "GUCCI" has "sweatshirt". The one thing the
  // model was given to tell two collections apart was the one thing that
  // contradicted their contents. What is actually inside the collection is
  // shown instead, in the store's own words.
  //
  // JSON-encode every merchant string rather than hand-quoting it. A collection
  // can be named anything, including a quote or a newline, which would
  // otherwise break the shape of this list and let one row read as several.
  const lines = [...refMap.entries()]
    .map(([ref, c]) => {
      const title = JSON.stringify(c.title || "");
      return c.contents
        ? `  ${ref} = ${title} — ${JSON.stringify(c.contents)}`
        : `  ${ref} = ${title}`;
    })
    .join("\n");

  return `
        This store's own collections — pick the ONE that matches the garment, using store_collection_ref.
        Where a collection says what is inside it, that description comes from the products actually
        in it and is more reliable than its name:
${lines}

        Rules for store_collection_ref:
        - Choose on the GARMENT TYPE you can actually see (a jacket goes in the jackets collection).
        - Do NOT choose a collection named after a BRAND, even if you can read that brand on the
          label — brand placement is decided separately from the brand field, not from the image.
        - Do NOT choose a collection that describes a market segment, gender, price tier, or a
          curated/seasonal grouping ("new in", "all products", "our favourites", "sale").
        - Two collections may share a title. Use what is inside each to tell them apart; if you
          still cannot tell which is meant, return null rather than guessing.
        - Return null if no collection matches the garment type. Null is always better than a
          wrong collection.`;
}

/**
 * Turns the model's ref back into a real collection, or null.
 *
 * Two deterministic rejections, both store-agnostic — they classify nothing
 * about a particular shop, they only drop answers another layer owns or that
 * cannot be trusted:
 *
 *  1. An unknown ref (the enum should prevent it, but never trust a model's
 *     output as a lookup key).
 *  2. A collection whose title is the product's own brand. On a store with
 *     dozens of brand collections these are the most tempting wrong answer —
 *     the label is legible right there in the photo — and brand placement is
 *     decided deterministically from the brand field, not from the image. So
 *     a brand-shaped pick is dropped rather than acted on.
 *
 * @param {string|null} ref
 * @param {Map<string, object>} refMap
 * @param {string} brand  the normalized brand, used only for rejection 2
 */
function resolveStoreCollection(ref, refMap, brand) {
  if (!ref || refMap.size === 0) return null;

  const picked = refMap.get(ref);
  if (!picked) {
    console.warn(
      `[analyze-product] Model returned unknown store_collection_ref "${ref}" — ignoring.`
    );
    return null;
  }

  const title = (picked.title || "").trim().toLowerCase();
  const brandName = (brand || "").trim().toLowerCase();
  if (title && brandName && title === brandName) {
    console.warn(
      `[analyze-product] Rejected store_collection_ref "${ref}" ("${picked.title}") — ` +
        `it is the product's own brand collection, which is assigned from the brand ` +
        `field, not from the image.`
    );
    return null;
  }

  return {
    id: picked.id,
    title: picked.title,
    handle: picked.handle,
    // Snapshot for debugging only. Anything writing to Shopify must re-read
    // ruleSet live — a collection can be switched manual/automated at any time.
    isManual: picked.isManual,
  };
}

/**
 * The owner's own Shopify collections. Must NEVER break or block the upload:
 * a Shopify error, a timeout or a failed token decrypt all degrade to "no
 * collections", and analysis continues exactly as it does for a store with
 * none. getStoreCollectionsForUser already swallows its own failures and
 * returns [], and this try/catch is the belt to that braces.
 */
async function loadOwnerCollections(ownerUserId) {
  if (!ownerUserId) return [];

  let storeCollections = [];
  try {
    storeCollections = await getStoreCollectionsForUser(ownerUserId);
  } catch (err) {
    console.error(
      `[analyze-product] Collection fetch threw for owner ${ownerUserId} — continuing with no store collection:`,
      err.message
    );
    storeCollections = [];
  }

  // Never fail silently: a connected store that yields nothing is either a
  // real problem (decrypt, scopes, Shopify down) or an empty shop, and both
  // are worth seeing. The upload still succeeds either way.
  if (storeCollections.length === 0) {
    console.warn(
      `[analyze-product] Owner ${ownerUserId} produced NO store collections — ` +
        `storeCollection will be null. Either no OAuth-connected Shopify, a token ` +
        `decrypt failure, or a Shopify fetch error. See the [shopify-collections] ` +
        `and [shopifyStoreResolver] logs above for the store domain and reason.`
    );
  }
  return storeCollections;
}

/**
 * Core vision-analysis pipeline shared by the dashboard's own
 * /api/ai/analyze-product route and the public Discover-facing endpoint —
 * same model, same prompt, same normalization, so results never drift
 * between the two callers.
 *
 *  1. DB connect, then fabrics + the store's collections side by side
 *  2. Vision extraction, then similar-product pre-fetch (if storeId given)
 *  3. Single-pass refinement only when needed (low confidence + examples available)
 *  4. Backend normalization and validation
 *
 * @param {string[]} imageUrls - 1-4 hosted (Cloudinary) image URLs
 * @param {string|undefined} storeId - optional; enables the similarity-refinement step
 * @param {{ ownerUserId?: string }} [options]
 *   ownerUserId — the store owner, taken from the SESSION by the caller, never
 *   from the request body. Enables the store's own collections as an extra
 *   `storeCollection` field. Omitted (guest, try-free, public endpoint) ->
 *   `storeCollection: null` and everything else behaves exactly as before.
 *
 *   It is deliberately separate from `storeId`, which arrives in the request
 *   body and is therefore caller-controlled; see SECURITY-ISSUES.md #1. A
 *   store's category structure must not be readable by passing someone
 *   else's id.
 */
export async function analyzeProductImages(imageUrls, storeId, options = {}) {
  const { ownerUserId } = options;
  // Admin compare tool only; every real upload uses the default model.
  const model = AI_MODEL_CHOICES.includes(options.model) ? options.model : DEFAULT_AI_MODEL;
  // Optional progress callback ("reading" -> "similar" -> "refining" ->
  // "finishing") for the dashboard's loading screen. Never allowed to break
  // the analysis.
  const phase = (name) => {
    try {
      options.onPhase?.(name);
    } catch {
      // a progress message is never worth failing an upload over
    }
  };
  let validatedUrls = [];
  for (const url of imageUrls) {
    if (typeof url !== "string") continue;
    try {
      const parsed = new URL(url);
      if (["http:", "https:"].includes(parsed.protocol)) validatedUrls.push(url);
    } catch {
      // skip invalid URLs
    }
  }

  if (validatedUrls.length === 0) {
    throw Object.assign(new Error("No valid image URL provided"), { status: 400 });
  }

  // Cap at 4 images to control API cost
  validatedUrls = validatedUrls.slice(0, 4);

  // Per-step durations (ms), returned in _meta.timings (handy when debugging;
  // no longer saved anywhere). Measurement only — no step below runs
  // differently because of it.
  const timings = {};
  const analysisStart = Date.now();
  let stepStart = analysisStart;
  const lap = (key) => {
    const now = Date.now();
    timings[key] = now - stepStart;
    stepStart = now;
  };

  await dbConnect();
  lap("dbMs");

  // The fabric list and the store's collections don't depend on each other,
  // so they load side by side. Each is still timed on its own clock.
  const timed = async (key, fn) => {
    const start = Date.now();
    try {
      return await fn();
    } finally {
      timings[key] = Date.now() - start;
    }
  };
  const [fabrics, storeCollections, lightPhotos] = await Promise.all([
    timed("fabricsMs", () =>
      FabricOption.find({ active: true }).select("name").sort({ name: 1 }).lean()
    ),
    timed("collectionsMs", () => loadOwnerCollections(ownerUserId)),
    // "Light photos" switch (speed fix 6), unless the compare tool forces it.
    typeof options.lightPhotos === "boolean" ? options.lightPhotos : isLightPhotosOn(),
  ]);
  const fabricNames = fabrics.map((f) => f.name);

  const collectionRefMap = buildCollectionRefMap(storeCollections);
  const responseSchema = buildProductResponseSchema(collectionRefMap);

  // A store whose every collection is withheld from the model is a legitimate
  // state (AC-26) but also what a mistyped exclusion list looks like, so say so
  // once. The owner still gets the full list to choose from by hand.
  if (storeCollections.length > 0 && collectionRefMap.size === 0) {
    console.warn(
      `[analyze-product] All ${storeCollections.length} collections for owner ` +
        `${ownerUserId} are withheld from the AI (marked "don't suggest", or ` +
        `rule-driven in a way tags can't satisfy). Nothing will be suggested; ` +
        `the owner can still pick one by hand.`
    );
  }

  // With light photos on, the AI fetches a 1024px copy of each photo (see
  // aiPhotoSize.js). The stored photos are untouched either way.
  //
  // detail: "high" — without it OpenAI picks the level itself ("auto") and
  // can read a photo in its quick 512px low-detail mode, where small label
  // text (brand, size, care label) isn't readable. Costs a little more per
  // photo on the existing OpenAI bill.
  const imageContentBlocks = validatedUrls.map((url) => ({
    type: "image_url",
    image_url: { url: lightPhotos ? lightPhotoUrl(url) : url, detail: "high" },
  }));

  const multiImageNote =
    validatedUrls.length > 1
      ? `\nYou are given ${validatedUrls.length} images of the SAME product from different angles.
        Combine information from ALL images:
        - Use front/main image for color, style, and title
        - Use label/tag images for brand, size, and fabric if visible
        - Use detail/close-up images for condition assessment
        - If images show conflicting info, prefer what is most clearly visible`
      : "";

  phase("reading");
  stepStart = Date.now();
  const visionResponse = await openai.chat.completions.create({
    model,
    messages: [
      {
        role: "system",
        content: `You are a fashion resale product analyst for REe, a secondhand fashion platform.
        Analyze the product image(s) and extract structured information.
        ${multiImageNote}
        Categories available: ${JSON.stringify(CATEGORIES)}
        Subcategories by category: ${JSON.stringify(SUBCATEGORIES)}
        Allowed fabrics from store: ${JSON.stringify(fabricNames)}
        Standard fabrics: ${JSON.stringify(NORMALIZED_FABRICS)}
        Condition grades: A = like new, B = good with minor wear, C = fair with visible wear

        Rules:
        - Pick the BEST matching category and subcategory from the provided lists
        - Fabric: pick from the store fabric list first, then standard fabrics. Take it from a readable care/composition label when there is one. Without a label, only name a fabric that is unmistakable from the photo itself (e.g. denim, leather, suede, fur, sequins); otherwise return an empty list [] — never guess (the store fills it in)
        - Color: analyze the dominant color visually and return both a descriptive name and its exact hex code
          - Return { "name": "navy", "hex": "#1B2A6B" } for a single dominant color
          - If multiple distinct colors or patterns exist, return { "name": "multicolor", "hex": "#FFFFFF" }
          - Be specific — prefer "cream" over "white", "burgundy" over "red", "olive" over "green" where accurate
        - Size: ONLY from a size label, tag or printed size that is actually readable in the image(s); use format S/M/L/XL or EU/IT/US sizes. If no size is readable, return an empty string "" — never estimate or guess a size from how the garment looks (the store fills it in). Exception: bags, jewellery and other accessories that come in one size get "One Size"
        - Condition: assess from visible wear, stains, pilling, damage in the image
        - Tags: include product type, gender (men/women/unisex), color, style (casual/formal/vintage)
        - confidence_score: rate 0-1 based on image clarity and label visibility. Multiple clear images should increase confidence.
        - Description: write a short (1-2 sentence) resale-ready product description that calls out the garment's most distinctive, sellable details (silhouette, hardware, print, trim) — not a generic restatement of the category
        - Brand has two kinds of valid evidence, treated the same way:
          1. A clearly legible label/logo/tag.
          2. A trademarked signature PRINT or PATTERN that is itself a recognized brand mark (e.g. an interlocking monogram canvas, a house check) — this is as confirmed as a label, because the pattern itself IS the brand mark, not a guess.
          If either is present, set "brand" to the real name, and the title/description should use it plainly (no "-Style" qualifier).
        - A generic SILHOUETTE or SHAPE alone (no visible label and no signature print — e.g. just a particular frame or jacket cut) is weaker evidence. It is NOT enough to set "brand" — leave "brand" as "Unbranded". But the title/description may still note the resemblance as "<House>-Style" or "in the style of <House>", without claiming it's confirmed authentic.
        - Do NOT invent a brand with no visual evidence at all (no label, no signature print, no recognizable silhouette) — "brand" must be "Unbranded" and the title/description should not reference any house name.
          Example: a legible interlocking-GG monogram canvas print → brand: "Gucci", title: "Gucci Monogram Puffer Jacket with Blue Accents"
          Example: label illegible, but the frame shape alone is unmistakably a specific design house's signature silhouette, no print/logo visible → brand: "Unbranded", title: "Dior Technologic-Style Gold Aviator Sunglasses, Two-Tone Mirror Lenses"
          Example: no recognizable design cues at all → brand: "Unbranded", title: "Navy Cotton Crewneck T-Shirt" (plain, no invented style reference)
        - price_tag_amount: only set this if a physical price tag is visible AND its price is clearly, unambiguously legible. If there's no tag, or it's blurry/handwritten/obscured/uncertain in any way, return null — never guess a price
${buildCollectionPromptBlock(collectionRefMap)}`,
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: validatedUrls.length > 1
              ? `Analyze these ${validatedUrls.length} images of the same fashion product for resale listing. Combine details from all angles.`
              : "Analyze this fashion product image for resale listing.",
          },
          ...imageContentBlocks,
        ],
      },
    ],
    response_format: responseSchema,
    temperature: 0.2,
    max_tokens: 800,
  });
  lap("visionMs");

  let visionResult;
  try {
    visionResult = JSON.parse(visionResponse.choices[0]?.message?.content?.trim());
  } catch {
    throw Object.assign(new Error("Failed to parse vision response"), { status: 500 });
  }

  let similarExamples = [];
  stepStart = Date.now();
  if (USE_POLISH_ROUND && storeId) {
    phase("similar");
    try {
      const queryText = buildEmbeddingText({
        title: visionResult.title,
        brand: visionResult.brand,
        category: visionResult.category,
        subcategory: visionResult.subcategory,
        color: visionResult.color,
        fabric: visionResult.fabric,
        description: visionResult.description,
        condition_notes: visionResult.condition_notes,
      });

      similarExamples = await retrieveSimilarProducts(queryText, storeId, visionResult.category, 5);
    } catch (err) {
      console.error("Similarity search failed (non-blocking):", err.message);
    }
  }
  lap("similarMs");

  let finalAiResult = visionResult;
  // The polish pass is a second AI call (a few seconds). Only worth waiting
  // for when the first answer is unsure. Was 0.85 — lowered for speed, so a
  // reasonably confident answer goes straight to the form. Raise it back to
  // 0.85 to polish more uploads again.
  const needsRefinement =
    USE_POLISH_ROUND &&
    similarExamples.length > 0 &&
    visionResult.confidence_score < REFINE_BELOW_CONFIDENCE;

  // The refinement pass aligns WRITING STYLE against other approved listings.
  // Collection placement is a factual call about this garment, and another
  // product's style says nothing about it — so the refinement neither sees the
  // ref (stripped here) nor is allowed to return one (its schema is the base
  // PRODUCT_RESPONSE_SCHEMA, which has no such property). The vision pass's
  // answer is carried forward verbatim below.
  const { store_collection_ref: visionCollectionRef = null, ...visionForRefinement } =
    visionResult;

  if (needsRefinement) {
    phase("refining");
    const examplesText = similarExamples
      .map((ex, i) => {
        const p = ex.product;
        return `Example ${i + 1}${ex.sameStore ? " (same store)" : ""}:
Title: ${p.title}
Brand: ${p.brand}
Category: ${p.category} > ${p.subcategory}
Color: ${Array.isArray(p.color) ? p.color.join(", ") : p.color}
Fabric: ${Array.isArray(p.fabric) ? p.fabric.join(", ") : p.fabric}
Condition: ${p.condition_grade} — ${p.condition_notes || "none"}
Tags: ${p.shopify_tags?.join(", ") || "none"}`;
      })
      .join("\n\n");

    try {
      const refinementResponse = await openai.chat.completions.create({
        model,
        messages: [
          {
            role: "system",
            content: `You are refining a product listing for REe, a secondhand fashion platform.
You have an initial analysis and similar approved listings from the store.
Use the examples to align your output with the store's style and conventions.

INITIAL ANALYSIS:
${JSON.stringify(visionForRefinement, null, 2)}

SIMILAR APPROVED LISTINGS:
${examplesText}

Rules:
- Keep the same schema structure
- Align title style, tag conventions, and description tone with the examples
- Do not change the brand field — it is carried over from the initial analysis regardless of what you return here, since you cannot see the product images
- Do not change factual information (color, size) unless the examples clearly show a pattern
- Maintain or improve the confidence score based on example alignment

Categories: ${JSON.stringify(CATEGORIES)}
Condition grades: A/B/C`,
          },
          {
            role: "user",
            content: "Refine the product listing based on the similar approved examples. Return the full product object.",
          },
        ],
        response_format: PRODUCT_RESPONSE_SCHEMA,
        temperature: 0.15,
        max_tokens: 600,
      });

      finalAiResult = JSON.parse(refinementResponse.choices[0]?.message?.content?.trim());
      // Brand is a factual read off the images, same as store_collection_ref
      // above — the refinement pass never sees the images, only the similar
      // listings' text, so it has no basis to add, drop or change a brand the
      // vision pass already determined. Carried forward verbatim rather than
      // trusted from the refinement response.
      finalAiResult.brand = visionResult.brand;
    } catch {
      console.error("Refinement parse failed, using vision result");
    }
  }
  timings.refineMs = needsRefinement ? Date.now() - stepStart : 0;
  timings.analysisMs = Date.now() - analysisStart;

  phase("finishing");
  const normalized = normalizeProductResponse(finalAiResult);

  // Resolve the ref to a real collection. Done here, not in normalize.js —
  // that module is the taxonomy-snapping layer and deliberately knows nothing
  // about per-store data.
  const storeCollection = resolveStoreCollection(
    visionCollectionRef,
    collectionRefMap,
    normalized.brand
  );

  return {
    ...normalized,
    storeCollection,
    // EVERY collection on the store, not the trimmed list the model saw. The
    // owner stays in charge of their own shop: a collection withheld from the
    // AI — one they marked "don't suggest", or one that fills itself from rules
    // we can't satisfy — is still theirs to choose by hand (FR-06, D1, AC-15).
    // Empty for a guest or a store with no connected Shopify.
    storeCollectionOptions: storeCollections.map((c) => ({
      id: c.id,
      title: c.title,
      handle: c.handle,
      isManual: c.isManual,
      // What is really inside it, in the store's own words. The form shows this
      // in place of the handle, which contradicts the contents on a real store.
      // Empty when we don't know yet — the row then shows the name alone.
      contents: c.contents || "",
    })),
    _meta: {
      similarExamplesUsed: similarExamples.length,
      refinedWithExamples: needsRefinement,
      imagesAnalyzed: validatedUrls.length,
      lightPhotos,
      model,
      rawAiOutput: visionResult,
      timings,
    },
  };
}
