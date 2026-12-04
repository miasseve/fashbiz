import mongoose from "mongoose";
import { auth } from "@/auth";
import dbConnect from "@/lib/db";
import Product from "@/models/Product";
import User from "@/models/User";
import {
  analyzeProductImages,
  AI_MODEL_CHOICES,
  DEFAULT_AI_MODEL,
} from "@/lib/aiProductAnalysis";
import { isLightPhotosOn, setLightPhotos, lightPhotoUrl } from "@/lib/aiPhotoSize";

/**
 * Admin "Compare AI setups" tool (Admin → AI Speed).
 *
 *   GET  -> the light-photos switch, the model choices, recent products to test on
 *   PUT  { lightPhotos: true|false } -> flips the switch for every upload
 *   POST { productId, a: { light, model }, b: { light, model } }
 *        -> runs the AI on that product's photos with both setups at the same
 *           time, and returns how long each step took and what each answered.
 *
 * Test runs are NOT written to the AI Speed report, and nothing about the
 * product is changed. Each run is a normal AI call (a fraction of a cent).
 */

async function requireAdmin() {
  const session = await auth();
  if (!session || !["admin", "developer"].includes(session.user.role)) return null;
  return session;
}

// Its own small size on purpose: using the 1024px light copy here would make
// Cloudinary create it in advance, and the test would then look faster than a
// real upload, where the AI is the first to ask for it.
function thumbUrl(url) {
  if (typeof url !== "string" || !url.includes("/image/upload/")) return url || null;
  return url.replace("/image/upload/", "/image/upload/c_fill,w_96,h_96/");
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export async function GET() {
  if (!(await requireAdmin())) return json({ error: "Unauthorized" }, 401);
  try {
    await dbConnect();
    const products = await Product.find({ "images.0.url": { $exists: true } })
      .select("title images userId createdAt")
      .sort({ createdAt: -1 })
      .limit(15)
      .lean();
    const owners = await User.find({ _id: { $in: products.map((p) => p.userId) } })
      .select("storename brandname")
      .lean();
    const ownerName = new Map(owners.map((u) => [String(u._id), u.storename || u.brandname || ""]));

    return json({
      lightPhotos: await isLightPhotosOn(),
      models: AI_MODEL_CHOICES,
      defaultModel: DEFAULT_AI_MODEL,
      recent: products.map((p) => ({
        id: String(p._id),
        title: p.title,
        store: ownerName.get(String(p.userId)) || "",
        photos: p.images.length,
        thumb: thumbUrl(p.images[0]?.url),
      })),
    });
  } catch (error) {
    console.error("[ai-compare] GET failed:", error);
    return json({ error: "Something went wrong" }, 500);
  }
}

export async function PUT(req) {
  const session = await requireAdmin();
  if (!session) return json({ error: "Unauthorized" }, 401);
  try {
    const { lightPhotos } = await req.json();
    if (typeof lightPhotos !== "boolean") return json({ error: "lightPhotos must be true or false" }, 400);
    const on = await setLightPhotos(lightPhotos);
    console.log(`[ai-compare] Light photos switched ${on ? "ON" : "OFF"} by ${session.user.id}`);
    return json({ lightPhotos: on });
  } catch (error) {
    console.error("[ai-compare] PUT failed:", error);
    return json({ error: "Something went wrong" }, 500);
  }
}

/** Size in KB of one photo URL as served (after the runs, so it can't warm anything). */
async function photoKb(url) {
  try {
    const res = await fetch(url, { cache: "no-store" });
    const buf = await res.arrayBuffer();
    return Math.round(buf.byteLength / 1024);
  } catch {
    return null;
  }
}

const setupOf = (s) => ({
  light: s?.light === true,
  model: AI_MODEL_CHOICES.includes(s?.model) ? s.model : DEFAULT_AI_MODEL,
});

export async function POST(req) {
  if (!(await requireAdmin())) return json({ error: "Unauthorized" }, 401);
  try {
    const body = await req.json();
    if (!mongoose.Types.ObjectId.isValid(body?.productId)) {
      return json({ error: "Pick a product" }, 400);
    }
    await dbConnect();
    const product = await Product.findById(body.productId).select("title images userId").lean();
    const urls = (product?.images || []).map((i) => i.url).filter(Boolean).slice(0, 4);
    if (!urls.length) return json({ error: "That product has no photos" }, 400);

    const setups = [setupOf(body.a), setupOf(body.b)];
    const ownerId = String(product.userId);

    // Both at the same moment, so they meet the same network and AI load.
    const results = await Promise.all(
      setups.map(async (setup) => {
        const start = Date.now();
        try {
          const r = await analyzeProductImages(urls, ownerId, {
            ownerUserId: ownerId,
            lightPhotos: setup.light,
            model: setup.model,
          });
          return {
            ...setup,
            ok: true,
            ms: Date.now() - start,
            timings: r._meta?.timings || {},
            refined: !!r._meta?.refinedWithExamples,
            answer: {
              title: r.title,
              brand: r.brand,
              size: r.size,
              category: r.category,
              subcategory: r.subcategory,
              color: r.color?.name,
              fabric: Array.isArray(r.fabric) ? r.fabric.join(", ") : r.fabric,
              condition: r.condition_grade,
              price_tag: r.price_tag_amount ?? null,
              store_category: r.storeCollection?.title || null,
              confidence: r.confidence_score,
              description: r.description,
            },
          };
        } catch (error) {
          return { ...setup, ok: false, ms: Date.now() - start, error: String(error.message || error) };
        }
      })
    );

    const [fullKb, lightKb] = await Promise.all([
      Promise.all(urls.map(photoKb)),
      Promise.all(urls.map((u) => photoKb(lightPhotoUrl(u)))),
    ]);

    return json({
      product: { id: String(product._id), title: product.title, photos: urls },
      photoKb: { full: fullKb, light: lightKb },
      results,
    });
  } catch (error) {
    console.error("[ai-compare] POST failed:", error);
    return json({ error: "Something went wrong" }, 500);
  }
}
