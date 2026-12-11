"use server";
import { auth } from "@/auth";
import dbConnect from "@/lib/db";
import User from "@/models/User";

export async function updateBranding(brandingData) {
  try {
    const session = await auth();
    if (!session) {
      return { status: 401, error: "Not authenticated" };
    }

    await dbConnect();

    const {
      logoUrl,
      logoPublicId,
      primaryColor,
      secondaryColor,
      accentColor,
      storeDescription,
      socialLinks,
    } = brandingData;

    // Dot-paths, not a whole `branding` object: assigning the object replaces
    // it outright, which would silently wipe any sibling this form does not
    // manage - storefrontUrl / storefrontPublicId, the shop front photograph,
    // live there too and are set from the Discover app and the admin review
    // screen, never from here. Saving branding must not delete a shop's photo.
    await User.findByIdAndUpdate(session.user.id, {
      $set: {
        "branding.logoUrl": logoUrl || "",
        "branding.logoPublicId": logoPublicId || "",
        "branding.primaryColor": primaryColor || "#000000",
        "branding.secondaryColor": secondaryColor || "#ffffff",
        "branding.accentColor": accentColor || "#ff6b6b",
        "branding.storeDescription": storeDescription || "",
        "branding.socialLinks.instagram": socialLinks?.instagram || "",
        "branding.socialLinks.facebook": socialLinks?.facebook || "",
        "branding.socialLinks.website": socialLinks?.website || "",
      },
    });

    return { status: 200, message: "Branding updated successfully" };
  } catch (error) {
    return { status: 500, error: error.message };
  }
}

export async function getBranding() {
  try {
    const session = await auth();
    if (!session) {
      return { status: 401, error: "Not authenticated" };
    }

    await dbConnect();
    const user = await User.findById(session.user.id).select(
      "branding storename profileImage",
    );

    return {
      status: 200,
      data: JSON.stringify(user),
    };
  } catch (error) {
    return { status: 500, error: error.message };
  }
}

// Save branding AND apply to Shopify theme in one operation
export async function saveAndApplyBranding(brandingData) {
  const saveResult = await updateBranding(brandingData);
  if (saveResult.status !== 200) return saveResult;

  const { applyBrandingToTheme } = await import("./shopifyThemeActions");
  const applyResult = await applyBrandingToTheme();
  return applyResult;
}
