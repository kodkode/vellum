/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as account from "../account.js";
import type * as admin from "../admin.js";
import type * as ai from "../ai.js";
import type * as aiStreams from "../aiStreams.js";
import type * as aiThreads from "../aiThreads.js";
import type * as auth from "../auth.js";
import type * as chatgpt from "../chatgpt.js";
import type * as chatgptHttp from "../chatgptHttp.js";
import type * as chatgptMcp from "../chatgptMcp.js";
import type * as comments from "../comments.js";
import type * as crons from "../crons.js";
import type * as files from "../files.js";
import type * as http from "../http.js";
import type * as lib_agentPlan from "../lib/agentPlan.js";
import type * as lib_aiThreadShape from "../lib/aiThreadShape.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_fileRefs from "../lib/fileRefs.js";
import type * as lib_invites from "../lib/invites.js";
import type * as lib_linkMeta from "../lib/linkMeta.js";
import type * as lib_openrouter from "../lib/openrouter.js";
import type * as lib_pageLinks from "../lib/pageLinks.js";
import type * as lib_passwordCredential from "../lib/passwordCredential.js";
import type * as lib_passwordFormat from "../lib/passwordFormat.js";
import type * as lib_passwordPolicy from "../lib/passwordPolicy.js";
import type * as lib_publicHtml from "../lib/publicHtml.js";
import type * as lib_quotas from "../lib/quotas.js";
import type * as lib_safefetch from "../lib/safefetch.js";
import type * as lib_sharing from "../lib/sharing.js";
import type * as lib_snippet from "../lib/snippet.js";
import type * as lib_versions from "../lib/versions.js";
import type * as lib_websearch from "../lib/websearch.js";
import type * as linkPreview from "../linkPreview.js";
import type * as migrate from "../migrate.js";
import type * as pages from "../pages.js";
import type * as passwordData from "../passwordData.js";
import type * as passwordNode from "../passwordNode.js";
import type * as shares from "../shares.js";
import type * as versions from "../versions.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  account: typeof account;
  admin: typeof admin;
  ai: typeof ai;
  aiStreams: typeof aiStreams;
  aiThreads: typeof aiThreads;
  auth: typeof auth;
  chatgpt: typeof chatgpt;
  chatgptHttp: typeof chatgptHttp;
  chatgptMcp: typeof chatgptMcp;
  comments: typeof comments;
  crons: typeof crons;
  files: typeof files;
  http: typeof http;
  "lib/agentPlan": typeof lib_agentPlan;
  "lib/aiThreadShape": typeof lib_aiThreadShape;
  "lib/auth": typeof lib_auth;
  "lib/fileRefs": typeof lib_fileRefs;
  "lib/invites": typeof lib_invites;
  "lib/linkMeta": typeof lib_linkMeta;
  "lib/openrouter": typeof lib_openrouter;
  "lib/pageLinks": typeof lib_pageLinks;
  "lib/passwordCredential": typeof lib_passwordCredential;
  "lib/passwordFormat": typeof lib_passwordFormat;
  "lib/passwordPolicy": typeof lib_passwordPolicy;
  "lib/publicHtml": typeof lib_publicHtml;
  "lib/quotas": typeof lib_quotas;
  "lib/safefetch": typeof lib_safefetch;
  "lib/sharing": typeof lib_sharing;
  "lib/snippet": typeof lib_snippet;
  "lib/versions": typeof lib_versions;
  "lib/websearch": typeof lib_websearch;
  linkPreview: typeof linkPreview;
  migrate: typeof migrate;
  pages: typeof pages;
  passwordData: typeof passwordData;
  passwordNode: typeof passwordNode;
  shares: typeof shares;
  versions: typeof versions;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
