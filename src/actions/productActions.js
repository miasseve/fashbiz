"use server";
import { after } from "next/server";
import { auth } from "@/auth";
import dbConnect from "@/lib/db";
import Product from "@/models/Product";
import User from "@/models/User";
import axios from "axios";
import Cart from "@/models/Cart";
import Account from "@/models/Account";
import {
  updateShopifyProduct,
  createShopifyProduct,
  addProductToStoreCollection,
  deleteShopifyProduct,
  getShopifyLocations,
  updateInventory,
  disableShopifyProduct,
  getShopifyProductStorefrontUrl,
} from "./shopifyAction";
import { resolveStoreForUser, resolveStoreConfigForUser } from "@/lib/shopifyStoreResolver";
import { hideSoldProductOnShopify } from "@/lib/shopifySoldSync";
import { sanitizeStoreCollection } from "@/lib/storeCollections";
import {
  getStoreCategoryFacts,
  storeSpellingForType,
  storeTypeForCollection,
} from "@/lib/storeCategoryFacts";
import InstagramPostLog from "@/models/InstagramPostLogs";
import Notification from "@/models/Notification";
import Transaction from "@/models/Transaction";
import { getShopifyStorefrontPassword, buildStorefrontLink } from "@/lib/shopifySettings";
// import {
//   createWixProduct,
//   unlinkWixProduct,
//   deleteWixProduct,
//   updateWixProduct,
//   archiveWixProduct,
//   unarchiveWixProduct
// } from "./wixActions";

/**
 * Puts a just-created Shopify product into the store collection the AI / the
 * owner picked. Never throws — every outcome is logged with the reason.
 */
async function placeProductInStoreCollection(shopifyProductId, pickedCollection, storeConfig) {
  try {
    const placement = await addProductToStoreCollection(
      shopifyProductId,
      pickedCollection.id,
      storeConfig,
    );
    const label = placement.title || pickedCollection.title || pickedCollection.id;
    if (placement.status === "added") {
      console.log(`[collection] Added ${shopifyProductId} to "${label}"`);
    } else if (placement.status === "tagged") {
      // Equally a success, by the other mechanism: the collection fills itself
      // from its rules, so the product was tagged to match instead of being
      // written into the collection. Logged distinctly, and with the tags,
      // because which mechanism ran is the only evidence that the live
      // manual/rule-driven check is working.
      console.log(
        `[collection] Tagged ${shopifyProductId} for "${label}" with ` +
          `[${(placement.tags || []).join(", ")}]`,
      );
    } else {
      console.warn(
        `[collection] ${placement.status} for ${shopifyProductId} -> "${label}": ${placement.reason}`,
      );
    }
  } catch (collectionError) {
    // Belt to the braces — addProductToStoreCollection already swallows its
    // own failures and returns a status.
    console.error(
      `[collection] Unexpected failure placing ${shopifyProductId}:`,
      collectionError.message,
    );
  }
}

