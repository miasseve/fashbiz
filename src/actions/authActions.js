"use server";
import * as Yup from "yup";
import bcrypt from "bcryptjs";
import dbConnect from "@/lib/db";
import Account from "@/models/Account";
import Product from "@/models/Product";
import User from "@/models/User";
import { auth } from "@/auth";
import cloudinary from "@/lib/cloudinary";
import { profileSchema } from "./validations";
import { signIn, signOut } from "@/auth";
import crypto from "crypto";
import nodemailer from "nodemailer";
import {
  registerSchema,
  loginSchema,
  resetPasswordSchema,
} from "./validations";
import { sendResetPasswordEmail } from "@/mails/forgotPassword";
import ActiveUser from "@/models/Activeuser";
import { transferGuestProducts } from "@/actions/productActions";
import { normalizeName, isUnclaimedEmail } from "@/lib/storeMatching";
import { notifyAdmins } from "@/lib/adminNotifications";

export async function registerUser(data) {
  try {
    await dbConnect();
    const {
      firstname,
      lastname,
      contactTitle,
      companyNumber,
      companyWebsite,
      legalCompanyName,
      brandname,
      storename,
      email,
      password,
      role,
      country,
      businessNumber,
      phone,
    } = data;

    await registerSchema.validate(data, { abortEarly: false });

    const existingUser = await User.findOne({ email });

    if (existingUser) {
      return { status: 400, error: "User already exists" };
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    // A store may already exist as an unclaimed listing — added by admin
    // without login info, imported from a CSV, or submitted by a Discover
    // user who spotted a boutique that wasn't listed yet. If this signup
    // matches one (by name or CVR), claim it in place — update that exact
    // record instead of creating a second, separate account — so any
    // products already attributed to it stay attributed to it. Ambiguous
    // (more than one match) is left alone rather than guessed at; an admin
    // can sort that out via the store reassignment tools instead.
    let savedUser = null;
    // Whether this signup took over a shop an admin had already listed, rather
    // than creating a new one. The admins are told either way, but which of the
    // two happened is the useful part.
    let claimedUnclaimed = false;
    if (role === "store") {
      const unclaimedStores = await User.find({ role: "store" })
        .select("_id storename businessNumber email")
        .lean();
      const normalizedName = normalizeName(storename);
      const candidates = unclaimedStores.filter(
        (s) =>
          isUnclaimedEmail(s.email) &&
          (normalizeName(s.storename) === normalizedName ||
            (businessNumber && s.businessNumber && s.businessNumber === businessNumber)),
      );

      if (candidates.length === 1) {
        savedUser = await User.findByIdAndUpdate(
          candidates[0]._id,
          {
            // Store sign-up no longer collects a name (task #448); use the store
            // name as a non-blank placeholder so downstream displays/emails stay
            // meaningful. This block only runs for role === "store".
            firstname: storename,
            lastname: "",
            email,
            password: hashedPassword,
            phone: phone || undefined,
            country,
            storename,
            businessNumber,
            isVerified: true,
          },
          { new: true },
        );
        claimedUnclaimed = true;
      }
    }

    if (!savedUser) {
      const user = new User({
        // Store sign-up no longer collects a name (task #448); use the store name
        // as a non-blank placeholder. Brand/consignor keep their submitted name.
        firstname: role === "store" ? storename : firstname,
        lastname:
          role === "store" ? "" : role === "brand" ? undefined : lastname,
        email,
        password: hashedPassword,
        role,
        phone: phone || undefined,

        // Save country ONLY for brand + store
        country: role === "store" || role === "brand" ? country : undefined,

        // Store fields
        ...(role === "store" && {
          storename,
          businessNumber,
        }),

        // Brand fields
        ...(role === "brand" && {
          contactTitle,
          companyNumber,
          companyWebsite,
          legalCompanyName,
          brandname,
        }),
      });

      savedUser = await user.save();
    }

    // Transfer any guest products from demo mode to the new user
    const guestSessionId = data.guestSessionId;
    if (guestSessionId) {
      try {
        const result = await transferGuestProducts(guestSessionId, savedUser._id.toString());
        console.log("[registerUser] Guest product transfer:", result);
      } catch (transferErr) {
        console.error("[registerUser] Guest product transfer error:", transferErr.message);
      }
    }

    // Tell the admins somebody signed up. A claim means an unclaimed listing
    // now has its real owner; a new account may still need checking. Either
    // way the admin used to find out only by noticing a new row on the Stores
    // screen. notifyAdmins never throws, so a registration cannot fail here.
    await notifyAdmins({
      event: "storeSignup",
      link: "/admin/stores-users",
      title: claimedUnclaimed ? "A shop claimed its listing" : `New ${role} signed up`,
      message: claimedUnclaimed
        ? `${storename} has been claimed by its owner and is now verified.`
        : `${storename || `${firstname || ""} ${lastname || ""}`.trim() || email} registered as a ${role}.`,
    });

    return { status: 200, data: JSON.stringify(savedUser) };
  } catch (error) {
    if (error instanceof Yup.ValidationError) {
      return {
        status: 400,
        error: error.errors.join(", "),
      };
    }

    return {
      status: 400,
      error: error.message || "Something went wrong",
    };
  }
}
export async function signOutUser({ callbackUrl = "/" } = {}) {
  try {
    await dbConnect();
    const session = await auth();
    const userId = session?.user?.id;
    if (session?.user?.role === "store") {
      const { cookies } = await import("next/headers");
      const cookieStore = await cookies();
      const deviceId = cookieStore.get("ree-device-id")?.value;

      if (userId && deviceId) {
        await ActiveUser.deleteOne({ userId, deviceId });
      } else {
        // Fallback: if device cookie can't be read, delete all sessions for this user
        if (userId) {
          await ActiveUser.deleteMany({ userId });
          console.warn("Could not determine deviceId during logout — cleared all sessions for user:", userId);
        }
      }
    }
  } catch (error) {
    console.error("Error during cleanup before signout:", error);
  }

  return signOut({ redirectTo: callbackUrl });
}

export async function signInUser(data) {
  try {
    const { email, password } = data;

    await loginSchema.validate(data, { abortEarly: false });

    const result = await signIn("credentials", {
      email: email,
      password: password,
      redirect: false,
    });

    if (result?.error) {
      return { status: 401, error: "Invalid credentials" };
    }

    const user = await User.findOne({ email: email });

    return {
      status: 200,
      message: "Logged in successfully",
      profileStatus: user.isProfileComplete,
      role: user.role,
    };
  } catch (error) {
    console.log(error.message, "error");
    if (error instanceof Yup.ValidationError) {
      return {
        status: 400,
        error: error.errors.join(", "),
      };
    }

    return { status: 500, error: "Invalid Credentials" };
  }
}

export async function checkStripeIsConnected() {
  try {
    const session = await auth();
    if (!session) {
      return { status: 400, error: "Invalid User" };
    }
    await dbConnect();
    const account = await Account.findOne({ userId: session.user.id });
    if (!account) {
      return {
        status: 404,
        error:
          "Please connect your stripe account for secure payment processing.",
      };
    }

    // If account has a valid Stripe accountId and is complete, allow access
    if (account.accountId && account.isAccountComplete) {
      // Ensure mode is updated to "live" if still in demo
      if (account.mode === "demo") {
        account.mode = "live";
        await account.save();
      }
      return {
        status: 200,
        data: JSON.stringify(account),
      };
    }

    // Check demo mode limits only when not fully connected to Stripe AND the
    // user has NOT subscribed. Once subscribed (isActive), the plan limit
    // governs, so the free demo cap no longer blocks them.
    const demoProductCount = await Product.countDocuments({
      userId: session.user.id,
      isDemo: true,
    });
    const dbUser = await User.findById(session.user.id).select("isActive");
    if(account.mode === "demo" && !dbUser?.isActive && (demoProductCount >= account?.demoProductLimit)){
      return {
        status: 400,
        error: "You've reached your free demo limit. Subscribe to a plan to upload more products and go live.",
      };
    }

    if (!account.isAccountComplete) {
      return {
        status: 400,
        error: "Stripe is not connected please fill all the details",
      };
    }

    return {
      status: 200,
      data: JSON.stringify(account),
    };
  } catch (err) {
    return { status: 500, error: err.message || "Internal server error" };
  }
}
export async function getUser() {
  try {
    const session = await auth();
    if (!session) {
      return { status: 400, error: "Invalid User" };
    }

    await dbConnect();
    // The whole record is sent to the browser below, so the secrets must never
    // be loaded in the first place. Deliberately an EXCLUDE list, not a
    // whitelist: every other field keeps arriving exactly as before, so no
    // screen that reads this can break.
    const user = await User.findById(session.user.id).select(
      "-password -resetPasswordToken -resetPasswordExpires"
    );

    if (!user) {
      return { status: 404, error: "User not found" };
    }
    return {
      status: 200,
      data: JSON.stringify(user),
    };
  } catch (err) {
    return { status: 500, error: "Internal server error" };
  }
}

export async function updateUser(updatedData) {
  try {
    const session = await auth();
    if (!session) {
      return { status: 400, error: "Invalid User" };
    }

    // Validate updated data using Yup. role drives the .when("role") rules
    // (store names are optional — task #448); derive it from the session, never
    // trust a client-supplied role.
    await profileSchema.validate(
      { ...updatedData, role: session.user.role },
      { abortEarly: false },
    );

    // Connect to the database
    await dbConnect();

    // Coordinates are optional — avoid Mongoose CastError on "" and don't
    // clobber a previously saved value when the field is left untouched.
    const dataToSave = { ...updatedData };
    // Never persist a client-supplied role — prevents privilege escalation
    // through the profile update payload.
    delete dataToSave.role;
    for (const key of ["latitude", "longitude"]) {
      if (dataToSave[key] === "" || dataToSave[key] === undefined || dataToSave[key] === null) {
        delete dataToSave[key];
      } else {
        dataToSave[key] = Number(dataToSave[key]);
      }
    }

    // Update the user by ID
    const updatedUser = await User.findByIdAndUpdate(
      session.user.id,
      { ...dataToSave, isProfileComplete: true },
      {
        new: true, // Return the updated document instead of the original
        runValidators: true, // Ensure validation is run on the updated data
      }
    );

    if (!updatedUser) {
      return { status: 404, error: "User not found" };
    }

    return {
      status: 200,
      data: JSON.stringify(updatedUser), // Return the updated user object
    };
  } catch (err) {
    if (err instanceof Yup.ValidationError) {
      return {
        status: 400,
        error: err.errors.join(", "), // Join errors for easier reading
      };
    }

    return { status: 500, error: "Internal server error" };
  }
}

export async function removeProfile() {
  try {
    const session = await auth();
    if (!session) {
      return { status: 400, error: "Invalid User" };
    }

    await dbConnect();
    const user = await User.findById(session.user.id);
    if (!user) {
      return { status: 404, error: "User not found" };
    }

    if (!user.profileImage || !user.profileImage.publicId) {
      return { status: 400, error: "No profile image to remove" };
    }

    const publicId = user.profileImage.publicId;
    if (publicId) {
      // const resource = await cloudinary.api.resource(publicId);
      // console.log(resource,'resource');
      const deleteResponse = await cloudinary.uploader.destroy(publicId, {
        resource_type: "image",
      });

      if (deleteResponse.result !== "ok") {
        return { status: 500, error: "Failed to remove image from Cloudinary" };
      }
    }
    user.profileImage = {};
    await user.save();

    return {
      status: 200,
      message: "Profile removed successfully",
    };
  } catch (err) {
    return { status: 500, error: "Internal server error" };
  }
}

export async function getAllStores() {
  try {
    const session = await auth();
    if (!session) {
      return { status: 400, error: "Invalid User" };
    }

    await dbConnect();
    // This list goes to any logged-in user's browser, so it must not carry
    // each store's password hash or password-reset token. (The reset token is
    // stored in plain text, so leaking it is enough to take over an account.)
    //
    // An EXCLUDE list on purpose: every field the store list already shows
    // keeps arriving untouched. `products` is dropped too — it's an
    // ever-growing array of product ids that nothing on this screen reads.
    const stores = await User.find({ role: "store" }).select(
      "-password -resetPasswordToken -resetPasswordExpires -products"
    );

    return {
      status: 200,
      data: JSON.stringify(stores),
    };
  } catch (err) {
    return { status: 500, error: "Internal server error" };
  }
}

export async function sendEmail(payload) {
  try {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: process.env.SMTP_PORT,
      secure: process.env.SMTP_SECURE === "true",
      auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS,
      },
    });
    const mailOptions = {
      from: process.env.EMAIL_USER,
      to: payload.email,
      subject: "🎉 Welcome to Our Community!",
      html: `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; padding: 20px; border: 1px solid #ddd; border-radius: 10px;">
                    <div style="text-align: center; padding-bottom: 10px;">
                        <img src="https://yourwebsite.com/logo.png" alt="Your Website Logo" style="max-width: 150px;">
                    </div>
                    <h2 style="color: #333;">Welcome, ${
                      payload.firstname
                    }! 🎉</h2>
                    <p style="font-size: 16px; color: #555;">
                        Thank you for signing up with <strong>Your Website</strong>. We’re excited to have you on board! 🚀
                    </p>
                    <p style="font-size: 16px; color: #555;">
                        Here’s what you can do next:
                    </p>
                    <ul style="font-size: 16px; color: #555;">
                        <li>🌟 <a href="${
                          process.env.NEXT_PUBLIC_FRONTEND_URL
                        }/login" style="color: #007bff; text-decoration: none;">Log in</a> to your account</li>
                        <li>📖 Explore our <a href="${
                          process.env.NEXT_PUBLIC_FRONTEND_URL
                        }/getting-started" style="color: #007bff; text-decoration: none;">Getting Started Guide</a></li>
                        <li>💬 Join our <a href="${
                          process.env.NEXT_PUBLIC_FRONTEND_URL
                        }/community" style="color: #007bff; text-decoration: none;">Community Forum</a></li>
                    </ul>
                    <p style="font-size: 16px; color: #555;">
                        If you have any questions, feel free to reach out to us at <a href="mailto:support@yourwebsite.com" style="color: #mailto:007bff;">support@yourwebsite.com</a>.
                    </p>
                    <div style="text-align: center; margin-top: 20px;">
                        <a href="${process.env.NEXT_PUBLIC_FRONTEND_URL}/login" 
                           style="background-color: #007bff; color: #fff; text-decoration: none; padding: 10px 20px; border-radius: 5px; font-size: 16px;">
                           Log in to Your Account
                        </a>
                    </div>
                    <hr style="margin: 20px 0; border: 0; border-top: 1px solid #ddd;">
                    <p style="text-align: center; font-size: 14px; color: #777;">
                        &copy; ${new Date().getFullYear()} Your Website Name. All rights reserved.
                    </p>
                </div>
            `,
    };
    const info = await transporter.sendMail(mailOptions);
    return { success: true, message: "Email sent successfully", info };
  } catch (error) {
    return { success: false, message: error.message };
  }
}

