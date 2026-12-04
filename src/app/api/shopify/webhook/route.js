import { NextResponse } from "next/server";
import crypto from "crypto";
import dbConnect from "@/lib/db";
import Product from "@/models/Product";
import User from "@/models/User";
import Notification from "@/models/Notification";
import ShopifyStore from "@/models/ShopifyStore";
import Transaction from "@/models/Transaction";
import { decrypt } from "@/actions/encryption";
import { enableShopifyProduct } from "@/actions/shopifyAction";
import { hideSoldProductOnShopify } from "@/lib/shopifySoldSync";
import { resolveStoreConfigForUser } from "@/lib/shopifyStoreResolver";
import { invalidateStoreCollections } from "@/lib/storeCollections";
import { invalidateStoreCategoryFacts } from "@/lib/storeCategoryFacts";

// Platform transaction fee rates by subscription type.
// Old plans kept exactly as-is so existing subscribers' fees never change.
// New leStoresworld web plans added at 4% per the current commission decision.
const PLATFORM_FEE_RATES = {
  "Webstore Basic": 0.04, // 4%
  "Webstore Pro": 0.02,   // 2%
  // New plans — matched against user.subscriptionType (price.nickname || product.name)
  "lestores-ai-web": 0.04, // 4%
  "lestores-web": 0.04,    // 4%
  "link": 0.04,            // 4%
};

function verifyShopifyWebhook(body, hmacHeader, secret) {
  if (!hmacHeader || !secret) return false;

  const generatedHmac = crypto
    .createHmac("sha256", secret)
    .update(body, "utf8")
    .digest("base64");

  const provided = Buffer.from(String(hmacHeader));
  const expected = Buffer.from(generatedHmac);
  if (provided.length !== expected.length) return false;

  return crypto.timingSafeEqual(provided, expected);
}