export async function createProduct(formData) {
  let placeInStoreCollection = null; // set when there is a collection to place it in
  let createdShopifyProduct = false;
  let shopifyProductId = null;
  let shopifyVariantId = null;
  let shopifyInventoryItemId = null;
  let shopifyLocationId = null;
  try {
    const session = await auth();

    if (!session) {
      return { status: 400, error: "User is not authenticated" };
    }

    const {
      title,
      sku,
      brand,
      description,
      price,
      images,
      firstName,
      lastName,
      email,
      accountId,
      color,
      subcategory,
      // collectionId,
      collect,
      size,
      fabric,
      pointsValue = null,
      category = "Uncategorized",
      condition_grade = null,
      condition_notes = "",
      needsReview = false,
      aiConfidenceScore = null,
      storeCollection = null,
    } = formData;
    await dbConnect();
    const formattedPrice = Number(parseFloat(price).toFixed(2));
    let productId = null;
    let brandPrice = null;
    let isDemo = false;
    const sizesArray = Array.isArray(size) ? size : [size]; // ["S","M","L"] or [28,30]
    // Generate Barcode Value
    const year = new Date().getFullYear().toString().slice(-2);
    const brandCode = brand
      ? brand
          .replace(/[^A-Za-z0-9]/g, "")
          .toUpperCase()
          .slice(0, 3)
      : "XXX";
    const barcodeValue = `REE-${brandCode}${sku}${year}`;
    const demoAccount = await Account.findOne({
      userId: session.user.id,
      mode: "demo",
    });
    if (demoAccount) {
      isDemo = true;
      const subscriber = await User.findById(session.user.id).select("isActive");
      if (subscriber?.isActive) {
        isDemo = false;
      } else {
        const demoProductCount = await Product.countDocuments({
          userId: session.user.id,
          isDemo: true,
        });
        if (demoProductCount >= demoAccount?.demoProductLimit) {
          return {
            status: 400,
            error: `Demo product limit of ${demoAccount.demoProductLimit} reached.`,
          };
        }
      }
    }

    if (collect === true) {
      const userId = await User.findOne({ brandname: brand }).select("_id");
      const reeamt = await Account.findOne({ userId: userId?._id }).select(
        "reeCollectAmount",
      );
      brandPrice = reeamt
        ? Number(parseFloat(reeamt?.reeCollectAmount).toFixed(2))
        : null;
    }

    if (collect === false && !isDemo) {
      try {
        // Fetch store name for Shopify metafield
        const storeUser = await User.findById(session.user.id).select("storename brandname");
        const storeName = storeUser?.storename || storeUser?.brandname || "";

        // Route to the store owner's own OAuth-connected Shopify when they have
        // one; otherwise sync to the base store exactly as before. We pass a
        // storeConfig ONLY for a real OAuth store — an env/base resolution is
        // left undefined so createShopifyProduct takes its byte-identical
        // no-storeConfig path (shared client, same API version, and the FB/IG
        // publication cache + SHOPIFY_FACEBOOK_PUBLICATION_ID env shortcut).
        const resolvedStore = await resolveStoreForUser(session.user.id);
        // The owner has their own Shopify connected but it can't be used right
        // now. Stop before any Shopify call: this product must never land on
        // the base store instead.
        if (resolvedStore?.source === "oauth-unavailable") {
          console.error(
            `[createProduct] Connection to ${resolvedStore.storeDomain} unavailable: ${resolvedStore.reason}`,
          );
          return {
            status: 400,
            error:
              "Your Shopify connection is not active. Please contact leStores support to reconnect.",
          };
        }
        const storeConfig =
          resolvedStore?.source === "oauth" ? resolvedStore : undefined;

        // The product type written to Shopify should read in the store's OWN
        // spelling, exactly as they already write it on their own products —
        // including a typo of theirs, and their own choice between "t-shirt"
        // and "T-shirt". Their storefront filters are case-sensitive, so our
        // spelling of the same thing splits their filters in two.
        //
        // Two sources, in this order. The category the owner chose is the
        // better one: whatever that category is full of is what this store
        // calls these things, which is the only route from our "Accessories"
        // to their `accesories` or from our "Jackets" to their `jakke`. Failing
        // that — no category picked — a direct match on our own word can still
        // settle a difference in case, their "t-shirt" against our "T-shirt".
        //
        // Only ever narrowed to a spelling the store actually uses; when
        // neither source has an answer, the value is left exactly as it is
        // today. Done here rather than inside createShopifyProduct on purpose:
        // the other callers of that function sync to the BASE store, which has
        // no "own spelling" to match.
        let ownSpelling = "";
        if (storeConfig) {
          const facts = getStoreCategoryFacts(storeConfig);
          const picked = sanitizeStoreCollection(storeCollection);
          ownSpelling =
            storeTypeForCollection(facts, picked?.id) ||
            storeSpellingForType(facts, formData?.subcategory);
        }

        // Create product in Shopify (points products get price=0 + metafields)
        const shopifyResponse = await createShopifyProduct(
          {
            ...formData,
            ...(pointsValue != null ? { price: 0 } : {}),
            ...(ownSpelling ? { subcategory: ownSpelling } : {}),
            pointsValue,
            storeName,
            barcodeValue,
          },
          storeConfig,
        );
        if (shopifyResponse.status === 200) {
          shopifyProductId = shopifyResponse.productId;
          shopifyVariantId = shopifyResponse.variantId;
          shopifyInventoryItemId = shopifyResponse.inventoryItemId;
          shopifyLocationId = shopifyResponse.locationId || null;
          createdShopifyProduct = true;

          // Place the product in the collection chosen during AI analysis, on
          // the owner's own store. It can NEVER fail the upload: a collection
          // that didn't get set is a far smaller problem than an upload that
          // errored. Every outcome is logged with the reason.
          //
          // Speed: only PREPARED here and run once the product is saved and
          // the store already sees the barcode screen (see `after` below), so
          // the store no longer waits for these extra Shopify calls.
          const pickedCollection = sanitizeStoreCollection(storeCollection);
          if (pickedCollection) {
            const productGid = shopifyProductId;
            placeInStoreCollection = () =>
              placeProductInStoreCollection(productGid, pickedCollection, storeConfig);
          } else if (storeConfig) {
            // Logged so a product missing from every collection on a connected
            // store can be traced to "nothing was picked" in the Vercel logs.
            console.warn(
              `[collection] No collection picked for ${shopifyProductId} on ${storeConfig.storeDomain}`,
            );
          }
        } else {
          return {
            status: 400,
            error:
              shopifyResponse.error ||
              "Failed to create product on Shopify. Please try again.",
          };
        }
        // Create product in Wix
        // const wixResult = await createWixProduct({
        //   title,
        //   description,
        //   formattedPrice,
        //   sku,
        //   images,
        //   color,
        //   size,
        //   fabric,
        //   subcategory,
        //   collectionId,
        // });

        // productId = wixResult.productId;
      } catch (error) {
        if (error.response) {
          const { status, data } = error.response;
          if (
            status === 400 &&
            data?.message === "requirement failed: product.sku is not unique"
          ) {
            return { status: 400, error: "SKU already exists" };
          } else {
            return { status: 400, error: data?.message };
          }
        } else {
          return {
            status: 400,
            error: error.response?.data?.message || error?.message,
          };
        }
      }
    }

    // Save product in MongoDB (always happens regardless of collect value)
    const newProduct = new Product({
      sku,
      title,
      brand,
      subcategory,
      category: category || "Uncategorized",
      description,
      color,
      price: formattedPrice,
      pointsValue: pointsValue,
      images,
      brandPrice: brandPrice,
      userId: session.user.id,
      consignorName: `${firstName ?? ""} ${lastName ?? ""}`.trim(),
      consignorEmail: email ?? "",
      consignorAccount: accountId ?? "",
      wixProductId: productId, // Will be null if collect === true
      collect: collect ?? false,
      size,
      fabric,
      condition_grade: condition_grade || null,
      condition_notes: condition_notes || "",
      barcode: barcodeValue,
      isDemo: isDemo,
      shopifyProductId: shopifyProductId,
      shopifyVariantId: shopifyVariantId,
      shopifyInventoryItemId: shopifyInventoryItemId,
      shopifyLocationId,
      needsReview: needsReview || false,
      aiConfidenceScore: aiConfidenceScore ?? null,
      // Stored as the record of what was chosen. The actual placement on
      // Shopify happens above, from the live collection, not from this value.
      storeCollection: sanitizeStoreCollection(storeCollection),
    });

    await newProduct.save();

    await User.findByIdAndUpdate(session.user.id, {
      $push: { products: newProduct._id },
    });

    // The product is saved on both sides — now the collection placement can
    // run after the response has gone out (outside a request, e.g. a script,
    // `after` throws and it just runs here instead).
    if (placeInStoreCollection) {
      try {
        after(placeInStoreCollection);
      } catch {
        await placeInStoreCollection();
      }
    }

    const link =
      process.env.NODE_ENV === "development"
        ? `${process.env.NEXT_PUBLIC_FRONTEND_URL}/product/${newProduct._id}`
        : `${process.env.NEXT_PUBLIC_FRONTEND_LIVE_URL}/product/${newProduct._id}`;

    return {
      status: 200,
      message:
        collect === false
          ? // Deliberately does not claim the collection was set. Placement is
            // non-blocking and can legitimately be skipped (an automated
            // collection fills itself from tags), so asserting it here would
            // sometimes tell the owner something untrue.
            "Product created successfully and synced to your store"
          : "Product saved successfully (Shopify creation skipped)",
      data: {
        link,
        product: JSON.stringify(newProduct),
      },
    };
  } catch (error) {
    if (createdShopifyProduct && shopifyProductId) {
      try {
        // Roll back on the SAME store the product was created on, so the
        // just-created listing is removed from the owner's connected Shopify
        // rather than being left orphaned while a base-store delete no-ops.
        const storeConfig = await resolveStoreConfigForUser(session.user.id);
        await deleteShopifyProduct(shopifyProductId, storeConfig);
      } catch (rollbackError) {
        // Log for manual cleanup
        console.error("CRITICAL: Orphaned Shopify product", shopifyProductId);
      }
    }
    return { status: 500, error: error.message || "Failed to create product" };
  }
}

// Max products a not-logged-in guest can upload per browser session
// (identified by the ree_guest_session cookie -> guestSessionId).
const GUEST_PRODUCT_LIMIT = 25;

