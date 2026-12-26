import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  appendLinkHeaders,
  buildResourceLinks,
  createHeadLinkInjector,
  injectHeadLinks,
} from "../src/alt-link.ts";

const injectAlternateLink = (html: string, mdUrl: string) =>
  injectHeadLinks(html, buildResourceLinks({ mdUrl }));

const BOTH = buildResourceLinks({
  mdUrl: "/docs/a.md",
  llmsTxtUrl: "/docs/llms.txt",
});

const ALT_LINK_RE = /<link rel="alternate" type="text\/markdown"/;

describe("injectHeadLinks, alternate", () => {
  test("inserts link tag immediately before </head>", () => {
    const html = `<html><head><title>X</title></head><body></body></html>`;
    const result = injectAlternateLink(html, "/foo.md");
    assert.ok(result, "expected a modified string");
    assert.match(
      result,
      /<link rel="alternate" type="text\/markdown" href="\/foo.md">/,
    );
    const linkPos = result.search(ALT_LINK_RE);
    const closePos = result.indexOf("</head>");
    assert.ok(linkPos < closePos, "link must precede </head>");
  });

  test("returns null when no </head> is present", () => {
    const html = `<html><body></body></html>`;
    assert.equal(injectAlternateLink(html, "/foo.md"), null);
  });

  test("returns null when an alternate-markdown link is already present", () => {
    const html = `<html><head><link rel="alternate" type="text/markdown" href="/already.md"></head></html>`;
    assert.equal(injectAlternateLink(html, "/foo.md"), null);
  });

  test("matches </head> case-insensitively", () => {
    const html = `<html><HEAD></HEAD><body></body></html>`;
    const result = injectAlternateLink(html, "/foo.md");
    assert.ok(result);
    assert.match(result, ALT_LINK_RE);
  });

  test("only inserts once even when </head> appears multiple times", () => {
    const html = `<html><head></head><script>const s = "</head>";</script></html>`;
    const result = injectAlternateLink(html, "/foo.md");
    assert.ok(result);
    const matches = result.match(/<link rel="alternate"/g) ?? [];
    assert.equal(matches.length, 1);
  });

  test("preserves other content untouched", () => {
    const html = `<html><head><title>Hi</title><meta charset="utf-8"></head><body><h1>Hi</h1></body></html>`;
    const result = injectAlternateLink(html, "/x.md");
    assert.ok(result);
    assert.match(result, /<title>Hi<\/title>/);
    assert.match(result, /<meta charset="utf-8">/);
    assert.match(result, /<h1>Hi<\/h1>/);
  });

  test("uses the passed mdUrl as href verbatim", () => {
    const html = `<html><head></head></html>`;
    const result = injectAlternateLink(html, "/posts/hello-world.md");
    assert.ok(result);
    assert.match(result, /href="\/posts\/hello-world\.md"/);
  });
});

describe("injectHeadLinks, describedby", () => {
  const page = (head: string) => `<html><head>${head}</head></html>`;

  test("injects both relations", () => {
    const result = injectHeadLinks(page(""), BOTH)!;
    assert.match(result, /rel="alternate" type="text\/markdown" href="\/docs\/a\.md"/);
    assert.match(result, /<link rel="describedby" href="\/docs\/llms\.txt">/);
  });

  test("an existing alternate link doesn't suppress describedby", () => {
    const own = `<link rel="alternate" type="text/markdown" href="/own.md">`;
    const result = injectHeadLinks(page(own), BOTH)!;
    assert.equal(result.match(/rel="alternate"/g)!.length, 1);
    assert.equal(result.match(/rel="describedby"/g)!.length, 1);
  });

  test("respects an existing llms.txt link, any attribute order or quoting", () => {
    const links = buildResourceLinks({ llmsTxtUrl: "/llms.txt" });
    const own = `<link href='/docs/llms.txt' rel=describedby>`;
    assert.equal(injectHeadLinks(page(own), links), null);
  });

  test("an unrelated describedby link doesn't suppress ours", () => {
    const links = buildResourceLinks({ llmsTxtUrl: "/llms.txt" });
    const own = `<link rel="describedby" href="/meta.rdf">`;
    assert.match(injectHeadLinks(page(own), links)!, /href="\/llms\.txt"/);
  });

  test("inserts hrefs literally, without replacement patterns", () => {
    const result = injectAlternateLink(page(""), "/a$&b.md")!;
    assert.match(result, /href="\/a\$&b\.md"/);
  });
});

describe("createHeadLinkInjector", () => {
  async function run(chunks: string[]): Promise<string[]> {
    const source = new ReadableStream<string>({
      start(controller) {
        chunks.forEach((c) => controller.enqueue(c));
        controller.close();
      },
    });
    const out: string[] = [];
    const reader = source.pipeThrough(createHeadLinkInjector(BOTH)).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return out;
      out.push(value);
    }
  }

  test("handles </head> split across chunks and streams the rest", async () => {
    const out = await run(["<head></he", "ad><body>", "one", "two"]);
    assert.equal(out.length, 3);
    assert.match(out[0]!, /rel="describedby".*\n\s*<\/head><body>$/);
    assert.deepEqual(out.slice(1), ["one", "two"]);
  });

  test("passes documents without a head through unchanged", async () => {
    assert.equal((await run(["<p>", "hi</p>"])).join(""), "<p>hi</p>");
  });
});

describe("appendLinkHeaders", () => {
  test("matches the llmstxt.org example", () => {
    const headers = new Headers();
    appendLinkHeaders(headers, BOTH);
    assert.equal(
      headers.get("Link"),
      '</docs/a.md>; rel="alternate"; type="text/markdown", </docs/llms.txt>; rel="describedby"',
    );
  });

  test("keeps existing entries and skips duplicates", () => {
    const headers = new Headers({
      Link: '</x.css>; rel=preload; as=style, </own/llms.txt>; rel="describedby"',
    });
    appendLinkHeaders(headers, BOTH);
    assert.equal(
      headers.get("Link"),
      '</x.css>; rel=preload; as=style, </own/llms.txt>; rel="describedby", </docs/a.md>; rel="alternate"; type="text/markdown"',
    );
  });
});
