import { constantTimeEqual } from "@oslojs/crypto/subtle";
import { internal } from "../_generated/api";
import type { ActionCtx } from "../_generated/server";
import { PASSWORD_HASH } from "./passwordFormat";

// Always derive the candidate on the server from the supplied password.
// Never accept a precomputed digest directly from a public caller.
export async function preparePassword(ctx: ActionCtx, email: string, password: string) {
  const salt = await ctx.runQuery(internal.passwordData.salt, { email });
  return ctx.runAction(internal.passwordNode.derive, {
    password, salt: salt ?? undefined,
  });
}

export const preparedCrypto = {
  async hashSecret(candidate: string) {
    // The internal store receives a server-derived digest. A fresh account
    // persists that digest as the standard Lucia password hash.
    if (!PASSWORD_HASH.test(candidate)) throw new Error("Invalid prepared credential");
    return candidate;
  },
  async verifySecret(candidate: string, stored: string) {
    // The current hash is checked inside the transaction. This also protects
    // against a password change racing the Node action.
    if (!PASSWORD_HASH.test(candidate) || !PASSWORD_HASH.test(stored)) return false;
    const encoder = new TextEncoder();
    return constantTimeEqual(encoder.encode(candidate), encoder.encode(stored));
  },
};
