import { convexAuth, createAccount, retrieveAccount } from "@convex-dev/auth/server";
import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { preparePassword, preparedCrypto } from "./lib/passwordCredential";
import { MAX_FAILED_ATTEMPTS_PER_HOUR } from "./lib/passwordFormat";
import { ConvexError } from "convex/values";
import { DataModel } from "./_generated/dataModel";
import { MutationCtx } from "./_generated/server";
import { redeemInviteForNewUser } from "./lib/invites";
import { assertPasswordPolicy } from "./lib/passwordPolicy";

/**
 * Multi-tenant sign-up, gated by invite codes (Phase 1 of
 * docs/multi-user-plan.md). The owner (OWNER_EMAIL) may always sign up —
 * that preserves the factory-reset → re-create flow — while everyone else
 * needs an unredeemed code minted by the owner (convex/admin.ts).
 *
 * The check lives in `afterUserCreatedOrUpdated`, which runs inside the
 * same mutation that creates the user: an invalid code aborts the whole
 * sign-up transactionally, and two sign-ups racing one code conflict on
 * the invite row, so exactly one account wins. Password policy runs even
 * earlier (in `authorize`, before any write), so a weak password can never
 * burn a code.
 *
 * The code travels from the sign-up form to the callback as a transient
 * `inviteCode` field on the user profile (the users table declares it),
 * and is cleared before the transaction commits.
 */
export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [
    ConvexCredentials<DataModel>({
      id: "password",
      crypto: preparedCrypto,
      async authorize(params, ctx) {
        const flow = params.flow;
        if (flow !== "signUp" && flow !== "signIn") throw new Error("Invalid authentication flow");
        const email = String(params.email ?? "").toLowerCase().trim();
        if (!email) throw new ConvexError("An email address is required.");
        if (typeof params.password !== "string" || !params.password) throw new Error("Invalid credentials");
        if (flow === "signUp") assertPasswordPolicy(params.password);
        const secret = await preparePassword(ctx, email, params.password);
        const account = { id: email, secret };
        const result = flow === "signUp"
          ? await createAccount(ctx, {
              provider: "password", account,
              profile: { email, ...(typeof params.inviteCode === "string" && params.inviteCode.trim()
                ? { inviteCode: params.inviteCode.trim() } : {}) },
              shouldLinkViaEmail: false, shouldLinkViaPhone: false,
            })
          : await retrieveAccount(ctx, { provider: "password", account });
        return { userId: result.user._id };
      },
    }),
  ],
  signIn: { maxFailedAttempsPerHour: MAX_FAILED_ATTEMPTS_PER_HOUR },
  callbacks: {
    async afterUserCreatedOrUpdated(genericCtx, args) {
      // Only gate brand-new accounts; sign-ins to existing ones pass.
      if (args.existingUserId) return;
      // The callback is typed over AnyDataModel; the runtime ctx is ours.
      const ctx = genericCtx as unknown as MutationCtx;
      await redeemInviteForNewUser(ctx, args.userId);
    },
  },
});
