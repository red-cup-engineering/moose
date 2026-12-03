import assert from "node:assert/strict";
import test from "node:test";
import { createLivingWebMarkdownProjection } from "@red-cup-engineering/living-web-server/markdown";
import { createMooseApplication } from "../src/source-application.mjs";
import { createMooseSite } from "../src/fetch.mjs";

const origin = "https://world.example";

function request(path, accept, method = "GET") {
  return new Request(origin + path, { method, headers: { accept } });
}

test("MOOSE negotiates Markdown against current authorized source and keeps alternate representations", async () => {
  let allowed = false;
  let reads = 0;
  const read = () => ({
    title: "World notes",
    tiles: [{ id: "observation", title: "Observation", content: `Reading ${++reads}`,
      links: [{ label: "Original source", href: "./observations" }] }],
  });
  const options = {
    origin, authorizePublicRead: ({ resource }) => allowed && ["notes", "html-only", "feed"].includes(resource),
    pages: [
      { match: "/world/notes", name: "notes", read },
      { match: "/html-only", name: "html-only", read, markdown: false },
      { match: "/feed", name: "feed", produces: ["application/atom+xml"],
        read: () => new Response("<feed/>", { headers: { "content-type": "application/atom+xml" } }) },
    ],
  };
  const app = createMooseApplication({ ...options, markdown: createLivingWebMarkdownProjection() });
  const denied = await app.fetch(request("/world/notes", "text/markdown"));
  assert.equal(denied.status, 404);
  assert.equal(await denied.text(), "");
  assert.equal(reads, 0);

  allowed = true;
  const preferred = "text/html;q=0.2, text/markdown;q=0.9";
  for (const reading of [1, 2]) {
    const response = await app.fetch(request("/world/notes", preferred));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "text/markdown; charset=utf-8");
    assert.match(response.headers.get("vary"), /\baccept\b/iu);
    const body = await response.text();
    assert.match(body, new RegExp(`Reading ${reading}`, "u"));
    assert.match(body, /\[Original source\]\(https:\/\/world\.example\/world\/observations\)/u);
  }
  const head = await app.fetch(request("/world/notes", "text/markdown", "HEAD"));
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-type"), "text/markdown; charset=utf-8");
  assert.equal(await head.text(), "");
  const html = await app.fetch(request("/world/notes", "text/html"));
  assert.match(html.headers.get("content-type"), /^text\/html\b/u);
  assert.match(await html.text(), /<h1>World notes<\/h1>/u);
  const json = await app.fetch(request("/world/notes", "application/json"));
  assert.equal((await json.json()).title, "World notes");
  assert.equal((await app.fetch(request("/html-only", "text/markdown"))).status, 406);
  assert.equal((await app.fetch(request("/feed", "text/markdown"))).status, 406);
  assert.equal(await (await app.fetch(request("/feed", "application/atom+xml"))).text(), "<feed/>");
  assert.equal((await createMooseApplication(options).fetch(request("/world/notes", "text/markdown"))).status, 406);
});

test("MOOSE offers the same authorized Markdown through its nested site and native route", async () => {
  let allowed = false;
  const site = createMooseSite({
    origin, basePath: "/social",
    provider: { origin, actorTypes: ["Group"], identifiers: [],
      fetch: () => assert.fail("an empty actor inventory cannot read an outbox") },
    authorizePublicRead: ({ resource }) => resource === "home" && allowed,
    markdown: createLivingWebMarkdownProjection(),
  });
  const resource = site.resources.find(({ match }) => match === "/social");
  assert.ok(resource);
  const read = () => resource.handler({ request: request("/social", "text/markdown") });
  assert.equal((await read()).status, 404);
  allowed = true;
  const response = await read();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/markdown; charset=utf-8");
  assert.match(await response.text(), /Federated social world/u);
});
