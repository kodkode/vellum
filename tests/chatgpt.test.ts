import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { CALLBACK, CLIENT, hash } from "../convex/chatgpt";
import { addUser, userBackend } from "./helpers";

const issuer = "https://test.convex.site";
const origin = "https://vellum.test";
const resource = issuer + "/mcp";
const verifier = "a".repeat(64);
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function setup() {
  vi.stubEnv("MCP_APP_ORIGIN", origin);
  vi.stubEnv("CONVEX_SITE_URL", issuer);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    expect(url).toBe(CLIENT);
    return Response.json({ client_id: CLIENT, redirect_uris: [CALLBACK],
      token_endpoint_auth_method: "private_key_jwt", token_endpoint_auth_methods_supported: ["none", "private_key_jwt"] });
  }));
  const { tc, userId: id } = await userBackend();
  const userId = id as Id<"users">;
  const sessionId = await tc.run(ctx => ctx.db.insert("authSessions", { userId, expirationTime: Date.now() + 86400000 }));
  const as = tc.withIdentity({ subject: userId + "|" + sessionId });
  const search = "?" + new URLSearchParams({
    client_id: CLIENT, redirect_uri: CALLBACK, response_type: "code", resource, state: "abc+123",
    scope: "notes:read notes:create", code_challenge_method: "S256", code_challenge: await hash(verifier),
  });
  const token = (params: Record<string, string>) => tc.fetch("/oauth/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT, ...params }).toString(),
  });
  async function approve(create: boolean) {
    const url = new URL(await as.action(api.chatgpt.approve, { search, create, userId }));
    expect(url.origin + url.pathname).toBe(CALLBACK);
    expect(url.searchParams.get("iss")).toBe(issuer);
    expect(url.searchParams.get("state")).toBe("abc+123");
    return { code: url.searchParams.get("code")!, code_verifier: verifier, resource,
      redirect_uri: CALLBACK, grant_type: "authorization_code" };
  }
  const mcp = (access: string, name?: string, args = {}) => tc.fetch("/mcp", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + access,
      Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: name ? "tools/call" : "tools/list",
      params: name ? { name, arguments: args } : {} }),
  });
  return { tc, as, sessionId, userId, search, token, approve, mcp };
}

test("discovery, pinned callback, signed-in consent and disabled state", async () => {
  const { tc, as, userId, search, mcp } = await setup();
  expect((await tc.fetch("/.well-known/oauth-authorization-server")).status).toBe(200);
  expect(await (await tc.fetch("/.well-known/oauth-protected-resource/mcp")).json()).toMatchObject({ resource });
  const challenge = await mcp("bogus");
  expect(challenge.status).toBe(401);
  expect(challenge.headers.get("WWW-Authenticate")).toContain(issuer + "/.well-known/oauth-protected-resource/mcp");
  const redirect = await tc.fetch("/oauth/authorize" + search);
  expect(redirect.headers.get("location")).toBe(origin + "/app#chatgpt=" + encodeURIComponent(search));
  const info = await as.query(api.chatgpt.consent, { search });
  expect(info).toMatchObject({ origin, userId, create: true });
  expect(info?.cancel).toContain(CALLBACK + "?error=access_denied");
  await expect(tc.action(api.chatgpt.approve, { search, create: false, userId })).rejects.toThrow();
  for (const invalid of [search.replace("chatgpt.com", "example.org"), search + "&state=other",
    search.replace("test.convex.site", "other.convex.site"), search.replace("notes%3Acreate", "delete"),
    search.replace("S256", "plain"), search.replace("connector_platform_oauth_redirect", "wrong")]) {
    expect((await tc.fetch("/oauth/authorize" + invalid)).status).toBe(400);
  }
  await expect(as.action(api.chatgpt.approve, { search: search.replace("+notes%3Acreate", ""), create: true, userId })).rejects.toThrow();
  vi.stubEnv("MCP_APP_ORIGIN", "");
  expect((await mcp("bogus")).status).toBe(404);
});

