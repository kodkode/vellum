import { v, ConvexError } from "convex/values";
import { getAuthSessionId } from "@convex-dev/auth/server";
import { internal } from "./_generated/api";
import { action, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Id, Doc } from "./_generated/dataModel";
import { requireUser, readOwnedPage } from "./lib/auth";
import { assertPageQuota } from "./lib/quotas";
import { nextRank } from "./pages";
import { makeSnippet } from "./lib/snippet";

export const CLIENT = "https://chatgpt.com/oauth/client.json";
export const CALLBACK = "https://chatgpt.com/connector_platform_oauth_redirect";
export const LIFETIME = 3600;
export const READ = "notes:read";
export const CREATE = "notes:create";

export function config() {
  const origin = process.env.MCP_APP_ORIGIN;
  const issuer = process.env.CONVEX_SITE_URL;
  if (!origin || !issuer || ![origin, issuer].every(u => /^https:\/\/[a-z0-9.-]+$/.test(u))) return null;
  return { origin, issuer, resource: issuer + "/mcp" };
}

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function secret() {
  return encode(crypto.getRandomValues(new Uint8Array(32)));
}

export async function hash(value: string) {
  return encode(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
}

export function parseRequest(search: string) {
  const cfg = config();
  if (!cfg || search.length > 6000) throw new Error("Invalid connection");
  const p = new URLSearchParams(search);
  p.forEach((_, key) => { if (p.getAll(key).length !== 1) throw new Error("Duplicate parameter"); });
  const state = p.get("state");
  const challenge = p.get("code_challenge");
  const scopes = (p.get("scope") ?? READ).split(" ");
  if (p.get("client_id") !== CLIENT || p.get("redirect_uri") !== CALLBACK ||
      p.get("response_type") !== "code" || p.get("resource") !== cfg.resource ||
      p.get("code_challenge_method") !== "S256" || !challenge || !/^[\w-]{43}$/.test(challenge) ||
      !state || state.length > 2048 || !scopes.includes(READ) ||
      scopes.some(s => ![READ, CREATE, "offline_access"].includes(s))) {
    throw new Error("Invalid request");
  }
  return { ...cfg, state, challenge, create: scopes.includes(CREATE) };
}

type Binding = { userId: Id<"users">; sessionId: Id<"authSessions"> };

async function active(ctx: QueryCtx, g: Binding, now: number) {
  const session = await ctx.db.get("authSessions", g.sessionId);
  return session?.userId === g.userId && session.expirationTime > now && !!await ctx.db.get("users", g.userId);
}

export async function revokeForUser(ctx: MutationCtx, userId: Id<"users">) {
  for (const table of ["chatgptCodes", "chatgptGrants"] as const) {
    const row = await ctx.db.query(table).withIndex("by_userId", q => q.eq("userId", userId)).unique();
    if (row) await ctx.db.delete(table, row._id);
  }
}

export const disconnect = mutation({
  args: {},
  handler: async ctx => revokeForUser(ctx, await requireUser(ctx)),
});

export async function connectionFor(ctx: QueryCtx, userId: Id<"users">) {
  const row = await ctx.db.query("chatgptGrants").withIndex("by_userId", q => q.eq("userId", userId)).unique();
  if (!row) return null;
  const session = await ctx.db.get("authSessions", row.sessionId);
  return { create: row.create, expires: Math.min(session?.expirationTime ?? 0, row.expires) };
}

export const consent = query({
  args: { search: v.string() },
  handler: async (ctx, { search }) => {
    const userId = await requireUser(ctx);
    const user = await ctx.db.get("users", userId);
    if (!user?.email) return null;
    try {
      const { origin, issuer, state, create } = parseRequest(search);
      const cancel = new URL(CALLBACK);
      cancel.search = new URLSearchParams({ error: "access_denied", state, iss: issuer }).toString();
      return { origin, create, email: user.email, cancel: cancel.href, userId };
    } catch { return null; }
  },
});

export const approve = action({
  args: { search: v.string(), create: v.boolean(), userId: v.id("users") },
  handler: async (ctx, { search, create, userId }): Promise<string> => {
    if (await requireUser(ctx) !== userId) throw new Error("Account changed");
    const request = parseRequest(search);
    if (create && !request.create) throw new Error("Permission unavailable");
    // Only fetch the pinned OpenAI client document. Never follow a supplied URL.
    const response = await fetch(CLIENT, { redirect: "error" });
    const metadata = await response.json();
    if (!response.ok || metadata.client_id !== CLIENT ||
        !Array.isArray(metadata.redirect_uris) || !metadata.redirect_uris.includes(CALLBACK) ||
        !(metadata.token_endpoint_auth_method === "none" || metadata.token_endpoint_auth_methods_supported?.includes("none"))) {
      throw new Error("ChatGPT client verification failed");
    }
    const code = secret();
    await ctx.runMutation(internal.chatgpt.issueCode, {
      codeHash: await hash(code), create, challenge: request.challenge, resource: request.resource,
    });
    const callback = new URL(CALLBACK);
    callback.search = new URLSearchParams({ code, state: request.state, iss: request.issuer }).toString();
    return callback.href;
  },
});

export const issueCode = internalMutation({
  args: { codeHash: v.string(), create: v.boolean(), challenge: v.string(), resource: v.string() },
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx);
    const sessionId = await getAuthSessionId(ctx);
    if (!sessionId || !await active(ctx, { userId, sessionId }, Date.now())) throw new Error("Sign in again");
    const pending = await ctx.db.query("chatgptCodes").withIndex("by_userId", q => q.eq("userId", userId)).unique();
    if (pending) await ctx.db.delete("chatgptCodes", pending._id);
    await ctx.db.insert("chatgptCodes", { ...args, userId, sessionId, expires: Date.now() + 120_000 });
  },
});

