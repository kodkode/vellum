/**
 * Stateless HTTP adapter. This module deliberately defines no public route.
 * The caller must verify the bearer token, its audience and scopes, and
 * supply a fresh, user-scoped backend client on every request. Never use
 * VellumClient's desktop credential file here.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { ChatGPTLog } from "./claudeDb.mjs";
import { registerVellumTools } from "./tools.mjs";

const READ_TOOLS = ["vellum_search", "vellum_list_pages", "vellum_read_page", "vellum_list_conversations"];

export async function handleAuthenticatedRequest(request, { vellum, create }) {
  const headers = { "Cache-Control": "no-store" };
  // Stateless mode has no persistent GET stream or DELETE session.
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { ...headers, Allow: "POST" } });
  }
  const allowedTools = new Set(READ_TOOLS);
  if (create) allowedTools.add("vellum_create_page");
  const server = new McpServer({ name: "vellum", version: "1.0.0" });
  registerVellumTools(server, {
    vellum,
    log: new ChatGPTLog(vellum),
    allowedTools,
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } finally {
    await server.close();
  }
}
