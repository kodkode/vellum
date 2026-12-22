import { expect, test } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { handleChatGPTRequest } from "../mcp/lib/chatgpt.mjs";
import { addUser, freshBackend, type TestAccessor } from "./helpers";
import { anyApi } from "convex/server";
import { api } from "../convex/_generated/api";

const endpoint = new URL("https://vellum.test/api/mcp");

test("HTTP requires authorization on each request and denies missing scopes", async () => {
  const post = (token?: string) => new Request(endpoint, {
    method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  expect((await handleChatGPTRequest(post("abc"))).status).toBe(401);
  const authorize = async (token: string) => token === "no-scope" ? { vellum: {}, scopes: new Set() } : null;
  expect((await handleChatGPTRequest(post(), authorize)).status).toBe(401);
  expect((await handleChatGPTRequest(post("unknown"), authorize)).status).toBe(401);
  expect((await handleChatGPTRequest(post("no-scope"), authorize)).status).toBe(403);
  expect((await handleChatGPTRequest(new Request(endpoint), authorize)).status).toBe(405);
});

test("concurrent HTTP clients only read their own Convex workspace and cannot invoke writes", async () => {
  const backend = freshBackend();
  const clients = new Map<string, TestAccessor>();
  const authorize = async (token: string) => {
    const user = clients.get(token);
    if (!user) return null;
    return {
      scopes: new Set(["notes:read"]),
      vellum: {
        query: (name: string, args = {}) => user.query(anyApi.pages[name.split(":")[1]], args),
        pageUrl: (id: string) => `https://vellum.test/app#/page/${id}`,
      },
    };
  };
  async function connect(name: string) {
    const { as } = await addUser(backend, name + "@vellum.test");
    clients.set(name, as);
    const id = await as.mutation(api.pages.create, { type: "doc", title: name });
    const vault = await as.mutation(api.pages.create, { type: "doc", title: "encrypted", vault: true });
    const client = new Client({ name, version: "1" });
    const transport = new StreamableHTTPClientTransport(endpoint, {
      requestInit: { headers: { Authorization: `Bearer ${name}` } },
      fetch: async (url, init) => handleChatGPTRequest(new Request(url, init), authorize),
    });
    await client.connect(transport);
    return { client, id, vault, as };
  }
  const [alice, bob] = await Promise.all([connect("alice"), connect("bob")]);
  try {
    expect((await alice.client.listTools()).tools.map(t => t.name).sort()).toEqual([
      "vellum_list_conversations", "vellum_list_pages", "vellum_read_page", "vellum_search",
    ]);
    const [a, b] = await Promise.all([alice, bob].map(({ client }) => client.callTool({
      name: "vellum_list_pages", arguments: {},
    })));
    expect(a.structuredContent).toMatchObject({ count: 1, pages: [{ title: "alice" }] });
    expect(b.structuredContent).toMatchObject({ count: 1, pages: [{ title: "bob" }] });
    const self = await alice.client.callTool({ name: "vellum_read_page", arguments: { page_id: alice.id } });
    expect(self.structuredContent).toMatchObject({ title: "alice" });
    const found = await alice.client.callTool({ name: "vellum_search", arguments: { query: "alice" } });
    expect(found.structuredContent).toMatchObject({ count: 1, results: [{ id: alice.id }] });
    for (const page_id of [alice.vault, bob.id]) {
      expect((await alice.client.callTool({ name: "vellum_read_page", arguments: { page_id } })).isError).toBe(true);
    }
    expect((await alice.client.callTool({ name: "vellum_create_page", arguments: { title: "no" } })).isError).toBe(true);
    expect((await alice.client.callTool({ name: "vellum_list_conversations", arguments: {} })).structuredContent).toMatchObject({ count: 0 });
    expect(await alice.as.query(api.pages.list, {})).toHaveLength(2);
    clients.delete("alice");
    await expect(alice.client.listTools()).rejects.toThrow();
  } finally {
    await Promise.all([alice.client.close(), bob.client.close()]);
  }
});
