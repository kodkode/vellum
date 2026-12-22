import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { requireUser } from "./lib/auth";
import { MAX_FAILED_ATTEMPTS_PER_HOUR, PASSWORD_HASH } from "./lib/passwordFormat";

// Only server-side code can look up a salt or send work to the Node action.
// Convex Auth's own mutation still performs the authoritative rate-limit
// check and compares the candidate to the current stored credential.
export const salt = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const account = await ctx.db.query("authAccounts")
      .withIndex("providerAndAccountId", q => q.eq("provider", "password").eq("providerAccountId", email))
      .unique();
    if (!account) return null;
    const limit = await ctx.db.query("authRateLimits")
      .withIndex("identifier", q => q.eq("identifier", account._id)).unique();
    if (limit && limit.attemptsLeft +
      (Date.now() - limit.lastAttemptTime) * MAX_FAILED_ATTEMPTS_PER_HOUR / 3600000 < 1) {
      throw new Error("TooManyFailedAttempts");
    }
    if (!account.secret || !PASSWORD_HASH.test(account.secret)) throw new Error("Invalid credentials");
    return account.secret.split(":")[0];
  },
});

// Guard a password change against concurrent password resets or changes.
export const replace = internalMutation({
  args: { accountId: v.id("authAccounts"), expected: v.string(), replacement: v.string() },
  handler: async (ctx, { accountId, expected, replacement }) => {
    const userId = await requireUser(ctx);
    const account = await ctx.db.get("authAccounts", accountId);
    if (!account || account.provider !== "password" || account.userId !== userId ||
      account.secret !== expected || !PASSWORD_HASH.test(replacement)) {
      throw new Error("Credential changed. Sign in again.");
    }
    await ctx.db.patch("authAccounts", accountId, { secret: replacement });
  },
});