export async function createGuestProduct(formData) {
  let createdShopifyProduct = false;
  let shopifyProductId = null;
  let shopifyVariantId = null;
  let shopifyInventoryItemId = null;
  let shopifyProductHandle = null;
  try {
    const {
      title,
      sku,
      brand,
      description,
      price,
      images,
      color,
      subcategory,
      size,
      fabric,
      guestSessionId,
    } = formData;

    await dbConnect();

    // Guest upload cap: a not-logged-in user (identified by the ree_guest_session
    // cookie -> guestSessionId) may upload at most GUEST_PRODUCT_LIMIT demo products.
    if (guestSessionId) {
      const guestProductCount = await Product.countDocuments({
        isDemo: true,
        guestSessionId,
      });
      if (guestProductCount >= GUEST_PRODUCT_LIMIT) {
        return {
          status: 403,
          limitReached: true,
          error: `You've reached the ${GUEST_PRODUCT_LIMIT}-product free limit. Please sign up to upload more.`,
        };
      }
    }

    // Find test store user to link guest products
    let testUserId = process.env.TEST_STORE_USER_ID;
    if (!testUserId) {
      const testUser = await User.findOne({ role: "store" }).select("_id");
      if (!testUser) {
        return { status: 400, error: "No test store configured. Please contact support." };
      }
      testUserId = testUser._id.toString();
    }

    const formattedPrice = Number(parseFloat(price).toFixed(2));
    const year = new Date().getFullYear().toString().slice(-2);
    const brandCode = brand
      ? brand.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 3)
      : "XXX";
    const barcodeValue = `REE-${brandCode}${sku}${year}`;

    // Guest/demo products are saved to MongoDB only — never synced to Shopify

    // Save in MongoDB
    const newProduct = new Product({
      sku,
      title,
      brand,
      subcategory,
      category: "Uncategorized",
      description,
      color,
      price: formattedPrice,
      images,
      userId: testUserId,
      consignorName: "Guest User",
      consignorEmail: "",
      consignorAccount: "",
      collect: false,
      size,
      fabric,
      barcode: barcodeValue,
      isDemo: true,
      guestSessionId: guestSessionId || null,
      shopifyProductId,
      shopifyVariantId,
      shopifyInventoryItemId,
      needsReview: false, // guest products don't go through review
      aiConfidenceScore: null,
    });

    await newProduct.save();

    await User.findByIdAndUpdate(testUserId, {
      $push: { products: newProduct._id },
    });

    const link =
      process.env.NODE_ENV === "development"
        ? `${process.env.NEXT_PUBLIC_FRONTEND_URL}/product/${newProduct._id}`
        : `${process.env.NEXT_PUBLIC_FRONTEND_LIVE_URL}/product/${newProduct._id}`;

    const shopifyStoreDomain = process.env.SHOPIFY_STOREFRONT_DOMAIN || process.env.SHOPIFY_STORE_DOMAIN;
    const rawShopifyProductUrl = shopifyProductHandle && shopifyStoreDomain
      ? `https://${shopifyStoreDomain}/products/${shopifyProductHandle}`
      : "";
    const shopifyProductUrl = rawShopifyProductUrl
      ? buildStorefrontLink(rawShopifyProductUrl, await getShopifyStorefrontPassword())
      : "";

    return {
      status: 200,
      message: "Product created successfully",
      data: {
        link,
        shopifyProductUrl,
        product: JSON.stringify(newProduct),
      },
    };
  } catch (error) {
    if (createdShopifyProduct && shopifyProductId) {
      try {
        await deleteShopifyProduct(shopifyProductId);
      } catch (rollbackError) {
        console.error("CRITICAL: Orphaned Shopify product", shopifyProductId);
      }
    }
    return { status: 500, error: error.message || "Failed to create product" };
  }
}

export async function transferGuestProducts(guestSessionId, newUserId) {
  try {
    if (!guestSessionId || !newUserId) return { status: 400, transferred: 0 };

    await dbConnect();

    // Find all guest products with this session ID
    const guestProducts = await Product.find({ guestSessionId });
    if (guestProducts.length === 0) return { status: 200, transferred: 0 };

    // Get the test store user ID from the first product (they all share the same)
    const testUserId = guestProducts[0].userId;

    // Fetch the new user to get store name for SKU generation
    const newUser = await User.findById(newUserId);
    if (!newUser) return { status: 400, error: "User not found", transferred: 0 };

    const storeName = newUser.storename || newUser.firstname || "USR";
    const storeCode = storeName.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3) || "USR";
    const year = new Date().getFullYear().toString().slice(-2);
    const userName = `${newUser.firstname || ""} ${newUser.lastname || ""}`.trim();
    const userEmail = newUser.email || "";

    // Get current product count for the new user to build sequential SKUs
    const existingProductCount = await Product.countDocuments({ userId: newUserId });

    // Update each product: new SKU, barcode, consignor info + sync Shopify
    for (let i = 0; i < guestProducts.length; i++) {
      const product = guestProducts[i];
      const newSku = `${storeCode}${year}${existingProductCount + i + 1}`;
      const brandCode = product.brand
        ? product.brand.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 3)
        : "XXX";
      const newBarcode = `REE-${brandCode}${newSku}${year}`;

      // Update MongoDB
      await Product.findByIdAndUpdate(product._id, {
        $set: {
          userId: newUserId,
          sku: newSku,
          barcode: newBarcode,
          consignorName: userName,
          consignorEmail: userEmail,
        },
        $unset: { guestSessionId: "" },
      });

      // Update Shopify variant SKU + barcode if product exists on Shopify
      if (product.shopifyProductId) {
        try {
          await updateShopifyProduct(product.shopifyProductId, {
            sku: newSku,
            barcodeValue: newBarcode,
          });
        } catch (shopifyErr) {
          console.error(
            `[transferGuestProducts] Shopify update failed for product ${product._id}:`,
            shopifyErr.message,
          );
        }
      }
    }

    // Move product refs from test store user to the new user
    const productIds = guestProducts.map((p) => p._id);

    await User.findByIdAndUpdate(testUserId, {
      $pull: { products: { $in: productIds } },
    });

    await User.findByIdAndUpdate(newUserId, {
      $push: { products: { $each: productIds } },
    });

    return { status: 200, transferred: guestProducts.length };
  } catch (error) {
    console.error("[transferGuestProducts] Error:", error);
    return { status: 500, error: error.message, transferred: 0 };
  }
}

export async function getInstagramPendingStatus() {
  try {
    const session = await auth();
    if (!session) {
      return { status: 401, hasPending: false };
    }

    await dbConnect();

    const pendingPost = await InstagramPostLog.findOne({
      userId: session.user.id,
      status: { $in: ["pending", "processing"] },
    }).select("status createdAt productIds");

    if (pendingPost) {
      // Auto-expire stale posts stuck for more than 10 minutes
      const ageMs = Date.now() - new Date(pendingPost.createdAt).getTime();
      const TEN_MINUTES = 10 * 60 * 1000;

      if (ageMs > TEN_MINUTES) {
        console.warn(`[getInstagramPendingStatus] Expiring stale post ${pendingPost._id} (age: ${Math.round(ageMs / 1000)}s)`);
        await InstagramPostLog.findByIdAndUpdate(pendingPost._id, {
          status: "failed",
          errorLog: { message: "Auto-expired: post stuck in pending/processing for over 10 minutes" },
        });
        // Reset product flags so they can be reposted
        await Product.updateMany(
          { _id: { $in: pendingPost.productIds } },
          { hasInstagramPost: false },
        );
        return { status: 200, hasPending: false };
      }

      return {
        status: 200,
        hasPending: true,
        pendingPost: {
          status: pendingPost.status,
          createdAt: pendingPost.createdAt.toISOString(),
          productCount: pendingPost.productIds?.length || 0,
        },
      };
    }

    return { status: 200, hasPending: false };
  } catch (error) {
    console.error("[getInstagramPendingStatus] Error:", error);
    return { status: 200, hasPending: false };
  }
}

export async function getUserSubscriptionType() {
  try {
    const session = await auth();
    if (!session) {
      return "free";
    }
    await dbConnect();
    const user = await User.findById(session.user.id).select("subscriptionType");
    return user?.subscriptionType || "free";
  } catch (error) {
    console.error("[getUserSubscriptionType] Error:", error);
    return "free";
  }
}