export async function forgotPassword(email) {
  await dbConnect();
  try {
    // Find user by email
    const user = await User.findOne({ email });
    if (!user) {
      return { status: 404, message: "User not found" };
    }

    // Generate a reset token
    const resetToken = crypto.randomBytes(32).toString("hex");

    const expirationDate = new Date(Date.now() + 5 * 60 * 1000);
    const localExpirationTime = expirationDate.getTime();
    user.resetPasswordToken = resetToken;
    user.resetPasswordExpires = localExpirationTime;

    await user.save();
    await sendResetPasswordEmail(user, resetToken);

    return {
      status: 200,
      message: "Password reset email sent!",
    };
  } catch (error) {
    return { status: 500, message: error.message };
  }
}

export async function verifypasswordToken(token) {
  await dbConnect();

  try {
    const user = await User.findOne({ resetPasswordToken: token });

    if (!user) {
      return { status: 404, error: "Invalid or expired token" };
    }

    const currentTime = Date.now();
    if (currentTime > user.resetPasswordExpires) {
      return { status: 400, error: "Token has expired" };
    }

    return { status: 200, message: "Token verified successfully!" };
  } catch (error) {
    return { status: 500, error: error.message };
  }
}

export async function resetPassword(token, password, confirmPassword) {
  await dbConnect();

  try {
    // Validate password input using Yup
    await resetPasswordSchema.validate(
      { password, confirmPassword },
      { abortEarly: false }
    );

    // Find user by reset token
    const user = await User.findOne({
      resetPasswordToken: token,
      resetPasswordExpires: { $gt: Date.now() },
    });

    if (!user) {
      return {
        status: 400,
        error: ["Invalid or expired token"],
      };
    }

    // Hash new password and save it
    user.password = await bcrypt.hash(password, 10);
    user.resetPasswordToken = undefined;
    user.resetPasswordExpires = undefined;
    await user.save();

    return { status: 200, message: "Password reset successfully!" };
  } catch (error) {
    if (error instanceof Yup.ValidationError) {
      return {
        status: 400,
        error: error.errors, // Send array of validation error messages
      };
    }
    return { status: 500, error: [error.message || "Internal Server Error"] };
  }
}

export async function getStoreOwnerDetail() {
  try {
    const session = await auth();
    if (!session) {
      throw new Error("User is not authenticated");
    }

    // Connect to the database
    await dbConnect();
    // Fetch the product by ID for the authenticated user
    const user = await User.findOne({
      _id: session.user.id,
    });

    if (!user) {
      throw new Error("User not found");
    }

    const account = await Account.findOne({ userId: session.user.id });

    return {
      status: 200,
      message: "Store Owner details fetched successfully",
      data: {
        user: JSON.stringify(user),
        account: JSON.stringify(account),
      },
    }; // Return the product details
  } catch (error) {
    return {
      status: 500, // Internal server error status code
      error: error.message || "Failed to fetch user",
    };
  }
}
