import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { generateKeyPairSync, scryptSync } from "node:crypto";
import { api, internal } from "../convex/_generated/api";
import { freshBackend, OWNER_EMAIL } from "./helpers";

const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey
  .export({ type: "pkcs8", format: "pem" }).toString();
beforeEach(() => {
  vi.stubEnv("JWT_PRIVATE_KEY", key);
  vi.stubEnv("CONVEX_SITE_URL", "https://test.convex.site");
  vi.stubEnv("SITE_URL", "https://vellum.test");
});
afterEach(() => vi.unstubAllEnvs());

// Independent reference for the Lucia 3 format used before this change.
function reference(password: string, salt: string) {
  const derived = scryptSync(password.normalize("NFKC"), salt, 64, {
    N: 16384, r: 16, p: 1, maxmem: 64 * 1024 * 1024,
  });
  return salt + ":" + derived.toString("hex");
}

const password = "Example-Only-2026-\u212b";
const signIn = (tc: ReturnType<typeof freshBackend>, secret: string, flow = "signIn", email = OWNER_EMAIL, inviteCode = "") =>
  tc.action(api.auth.signIn, { provider: "password", params: { email, password: secret, flow, inviteCode } });

test("public sign-up creates a Lucia-compatible hash, and sign-in rejects wrong passwords and hashes", async () => {
  const tc = freshBackend();
  expect((await signIn(tc, password, "signUp")).tokens?.token).toBeTruthy();
  const account = await tc.run(ctx => ctx.db.query("authAccounts").unique());
  const stored = account!.secret!;
  expect(stored).toMatch(/^[a-f0-9]{32}:[a-f0-9]{128}$/);
  expect(stored).toBe(reference(password, stored.split(":")[0]));
  expect((await signIn(tc, password.normalize("NFKC"))).tokens?.token).toBeTruthy();
  await expect(signIn(tc, "wrong-password")).rejects.toThrow("InvalidSecret");
  await expect(signIn(tc, stored)).rejects.toThrow("InvalidSecret");
  await expect(signIn(tc, stored, "signUp")).rejects.toThrow();
  expect(await tc.run(ctx => ctx.db.query("users").collect())).toHaveLength(1);
}, 20000);

test("existing Lucia credentials remain valid and password changes rotate the salt", async () => {
  const tc = freshBackend();
  const secret = reference(password, "0123456789abcdef0123456789abcdef");
  const userId = await tc.run(async ctx => {
    const id = await ctx.db.insert("users", { email: OWNER_EMAIL });
    await ctx.db.insert("authAccounts", { userId: id, provider: "password", providerAccountId: OWNER_EMAIL, secret });
    return id;
  });
  expect((await signIn(tc, password)).tokens?.token).toBeTruthy();
  const as = tc.withIdentity({ subject: userId + "|testsession" });
  const replacement = "Example-Changed-2026!";
  await expect(as.action(api.account.changePassword, { currentPassword: "wrong", newPassword: replacement })).rejects.toThrow();
  await as.action(api.account.changePassword, { currentPassword: password, newPassword: replacement });
  await expect(signIn(tc, password)).rejects.toThrow("InvalidSecret");
  expect((await signIn(tc, replacement)).tokens?.token).toBeTruthy();
  const row = await tc.run(ctx => ctx.db.query("authAccounts").unique());
  expect(row!.secret).toBe(reference(replacement, row!.secret!.split(":")[0]));
  expect(row!.secret!.split(":")[0]).not.toBe(secret.split(":")[0]);
  await expect(as.mutation(internal.passwordData.replace, { accountId: row!._id, expected: secret, replacement: secret })).rejects.toThrow();
}, 20000);

test("invite requirements and rate limiting stay enforced", async () => {
  const tc = freshBackend();
  await expect(signIn(tc, password, "signUp", "guest@vellum.test")).rejects.toThrow();
  expect(await tc.run(ctx => ctx.db.query("users").collect())).toEqual([]);
  await signIn(tc, password, "signUp");
  const account = await tc.run(ctx => ctx.db.query("authAccounts").unique());
  await tc.run(ctx => ctx.db.insert("authRateLimits", { identifier: account!._id, attemptsLeft: 0, lastAttemptTime: Date.now() }));
  await expect(signIn(tc, password)).rejects.toThrow("TooManyFailedAttempts");
}, 15000);
