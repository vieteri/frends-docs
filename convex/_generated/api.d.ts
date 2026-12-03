/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as answerData from "../answerData.js";
import type * as apiLinks from "../apiLinks.js";
import type * as ask from "../ask.js";
import type * as auth from "../auth.js";
import type * as crons from "../crons.js";
import type * as documentSummaries from "../documentSummaries.js";
import type * as documents from "../documents.js";
import type * as evals from "../evals.js";
import type * as evaluate from "../evaluate.js";
import type * as generate from "../generate.js";
import type * as generateCompare from "../generateCompare.js";
import type * as graph from "../graph.js";
import type * as graphMap from "../graphMap.js";
import type * as graphSystems from "../graphSystems.js";
import type * as indexing from "../indexing.js";
import type * as lib_agent from "../lib/agent.js";
import type * as lib_answer from "../lib/answer.js";
import type * as lib_apiTypes from "../lib/apiTypes.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_chunking from "../lib/chunking.js";
import type * as lib_chunks from "../lib/chunks.js";
import type * as lib_claude from "../lib/claude.js";
import type * as lib_documentSummary from "../lib/documentSummary.js";
import type * as lib_draftLinks from "../lib/draftLinks.js";
import type * as lib_draftPlan from "../lib/draftPlan.js";
import type * as lib_endpointMatch from "../lib/endpointMatch.js";
import type * as lib_evalScore from "../lib/evalScore.js";
import type * as lib_exampleRanking from "../lib/exampleRanking.js";
import type * as lib_frendsBundle from "../lib/frendsBundle.js";
import type * as lib_frendsPrompt from "../lib/frendsPrompt.js";
import type * as lib_frendsReferenceFixture from "../lib/frendsReferenceFixture.js";
import type * as lib_frendsShape from "../lib/frendsShape.js";
import type * as lib_frendsTarget from "../lib/frendsTarget.js";
import type * as lib_frendsTypes from "../lib/frendsTypes.js";
import type * as lib_frendsValidate from "../lib/frendsValidate.js";
import type * as lib_graph from "../lib/graph.js";
import type * as lib_graphDirection from "../lib/graphDirection.js";
import type * as lib_graphExtract from "../lib/graphExtract.js";
import type * as lib_graphFacts from "../lib/graphFacts.js";
import type * as lib_graphTypes from "../lib/graphTypes.js";
import type * as lib_keywords from "../lib/keywords.js";
import type * as lib_language from "../lib/language.js";
import type * as lib_processPort from "../lib/processPort.js";
import type * as lib_processSkeleton from "../lib/processSkeleton.js";
import type * as lib_space from "../lib/space.js";
import type * as lib_userError from "../lib/userError.js";
import type * as lib_watchdog from "../lib/watchdog.js";
import type * as processDrafts from "../processDrafts.js";
import type * as processImport from "../processImport.js";
import type * as retrieval from "../retrieval.js";
import type * as spaceMove from "../spaceMove.js";
import type * as spaces from "../spaces.js";
import type * as specs from "../specs.js";
import type * as testing from "../testing.js";
import type * as usage from "../usage.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  answerData: typeof answerData;
  apiLinks: typeof apiLinks;
  ask: typeof ask;
  auth: typeof auth;
  crons: typeof crons;
  documentSummaries: typeof documentSummaries;
  documents: typeof documents;
  evals: typeof evals;
  evaluate: typeof evaluate;
  generate: typeof generate;
  generateCompare: typeof generateCompare;
  graph: typeof graph;
  graphMap: typeof graphMap;
  graphSystems: typeof graphSystems;
  indexing: typeof indexing;
  "lib/agent": typeof lib_agent;
  "lib/answer": typeof lib_answer;
  "lib/apiTypes": typeof lib_apiTypes;
  "lib/auth": typeof lib_auth;
  "lib/chunking": typeof lib_chunking;
  "lib/chunks": typeof lib_chunks;
  "lib/claude": typeof lib_claude;
  "lib/documentSummary": typeof lib_documentSummary;
  "lib/draftLinks": typeof lib_draftLinks;
  "lib/draftPlan": typeof lib_draftPlan;
  "lib/endpointMatch": typeof lib_endpointMatch;
  "lib/evalScore": typeof lib_evalScore;
  "lib/exampleRanking": typeof lib_exampleRanking;
  "lib/frendsBundle": typeof lib_frendsBundle;
  "lib/frendsPrompt": typeof lib_frendsPrompt;
  "lib/frendsReferenceFixture": typeof lib_frendsReferenceFixture;
  "lib/frendsShape": typeof lib_frendsShape;
  "lib/frendsTarget": typeof lib_frendsTarget;
  "lib/frendsTypes": typeof lib_frendsTypes;
  "lib/frendsValidate": typeof lib_frendsValidate;
  "lib/graph": typeof lib_graph;
  "lib/graphDirection": typeof lib_graphDirection;
  "lib/graphExtract": typeof lib_graphExtract;
  "lib/graphFacts": typeof lib_graphFacts;
  "lib/graphTypes": typeof lib_graphTypes;
  "lib/keywords": typeof lib_keywords;
  "lib/language": typeof lib_language;
  "lib/processPort": typeof lib_processPort;
  "lib/processSkeleton": typeof lib_processSkeleton;
  "lib/space": typeof lib_space;
  "lib/userError": typeof lib_userError;
  "lib/watchdog": typeof lib_watchdog;
  processDrafts: typeof processDrafts;
  processImport: typeof processImport;
  retrieval: typeof retrieval;
  spaceMove: typeof spaceMove;
  spaces: typeof spaces;
  specs: typeof specs;
  testing: typeof testing;
  usage: typeof usage;
  users: typeof users;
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

export declare const components: {
  auth: import("@convex-dev/auth/_generated/component.js").ComponentApi<"auth">;
  authPassword: import("@convex-dev/auth/components/password/_generated/component.js").ComponentApi<"authPassword">;
  authUsername: import("@convex-dev/auth/components/username/_generated/component.js").ComponentApi<"authUsername">;
};