export const exchange = internalMutation({
  args: { credential: v.string(), challenge: v.optional(v.string()), resource: v.string(),
    accessHash: v.string(), refreshHash: v.string() },
  handler: async (ctx, { credential, challenge, resource, accessHash, refreshHash }) => {
    const now = Date.now();
    if (config()?.resource !== resource) return null;
    const tokens = { accessHash, refreshHash, accessExpires: now + LIFETIME * 1000 };
    if (challenge !== undefined) {
      const pending = await ctx.db.query("chatgptCodes").withIndex("by_codeHash", q => q.eq("codeHash", credential)).unique();
      if (!pending || pending.resource !== resource || pending.expires <= now ||
          pending.challenge !== challenge || !await active(ctx, pending, now)) return null;
      const { userId, sessionId, create } = pending;
      await revokeForUser(ctx, userId);
      await ctx.db.insert("chatgptGrants", { ...tokens, userId, sessionId, create, resource, expires: now + 30 * 86400000 });
      return { create };
    }
    const grant = await ctx.db.query("chatgptGrants").withIndex("by_refreshHash", q => q.eq("refreshHash", credential)).unique();
    if (!grant) {
      const replay = await ctx.db.query("chatgptGrants").withIndex("by_previousHash", q => q.eq("previousHash", credential)).unique();
      if (replay) await ctx.db.delete("chatgptGrants", replay._id);
      return null;
    }
    if (grant.resource !== resource || grant.expires <= now || !await active(ctx, grant, now)) return null;
    await ctx.db.patch("chatgptGrants", grant._id, { ...tokens, previousHash: credential });
    return { create: grant.create };
  },
});

async function grantFor(ctx: QueryCtx, accessHash: string, now: number) {
  const row = await ctx.db.query("chatgptGrants").withIndex("by_accessHash", q => q.eq("accessHash", accessHash)).unique();
  if (!row || row.resource !== config()?.resource || Math.min(row.expires, row.accessExpires) <= now ||
      !await active(ctx, row, now)) return null;
  return row;
}

export const permission = internalQuery({
  args: { accessHash: v.string(), now: v.number() },
  handler: async (ctx, args) => {
    const row = await grantFor(ctx, args.accessHash, args.now);
    return row ? { create: row.create } : null;
  },
});

// Whitelist the shape returned to the MCP adapter. Never return an entire
// workspace document, public slug, account, or encrypted page to a tool.
export const read = internalQuery({
  args: { accessHash: v.string(), now: v.number(), name: v.string(), id: v.optional(v.id("pages")), term: v.optional(v.string()) },
  handler: async (ctx, { accessHash, now, name, id, term }) => {
    const grant = await grantFor(ctx, accessHash, now);
    if (!grant) throw new ConvexError("Invalid grant");
    const { userId } = grant;
    const visible = (p: Doc<"pages">) => !p.vault && !p.inTrash;
    if (name === "pages:get" && id) {
      const p = await readOwnedPage(ctx, userId, id);
      if (!p || !visible(p)) return null;
      return { _id: p._id, title: p.title, type: p.type, parentId: p.parentId ?? null,
        content: p.content ?? [], dbProps: p.dbProps ?? [] };
    }
    if (name === "pages:search" && term?.trim()) {
      const hits = await ctx.db.query("pages").withSearchIndex("search",
        q => q.search("searchText", term).eq("ownerId", userId)).take(20);
      return hits.filter(visible).map(p => ({ _id: p._id, title: p.title, type: p.type,
        snippet: makeSnippet(p.contentText, term) }));
    }
    if (name === "pages:list") {
      const pages = await ctx.db.query("pages").withIndex("by_owner", q => q.eq("ownerId", userId)).take(2000);
      return pages.filter(visible).map(p => ({ _id: p._id, title: p.title, type: p.type,
        parentId: p.parentId ?? null, props: p.props ?? null, updatedAt: p.updatedAt }));
    }
    throw new ConvexError("Unsupported query");
  },
});

export const createNote = internalMutation({
  args: { accessHash: v.string(), title: v.string(), parentId: v.optional(v.id("pages")),
    icon: v.optional(v.string()), initialPlaintext: v.object({ blocks: v.array(v.any()), text: v.string() }) },
  handler: async (ctx, { accessHash, title, parentId, icon, initialPlaintext }) => {
    const grant = await grantFor(ctx, accessHash, Date.now());
    if (!grant?.create) throw new ConvexError("Write permission required");
    const { userId } = grant;
    let cursor = parentId;
    for (let depth = 0; cursor; depth++) {
      if (depth >= 100) throw new ConvexError("Invalid parent");
      const p = await readOwnedPage(ctx, userId, cursor);
      if (!p || p.inTrash || p.vault || p.publicSlug || p.locked ||
          await ctx.db.query("shares").withIndex("by_page", q => q.eq("pageId", p._id)).first()) {
        throw new ConvexError("Choose a private, writable page");
      }
      cursor = p.parentId;
    }
    await assertPageQuota(ctx, userId);
    const now = Date.now();
    const { blocks, text } = initialPlaintext;
    return ctx.db.insert("pages", { ownerId: userId, title, parentId,
      type: "doc", rank: await nextRank(ctx, parentId), icon, content: blocks, contentText: text,
      searchText: title + " " + text, updatedAt: now, contentUpdatedAt: now });
  },
});