/**
 * Look up a product in the Facebook/Instagram catalog using its Shopify product ID.
 * Returns the catalog product ID needed for Instagram Shopping product tags.
 */
async function getCatalogProductId(shopifyProductId) {
  try {
    if (!shopifyProductId) return null;

    const catalogId = process.env.META_CATALOG_ID;
    if (!catalogId) {
      console.warn("[Catalog] META_CATALOG_ID not set — skipping product tag");
      return null;
    }

    const accessToken = process.env.META_IG_ACCESS_TOKEN;
    const graphUrl = "https://graph.facebook.com/v19.0";

    // Extract numeric Shopify ID from GID format (e.g. "gid://shopify/Product/12345" → "12345")
    const numericId = shopifyProductId.includes("gid://")
      ? shopifyProductId.split("/").pop()
      : shopifyProductId;

    // Search catalog by retailer_id (Shopify syncs products with their numeric ID as retailer_id)
    const res = await axios.get(`${graphUrl}/${catalogId}/products`, {
      params: {
        filter: JSON.stringify({ retailer_id: { eq: numericId } }),
        fields: "id,retailer_id,name",
        access_token: accessToken,
      },
      timeout: 15000,
    });

    const catalogProduct = res.data?.data?.[0];
    if (catalogProduct) {
      console.log(`[Catalog] Found catalog product ${catalogProduct.id} for Shopify ID ${numericId}`);
      return catalogProduct.id;
    }

    // Fallback: also try with the full shopify product ID string and the "shopify_" prefix
    const prefixedId = `shopify_US_${numericId}`;
    const fallbackRes = await axios.get(`${graphUrl}/${catalogId}/products`, {
      params: {
        filter: JSON.stringify({ retailer_id: { eq: prefixedId } }),
        fields: "id,retailer_id,name",
        access_token: accessToken,
      },
      timeout: 15000,
    });

    const fallbackProduct = fallbackRes.data?.data?.[0];
    if (fallbackProduct) {
      console.log(`[Catalog] Found catalog product ${fallbackProduct.id} via prefixed ID ${prefixedId}`);
      return fallbackProduct.id;
    }

    console.warn(`[Catalog] No catalog product found for Shopify ID ${numericId}`);
    return null;
  } catch (error) {
    console.error(`[Catalog] Error looking up product:`, error.message);
    return null;
  }
}

export async function createBulkInstagramPosts(productIds) {
  try {
    const session = await auth();

    if (!session) {
      return { status: 401, error: "User is not authenticated" };
    }

    await dbConnect();

    // Validate input
    if (!Array.isArray(productIds) || productIds.length === 0) {
      return { status: 400, error: "Product limit exceeded" };
    }

    if(productIds.length > 20){
      return {status:422,error:"not more than 20 products can be selected"}
    }

    // Block if there's already a post being processed
    const pendingPost = await InstagramPostLog.findOne({
      userId: session.user.id,
      status: { $in: ["pending", "processing"] },
    });

    if (pendingPost) {
      return {
        status: 429,
        error: "A previous Instagram post is still being processed. Please wait a few minutes and try again.",
      };
    }

    // Fetch user data for store name, city, and points_mode
    const user = await User.findById(session.user.id);
    if (!user) {
      return { status: 404, error: "User not found" };
    }
    const isPointsMode = user.points_mode === true;

    // Fetch eligible products
    const products = await Product.find({
      _id: { $in: productIds },
      userId: session.user.id,
      hasInstagramPost: { $ne: true },
    });

    if (products.length === 0) {
      return {
        status: 400,
        error:
          "No eligible products found. They may already have Instagram posts or don't belong to you.",
      };
    }

    /**
     * Build images array (first image of each product)
     */
    const images = products
      .map((product) => {
        const originalUrl = product.images?.[0]?.url || product.images?.[0];
        if (!originalUrl) return null;

        // Best for quality + consistency (recommended)
        return convertToInstagramCompatibleImage(originalUrl, {
          quality: 90,
          crop: "fill",
          gravity: "auto",
        });

        // Or for no cropping (with white borders)
        // return convertToInstagramCompatibleImage(originalUrl, {
        //   quality: 90,
        //   crop: 'pad',
        //   background: 'white'
        // });
      })
      .filter(Boolean);

    if (images.length === 0) {
      return {
        status: 400,
        error: "No valid images found for selected products",
      };
    }

    const storeName = user.storename || user.firstname || "Store";
    const storeCity = user.city || "";
    const catalogReady = !!process.env.META_CATALOG_ID;

    /**
     * Product infos — passed to the API route which does the catalog lookup
     * using /{ig-user-id}/catalog_product_search (correct endpoint for IG token).
     */
    const productInfos = catalogReady
      ? products.map((p) => ({ title: p.title }))
      : undefined;

    /**
     * Caption — short when catalog is configured (product info shown per-slide via tags),
     * detailed fallback when catalog is not set up.
     */
    let caption;
    if (catalogReady) {
      caption = `📍 ${storeName}${storeCity ? ` | ${storeCity}` : ""}
Swipe to browse ${products.length} items 👉

#lestores #preloved #sustainablefashion #secondhand`.trim();
    } else {
      const shopifyUrls = await Promise.all(
        products.map((product) =>
          product.shopifyProductId
            ? resolveStoreConfigForUser(product.userId).then((storeConfig) =>
                getShopifyProductStorefrontUrl(product.shopifyProductId, storeConfig)
              )
            : Promise.resolve(null)
        )
      );

      caption = `
      ${products
        .map((product, index) => {
          let priceText;
          if (isPointsMode) {
            if (product.pointsValue != null && product.pointsValue > 0) {
              priceText = `${product.pointsValue} Points`;
            } else if (product.price > 0) {
              priceText = `${product.price} DKK`;
            } else {
              priceText = "Contact for price";
            }
          } else {
            priceText = product.price > 0 ? `€${product.price}` : "Contact for price";
          }

          const shopifyLink = shopifyUrls[index];

          return `
      ${index + 1}. ${product.title}
      📍 Store: ${storeName}${storeCity ? ` | ${storeCity}` : ""}
      👚 Size: ${Array.isArray(product.size) ? product.size.join(", ") : product.size || "N/A"}
      💰 Price: ${priceText}
      🏷️ Category: ${product.subcategory || "Fashion"}${shopifyLink ? `\n      🛒 Shop: ${shopifyLink}` : ""}
      `;
        })
        .join("\n")}

#lestores #preloved #sustainablefashion #secondhand
      `.trim();
    }

    /**
     * Create ONE Instagram post log
     */
    const log = await InstagramPostLog.create({
      productIds: products.map((p) => p._id),
      userId: session.user.id,
      postType: images.length > 1 ? "carousel" : "single",
      status: "pending",
    });

    /**
     * Queue Instagram post via API (background)
     */
    const apiUrl =
      process.env.NODE_ENV === "development"
        ? `${process.env.NEXT_PUBLIC_FRONTEND_URL}/api/instagram/post`
        : `${process.env.NEXT_PUBLIC_FRONTEND_LIVE_URL}/api/instagram/post`;

    fetch(apiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        products: products.map((p) => ({ _id: p._id })),
        images,
        caption,
        productInfos,
        logId: log._id.toString(),
      }),
    }).catch(async (err) => {
      console.error(`[Instagram] Failed to queue grouped post:`, err.message);
      await Product.updateMany(
        { _id: { $in: products.map((p) => p._id) } },
        { hasInstagramPost: false },
      );
    });

    /**
     * Mark all products as posted
     */
    await Product.updateMany(
      { _id: { $in: products.map((p) => p._id) } },
      { hasInstagramPost: true },
    );
    return {
      status: 200,
      message: `Successfully queued 1 Instagram post for ${products.length} products`,
      data: {
        productsQueued: products.length,
        logId: log._id.toString(),
      },
    };
  } catch (error) {
    console.error("[createBulkInstagramPosts] Error:", error);
    return {
      status: 500,
      error: error.message || "Failed to create Instagram posts",
    };
  }
}

