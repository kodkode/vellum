"use node";

import { randomBytes, scrypt } from "node:crypto";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";

// Keep Lucia's salt encoding, NFKC normalization, work factors and hash
// format. Run native scrypt outside the one-second mutation CPU budget.
export const derive = internalAction({
  args: { password: v.string(), salt: v.optional(v.string()) },
  handler: async (_, { password, salt }): Promise<string> => {
    const actualSalt = salt ?? randomBytes(16).toString("hex");
    if (!/^[a-f0-9]{32}$/.test(actualSalt)) throw new Error("Invalid salt");
    const key = await new Promise<Buffer>((resolve, reject) => {
      scrypt(password.normalize("NFKC"), actualSalt, 64, {
        N: 16384, r: 16, p: 1, maxmem: 64 * 1024 * 1024,
      }, (error, result) => error ? reject(error) : resolve(result));
    });
    return actualSalt + ":" + key.toString("hex");
  },
});
