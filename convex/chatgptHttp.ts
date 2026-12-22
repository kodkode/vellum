import type { HttpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { CALLBACK, CLIENT, CREATE, LIFETIME, READ, config, hash, parseRequest, secret } from "./chatgpt";

const headers = { "Cache-Control": "no-store", "Content-Type": "application/json" };
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers });
const disabled = () => new Response(null, { status: 404 });
const bad = (error = "invalid_request") => json({ error }, 400);

export function mountChatGPT(http: HttpRouter) {
  const discovery = httpAction(async () => {
    const cfg = config();
    return cfg ? json({
      resource: cfg.resource, authorization_servers: [cfg.issuer],
      scopes_supported: [READ, CREATE], bearer_methods_supported: ["header"],
    }) : disabled();
  });
  for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
    http.route({ method: "GET", path, handler: discovery });
  }
  http.route({ method: "GET", path: "/.well-known/oauth-authorization-server", handler: httpAction(async () => {
    const cfg = config();
    if (!cfg) return disabled();
    return json({
      issuer: cfg.issuer, authorization_endpoint: cfg.issuer + "/oauth/authorize",
      token_endpoint: cfg.issuer + "/oauth/token", authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: true, token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"], scopes_supported: [READ, CREATE, "offline_access"],
      response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"],
    });
  }) });
  http.route({ method: "GET", path: "/oauth/authorize", handler: httpAction(async (_, req) => {
    if (!config()) return disabled();
    try {
      const { search } = new URL(req.url);
      const { origin } = parseRequest(search);
      // Fragment keeps the authorization request out of web server logs.
      return new Response(null, { status: 302, headers: {
        "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
        Location: origin + "/app#chatgpt=" + encodeURIComponent(search),
      } });
    } catch { return bad(); }
  }) });
  http.route({ method: "POST", path: "/oauth/token", handler: httpAction(async (ctx, req) => {
    const cfg = config();
    if (!cfg) return disabled();
    if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/x-www-form-urlencoded") return bad();
    const body = await req.text();
    if (body.length > 8192) return bad();
    const p = new URLSearchParams(body);
    if ([...p.keys()].some(k => p.getAll(k).length !== 1)) return bad();
    if (p.get("client_id") !== CLIENT) return bad("invalid_client");
    const grant = p.get("grant_type");
    if ((grant !== "refresh_token" || p.has("resource")) &&
        p.get("resource") !== cfg.resource) return bad("invalid_target");
    if (grant !== "authorization_code" && grant !== "refresh_token") return bad("unsupported_grant_type");
    const credential = p.get(grant === "authorization_code" ? "code" : "refresh_token");
    if (!credential || !/^[\w-]{43}$/.test(credential)) return bad("invalid_grant");
    let challenge;
    if (grant === "authorization_code") {
      const verifier = p.get("code_verifier");
      if (p.get("redirect_uri") !== CALLBACK || !verifier || !/^[\w.~-]{43,128}$/.test(verifier)) return bad("invalid_grant");
      challenge = await hash(verifier);
    }
    const access = secret(), refresh = secret();
    const result = await ctx.runMutation(internal.chatgpt.exchange, {
      credential: await hash(credential), resource: cfg.resource, challenge,
      accessHash: await hash(access), refreshHash: await hash(refresh),
    });
    if (!result) return bad("invalid_grant");
    return json({ access_token: access, refresh_token: refresh, expires_in: LIFETIME,
      token_type: "Bearer", scope: result.create ? READ + " " + CREATE : READ });
  }) });

  http.route({ method: "GET", path: "/mcp", handler: httpAction(async () =>
    config() ? new Response(null, { status: 405, headers: { Allow: "POST" } }) : disabled()) });
  http.route({ method: "POST", path: "/mcp", handler: httpAction(async (ctx, req) => {
    const cfg = config();
    if (!cfg) return disabled();
    const origin = req.headers.get("origin");
    if (origin && origin !== "https://chatgpt.com" && origin !== cfg.origin) return json({ error: "forbidden" }, 403);
    const token = /^Bearer ([\w-]{43})$/i.exec(req.headers.get("authorization") ?? "")?.[1];
    const accessHash = token ? await hash(token) : "";
    const permissions = accessHash && await ctx.runQuery(internal.chatgpt.permission, { accessHash, now: Date.now() });
    if (!permissions) return new Response(null, { status: 401, headers: {
      "Cache-Control": "no-store",
      "WWW-Authenticate": `Bearer resource_metadata="${cfg.issuer}/.well-known/oauth-protected-resource/mcp", scope="${READ} ${CREATE}"`,
    } });
    if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return json({ error: "invalid_content_type" }, 415);
    const body = await req.text();
    if (new TextEncoder().encode(body).length > 512000) return json({ error: "too_large" }, 413);
    const result = await ctx.runAction(internal.chatgptMcp.serve, {
      accessHash, body, create: permissions.create, origin: cfg.origin, resource: cfg.resource,
      version: req.headers.get("mcp-protocol-version") ?? undefined,
    });
    return new Response(result.body || null, { status: result.status, headers });
  }) });
}