/**
 * Convert image to Instagram-compatible format with high quality
 */
function convertToInstagramCompatibleImage(imageUrl, options = {}) {
  const {
    quality = 90, // 90% quality (range: 1-100)
    width = 1080, // Instagram recommended width
    aspectRatio = "1:1", // Square by default
    crop = "fill", // fill, pad, fit, limit
    gravity = "auto", // auto, face, center
    background = "white", // background color for padding
  } = options;

  if (imageUrl.includes("cloudinary.com")) {
    let transformation = `f_jpg,q_${quality},c_${crop}`;

    // Add aspect ratio for fill/pad modes
    if (crop === "fill" || crop === "pad") {
      transformation += `,ar_${aspectRatio}`;
    }

    // Add background for pad mode
    if (crop === "pad") {
      transformation += `,b_${background}`;
    }

    // Add gravity for fill mode
    if (crop === "fill") {
      transformation += `,g_${gravity}`;
    }

    // Add dimensions
    transformation += `,w_${width}`;

    return imageUrl.replace("/upload/", `/upload/${transformation}/`);
  }

  console.warn(`Non-Cloudinary image detected: ${imageUrl}`);
  return imageUrl;
}

/**
 * Check Instagram post status for products
 */
export async function getInstagramPostStatus(productIds) {
  try {
    const session = await auth();

    if (!session) {
      return { status: 401, error: "User is not authenticated" };
    }

    await dbConnect();

    const logs = await InstagramPostLog.find({
      productIds: { $in: productIds },
      userId: session.user.id,
    }).select("productIds status instagramPostId postedAt errorLog");

    return {
      status: 200,
      data: logs,
    };
  } catch (error) {
    console.error("[getInstagramPostStatus] Error:", error);
    return {
      status: 500,
      error: error.message || "Failed to get post status",
    };
  }
}
export async function getUserProducts() {
  try {
    // Authenticate and get the session
    const session = await auth();

    if (!session) {
      throw new Error("User is not authenticated");
    }
    // Connect to the database
    await dbConnect();

    // Fetch products for the authenticated user
    let userProducts = [];
    if (session.user.role === "store") {
      userProducts = await Product.find({
        userId: session.user.id,
        sold: false,
        collect: { $ne: true },
      })
        // Only the fields My Store actually renders — verified against
        // ProductItem.jsx and ProductList.jsx. The whole document used to be
        // serialised into the page for every product a store owns.
        //
        // NOT paginated on purpose: the Unlink / Delete / Instagram buttons act
        // on the WHOLE list at once ("{products.length} products selected"), so
        // sending one page would silently make "delete all" mean "delete the 24
        // on screen". The list is paged for RENDERING only, in ProductList.
        .select(
          "title price priceApprox pointsValue description images hasInstagramPost wixProductId consignorAccount createdAt",
        )
        .sort({ createdAt: -1 })
        .lean();
    } else {
      const userbrand = await User.findById(session.user.id).select(
        "brandname",
      );
      userProducts = await Product.find({
        brand: userbrand.brandname,
        collect: { $eq: true },
      })
        .select(
          "title price priceApprox pointsValue description images hasInstagramPost wixProductId consignorAccount createdAt",
        )
        .sort({ createdAt: -1 })
        .lean();
    }
    return { status: 200, products: JSON.stringify(userProducts) }; // Return the user's products
  } catch (error) {
    return { status: 500, error: error.message || "Failed to fetch products" };
  }
}

export async function getProductsByEmail(email) {
  try {
    const session = await auth();

    if (!session) {
      throw new Error("User is not authenticated");
    }
    await dbConnect();
    const existingUser = await User.findOne({ email });

    if (!existingUser) {
      throw new Error("User not found");
    }

    const products = await Product.find({ consignorEmail: email }).sort({
      createdAt: -1,
    });

    return {
      status: 200,
      products: JSON.stringify(products),
    };
  } catch (error) {
    return {
      status: 500,
      error: "Failed to fetch products",
    };
  }
}
export async function getUserProductsSold() {
  try {
    // Authenticate and get the session
    const session = await auth();

    if (!session) {
      throw new Error("User is not authenticated");
    }

    // Connect to the database
    await dbConnect();

    let userProducts = [];
    // Fetch products for the authenticated user
    if (session.user.role == "store") {
      userProducts = await Product.find({
        userId: session.user.id,
        sold: true,
      }).sort({
        createdAt: -1,
      });
    } else {
      userProducts = await Product.find({
        consignorEmail: session.user.email,
        sold: true,
      }).sort({
        createdAt: -1,
      });
    }

    // Fetch notifications for sold products (for Shopify order details)
    const productIds = userProducts.map((p) => p._id);
    const notifications = await Notification.find({
      productId: { $in: productIds },
      type: "sold",
    }).lean();

    // Create a map of productId -> notification orderDetails
    const notifMap = {};
    for (const n of notifications) {
      notifMap[n.productId.toString()] = n.orderDetails || null;
    }

    // Attach orderDetails to each product
    const productsWithDetails = userProducts.map((p) => {
      const obj = p.toObject();
      obj.orderDetails = notifMap[p._id.toString()] || null;
      return obj;
    });

    return {
      status: 200,
      products: JSON.stringify(productsWithDetails),
    };
  } catch (error) {
    return {
      status: 500,
      message: error.message || "Something went wrong",
    };
  }
}

export async function getUserProductCount() {
  try {
    // Authenticate and get the session
    const session = await auth();
    if (!session) {
      throw new Error("User is not authenticated");
    }

    await dbConnect();
    let demoLimitReached = false;
    const demoAccount = await Account.findOne({
      userId: session.user.id,
      mode: "demo",
    });
    // Treat as demo only when: mode is "demo", no Stripe accountId, AND the
    // user has NOT subscribed. Once subscribed (isActive), the plan limit
    // governs, so we stop reporting demo state / the demo cap.
    const dbUser = await User.findById(session.user.id).select("isActive");
    if (demoAccount && !demoAccount.accountId && !dbUser?.isActive) {
      const demoProductCount = await Product.countDocuments({
        userId: session.user.id,
        isDemo: true,
      });
      demoLimitReached = demoProductCount >= demoAccount.demoProductLimit;

      return {
        status: 200,
        count: demoProductCount,
        isDemo: true,
        demoLimitReached,
      };
    }
    const productCount = await Product.countDocuments({
      userId: session.user.id,
    });

    return {
      status: 200,
      count: productCount,
      isDemo: false,
      demoLimitReached,
    };
  } catch (error) {
    return { status: 500, error: "Failed to fetch count" };
  }
}