export async function POST(req) {
  const body = await req.text();
  const hmacHeader = req.headers.get("x-shopify-hmac-sha256");

  // Resolve the webhook secret, strictly scoped by how the shop was connected:
  //   • connectedVia "oauth" → the Shopify app's client secret, which is what
  //     Shopify signs those shops' webhooks with.
  //   • everything else      → unchanged behaviour: the per-store secret when a
  //     record exists, otherwise SHOPIFY_API_SECRET. This includes
  //     connectedVia "client_credentials": that store's own app signs its
  //     webhooks, and its apiSecret IS that app's Client Secret.
  await dbConnect();
  let webhookSecret = process.env.SHOPIFY_API_SECRET;
  const shopDomain = req.headers.get("x-shopify-shop-domain");
  if (shopDomain) {
    const storeRecord = await ShopifyStore.findOne({ storeDomain: shopDomain.toLowerCase() });
    if (storeRecord) {
      if (storeRecord.connectedVia === "oauth") {
        webhookSecret = process.env.SHOPIFY_APP_CLIENT_SECRET;
        console.log(`[Shopify Webhook] Using OAuth app secret for domain: ${shopDomain}`);
      } else {
        webhookSecret = decrypt(storeRecord.apiSecret);
        console.log(`[Shopify Webhook] Using per-store secret for domain: ${shopDomain}`);
      }
    }
  }

  if (!webhookSecret) {
    console.error("[Shopify Webhook] No webhook secret found (env or DB)");
    return NextResponse.json({ error: "Server config error" }, { status: 500 });
  }

  if (!verifyShopifyWebhook(body, hmacHeader, webhookSecret)) {
    console.error("[Shopify Webhook] HMAC verification failed");
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  const topic = req.headers.get("x-shopify-topic");

  let event;
  try {
    event = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  switch (topic) {
    case "orders/create": {
      const lineItems = event.line_items || [];

      for (const item of lineItems) {
        const shopifyGid = `gid://shopify/Product/${item.product_id}`;

        const product = await Product.findOne({ shopifyProductId: shopifyGid });

        if (!product) {
          continue;
        }

        if (product.sold) {
          continue;
        }

        product.sold = true;
        product.soldVia = "shopify";
        product.soldAt = new Date();
        await product.save();

        // Stock 0 + DRAFT on the store the product lives on (the owner's own
        // connected store, or the base store). Never throws.
        const { storeDomain: productStoreDomain } = await hideSoldProductOnShopify(product);
        const orderStoreDomain =
          productStoreDomain || shopDomain || process.env.SHOPIFY_STORE_DOMAIN;

        // Create sold notification for the store owner
        const owner = await User.findById(product.userId);
        if (!owner) {
          continue;
        }

        if (owner.soldNotifications === false) {
          continue;
        }

        const notification = await Notification.create({
          userId: product.userId,
          productId: product._id,
          type: "sold",
          title: `"${product.title}" has been sold!`,
          message: `Order from ${event.customer?.first_name || "Customer"} ${event.customer?.last_name || ""}`.trim(),
          orderDetails: {
            shopifyOrderId: String(event.id),
            shopifyOrderUrl: `https://${orderStoreDomain}/admin/orders/${event.id}`,
            customerName:
              `${event.customer?.first_name || ""} ${event.customer?.last_name || ""}`.trim(),
            customerEmail: event.customer?.email || "",
            shippingAddress: event.shipping_address
              ? {
                  address1: event.shipping_address.address1,
                  address2: event.shipping_address.address2,
                  city: event.shipping_address.city,
                  province: event.shipping_address.province,
                  country: event.shipping_address.country,
                  zip: event.shipping_address.zip,
                }
              : null,
            fulfillmentMethod:
              event.shipping_lines?.length > 0 ? "shipping" : "pickup",
            totalPrice: event.total_price,
            currency: event.currency,
          },
        });

        // Create transaction record with platform fee
        try {
          const existingTx = await Transaction.findOne({
            orderId: String(event.id),
            productId: product._id,
          });
          if (!existingTx) {
            // Calculate platform fee based on store owner's subscription
            const normalizedSubType = (owner.subscriptionType || "").toLowerCase().trim();
            const feeRate = Object.entries(PLATFORM_FEE_RATES).find(
              ([key]) => key.toLowerCase() === normalizedSubType
            )?.[1] || 0;
            const saleAmount = Math.round(parseFloat(item.price || event.total_price) * 100);
            const feeAmount = feeRate > 0 ? Math.round(saleAmount * feeRate) : 0;

            await Transaction.create({
              userId: product.userId,
              productId: product._id,
              channel: "shopify",
              orderId: String(event.id),
              customerName:
                `${event.customer?.first_name || ""} ${event.customer?.last_name || ""}`.trim(),
              customerEmail: event.customer?.email || "",
              amount: saleAmount,
              currency: (event.currency || "DKK").toUpperCase(),
              paymentMethod: event.payment_gateway_names?.[0] || "SecondsToSee",
              status: "completed",
              shopifyOrderUrl: `https://${orderStoreDomain}/admin/orders/${event.id}`,
              shopifyOrderNumber: String(event.order_number || event.id),
              consignorName: product.consignorName || "",
              consignorEmail: product.consignorEmail || "",
              fulfillmentMethod:
                event.shipping_lines?.length > 0 ? "shipping" : "pickup",
              shippingAddress: event.shipping_address
                ? {
                    address1: event.shipping_address.address1,
                    address2: event.shipping_address.address2,
                    city: event.shipping_address.city,
                    province: event.shipping_address.province,
                    country: event.shipping_address.country,
                    zip: event.shipping_address.zip,
                  }
                : undefined,
              platformFeeRate: feeRate,
              platformFeeAmount: feeAmount,
            });
          }
        } catch (txErr) {
          console.error(
            `[Shopify Webhook] Failed to create transaction for product ${product._id}:`,
            txErr.message
          );
        }
      }
      break;
    }
    case "inventory_levels/update": {
      const inventoryItemGid = `gid://shopify/InventoryItem/${event.inventory_item_id}`;
      const newQuantity = event.available;

      const product = await Product.findOne({
        shopifyInventoryItemId: inventoryItemGid,
      });

      if (!product) {
        break;
      }

      if (newQuantity === 0 && !product.sold) {
        // Inventory set to 0 externally — mark as sold
        product.sold = true;
        product.soldVia = "shopify";
        product.soldAt = new Date();
        await product.save();

        const owner = await User.findById(product.userId);
        if (owner && owner.soldNotifications !== false) {
          await Notification.create({
            userId: product.userId,
            productId: product._id,
            type: "sold",
            title: `"${product.title}" inventory set to 0`,
            message: "Inventory was set to 0 in Shopify",
          });
        }
      } else if (newQuantity > 0 && product.sold) {
        // Inventory restored (return/correction) — unmark as sold
        product.sold = false;
        product.soldVia = undefined;
        product.soldAt = null;
        await product.save();

        // Re-enable the product (ACTIVE) on the store it lives on.
        if (product.shopifyProductId) {
          const storeConfig = await resolveStoreConfigForUser(product.userId);
          const result = await enableShopifyProduct(product.shopifyProductId, storeConfig);
          if (!result?.success) {
            console.error(`[Shopify Webhook] Failed to reactivate product ${product._id}`);
          }
        }
      }

      break;
    }
    case "app/uninstalled": {
      // The store removed our app (or its own app, for client_credentials).
      // Mark the connection unusable so uploads stop with a clear error
      // instead of failing, and never fall back to the base store.
      const domain = (shopDomain || "").toLowerCase();
      if (domain) {
        await ShopifyStore.updateOne(
          {
            storeDomain: domain,
            connectedVia: { $in: ["oauth", "client_credentials"] },
            isBaseStore: { $ne: true },
          },
          {
            $set: {
              status: "failed",
              isActive: false,
              lastConnectionError: "App uninstalled in Shopify",
            },
          }
        );
        await invalidateStoreCollections(domain);
        invalidateStoreCategoryFacts(domain);
        console.log(`[Shopify Webhook] App uninstalled for ${domain} — connection marked failed`);
      }
      break;
    }
    default:
      break;
  }

  return NextResponse.json({ received: true }, { status: 200 });
}
