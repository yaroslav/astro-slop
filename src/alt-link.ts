// Shared logic for advertising markdown resources, per https://llmstxt.org:
//   rel="alternate" type="text/markdown"  → the page's .md sibling
//   rel="describedby"                     → the llms.txt that covers the page
//
// Each link can be expressed as an HTML <link> element or an entry in the HTTP
// `Link` header. The runtime middleware uses both forms; the build-time HTML
// rewriter can only use the element, since static files carry no headers.
//
// Kept import-free so it can be unit-tested directly.

export interface ResourceLink {
  rel: "alternate" | "describedby";
  href: string;
  type?: string;
}

/** Matches the closing </head> tag (case-insensitive) for insertion point. */
const HEAD_CLOSING_TAG = /<\/head>/i;

const LINK_TAG = /<link\b[^>]*>/gi;

export function buildResourceLinks(urls: {
  mdUrl?: string;
  llmsTxtUrl?: string;
}): ResourceLink[] {
  const links: ResourceLink[] = [];
  if (urls.mdUrl) {
    links.push({ rel: "alternate", type: "text/markdown", href: urls.mdUrl });
  }
  if (urls.llmsTxtUrl) {
    links.push({ rel: "describedby", href: urls.llmsTxtUrl });
  }
  return links;
}

/**
 * True if `source` (a <link> tag or a single `Link` header entry) already
 * expresses the same relation. `describedby` is a generic relation, so it only
 * counts when it points at an llms.txt; that may be a more specific one than
 * ours (`/docs/llms.txt`), in which case the author's choice wins.
 */
function expresses(source: string, link: ResourceLink): boolean {
  const rel = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>;,]+))/i.exec(source);
  const rels = (rel?.[1] ?? rel?.[2] ?? rel?.[3] ?? "").toLowerCase();
  if (!rels.split(/\s+/).includes(link.rel)) return false;
  return link.rel === "alternate"
    ? /\btype\s*=\s*["']?text\/markdown\b/i.test(source)
    : /\/?llms\.txt\b/i.test(source);
}

/**
 * Insert `<link>` tags immediately before `</head>`, skipping relations the
 * head already has. Returns the modified HTML, or `null` if no change was made
 * (everything already present, or no `<head>` to inject into).
 */
export function injectHeadLinks(
  html: string,
  links: ResourceLink[],
): string | null {
  const headEnd = html.search(HEAD_CLOSING_TAG);
  if (headEnd === -1) return null;

  const head = html.slice(0, headEnd);
  const existing = head.match(LINK_TAG) ?? [];
  const missing = links.filter(
    (link) => !existing.some((tag) => expresses(tag, link)),
  );
  if (missing.length === 0) return null;

  const tags = missing.map(({ rel, type, href }) => {
    const typeAttr = type ? ` type="${type}"` : "";
    return `  <link rel="${rel}"${typeAttr} href="${href}">\n`;
  });
  return `${head}${tags.join("")}  ${html.slice(headEnd)}`;
}

/**
 * Streaming version of `injectHeadLinks`: holds back output only until
 * `</head>` has arrived, then passes the rest through, so pages that stream
 * their body keep streaming.
 */
export function createHeadLinkInjector(
  links: ResourceLink[],
): TransformStream<string, string> {
  let pending = "";
  let headDone = false;
  return new TransformStream<string, string>({
    transform(chunk, controller) {
      if (headDone) {
        controller.enqueue(chunk);
        return;
      }
      pending += chunk;
      if (!HEAD_CLOSING_TAG.test(pending)) return;
      headDone = true;
      controller.enqueue(injectHeadLinks(pending, links) ?? pending);
      pending = "";
    },
    flush(controller) {
      if (pending) controller.enqueue(pending);
    },
  });
}

/**
 * Append links to the HTTP `Link` header, keeping existing entries and
 * skipping relations they already express.
 */
export function appendLinkHeaders(
  headers: Headers,
  links: ResourceLink[],
): void {
  const existing = (headers.get("Link") ?? "").split(/,\s*(?=<)/);
  for (const link of links) {
    if (existing.some((entry) => expresses(entry, link))) continue;
    const typeParam = link.type ? `; type="${link.type}"` : "";
    headers.append("Link", `<${link.href}>; rel="${link.rel}"${typeParam}`);
  }
}