test("PKCE, single-use codes, restricted tools, rotation and replay", async () => {
  const { approve, token, mcp } = await setup();
  const grant = await approve(false);
  expect((await token({ ...grant, resource: "https://other.test" })).status).toBe(400);
  expect((await token({ ...grant, code_verifier: "b".repeat(64) })).status).toBe(400);
  const first = await (await token(grant)).json();
  expect(first.scope).toBe("notes:read");
  expect((await token(grant)).status).toBe(400);
  const list = await (await mcp(first.access_token)).json();
  expect(list.result.tools.map((t: { name: string }) => t.name).sort()).toEqual([
    "vellum_list_conversations", "vellum_list_pages", "vellum_read_page", "vellum_search",
  ]);
  expect((await (await mcp(first.access_token, "vellum_create_page", { title: "Denied" })).json()).result.isError).toBe(true);
  const refresh = { grant_type: "refresh_token", refresh_token: first.refresh_token };
  const second = await (await token(refresh)).json();
  expect(second.scope).toBe("notes:read");
  expect((await mcp(first.access_token)).status).toBe(401);
  expect((await mcp(second.access_token)).status).toBe(200);
  expect((await token(refresh)).status).toBe(400);
  expect((await mcp(second.access_token)).status).toBe(401);
});

test("opt-in writes stay private, honor owner boundaries and stop on disconnect", async () => {
  const { tc, as, approve, token, mcp } = await setup();
  const other = await addUser(tc, "other@vellum.test");
  const foreign = await other.as.mutation(api.pages.create, { type: "doc", title: "Foreign" });
  const vault = await as.mutation(api.pages.create, { type: "doc", title: "Vault", vault: true });
  const trashed = await as.mutation(api.pages.create, { type: "doc", title: "Discarded" });
  await as.mutation(api.pages.trash, { id: trashed });
  const shared = await as.mutation(api.pages.create, { type: "doc", title: "Shared" });
  const child = await as.mutation(api.pages.create, { type: "doc", title: "Child", parentId: shared });
  await as.mutation(api.shares.add, { pageId: shared, email: "other@vellum.test", role: "viewer" });
  const pub = await as.mutation(api.pages.create, { type: "doc", title: "Public" });
  await tc.run(ctx => ctx.db.patch("pages", pub, { publicSlug: "public" }));
  const credentials = await (await token(await approve(true))).json();
  expect(credentials.scope).toBe("notes:read notes:create");
  const call = async (tool: string, args: object) => (await (await mcp(credentials.access_token, tool, args)).json()).result;
  for (const page_id of [foreign, vault, trashed]) {
    expect((await call("vellum_read_page", { page_id })).isError).toBe(true);
  }
  for (const parent_id of [foreign, vault, pub, trashed, shared, child]) {
    expect((await call("vellum_create_page", { title: "Denied", parent_id })).isError).toBe(true);
  }
  const note = await call("vellum_create_page", { title: "Summary", markdown: "Hello world" });
  expect(note.structuredContent.url).toContain(origin + "/app#/page/");
  expect((await call("vellum_read_page", { page_id: note.structuredContent.id })).structuredContent.markdown).toContain("Hello world");
  expect((await call("vellum_search", { query: "Hello" })).structuredContent.count).toBe(1);
  expect((await other.as.query(api.account.me, {})).chatgpt).toBeNull();
  expect((await as.query(api.account.me, {})).chatgpt).toMatchObject({ create: true });
  await as.mutation(api.chatgpt.disconnect, {});
  expect((await mcp(credentials.access_token)).status).toBe(401);
  expect((await token({ grant_type: "refresh_token", refresh_token: credentials.refresh_token })).status).toBe(400);
});

test("expired code and ended Vellum session fail closed", async () => {
  const { tc, sessionId, approve, token, mcp } = await setup();
  const grant = await approve(false);
  await tc.run(async ctx => {
    const pending = await ctx.db.query("chatgptCodes").unique();
    await ctx.db.patch("chatgptCodes", pending!._id, { expires: 0 });
  });
  expect((await token(grant)).status).toBe(400);
  const creds = await (await token(await approve(false))).json();
  await tc.run(ctx => ctx.db.delete("authSessions", sessionId));
  expect((await mcp(creds.access_token)).status).toBe(401);
  expect((await token({ grant_type: "refresh_token", refresh_token: creds.refresh_token })).status).toBe(400);
});

test.each(["wipeUser", "wipeEverything"])("%s erases pending consent and grants", async mode => {
  const { tc, userId, approve, token } = await setup();
  expect((await token(await approve(true))).status).toBe(200);
  await approve(false);
  vi.useFakeTimers();
  try {
    if (mode === "wipeUser") await tc.mutation(internal.account.wipeUser, { userId });
    else await tc.mutation(internal.account.wipeEverything, {});
    await tc.run(async ctx => {
      expect(await ctx.db.query("chatgptGrants").first()).toBeNull();
      expect(await ctx.db.query("chatgptCodes").first()).toBeNull();
    });
    await tc.finishAllScheduledFunctions(vi.runAllTimers);
  } finally {
    vi.useRealTimers();
  }
});