export async function getProductById(productId) {
  try {
    const session = await auth();
    if (!session) {
      throw new Error("User is not authenticated");
    }

    // Connect to the database
    await dbConnect();
    // Fetch the product by ID for the authenticated user
    const product = await Product.findOne({
      _id: productId,
    });

    if (!product) {
      throw new Error("Product not found");
    }

    if (session.user.role === "store") {
      if (product.userId.toString() !== session.user.id.toString()) {
        throw new Error("You are not authorized to view this product");
      }
    }

    const user = await User.findOne(
      { email: product.consignorEmail },
      "firstname lastname email address phoneNumber city",
    );

    if (session.user.role === "brand") {
      const userBrand = await User.findById(session.user.id).select(
        "brandname",
      );
      if (product.brand !== userBrand.brandname) {
        throw new Error("You are not authorized to view this product");
      }
    }

    // if (!user) {
    //   throw new Error("User related to the product not found");
    // }

    // Get Shopify storefront URL if the product is linked to Shopify
    // Looked up on the store the product lives on (the owner's own store, or
    // the base store).
    let shopifyProductUrl = null;
    if (product.shopifyProductId) {
      shopifyProductUrl = await getShopifyProductStorefrontUrl(
        product.shopifyProductId,
        await resolveStoreConfigForUser(product.userId),
      );
    }

    // Resolve the owning store's live webstore homepage as a fallback, so the
    // "Webstore / Preview" link works for every connected store — not only
    // when THIS product is synced to Shopify. The per-product URL above is
    // preferred; the homepage is used when the product isn't synced yet.
    // Resolved from product.userId (the store that owns the product, not the
    // consignor). Never blocks or crashes the page: any failure degrades to
    // null, and the row simply stays a non-clickable label.
    let webstoreHomeUrl = null;
    try {
      const { source, storeDomain } = await resolveStoreForUser(product.userId);
      // OAuth stores use their own myshopify domain; the shared base store
      // publishes under SHOPIFY_STOREFRONT_DOMAIN (its public storefront).
      // An unusable own-store connection gets no link at all — never the base
      // store's homepage. The base store's /go unlock page is only for the
      // base store's own password.
      const storefrontDomain =
        source === "oauth-unavailable"
          ? null
          : source === "oauth"
            ? storeDomain
            : process.env.SHOPIFY_STOREFRONT_DOMAIN || storeDomain;
      if (storefrontDomain && source === "oauth") {
        webstoreHomeUrl = `https://${storefrontDomain}/`;
      } else if (storefrontDomain) {
        // Route through the /go unlock page when the storefront is
        // password-protected, exactly like the per-product link does.
        webstoreHomeUrl = buildStorefrontLink(
          `https://${storefrontDomain}/`,
          await getShopifyStorefrontPassword(),
        );
      }
    } catch (error) {
      console.error("Error resolving webstore homepage URL:", error.message);
      webstoreHomeUrl = null;
    }

    return {
      status: 200, // Success status code
      message: "Product fetched successfully",
      data: {
        product: JSON.stringify(product),
        user: JSON.stringify(user),
        userRole: session.user.role,
        shopifyProductUrl,
        webstoreHomeUrl,
      },
    }; // Return the product details
  } catch (error) {
    return {
      status: 500, // Internal server error status code
      error: error.message || "Failed to fetch product",
    };
  }
}

export async function deleteProductByIdAndWix(
  product,
  { deleteDb = true, deleteWix = true, deleteShopify = true } = {},
) {
  const { _id } = product; // Only destructure _id from parameter
  try {
    const session = await auth();
    if (!session) {
      throw new Error("User is not authenticated");
    }

    // Connect to the database
    await dbConnect();

    // Check if the product exists before attempting to delete
    const dbProduct = await Product.findById(_id); // Renamed to avoid shadowing
    if (!dbProduct) {
      throw new Error("Product not found.");
    }

    if (dbProduct.userId.toString() !== session.user.id) {
      throw new Error("You do not have permission to delete this product.");
    }

    if (deleteDb) {
      // Delete the product by ID
      await Product.deleteOne({ _id });
    }

    // if (deleteWix && dbProduct?.wixProductId) {
    //   try {
    //     await deleteWixProduct({ wixProductId: dbProduct.wixProductId });
    //     await Product.updateOne({ _id }, { $unset: { wixProductId: "" } });
    //   } catch (error) {
    //     console.log(error, "error");
    //   }
    // }

    if (deleteShopify && dbProduct?.shopifyProductId) {
      try {
        // Route the delete to the owner's connected Shopify, same as create.
        const storeConfig = await resolveStoreConfigForUser(dbProduct.userId);
        await deleteShopifyProduct([dbProduct], storeConfig);
        await Product.updateOne({ _id }, { $unset: { shopifyProductId: "" } });
      } catch (error) {
        console.log(error, "error");
      }
    }

    return {
      status: 200,
      message: deleteShopify
        ? "Product deleted and unlinked from Shopify"
        : "Product deleted successfully",
    };
  } catch (error) {
    return { status: 500, error: error.message || "Something went wrong" };
  }
}

// Bulk version of deleteProductByIdAndWix — same per-product ownership check
// and Shopify cleanup, just looped for a multi-select "delete these" action.
export async function deleteProductsByIds(productIds) {
  try {
    const session = await auth();
    if (!session) {
      throw new Error("User is not authenticated");
    }

    await dbConnect();

    let deleted = 0;
    for (const productId of productIds) {
      const dbProduct = await Product.findById(productId);
      if (!dbProduct) continue;
      if (dbProduct.userId.toString() !== session.user.id) continue;

      if (dbProduct.shopifyProductId) {
        try {
          // Route to the owner's connected Shopify, same as create.
          const storeConfig = await resolveStoreConfigForUser(dbProduct.userId);
          await deleteShopifyProduct([dbProduct], storeConfig);
        } catch (error) {
          console.log(error, "error");
        }
      }

      await Product.deleteOne({ _id: productId });
      deleted++;
    }

    return { status: 200, message: "Products deleted successfully", deleted };
  } catch (error) {
    return { status: 500, error: error.message || "Something went wrong" };
  }
}

export async function unlinkProductFromWix(productIds) {
  try {
    const session = await auth();
    if (!session) {
      throw new Error("User is not authenticated");
    }
    // Connect to the database
    await dbConnect();
    //get wixproductid from productid
    for (const productId of productIds) {
      const product = await Product.findById(productId).select("wixProductId");
      if (product?.wixProductId) {
        try {
          // await unlinkWixProduct(product?.wixProductId);
          await Product.updateOne(
            { _id: productId },
            { $unset: { wixProductId: "" } },
          );
        } catch (error) {
          console.log(error, "error");
        }
      }
    }
    return { status: 200, message: "Products unlinked successfully" };
  } catch (error) {
    console.log(error, "error");
  }
}

