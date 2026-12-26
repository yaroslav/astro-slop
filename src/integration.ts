// astro-slop integration entry. Wires up the cross-cutting pieces:
// - Middleware that adds <link> tags and `Link` headers to responses (dev/SSR)
// - Virtual module that carries options + route manifest into server builds
// - astro:routes:resolved hook that builds the route manifest
// - astro:config:setup hook that injects /llms.txt and /llms-full.txt routes
//   (only if the user hasn't shipped their own override)
// - astro:build:done hook that injects <link> tags into static HTML output
//   AND finalizes /llms.txt and /llms-full.txt by walking dist/*.md.

import type { AstroIntegration } from "astro";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildLlmsArtifacts } from "./build-llms-txt.js";
import { injectLinks } from "./inject-links.js";
import { buildManifest } from "./manifest.js";
import { normalizeBase } from "./paths.js";
import {
  getOrCreateSharedState,
  serializeSlopState,
  type ResolvedSlopOptions,
  type SlopState,
} from "./state.js";

export interface SlopOptions {
  /** Site name for the llms.txt H1. Defaults to `"Site"` when unset. */
  siteName?: string;
  /** Site description for the llms.txt blockquote. Omitted from output if unset. */
  siteDescription?: string;
  /**
   * Advertise each page's `.md` sibling with `rel="alternate" type="text/markdown"`:
   * a `<link>` in the HTML head, plus an HTTP `Link` header in dev / SSR.
   * Default `true`.
   */
  injectAlternateLink?: boolean;
  /**
   * Advertise `/llms.txt` with `rel="describedby"`: a `<link>` in the head of
   * every HTML page, plus an HTTP `Link` header on HTML and markdown responses
   * in dev / SSR. Default `true`.
   */
  injectLlmsTxtLink?: boolean;
  /** Generate `/llms-full.txt` alongside `/llms.txt`. Default `true`. */
  llmsFullTxt?: boolean;
  /**
   * HTTP content negotiation: if a request's `Accept` header prefers
   * `text/markdown` over `text/html`, redirect to the `.md` sibling.
   * Only fires at request time (dev / SSR): static prerender bakes one
   * file per URL, so dynamic negotiation isn't possible there. Default `true`.
   */
  contentNegotiation?: boolean;
}

const DEFAULTS: Required<
  Pick<
    SlopOptions,
    | "injectAlternateLink"
    | "injectLlmsTxtLink"
    | "llmsFullTxt"
    | "contentNegotiation"
  >
> = {
  injectAlternateLink: true,
  injectLlmsTxtLink: true,
  llmsFullTxt: true,
  contentNegotiation: true,
};

const STATE_MODULE_ID = "virtual:astro-slop/state";

const ROUTE_FILE_EXTENSIONS = [".ts", ".js", ".mts", ".mjs", ".astro"] as const;

/** True if the user has a route file at `src/pages/<basename>` with any common extension. */
function userRouteExists(srcDir: URL, basename: string): boolean {
  const pagesPath = fileURLToPath(new URL("pages/", srcDir));
  return ROUTE_FILE_EXTENSIONS.some((ext) =>
    existsSync(pagesPath + basename + ext),
  );
}

export default function slop(options: SlopOptions = {}): AstroIntegration {
  const resolved: ResolvedSlopOptions = { ...DEFAULTS, ...options };

  // slop() may be invoked in multiple realms (config-loading vs SSR runtime).
  // getOrCreateSharedState reuses the existing process-wide state so all hook
  // closures and route handlers reference the same mutable record.
  const state: SlopState = getOrCreateSharedState(resolved);

  return {
    name: "astro-slop",
    hooks: {
      "astro:config:setup": ({
        injectRoute,
        addMiddleware,
        updateConfig,
        config: astroConfig,
      }) => {
        // The resolved routes and final base aren't known yet; `load` runs
        // later, once the hooks below have filled the state in.
        updateConfig({
          vite: {
            plugins: [
              {
                name: "astro-slop:state",
                resolveId: (id: string) =>
                  id === STATE_MODULE_ID ? `\0${id}` : undefined,
                load: (id: string) =>
                  id === `\0${STATE_MODULE_ID}`
                    ? `export default ${JSON.stringify(serializeSlopState(state))};`
                    : undefined,
              },
            ],
          },
        });

        addMiddleware({
          entrypoint: new URL("./middleware.js", import.meta.url),
          order: "post",
        });

        // Skip injection when the user has shipped their own override at
        // src/pages/<route>. Their file then takes precedence; ours is dormant.
        if (!userRouteExists(astroConfig.srcDir, "llms.txt")) {
          injectRoute({
            pattern: "/llms.txt",
            entrypoint: new URL("./llms-txt.js", import.meta.url),
          });
        }

        if (
          resolved.llmsFullTxt &&
          !userRouteExists(astroConfig.srcDir, "llms-full.txt")
        ) {
          injectRoute({
            pattern: "/llms-full.txt",
            entrypoint: new URL("./llms-full-txt.js", import.meta.url),
          });
        }
      },
      "astro:config:done": ({ config }) => {
        state.base = normalizeBase(config.base);
      },
      "astro:routes:resolved": ({ routes }) => {
        state.manifest = buildManifest(routes);
      },
      "astro:build:done": async ({ dir, logger }) => {
        if (!state.manifest) return;
        await injectLinks(dir, state, logger);
        await buildLlmsArtifacts(
          dir,
          state.manifest,
          state.base,
          resolved,
          resolved.llmsFullTxt,
          logger,
        );
      },
    },
  };
}
