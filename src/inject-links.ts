// Build-time HTML rewriting that injects
//   <link rel="describedby">                    into every emitted HTML file
//   <link rel="alternate" type="text/markdown"> where the URL has a registered
//                                               .md sibling
//
// Runs in `astro:build:done`, walking `dist/` to find every `.html` file. We
// derive the URL pathname back from the file path using Astro's standard
// output conventions (`index.html` → `/`, `foo/index.html` → `/foo`,
// `foo.html` → `/foo`), then look up the manifest for a matching .md sibling.
//
// Build-time rewriting complements the middleware path: middleware handles
// dev-mode and SSR responses; this handles static prerender output where
// middleware may not consistently fire across Astro versions.

import type { AstroIntegrationLogger } from "astro";
import { readFile, writeFile } from "node:fs/promises";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { buildResourceLinks, injectHeadLinks } from "./alt-link.js";
import { findMdSiblingFor } from "./manifest.js";
import { htmlFileToUrlPath, withBase } from "./paths.js";
import type { SlopState } from "./state.js";
import { walkHtmlFiles } from "./walk.js";

/**
 * Walks `distUrl`, injecting the enabled `<link>` tags into every `.html`
 * file. Returns the count of files modified.
 */
export async function injectLinks(
  distUrl: URL,
  { manifest, options, base }: SlopState,
  logger: AstroIntegrationLogger,
): Promise<number> {
  const distDir = fileURLToPath(distUrl);
  const startedAt = Date.now();
  let modifiedCount = 0;

  for await (const htmlFile of walkHtmlFiles(distDir)) {
    const urlPath = htmlFileToUrlPath(relative(distDir, htmlFile));
    const mdSibling =
      options.injectAlternateLink && manifest
        ? findMdSiblingFor(urlPath, manifest)
        : undefined;
    const links = buildResourceLinks({
      mdUrl: mdSibling && withBase(mdSibling, base),
      llmsTxtUrl: options.injectLlmsTxtLink
        ? withBase("/llms.txt", base)
        : undefined,
    });
    if (links.length === 0) continue;

    const html = await readFile(htmlFile, "utf-8");
    const modified = injectHeadLinks(html, links);
    if (modified === null) continue;

    await writeFile(htmlFile, modified);
    modifiedCount++;
  }

  const elapsedMs = Date.now() - startedAt;
  if (modifiedCount > 0) {
    logger.info(
      `injected markdown links into ${modifiedCount} file${modifiedCount === 1 ? "" : "s"} in ${elapsedMs}ms`,
    );
  }

  return modifiedCount;
}