export async function deleteProductById(productId) {
  try {
    const session = await auth();
    if (!session) {
      throw new Error("User is not authenticated");
    }

    // Connect to the database
    await dbConnect();

    // Check if the product exists before attempting to delete
    const product = await Product.findById(productId);
    if (!product) {
      throw new Error("Product not found.");
    }

    if (
      session.user.role === "store" &&
      product.userId.toString() !== session.user.id
    ) {
      throw new Error("You do not have permission to delete this product.");
    }
    // Delete the product by ID
    await Product.deleteOne({ _id: productId });

    return { status: 200, message: "Product deleted successfully." };
  } catch (error) {
    return { status: 500, error: error.message || "Something went wrong" };
  }
}

export async function updateProduct(productId, data) {
  try {
    const session = await auth();
    if (!session) {
      throw new Error("User is not authenticated");
    }

    await dbConnect();

    // Check if product exists
    const product = await Product.findById(productId);
    if (!product) {
      throw new Error("Product not found.");
    }

    // Ensure logged-in user owns this product
    if (product.userId.toString() !== session.user.id) {
      throw new Error("You do not have permission to update this product.");
    }

    // Update product in MongoDB
    await Product.updateOne({ _id: productId }, { $set: data });
    //update product in Shopify if shopifyProductId exists
    if (product?.shopifyProductId) {
      try {
        // Fetch store name for Shopify metafield/description
        const storeUser = await User.findById(session.user.id).select("storename brandname");
        const storeName = storeUser?.storename || storeUser?.brandname || "";
        // Merge pointsValue from update data or existing product
        const pointsVal = data.pointsValue !== undefined ? data.pointsValue : product.pointsValue;
        // Route the edit to the owner's connected Shopify, same as create.
        const storeConfig = await resolveStoreConfigForUser(session.user.id);
        await updateShopifyProduct(product.shopifyProductId, {
          ...data,
          pointsValue: pointsVal,
          storeName,
        }, storeConfig);
      } catch (error) {
        console.log(error, "error updating Shopify product");
      }
    }

    // Update product in Wix if it has a wixProductId
    // if (product?.wixProductId) {
    //   try {
    //     await updateWixProduct({ product, data });
    //   } catch (error) {
    //     console.log(error, "error updating Wix product");
    //     return {
    //       status: 500,
    //       error: "Product updated in DB but failed to update in Wix.",
    //     };
    //   }
    // }

    return { status: 200, message: "Product updated successfully" };
  } catch (error) {
    return { status: 500, error: error.message || "Something went wrong" };
  }
}

// One-click "mark sold / delist" for the product page's manual button —
// same effect a barcode scan already triggers (via /api/product-barcode),
// just reachable directly without needing a physical scan first. Ownership
// is checked here since soldProductsByIds itself trusts its caller to have
// already done that (the barcode route does the same check before calling it).
export async function markProductSoldManually(productId) {
  try {
    const session = await auth();
    if (!session) {
      return { status: 401, error: "Unauthorized" };
    }

    await dbConnect();

    const product = await Product.findById(productId);
    if (!product) {
      return { status: 404, error: "Product not found" };
    }
    if (String(product.userId) !== session.user.id) {
      return { status: 403, error: "This product belongs to a different store" };
    }
    if (product.sold) {
      return { status: 400, error: "Already marked sold" };
    }

    const result = await soldProductsByIds([product._id]);
    if (result.status && result.status !== 200) {
      return { status: 500, error: result.message || "Failed to mark sold" };
    }

    return { status: 200, message: "Marked sold" };
  } catch (error) {
    return { status: 500, error: error.message || "Something went wrong" };
  }
}

export async function soldProductsByIds(productIds, transactionData = {}) {
  try {
    const session = await auth();
    if (!session) {
      throw new Error("User is not authenticated");
    }

    await dbConnect();

    // Ensure the array is not empty
    if (!Array.isArray(productIds) || productIds.length === 0) {
      return {
        status: 400,
        message: "Products not exist",
      };
    }

    // Mark products as sold in database (sold on REE)
    const result = await Product.updateMany(
      { _id: { $in: productIds } },
      { $set: { sold: true, soldVia: "ree", soldAt: new Date() } },
    );

    if (result.modifiedCount === 0) {
      return {
        status: 400,
        message: "No products were updated",
      };
    }

    // Create transaction records for Ree sales
    const { customerName, customerEmail, paymentIntentId } = transactionData;
    if (paymentIntentId) {
      try {
        const allSoldProducts = await Product.find({ _id: { $in: productIds } });
        for (const product of allSoldProducts) {
          const existingTx = await Transaction.findOne({
            orderId: paymentIntentId,
            productId: product._id,
          });
          if (!existingTx) {
            await Transaction.create({
              userId: product.userId,
              productId: product._id,
              channel: "ree",
              orderId: paymentIntentId,
              customerName: customerName || "",
              customerEmail: customerEmail || "",
              amount: Math.round(product.price * 100),
              currency: "DKK",
              paymentMethod: "Stripe Card",
              status: "completed",
              stripePaymentIntentId: paymentIntentId,
              consignorName: product.consignorName || "",
              consignorEmail: product.consignorEmail || "",
              fulfillmentMethod: "in-store",
            });
          }
        }
        console.log(`[Ree] Transactions created for ${productIds.length} products`);
      } catch (txErr) {
        console.error("[Ree] Failed to create transaction records:", txErr.message);
      }
    }

    // Sync inventory to 0 on Shopify for ALL variants of sold products
    const soldProducts = await Product.find({
      _id: { $in: productIds },
      shopifyProductId: { $exists: true, $ne: null },
    });

    // Stock 0 + DRAFT on the store each product lives on — the owner's own
    // connected store, or the base store. Never throws.
    for (const product of soldProducts) {
      await hideSoldProductOnShopify(product);
    }

    return {
      status: 200,
      message: "Products status updated to sold successfully",
    };
  } catch (error) {
    return {
      status: 500,
      error: "Something went wrong",
    };
  }
}

export async function addProductToCart(product) {
  try {
    const session = await auth();

    if (!session) {
      return { status: 400, error: "User is not authenticated" };
    }
    const userId = session.user.id;
    await dbConnect();
    const { productId, title, price } = product;
    if (!productId || !title || !price) {
      return { status: 400, message: "Missing required fields" };
    }
    let cart = await Cart.findOne({ userId });

    if (!cart) {
      // Create new cart if none exists
      cart = new Cart({
        userId,
        items: [{ productId, title, price }],
        total: price,
      });
    } else {
      // Check if product already exists in cart
      const existingItem = cart.items.find(
        (item) => item.productId.toString() === productId,
      );

      if (existingItem) {
        return { status: 200, message: "Product already in cart" };
      } else {
        // Add new item
        cart.items.push({ productId, title, price });
        cart.total += price;
      }
    }

    await cart.save();
    return { message: "Product added to cart successfully", status: 200 };
  } catch (error) {
    return {
      error: error.message || "Failed to add product to cart",
      status: 500,
    };
  }
}

