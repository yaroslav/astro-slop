// Astro middleware that handles two cross-cutting concerns at request time:
//
// 1. Content negotiation: if the client's Accept header prefers
//    text/markdown over text/html (and the URL has a .md sibling), redirect
//    to the .md variant.
// 2. Resource links: advertise the page's .md sibling (rel="alternate") and
//    the site's llms.txt (rel="describedby") through the HTTP `Link` header
//    and, for HTML, <link> tags in <head>. Markdown responses only get the
//    header, and only the llms.txt link.
//
// Both fire only at request time, dev mode and SSR.

import type { MiddlewareHandler } from "astro";
import serializedState from "virtual:astro-slop/state";
import {
  appendLinkHeaders,
  buildResourceLinks,
  createHeadLinkInjector,
} from "./alt-link.js";
import { findMdSiblingFor } from "./manifest.js";
import { stripBase, withBase } from "./paths.js";
import { prefersMarkdown } from "./prefers-markdown.js";
import { getSlopState, hydrateSlopState } from "./state.js";

// A deployed server never loads astro.config, so slop() hasn't run there.
hydrateSlopState(serializedState);

const HTML_MIME = "text/html";
const MARKDOWN_MIME = "text/markdown";

export const onRequest: MiddlewareHandler = async (context, next) => {
  // Skip middleware entirely for prerendered routes. Two reasons:
  // 1. `request.headers` access during prerender triggers an Astro warning
  //    (and the headers are empty anyway, since there's no real request).
  // 2. Static output is handled by the build:done HTML rewriter for
  //    <link> tags, and headers and content negotiation can't apply to
  //    baked files.
  if ("isPrerendered" in context && context.isPrerendered) {
    return next();
  }

  const { manifest, options, base } = getSlopState();
  const routePath = stripBase(context.url.pathname, base);
  if (!manifest || routePath === undefined) return next();

  const mdSibling = findMdSiblingFor(routePath, manifest);
  const mdUrl = mdSibling && withBase(mdSibling, base);

  // Content negotiation: 302 to the .md sibling when client prefers markdown.
  // Sets `Vary: Accept` so downstream caches don't serve the redirect to
  // clients with a different Accept header.
  if (
    options.contentNegotiation &&
    mdUrl &&
    prefersMarkdown(context.request.headers.get("Accept"))
  ) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: new URL(mdUrl, context.url).toString(),
        Vary: "Accept",
      },
    });
  }

  const response = await next();

  const contentType = response.headers.get("Content-Type") ?? "";
  const isHtml = contentType.includes(HTML_MIME);
  if (!isHtml && !contentType.includes(MARKDOWN_MIME)) return response;

  const links = buildResourceLinks({
    mdUrl: isHtml && options.injectAlternateLink ? mdUrl : undefined,
    llmsTxtUrl: options.injectLlmsTxtLink
      ? withBase("/llms.txt", base)
      : undefined,
  });
  if (links.length === 0) return response;

  const headers = new Headers(response.headers);
  appendLinkHeaders(headers, links);

  let body = response.body;
  // An encoded (compressed) body can't be rewritten; the header still applies.
  if (isHtml && body && !headers.has("Content-Encoding")) {
    headers.delete("Content-Length");
    body = body
      .pipeThrough(new TextDecoderStream())
      .pipeThrough(createHeadLinkInjector(links))
      .pipeThrough(new TextEncoderStream());
  }

  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};
