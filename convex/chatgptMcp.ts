"use node";

import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { handleAuthenticatedRequest } from "../mcp/lib/chatgpt.mjs";

// Only the hash crosses the action boundary. Each database operation checks
// the grant again, including revocations that occurred during this request.
export const serve = internalAction({
  args: { accessHash: v.string(), body: v.string(), create: v.boolean(),
    version: v.optional(v.string()), origin: v.string(), resource: v.string() },
  handler: async (ctx, args): Promise<{ status: number; body: string }> => {
    const headers = new Headers({ "Content-Type": "application/json", Accept: "application/json, text/event-stream" });
    if (args.version) headers.set("MCP-Protocol-Version", args.version);
    const request = new Request(args.resource, { method: "POST", headers, body: args.body });
    const vellum = {
      pageUrl: (id: string) => args.origin + "/app#/page/" + encodeURIComponent(id),
      query: (name: string, params: { id?: Id<"pages">; term?: string } = {}) =>
        ctx.runQuery(internal.chatgpt.read, { name, id: params.id, term: params.term, accessHash: args.accessHash, now: Date.now() }),
      mutation: (name: string, params: { title: string; parentId?: Id<"pages">; icon?: string;
        initialPlaintext: { blocks: unknown[]; text: string } }) => {
        if (name !== "pages:create" || !args.create) throw new Error("Permission denied");
        const { title, parentId, icon, initialPlaintext } = params;
        return ctx.runMutation(internal.chatgpt.createNote, { accessHash: args.accessHash, title, parentId, icon, initialPlaintext });
      },
    };
    const response = await handleAuthenticatedRequest(request, { vellum, create: args.create });
    return { status: response.status, body: await response.text() };
  },
});