export async function getProductfromCart() {
  try {
    const session = await auth();

    if (!session) {
      return { status: 401, error: "User is not authenticated" };
    }

    await dbConnect();

    const userId = session.user.id;
    const cart = await Cart.findOne({ userId })
      .populate({
        path: "items.productId",
        model: Product,
        select: "title price images total",
      })
      .lean();

    if (!cart) {
      return { status: 404, message: "Cart not found" };
    }

    return {
      status: 200,
      data: JSON.parse(JSON.stringify(cart)),
    };
  } catch (error) {
    return {
      status: 500,
      error: error.message || "Failed to fetch cart",
    };
  }
}

export async function removeProductfromCart(productId) {
  try {
    const session = await auth();
    if (!session) {
      return { status: 401, message: "User not authenticated" };
    }

    const userId = session.user.id;

    if (!productId) {
      return { status: 400, message: "Product ID is required" };
    }

    await dbConnect();

    const cart = await Cart.findOne({ userId });
    if (!cart) {
      return { status: 404, message: "Cart not found" };
    }

    // Find item index in cart
    const itemIndex = cart.items.findIndex(
      (item) => item.productId.toString() === productId,
    );

    if (itemIndex === -1) {
      return { status: 404, message: "Product not found in cart" };
    }

    // Remove item and update total
    const removedItem = cart.items[itemIndex];
    cart.total -= removedItem.price;
    cart.items.splice(itemIndex, 1);

    await cart.save();
    return {
      message: "Product removed successfully",
      status: 200,
    };
  } catch (error) {
    console.error("Error removing item from cart:", error);
    return {
      error: error.message || "Failed to remove item",
      status: 200,
    };
  }
}

export async function clearCartOnCheckout() {
  try {
    const session = await auth();
    if (!session) {
      return { status: 401, message: "User not authenticated" };
    }

    const userId = session.user.id;

    await dbConnect();

    const cart = await Cart.findOne({ userId });
    if (!cart) {
      return { status: 404, message: "Cart not found" };
    }

    cart.items = [];
    cart.total = 0;

    await cart.save();
    return {
      message: "All Products removed successfully",
      status: 200,
    };
  } catch (error) {
    console.error("Error clearing cart after checkout:", error);
    return {
      error: error.message || "Failed to clear cart",
      status: 200,
    };
  }
}

export async function archiveProduct(userId) {
  await dbConnect();

  // Find all active (non-archived) products for this user
  const products = await Product.find({
    userId: userId,
    archived: { $ne: true },
  });

  if (!products.length) {
    return { status: 200, message: "No active products to archive" };
  }

  // Backfill for very old products saved before `archived` existed. Most
  // queries use `archived: { $ne: true }`, which treats "missing" and false
  // alike, but the daily reminder matches `archived: false` exactly — so the
  // field does need to be present.
  //
  // This used to sit INSIDE the loop below, i.e. a write across the WHOLE
  // products collection once per product: a store with 300 items meant 300
  // full passes over every product in the database. Run once, the result is
  // identical.
  await Product.updateMany(
    { archived: { $exists: false } },
    { $set: { archived: false } },
  );

  const results = [];

  // NOTE: this is the old Wix-era bulk path and it archives nothing today —
  // the Wix call below is gone, so every product is skipped. Manual archiving
  // (the real feature) is the admin button, which calls
  // /api/admin/products/[productId]/archive instead. Left as-is on purpose:
  // making this work would hide the products of every store whose
  // subscription lapsed, which is a business decision, not a bug fix.
  for (const product of products) {
    try {
      if (!product.wixProductId) {
        results.push({
          productId: product._id.toString(),
          wixProductId: null,
          success: false,
          error: "Missing wixProductId",
        });
        continue;
      }
      // 2a. Hide product in Wix
      // const result = await archiveWixProduct(product?.wixProductId);

      // Update in MongoDB
      if (result.status === 200) {
        const updatedProduct = await Product.findOneAndUpdate(
          { _id: product._id },
          { archived: true },
          { new: true },
        );
      }

      results.push({
        productId: product._id.toString(),
        wixProductId: product.wixProductId,
        success: true,
      });
    } catch (error) {
      console.error(`Error archiving product ${product._id}:`, error.message);
      results.push({
        productId: product._id.toString(),
        wixProductId: product.wixProductId,
        success: false,
        error: error.message,
      });
    }
  }
  return {
    status: 200,
    message: "Archiving process completed",
    results,
  };
}

export async function unarchiveProduct(userId) {
  await dbConnect();

  //Find all archived products for this user
  const products = await Product.find({
    userId: userId,
    archived: true,
  });

  if (!products.length) {
    return { status: 200, message: "No archived products to unarchive" };
  }

  const results = [];

  // 2Loop through and make each product visible again
  for (const product of products) {
    try {
      if (!product.wixProductId) {
        results.push({
          productId: product._id.toString(),
          wixProductId: null,
          success: false,
          error: "Missing wixProductId",
        });
        continue;
      }
      // Update visibility in Wix
      // await unarchiveWixProduct(product?.wixProductId);

      //  Update in MongoDB
      await Product.findOneAndUpdate(
        { _id: product._id },
        { archived: false },
        { new: true },
      );

      results.push({
        productId: product._id.toString(),
        wixProductId: product.wixProductId,
        success: true,
      });
    } catch (error) {
      // console.error(`Error unarchiving product ${product._id}:`, error.message);
      results.push({
        productId: product._id.toString(),
        wixProductId: product.wixProductId,
        success: false,
        error: error.message,
      });
    }
  }
  return {
    status: 200,
    message: "Unarchiving process completed",
    results,
  };
}

export async function getCollectProducts() {
  try {
    // Authenticate and get the session
    const session = await auth();

    if (!session) {
      throw new Error("User is not authenticated");
    }
    // Connect to the database
    await dbConnect();

    // Fetch products for the authenticated user
    if (session.user.role === "store") {
      const collectProducts = await Product.find({
        userId: session.user.id,
        sold: false,
        collect: true,
      }).sort({
        createdAt: -1,
      });

      return { status: 200, products: JSON.stringify(collectProducts) };
    } else if (session.user.role === "brand") {
      const userbrand = await User.findById(session.user.id).select(
        "brandname",
      );
      const collectProducts = await Product.find({
        brand: userbrand.brandname,
        collect: true,
      })
        .populate("userId", "storename brandname")
        .sort({
          createdAt: -1,
        });
      return { status: 200, products: JSON.stringify(collectProducts) };
    }
  } catch (error) {
    return { status: 500, error: error.message || "Failed to fetch products" };
  }
}

export async function getCollectStoreOrBrandNames() {
  try {
    const session = await auth();

    if (!session) {
      throw new Error("User is not authenticated");
    }

    await dbConnect();
    let FilterList = [];
    const userRole = session.user.role;

    if (userRole === "store") {
      // Get distinct brand names for store users
      const brandNames = await Product.distinct("brand", {
        userId: session.user.id,
        collect: true,
      });
      FilterList = brandNames;
    } else if (userRole === "brand") {
      // Get distinct store names for brand users
      const storeNames = await User.find(
        {
          _id: {
            $in: await Product.distinct("userId", {
              brand: (await User.findById(session.user.id).select("brandname"))
                .brandname,
              collect: true,
            }),
          },
        },
        "storename",
      );
      FilterList = storeNames.map((store) => store.storename);
    }
    return {
      FilterList,
      userRole,
    };
  } catch (error) {
    console.error("Error fetching store or brand names:", error);
    return [];
  }
}
