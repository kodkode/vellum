import { expect, test } from "vitest";
import { scryptSync } from "node:crypto";
import { internal } from "../convex/_generated/api";
import { freshBackend, OWNER_EMAIL } from "./helpers";

// Independent reference for the Lucia 3 format used before this change.
function reference(password: string, salt: string) {
  const key = scryptSync(password.normalize("NFKC"), salt, 64, {
    N: 16384, r: 16, p: 1, maxmem: 64 * 1024 * 1024,
  });
  return salt + ":" + key.toString("hex");
}

const password = "Example-Only-2026-\u212b";
const credentials = (secret: string) => ({
  provider: "password", account: { id: OWNER_EMAIL, secret },
});

test("auth:store creates an owner with a Lucia-compatible hash and checks passwords", async () => {
  const tc = freshBackend();
  await tc.mutation(internal.auth.store, { args: {
    type: "createAccountFromCredentials", ...credentials(password), profile: { email: OWNER_EMAIL },
  } });
  const account = await tc.run(ctx => ctx.db.query("authAccounts").unique());
  const stored = account!.secret!;
  expect(stored).toMatch(/^[a-f0-9]{32}:[a-f0-9]{128}$/);
  expect(stored).toBe(reference(password, stored.split(":")[0]));
  const login = (secret: string) => tc.mutation(internal.auth.store, { args: {
    type: "retrieveAccountWithCredentials", ...credentials(secret),
  } });
  expect(await login(password.normalize("NFKC"))).toMatchObject({ user: { email: OWNER_EMAIL } });
  expect(await login("wrong-password")).toBe("InvalidSecret");
}, 15000);

test("auth:store accepts existing Lucia records without rewriting them", async () => {
  const tc = freshBackend();
  const secret = reference(password, "0123456789abcdef0123456789abcdef");
  const id = await tc.run(async ctx => {
    const userId = await ctx.db.insert("users", { email: OWNER_EMAIL });
    return ctx.db.insert("authAccounts", { userId, provider: "password", providerAccountId: OWNER_EMAIL, secret });
  });
  const result = await tc.mutation(internal.auth.store, { args: {
    type: "retrieveAccountWithCredentials", ...credentials(password),
  } });
  expect(result).toMatchObject({ account: { _id: id, secret } });
}, 10000);
