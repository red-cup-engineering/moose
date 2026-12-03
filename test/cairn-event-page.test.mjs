import assert from "node:assert/strict";
import test from "node:test";
import { KnowledgeBase } from "@red-cup-engineering/signcraft/knowledge-base";
import { composeCairnFars } from "@red-cup-engineering/cairn/fars";
import { createMooseCairnEventPage } from "../src/cairn-pages.mjs";
import { createMooseApplication } from "../src/source-application.mjs";

const origin = "https://world.example";
const match = "/social/research-events";
const mediaType = "text/event-stream";

test("MOOSE serves the bounded CAIRN source event through its existing HTTP application", async () => {
  const signcraft = new KnowledgeBase().articulate("observation", "received", "source");
  const document = signcraft.document({});
  let permit = false, checks = 0, sourceChecks = 0, projections = 0;
  const cairn = composeCairnFars({ signcraft,
    authorizeRead: ({ principal, operation }) => {
      sourceChecks++;
      return principal === "world-reader" && operation === "document";
    },
  });
  const eventPage = createMooseCairnEventPage({
    match, cairn, principal: "world-reader",
    projectEvent: reading => {
      projections++;
      return { data: reading.id, id: "revision-1", event: "source-reading" };
    },
  });
  const application = createMooseApplication({ origin, pages: [eventPage],
    authorizePublicRead: ({ resource }) => { checks++; return resource === eventPage.name && permit; } });
  const request = new Request(`${origin}${match}?principal=forged`, { headers: { accept: mediaType } });

  assert.equal((await application.fetch(request)).status, 404);
  assert.deepEqual([checks, sourceChecks, projections], [1, 0, 0]);

  permit = true;
  const response = await application.fetch(request);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), mediaType);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(cairn.decode({ mediaType, carrier: await response.text() }), [
    { data: document.id, id: "revision-1", event: "source-reading" },
  ]);
  assert.deepEqual([checks, sourceChecks, projections], [2, 2, 1]);

  const rejectedMediaType = await application.fetch(new Request(`${origin}${match}`, { headers: { accept: "application/json" } }));
  assert.equal(rejectedMediaType.status, 406);
  const unmounted = createMooseApplication({ origin, authorizePublicRead: () => assert.fail("unmounted route authorized") });
  assert.equal((await unmounted.fetch(request)).status, 404);
  assert.deepEqual([checks, sourceChecks, projections], [2, 2, 1]);
});

test("MOOSE requires the declared CAIRN event encoder and defers its event bounds to CAIRN", async () => {
  const signcraft = new KnowledgeBase().articulate("observation", "received", "source");
  const cairn = composeCairnFars({ signcraft, authorizeRead: () => true });
  const options = { match, cairn, principal: "reader", projectEvent: () => ({ data: "x".repeat(65537) }) };
  assert.throws(() => createMooseCairnEventPage({ ...options, cairn: { ...cairn, codecs: [] } }), /network codec/u);
  assert.throws(() => createMooseCairnEventPage({ ...options, match: "/social/inbox" }), /exact non-protocol route/u);
  await assert.rejects(createMooseCairnEventPage(options).read({}), /bounded admitted event/u);
});

test("MOOSE retains the selected document options with old and new CAIRN FARS readers", async () => {
  const signcraft = new KnowledgeBase().articulate("observation", "received", "source");
  const seen = [];
  const fars = composeCairnFars({ signcraft, authorizeRead: request => {
    seen.push(request.options);
    return true;
  } });
  const { bindSigncraftDocument, ...legacyFars } = fars;
  for (const cairn of [fars, legacyFars]) {
    const documentOptions = { references: [] };
    const page = createMooseCairnEventPage({
      match, cairn, principal: "world-reader", documentOptions,
      projectEvent: document => ({ data: document.id }),
    });
    documentOptions.references.push("later");
    const response = await page.read({});
    assert.equal(response.status, 200);
  }
  assert.deepEqual(seen, Array.from({ length: 4 }, () => ({ references: [] })));
});

test("MOOSE hides a classified CAIRN refusal and preserves unrelated source failures", async () => {
  const fars = composeCairnFars({ signcraft: new KnowledgeBase(), authorizeRead: () => true });
  const refusal = Object.assign(new Error("source grant revoked"), {
    code: "CAIRN_FARS_SOURCE_READ_UNAVAILABLE",
  });
  for (const [error, status] of [[refusal, 404], [new Error("source failed"), 500]]) {
    const cairn = { ...fars, bindSigncraftDocument: undefined,
      readSigncraft: async () => { throw error; } };
    const page = createMooseCairnEventPage({ cairn, match, principal: "reader",
      projectEvent: () => assert.fail("a failed source read must not reach projection") });
    const application = createMooseApplication({
      origin, pages: [page], authorizePublicRead: () => true,
    });
    const response = await application.fetch(new Request(origin + match, { headers: { accept: mediaType } }));
    assert.equal(response.status, status);
    if (status === 404) {
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(await response.text(), "");
    }
  }
});
