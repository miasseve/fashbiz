import Credentials from "next-auth/providers/credentials";
import dbConnect from "./lib/db";
import User from "./models/User";
import bcrypt from "bcryptjs";
import { verifyImpersonationToken } from "./lib/impersonationToken";

// Shape the user record into the fields the JWT/session callbacks expect.
// extra = impersonation markers (set only on admin "Log in as store").
function sessionUser(user, extra = {}) {
  return {
    id: user._id,
    storename: user.storename,
    email: user.email,
    role: user.role,
    name: user.firstname + " " + user.lastname,
    subscriptionType: user.subscriptionType,
    isActive: user.isActive,
    subscriptionStart: user.subscriptionStart,
    subscriptionEnd: user.subscriptionEnd,
    points_mode: user.points_mode,
    ...extra,
  };
}

export default {
  providers: [
    Credentials({
      name: "credentials",
      async authorize(credentials) {
        try {
          await dbConnect();

          // Admin "Log in as this store": a signed, short-lived token stands
          // in for the password. Only our own admin-gated server action can
          // mint a valid one (see src/lib/impersonationToken.js), so reaching
          // this branch already proves an admin authorised the switch — no
          // password is needed or exposed.
          if (credentials?.impersonationToken) {
            const data = verifyImpersonationToken(credentials.impersonationToken);
            if (!data?.sub) {
              throw new Error("Invalid impersonation token");
            }
            const target = await User.findById(data.sub);
            if (!target) {
              throw new Error("User not found");
            }
            return sessionUser(target, {
              // null when switching back to the admin (not impersonating).
              impersonatedBy: data.by || null,
              impersonatorName: data.byName || null,
            });
          }

          // Find user by email
          const user = await User.findOne({ email: credentials.email });

          if (!user) {
            throw new Error("User not found");
          }

          // Compare hashed password with provided password
          const isMatch = await bcrypt.compare(credentials.password, user.password);

          if (!isMatch) {
            throw new Error("Invalid credentials");
          }

          // Return user data if authentication succeeds
          return sessionUser(user);
        } catch (error) {
          throw new Error("Authentication failed");
        }
      },
    }),
  ],
  session: {
    strategy: "jwt", // Use JWT for session instead of a database session
  },
};
