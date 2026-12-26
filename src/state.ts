// Process-shared mutable state for the integration.
//
// Astro can evaluate astro.config.mjs in multiple realms (config-loading,
// SSR runtime, etc.) which each have their own ES module instances. To keep
// the integration's state consistent across these realms we anchor it on
// `globalThis` under a `Symbol.for(...)` key; the same symbol resolves in
// every realm of a given process, giving us a process-wide singleton without
// disk I/O or virtual modules.

import {
  createManifest,
  type Manifest,
  type MdRouteEntry,
} from "./manifest.js";
import type { SlopOptions } from "./integration.js";

/** Shape of the integration's resolved options + runtime manifest. */
export interface SlopState {
  options: ResolvedSlopOptions;
  manifest: Manifest | undefined;
  /** Astro's `base`, normalized: no trailing slash, `""` for the root. */
  base: string;
}

/** JSON-safe form of the state, bundled into server builds. */
export interface SerializedSlopState {
  options: ResolvedSlopOptions;
  mdRoutes: MdRouteEntry[];
  base: string;
}

/** Options after defaults have been applied. */
export type ResolvedSlopOptions = Required<
  Pick<
    SlopOptions,
    | "injectAlternateLink"
    | "injectLlmsTxtLink"
    | "llmsFullTxt"
    | "contentNegotiation"
  >
> &
  SlopOptions;

const STATE_KEY = Symbol.for("astro-slop:state");

type GlobalWithSlop = typeof globalThis & {
  [STATE_KEY]?: SlopState;
};

/**
 * Lazily-initialize the shared state. Subsequent calls return the existing
 * record so all hooks and runtime code mutate and read the same object,
 * even across module realms.
 */
export function getOrCreateSharedState(
  options: ResolvedSlopOptions,
): SlopState {
  const g = globalThis as GlobalWithSlop;
  if (!g[STATE_KEY]) {
    g[STATE_KEY] = { options, manifest: undefined, base: "" };
  }
  return g[STATE_KEY]!;
}

export function serializeSlopState(state: SlopState): SerializedSlopState {
  return {
    options: state.options,
    mdRoutes: state.manifest?.mdRoutes ?? [],
    base: state.base,
  };
}

/**
 * Restore the state in a process where `slop()` never ran, i.e. a deployed
 * server. No-op when live state exists (dev, build), which is fresher.
 */
export function hydrateSlopState(serialized: SerializedSlopState): void {
  const g = globalThis as GlobalWithSlop;
  g[STATE_KEY] ??= {
    options: serialized.options,
    manifest: createManifest(serialized.mdRoutes),
    base: serialized.base,
  };
}

/**
 * Read the shared state. Throws if the integration hasn't been registered yet
 * — that's a signal that consumer code is being called from a context where
 * `slop()` never ran (typically a misconfigured astro.config.mjs).
 */
export function getSlopState(): SlopState {
  const state = (globalThis as GlobalWithSlop)[STATE_KEY];
  if (!state) {
    throw new Error(
      "astro-slop: state accessed before integration registered. " +
        "Make sure slop() is in your integrations array in astro.config.mjs.",
    );
  }
  return state;
}
