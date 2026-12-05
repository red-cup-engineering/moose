import assert from "node:assert/strict";
import test from "node:test";
import { internalMethod, wireMethod } from "@red-cup-engineering/a2a-engine/json-wire";
import { A2A_PROTOCOL_VERSION } from "@red-cup-engineering/a2a-engine/v1-core";
import { canonicalJson } from "@red-cup-engineering/json-engine";
import { formCloudEvent } from "@red-cup-engineering/json-engine/form-cloudevent";
import {
  bytesToHex,
  decodeCanonical,
  encodeCanonical,
  isNiUri,
  makeNiUri,
  semanticBytes,
  semanticId,
  utf8Bytes,
} from "@red-cup-engineering/semiotic-content-address-system";
import { exactPublicPageRoutes } from "../src/source-page-routes.mjs";
import { WORLD_GATEWAY_LIMITS } from "../src/world-gateway.mjs";
import { DELEGATED_ADMISSION_LIMITS, WORLD_OPERATION_ABILITY } from "../src/protocol/delegated-admission.mjs";
import {
  MOOSE_PROTOCOL_BINDINGS,
  PROTOCOL_PROFILE_LIMITS,
  PROTOCOL_RESPONSIBILITIES,
  createMooseProtocolProfilePage,
  declareProtocolProfile,
} from "../src/protocol/node-profile.mjs";
import { WORLD_EVENT_LIMITS, WORLD_EVENT_TYPES } from "../src/protocol/occurrence-event.mjs";
import { WORLD_AGENT_LIMITS, WORLD_AGENT_PROFILE } from "../src/protocol/operation-agent.mjs";
import { WORLD_ACT_LANES, WORLD_ACT_LIMITS, worldAct } from "../src/protocol/world-act.mjs";

const node = "https://node.example/";
const ni = name => semanticId({ fixture: name });

// The host's part of a binding: the owner edition it installed and what it received.
const OWNERS = {
  "agent-work": { package: "@red-cup-engineering/a2a-engine", edition: "0.1.6" },
  delegation: { package: "@red-cup-engineering/ucan-invocation-verification-service", edition: "0.3.0" },
  events: { package: "@red-cup-engineering/json-engine", edition: "0.5.6" },
  "content-identity": { package: "@red-cup-engineering/semiotic-content-address-system", edition: "0.1.9" },
};
const received = { evidence: ni("two-node exchange receipt"), claim: "A second node completed one delegated operation." };
const published = { evidence: "https://node.example/receiving/agent-work", claim: "The signed card was served and read." };

const installed = MOOSE_PROTOCOL_BINDINGS.map(binding => ({ ...binding, owner: OWNERS[binding.responsibility] }));
const [agentWork, delegation, events, contentIdentity] = installed;
const binding = (change = {}) => ({ ...agentWork, ...change });
const declare = bindings => declareProtocolProfile({ node, bindings });

// HTTPS references that are not in the one spelling the URL standard gives:
// a credential in either part alone or empty, an authority two readers parse
// differently, another spelling of one resource, a control or format
// character, and text no URL parser reads.
const UNCANONICAL_HTTPS = [
  "https://user@node.example/receiving",
  "https://:secret@node.example/receiving",
  "https://@node.example/receiving",
  "https://:@node.example/receiving",
  "https://node.example\\@evil.example/receiving",
  "https://NODE.example/receiving",
  "https://node.example:443/receiving",
  "https:///node.example/receiving",
  "https://node.example",
  "https://node.example/a/../receiving",
  "https://node.example/receiving\u0000",
  "https://node.example/receiving\u0001",
  "https://node.example/\u202ereceiving",
  "https://node.example/re\u200bceiving",
  "https://[::1",
];

function refuses(act, kind, pattern) {
  assert.throws(act, error => {
    assert.equal(error.constructor, kind);
    assert.match(error.message, /^MOOSE /u);
    if (pattern !== undefined) assert.match(error.message, pattern);
    return true;
  });
}

// A member whose answer is `first` for the first `reads` readings and `then` afterwards.
function changing(target, name, reads, first, then) {
  let count = 0;
  return Object.defineProperty(target, name, {
    enumerable: true,
    configurable: true,
    get: () => (count++ < reads ? first : then),
  });
}

function deeplyFrozen(value) {
  if (value === null || typeof value !== "object") return true;
  return Object.isFrozen(value) && Object.values(value).every(deeplyFrozen);
}

test("The protocol responsibilities are the six lanes of a World act and content identity", () => {
  assert.deepEqual(PROTOCOL_RESPONSIBILITIES, [
    "federation", "agent-work", "delegation", "events", "deltas", "settlement", "content-identity",
  ]);
  assert.deepEqual(PROTOCOL_RESPONSIBILITIES.slice(0, -1), WORLD_ACT_LANES);
  assert.ok(Object.isFrozen(PROTOCOL_RESPONSIBILITIES));
  assert.ok(Object.isFrozen(PROTOCOL_PROFILE_LIMITS));
  // A responsibility is declared once, so a declaration holds at most one binding for each.
  assert.equal(PROTOCOL_PROFILE_LIMITS.bindings, PROTOCOL_RESPONSIBILITIES.length);
  assert.equal(PROTOCOL_PROFILE_LIMITS.bindings, 7);
});

test("MOOSE lists exactly the four bindings this edition implements, each with its standard, profile, operations and limits", () => {
  // The limits are those of each binding's own module, read here from that module.
  assert.deepEqual(MOOSE_PROTOCOL_BINDINGS, [
    {
      responsibility: "agent-work",
      standard: { name: "Agent2Agent (A2A) Protocol", edition: "1.0", reference: "https://a2a-protocol.org/" },
      profile: "moose.world-agent.v1",
      operations: ["SendMessage", "GetTask"],
      limits: { ...WORLD_AGENT_LIMITS, inputBytes: 8192, resultBytes: 24576 },
      receiving: [],
    },
    {
      responsibility: "delegation",
      standard: {
        name: "User Controlled Authorization Networks (UCAN)",
        edition: "0.9.1",
        reference: "https://github.com/ucan-wg/spec",
      },
      profile: "moose.delegated-world-call.v1",
      operations: ["world/invoke"],
      limits: { ...DELEGATED_ADMISSION_LIMITS },
      receiving: [],
    },
    {
      responsibility: "events",
      standard: {
        name: "CloudEvents",
        edition: "1.0.2",
        reference: "https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md",
      },
      profile: "moose.world-event.v1",
      operations: [
        "group.561.moose.world.speech.admitted.v1",
        "group.561.moose.world.action.admitted.v1",
        "group.561.moose.world.action.contested.v1",
        "group.561.moose.world.call.observed.v1",
      ],
      limits: { ...WORLD_EVENT_LIMITS },
      receiving: [],
    },
    {
      responsibility: "content-identity",
      standard: {
        name: "Naming Things with Hashes (ni) over deterministic CBOR",
        edition: "RFC 6920 with RFC 8949",
        reference: "https://www.rfc-editor.org/rfc/rfc6920",
      },
      profile: "moose.world-act.v1",
      operations: [],
      limits: { ...WORLD_ACT_LIMITS },
      receiving: [],
    },
  ]);
  assert.ok(deeplyFrozen(MOOSE_PROTOCOL_BINDINGS));
});

test("Each listed binding states what its owner and its MOOSE module state", () => {
  const [agent, delegated, event, identity] = MOOSE_PROTOCOL_BINDINGS;

  // The A2A owner states the same edition and knows both operations by their wire names.
  assert.equal(agent.standard.edition, A2A_PROTOCOL_VERSION);
  for (const operation of agent.operations) {
    assert.notEqual(internalMethod(operation), operation);
    assert.equal(wireMethod(internalMethod(operation)), operation);
  }
  assert.equal(agent.profile, WORLD_AGENT_PROFILE);
  // Every limit the agent module exports, and the gateway's own bounds on a call input and a Task output.
  assert.deepEqual(agent.limits, {
    ...WORLD_AGENT_LIMITS,
    inputBytes: WORLD_GATEWAY_LIMITS.inputBytes,
    resultBytes: WORLD_GATEWAY_LIMITS.resultBytes,
  });
  assert.equal(agent.limits.operations, 256);

  // The delegation binding states every limit its module enforces, the peer-visible ones among them.
  assert.deepEqual(delegated.operations, [WORLD_OPERATION_ABILITY]);
  assert.deepEqual(delegated.limits, DELEGATED_ADMISSION_LIMITS);
  for (const name of ["inputBytes", "lifetimeMs", "receiptBytes"]) {
    assert.ok(Number.isSafeInteger(delegated.limits[name]) && delegated.limits[name] > 0, name);
  }
  assert.equal(delegated.limits.inputBytes, WORLD_GATEWAY_LIMITS.inputBytes);
  assert.equal(delegated.limits.lifetimeMs, WORLD_GATEWAY_LIMITS.lifetimeMs);

  // The CloudEvents owner forms events of the same major and minor edition.
  assert.deepEqual(event.operations, WORLD_EVENT_TYPES);
  const formed = formCloudEvent({ id: "event-1", source: "https://node.example/worlds/meadow", type: event.operations[0] });
  assert.ok(event.standard.edition.startsWith(formed.specversion + "."));
  assert.deepEqual(event.limits, WORLD_EVENT_LIMITS);
  for (const name of ["sourceBytes", "contentBytes", "causesBytes"]) {
    assert.ok(Number.isSafeInteger(event.limits[name]) && event.limits[name] > 0, name);
  }

  // The content-identity profile is the kind of a World act, and its identity is an ni name.
  const act = worldAct({ world: "meadow", native: { kind: "world-speech", id: "https://node.example/activities/1" } });
  assert.equal(identity.profile, act.kind);
  assert.ok(isNiUri(act.id));
  assert.deepEqual(identity.limits, WORLD_ACT_LIMITS);

  // No listed binding states an empty limits record, and each can be declared once the host names its owner.
  for (const listed of MOOSE_PROTOCOL_BINDINGS) {
    assert.ok(Object.keys(listed.limits).length > 0, listed.responsibility);
    assert.ok(Object.keys(listed.limits).length <= PROTOCOL_PROFILE_LIMITS.limits, listed.responsibility);
  }
  assert.deepEqual(declare(installed).unqualified.map(entry => entry.limits), MOOSE_PROTOCOL_BINDINGS.map(entry => entry.limits));
});

test("The content-identity binding names the standards its owner follows: an ni name of deterministic CBOR, not of canonical JSON", () => {
  const identity = MOOSE_PROTOCOL_BINDINGS.find(listed => listed.responsibility === "content-identity");
  assert.match(identity.standard.edition, /RFC 6920/u);
  assert.match(identity.standard.edition, /RFC 8949/u);
  assert.doesNotMatch(identity.standard.name + identity.standard.edition, /8785|JSON|JCS/u);

  // The identity of the binding's own profile record is the RFC 6920 name of the owner's CBOR bytes.
  const act = worldAct({ world: "meadow", native: { kind: "world-speech", id: "https://node.example/activities/1" } });
  const { id, ...rest } = act;
  const bytes = semanticBytes(rest);
  assert.equal(id, semanticId(rest));
  assert.equal(id, makeNiUri(bytes));
  assert.equal(id, makeNiUri(encodeCanonical(rest)));
  // A peer that named the RFC 8785 bytes instead would compute another name.
  assert.notEqual(id, makeNiUri(utf8Bytes(canonicalJson(rest))));
  // The bytes begin with the CBOR head of a map of three members, not with "{", and decode to the record.
  assert.equal(bytes[0], 0xa3);
  assert.deepEqual(decodeCanonical(bytes), rest);
  // The owner's encoding of the examples in RFC 8949 Appendix A is the RFC's own.
  assert.equal(bytesToHex(semanticBytes({ a: 1, b: [2, 3] })), "a26161016162820203");
  assert.equal(bytesToHex(semanticBytes(["a", { b: "c" }])), "826161a161626163");
  assert.equal(bytesToHex(semanticBytes(1.5)), "f93e00");
  assert.equal(bytesToHex(semanticBytes(1.1)), "fb3ff199999999999a");
  // A declaration is named the same way.
  const profile = declare(installed);
  const { id: declared, ...record } = profile;
  assert.equal(declared, makeNiUri(semanticBytes(record)));
  assert.notEqual(declared, makeNiUri(utf8Bytes(canonicalJson(record))));
});

test("A listed binding carries no owner edition and no receiving evidence, so it cannot be declared as it stands", () => {
  for (const listed of MOOSE_PROTOCOL_BINDINGS) {
    assert.equal(Object.hasOwn(listed, "owner"), false);
    assert.deepEqual(listed.receiving, []);
    refuses(() => declare([listed]), TypeError, /protocol binding requires exactly/u);
  }
});

test("A binding without receiving evidence appears as unqualified and never as supported", () => {
  const profile = declare(installed);
  assert.equal(profile.kind, "moose.protocol-profile.v1");
  assert.equal(profile.node, node);
  assert.deepEqual(profile.supported, []);
  assert.deepEqual(profile.unqualified.map(entry => entry.responsibility), [
    "agent-work", "delegation", "events", "content-identity",
  ]);
  assert.ok(profile.unqualified.every(entry => entry.receiving.length === 0));
  assert.deepEqual(Object.keys(profile), ["kind", "node", "supported", "unqualified", "id"]);
});

test("A binding is supported only with at least one evidence reference, and only that binding", () => {
  const profile = declare([
    { ...agentWork, receiving: [published] },
    { ...delegation, receiving: [received, published] },
    events,
    contentIdentity,
  ]);
  assert.deepEqual(profile.supported.map(entry => entry.responsibility), ["agent-work", "delegation"]);
  assert.deepEqual(profile.unqualified.map(entry => entry.responsibility), ["events", "content-identity"]);
  assert.ok(profile.supported.every(entry => entry.receiving.length > 0));
  assert.ok(profile.unqualified.every(entry => entry.receiving.length === 0));

  // A supported binding states its exact standard edition, owner edition, limits and evidence.
  assert.deepEqual(profile.supported[0], {
    responsibility: "agent-work",
    standard: { name: "Agent2Agent (A2A) Protocol", edition: "1.0", reference: "https://a2a-protocol.org/" },
    owner: { package: "@red-cup-engineering/a2a-engine", edition: "0.1.6" },
    profile: "moose.world-agent.v1",
    operations: ["GetTask", "SendMessage"],
    limits: { ...WORLD_AGENT_LIMITS, inputBytes: 8192, resultBytes: 24576 },
    receiving: [published],
  });
  // The other supported binding states its limits too: no supported binding is without them.
  assert.deepEqual(profile.supported[1].limits, DELEGATED_ADMISSION_LIMITS);
  assert.deepEqual(new Set(profile.supported[1].receiving), new Set([received, published]));
});

test("Evidence is an ni name or an HTTPS reference and is recorded exactly as the host gave it", () => {
  const profile = declare([{ ...events, receiving: [received] }, { ...agentWork, receiving: [published] }]);
  assert.deepEqual(profile.supported[0].receiving, [published]);
  assert.deepEqual(profile.supported[1].receiving, [received]);
  assert.ok(isNiUri(received.evidence));
});

test("A declaration is content-addressed: its id is the semantic id of the rest", () => {
  const profile = declare([{ ...agentWork, receiving: [received] }, events]);
  const { id, ...rest } = profile;
  assert.ok(isNiUri(id));
  assert.equal(id, semanticId(rest));
  assert.notEqual(id, declareProtocolProfile({ node: "https://other.example/", bindings: [{ ...agentWork, receiving: [received] }, events] }).id);
  assert.notEqual(id, declare([agentWork, events]).id);
});

test("The same bindings declare the same record in whatever order the host lists them", () => {
  const first = declare([
    { ...agentWork, receiving: [received, published] },
    { ...delegation, receiving: [published] },
    events,
    contentIdentity,
  ]);
  const second = declare([
    contentIdentity,
    { ...events, operations: [...events.operations].reverse() },
    { ...delegation, receiving: [published] },
    {
      ...agentWork,
      operations: ["GetTask", "SendMessage"],
      limits: Object.fromEntries(Object.entries(agentWork.limits).reverse()),
      receiving: [published, received],
    },
  ]);
  assert.equal(second.id, first.id);
  assert.equal(canonicalJson(second), canonicalJson(first));
  assert.deepEqual(second, first);
  assert.equal(canonicalJson(declare(installed)), canonicalJson(declare(installed.toReversed())));
});

test("Bindings are in the order of the protocol responsibilities, on each side of the evidence rule", () => {
  const other = responsibility => ({ ...agentWork, responsibility, profile: `example.${responsibility}.v1` });
  const profile = declare([
    contentIdentity,
    { ...other("settlement"), receiving: [received] },
    other("deltas"),
    events,
    { ...delegation, receiving: [published] },
    agentWork,
    { ...other("federation"), receiving: [received] },
  ]);
  assert.deepEqual(profile.supported.map(entry => entry.responsibility), ["federation", "delegation", "settlement"]);
  assert.deepEqual(profile.unqualified.map(entry => entry.responsibility), ["agent-work", "events", "deltas", "content-identity"]);
  const order = entry => PROTOCOL_RESPONSIBILITIES.indexOf(entry.responsibility);
  for (const side of [profile.supported, profile.unqualified]) {
    assert.deepEqual(side.map(order), side.map(order).toSorted((left, right) => left - right));
  }
});

test("A declaration is deeply frozen and leaves the host's bindings as they were", () => {
  const operations = ["SendMessage", "GetTask"];
  const given = [{ ...agentWork, operations, receiving: [{ ...received }] }];
  const before = structuredClone(given);
  const profile = declare(given);
  assert.ok(deeplyFrozen(profile));
  assert.deepEqual(given, before);
  assert.equal(Object.isFrozen(given[0]), false);
  given[0].receiving.length = 0;
  assert.equal(profile.supported[0].receiving.length, 1);
});

test("A node with no bindings declares an empty profile", () => {
  const profile = declare([]);
  assert.deepEqual(profile.supported, []);
  assert.deepEqual(profile.unqualified, []);
  assert.equal(profile.id, semanticId({ kind: "moose.protocol-profile.v1", node, supported: [], unqualified: [] }));
});

test("An unknown responsibility refuses", () => {
  for (const responsibility of ["gossip", "Agent-Work", "agent-work ", "", null, 7, ["agent-work"]]) {
    refuses(() => declare([binding({ responsibility })]), TypeError, /responsibility must be one of/u);
  }
  refuses(() => declare([binding({ responsibility: "toString" })]), TypeError, /responsibility must be one of/u);
});

test("A duplicate responsibility refuses, whatever else differs", () => {
  refuses(() => declare([agentWork, agentWork]), TypeError, /agent-work responsibility more than once/u);
  refuses(() => declare([agentWork, { ...agentWork, receiving: [received] }]), TypeError, /more than once/u);
  refuses(() => declare([
    agentWork,
    events,
    { ...agentWork, owner: { package: "another-owner", edition: "9.9.9" }, operations: [] },
  ]), TypeError, /agent-work responsibility more than once/u);

  // Another profile under the same responsibility is still a duplicate, so no
  // responsibility is supported and unqualified at once.
  refuses(
    () => declare([agentWork, { ...agentWork, profile: "example.other.v1", receiving: [received] }]),
    TypeError, /agent-work responsibility more than once/u);
  refuses(
    () => declare([{ ...events, receiving: [received] }, { ...events, profile: "example.other-event.v1" }]),
    TypeError, /events responsibility more than once/u);
  // A profile respelled is no way round it.
  for (const profile of ["moose.world-agent.v1 ", " moose.world-agent.v1", "Moose.World-Agent.v1", "moose.world-agent.v1\u200b"]) {
    refuses(() => declare([agentWork, { ...agentWork, profile, receiving: [received] }]), TypeError, /more than once/u);
  }
  // Every responsibility refuses its own duplicate.
  for (const responsibility of PROTOCOL_RESPONSIBILITIES) {
    const first = { ...agentWork, responsibility };
    refuses(
      () => declare([first, { ...first, profile: "example.second.v1" }]),
      TypeError, new RegExp(`${responsibility} responsibility more than once`, "u"));
  }

  // The same profile name under another responsibility is another binding.
  const profile = declare([agentWork, { ...agentWork, responsibility: "federation" }]);
  assert.deepEqual(profile.unqualified.map(entry => entry.responsibility), ["federation", "agent-work"]);
});

test("The node must be one canonical HTTPS URL without credentials, query or fragment", () => {
  for (const accepted of ["https://node.example/", "https://node.example:8443/", "https://node.example/dimension/commons"]) {
    assert.equal(declareProtocolProfile({ node: accepted, bindings: [] }).node, accepted);
  }
  for (const refused of [
    "http://node.example/",
    "https://node.example",
    "https://NODE.example/",
    "https://node.example:443/",
    "https://user@node.example/",
    "https://user:secret@node.example/",
    "https://node.example/?profile=1",
    "https://node.example/?",
    "https://node.example/#profile",
    "https://node.example/#",
    "https://node.example/a/../b",
    "https://node.example/a b",
    " https://node.example/",
    "node.example",
    "ni:///sha-256;f4OxZX_x_FO5LcGBSKHWXfwtSx-j1ncoSt3SABJtkGk",
  ]) {
    refuses(() => declareProtocolProfile({ node: refused, bindings: [] }), TypeError, /canonical HTTPS URL/u);
  }
  for (const refused of [undefined, null, 7, new URL(node), [node]]) {
    refuses(() => declareProtocolProfile({ node: refused, bindings: [] }), TypeError, /node must be text/u);
  }
  refuses(() => declareProtocolProfile({ node: "", bindings: [] }), TypeError);
  refuses(
    () => declareProtocolProfile({ node: node + "a".repeat(PROTOCOL_PROFILE_LIMITS.urlBytes), bindings: [] }),
    RangeError, /exceeds 2048 bytes/u);
});

test("A declaration takes exactly a node and a list of at most one binding for each responsibility", () => {
  refuses(() => declareProtocolProfile(), TypeError, /requires exactly node, bindings/u);
  refuses(() => declareProtocolProfile({ node }), TypeError, /requires exactly node, bindings/u);
  refuses(() => declareProtocolProfile({ bindings: [] }), TypeError, /requires exactly node, bindings/u);
  refuses(() => declareProtocolProfile({ node, bindings: [], now: 0 }), TypeError, /requires exactly node, bindings/u);
  refuses(() => declareProtocolProfile(null), TypeError);
  refuses(() => declareProtocolProfile([node, []]), TypeError);
  for (const bindings of [undefined, null, {}, "agent-work", agentWork]) {
    refuses(() => declare(bindings), TypeError, /bindings must be a list/u);
  }

  const all = PROTOCOL_RESPONSIBILITIES.map(responsibility => binding({ responsibility }));
  assert.equal(all.length, PROTOCOL_PROFILE_LIMITS.bindings);
  assert.deepEqual(declare(all).unqualified.map(entry => entry.responsibility), PROTOCOL_RESPONSIBILITIES);
  refuses(() => declare([...all, binding({ profile: "example.eighth.v1" })]), RangeError, /bindings exceed 7 members/u);
  // The count is bounded before any binding is read.
  refuses(() => declare(Array.from({ length: 8 }, () => null)), RangeError, /bindings exceed 7 members/u);
});

test("A binding names exactly its responsibility, standard, owner, profile, operations, limits and receiving evidence", () => {
  for (const member of ["responsibility", "standard", "owner", "profile", "operations", "limits", "receiving"]) {
    const { [member]: _, ...partial } = agentWork;
    refuses(() => declare([partial]), TypeError, /protocol binding requires exactly/u);
  }
  refuses(() => declare([binding({ supported: true })]), TypeError, /protocol binding requires exactly/u);
  refuses(() => declare([binding({ evidence: [received] })]), TypeError, /protocol binding requires exactly/u);
  for (const refused of [null, "agent-work", [agentWork], 7]) {
    refuses(() => declare([refused]), TypeError, /protocol binding requires exactly/u);
  }
});

test("A binding's standard needs a name, an edition and an HTTPS reference", () => {
  const standard = agentWork.standard;
  for (const member of ["name", "edition", "reference"]) {
    const { [member]: _, ...partial } = standard;
    refuses(() => declare([binding({ standard: partial })]), TypeError, /standard requires exactly name, edition, reference/u);
    refuses(() => declare([binding({ standard: { ...standard, [member]: "" } })]), TypeError);
    refuses(() => declare([binding({ standard: { ...standard, [member]: 1 } })]), TypeError, /must be text/u);
  }
  refuses(() => declare([binding({ standard: { ...standard, status: "final" } })]), TypeError, /standard requires exactly/u);
  refuses(() => declare([binding({ standard: "A2A 1.0" })]), TypeError, /standard requires exactly/u);
  for (const reference of [
    "http://a2a-protocol.org/",
    "a2a-protocol.org",
    "https://user:secret@a2a-protocol.org/",
    "https://a2a-protocol.org/ specification",
    "https://",
    "urn:ietf:rfc:6920",
    ...UNCANONICAL_HTTPS,
  ]) {
    refuses(
      () => declare([binding({ standard: { ...standard, reference } })]),
      TypeError, /standard reference must be one canonical HTTPS URL without credentials/u);
  }
  refuses(
    () => declare([binding({ standard: { ...standard, name: "n".repeat(PROTOCOL_PROFILE_LIMITS.textBytes + 1) } })]),
    RangeError, /exceeds 256 bytes/u);
  refuses(
    () => declare([binding({ standard: { ...standard, reference: "https://a2a-protocol.org/" + "a".repeat(2048) } })]),
    RangeError, /exceeds 2048 bytes/u);

  // A reference may point into a document.
  const reference = "https://www.rfc-editor.org/rfc/rfc8785#section-3.2.3";
  assert.equal(declare([binding({ standard: { ...standard, reference } })]).unqualified[0].standard.reference, reference);
});

test("A binding's owner needs a nonempty package and a nonempty edition", () => {
  assert.deepEqual(declare([agentWork]).unqualified[0].owner, { package: "@red-cup-engineering/a2a-engine", edition: "0.1.6" });
  refuses(() => declare([binding({ owner: { package: "@red-cup-engineering/a2a-engine" } })]), TypeError, /owner requires exactly package, edition/u);
  refuses(() => declare([binding({ owner: { edition: "0.1.6" } })]), TypeError, /owner requires exactly package, edition/u);
  refuses(
    () => declare([binding({ owner: { package: "@red-cup-engineering/a2a-engine", version: "0.1.6" } })]),
    TypeError, /owner requires exactly package, edition/u);
  refuses(() => declare([binding({ owner: "@red-cup-engineering/a2a-engine@0.1.6" })]), TypeError, /owner requires exactly/u);
  refuses(() => declare([binding({ owner: { ...agentWork.owner, integrity: "sha512-x" } })]), TypeError, /owner requires exactly/u);
  for (const empty of ["", "   ", "\n"]) {
    refuses(() => declare([binding({ owner: { ...agentWork.owner, package: empty } })]), TypeError, /owner package must be nonempty/u);
    refuses(() => declare([binding({ owner: { ...agentWork.owner, edition: empty } })]), TypeError, /owner edition must be nonempty/u);
  }
  refuses(() => declare([binding({ owner: { ...agentWork.owner, edition: 1 } })]), TypeError, /owner edition must be text/u);
  refuses(
    () => declare([binding({ owner: { ...agentWork.owner, edition: "1".repeat(257) } })]),
    RangeError, /owner edition exceeds 256 bytes/u);
});

test("A binding's profile is bounded nonempty text in one spelling", () => {
  refuses(() => declare([binding({ profile: "" })]), TypeError, /profile must be nonempty/u);
  refuses(() => declare([binding({ profile: 1 })]), TypeError, /profile must be text/u);
  refuses(() => declare([binding({ profile: "p".repeat(257) })]), RangeError, /profile exceeds 256 bytes/u);
  // Counted in UTF-8 bytes, not in characters.
  refuses(() => declare([binding({ profile: "é".repeat(129) })]), RangeError, /profile exceeds 256 bytes/u);
  assert.equal(declare([binding({ profile: "é".repeat(128) })]).unqualified.length, 1);
  // The content-address owner names NFC-equivalent spellings alike, so only NFC is admitted.
  refuses(() => declare([binding({ profile: "café.v1" })]), TypeError, /Unicode NFC/u);
  refuses(() => declare([binding({ profile: "lone\ud800.v1" })]), TypeError, /well-formed/u);
});

test("A binding's operations are a bounded list of nonempty text, each listed once", () => {
  assert.deepEqual(declare([binding({ operations: [] })]).unqualified[0].operations, []);
  for (const operations of [null, "SendMessage", { SendMessage: true }]) {
    refuses(() => declare([binding({ operations })]), TypeError, /operations must be a list/u);
  }
  refuses(() => declare([binding({ operations: ["SendMessage", "SendMessage"] })]), TypeError, /each be listed once/u);
  refuses(() => declare([binding({ operations: ["SendMessage", ""] })]), TypeError, /operation must be nonempty/u);
  refuses(() => declare([binding({ operations: ["SendMessage", 2] })]), TypeError, /operation must be text/u);
  refuses(() => declare([binding({ operations: [["SendMessage"]] })]), TypeError, /operation must be text/u);
  refuses(() => declare([binding({ operations: ["o".repeat(257)] })]), RangeError, /operation exceeds 256 bytes/u);

  const many = count => Array.from({ length: count }, (_, index) => `operation-${index}`);
  assert.equal(declare([binding({ operations: many(PROTOCOL_PROFILE_LIMITS.operations) })]).unqualified[0].operations.length, 32);
  refuses(
    () => declare([binding({ operations: many(PROTOCOL_PROFILE_LIMITS.operations + 1) })]),
    RangeError, /operations exceed 32 members/u);
});

test("A declaration holds only values that were checked, whatever a member answers when it is read again", () => {
  const valid = declared => {
    const [entry] = declared.unqualified;
    return entry.operations.length === new Set(entry.operations).size &&
      entry.operations.every(operation => typeof operation === "string" && operation.length <= PROTOCOL_PROFILE_LIMITS.textBytes) &&
      Object.values(entry.limits).every(limit => Number.isSafeInteger(limit) && limit > 0);
  };
  // Either the declaration refuses, or what it holds passes every refusal it names.
  const checked = make => {
    for (let reads = 0; reads <= 6; reads += 1) {
      let declared;
      try {
        declared = declare([make(reads)]);
      } catch (error) {
        assert.ok(error instanceof TypeError || error instanceof RangeError);
        assert.match(error.message, /^MOOSE /u);
        continue;
      }
      assert.ok(valid(declared), `after ${reads} readings`);
      assert.ok(deeplyFrozen(declared));
    }
  };
  for (const then of ["unbounded", -7.5, 0, "session=bearer-abc"]) {
    checked(reads => binding({ limits: changing({}, "inputBytes", reads, 8192, then) }));
  }
  for (const then of ["Z".repeat(100000), 12345, "SendMessage"]) {
    checked(reads => binding({ operations: changing(["SendMessage", "GetTask"], 1, reads, "GetTask", then) }));
  }

  // A member that answers alike each time is read as the value it answers.
  const steady = declare([binding({
    operations: changing(["SendMessage", "x"], 1, Infinity, "GetTask"),
    limits: changing({}, "inputBytes", Infinity, 8192),
  })]);
  assert.deepEqual(steady.unqualified[0].operations, ["GetTask", "SendMessage"]);
  assert.deepEqual(steady.unqualified[0].limits, { inputBytes: 8192 });
  assert.equal(steady.id, declare([binding({ limits: { inputBytes: 8192 } })]).id);
});

test("A binding's limits are a bounded record of positive safe integers", () => {
  assert.deepEqual(declare([binding({ limits: {} })]).unqualified[0].limits, {});
  for (const limits of [null, [8192], "8192", 8192]) {
    refuses(() => declare([binding({ limits })]), TypeError, /limits must be a record/u);
  }
  for (const value of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "8192", null, true, [8192], { bytes: 8192 }]) {
    refuses(() => declare([binding({ limits: { inputBytes: value } })]), TypeError, /limit inputBytes must be a positive safe integer/u);
  }
  refuses(() => declare([binding({ limits: { "": 1 } })]), TypeError, /limit name must be nonempty/u);
  refuses(() => declare([binding({ limits: { ["l".repeat(257)]: 1 } })]), RangeError, /limit name exceeds 256 bytes/u);
  assert.equal(
    declare([binding({ limits: { inputBytes: Number.MAX_SAFE_INTEGER } })]).unqualified[0].limits.inputBytes,
    Number.MAX_SAFE_INTEGER);

  const many = count => Object.fromEntries(Array.from({ length: count }, (_, index) => [`limit${index}`, index + 1]));
  assert.equal(Object.keys(declare([binding({ limits: many(PROTOCOL_PROFILE_LIMITS.limits) })]).unqualified[0].limits).length, 16);
  refuses(
    () => declare([binding({ limits: many(PROTOCOL_PROFILE_LIMITS.limits + 1) })]),
    RangeError, /limits exceed 16 members/u);
  // The members are counted before any is read: a record past the bound refuses for its size, not for a value.
  refuses(
    () => declare([binding({ limits: { ...many(PROTOCOL_PROFILE_LIMITS.limits), ["l".repeat(257)]: 1 } })]),
    RangeError, /limits exceed 16 members/u);
  refuses(
    () => declare([binding({ limits: { ...many(PROTOCOL_PROFILE_LIMITS.limits), last: 0 } })]),
    RangeError, /limits exceed 16 members/u);
  // The limits are in one order whatever order the host wrote them in.
  assert.deepEqual(
    Object.keys(declare([binding({ limits: { resultBytes: 2, inputBytes: 1, operations: 3 } })]).unqualified[0].limits),
    ["inputBytes", "operations", "resultBytes"]);
});

test("Receiving evidence is a bounded list of an ni name or HTTPS reference with a nonempty claim, each listed once", () => {
  for (const receiving of [null, received, "ni:///sha-256;x", true]) {
    refuses(() => declare([binding({ receiving })]), TypeError, /receiving evidence must be a list/u);
  }
  for (const entry of [null, received.evidence, [received], {}, { evidence: received.evidence }, { claim: received.claim }]) {
    refuses(() => declare([binding({ receiving: [entry] })]), TypeError, /receiving evidence requires exactly evidence, claim/u);
  }
  refuses(
    () => declare([binding({ receiving: [{ ...received, verified: true }] })]),
    TypeError, /receiving evidence requires exactly evidence, claim/u);
  for (const evidence of [
    "http://node.example/receiving",
    "https://user:secret@node.example/receiving",
    "ni:///sha-256;short",
    "ni:///sha-512;" + "A".repeat(86),
    received.evidence + "?ct=application/json",
    "sha256:" + "0".repeat(64),
    "urn:uuid:6e8bc430-9c3a-11d9-9669-0800200c9a66",
    "receiving/agent-work.json",
    ...UNCANONICAL_HTTPS,
  ]) {
    refuses(
      () => declare([binding({ receiving: [{ ...received, evidence }] })]),
      TypeError, /ni:\/\/\/sha-256 name or one canonical HTTPS URL without credentials/u);
  }
  // One resource has one spelling, so it cannot be listed twice for one claim under two.
  const resource = { evidence: "https://node.example/receiving", claim: "Received." };
  assert.equal(declare([binding({ receiving: [resource] })]).supported[0].receiving[0].evidence, resource.evidence);
  for (const evidence of ["https://NODE.example/receiving", "https://node.example:443/receiving"]) {
    assert.equal(new URL(evidence).href, resource.evidence);
    refuses(() => declare([binding({ receiving: [resource, { ...resource, evidence }] })]), TypeError, /canonical HTTPS URL/u);
  }
  // A reference may carry a query and a fragment.
  const located = "https://node.example/receiving?run=7#result";
  assert.equal(declare([binding({ receiving: [{ ...received, evidence: located }] })]).supported[0].receiving[0].evidence, located);
  refuses(() => declare([binding({ receiving: [{ ...received, evidence: 1 }] })]), TypeError, /evidence must be text/u);
  refuses(() => declare([binding({ receiving: [{ ...received, evidence: "" }] })]), TypeError, /evidence must be nonempty/u);
  refuses(
    () => declare([binding({ receiving: [{ ...received, evidence: "https://node.example/" + "a".repeat(2048) }] })]),
    RangeError, /evidence exceeds 2048 bytes/u);
  for (const claim of ["", "  ", "\t\n"]) {
    refuses(() => declare([binding({ receiving: [{ ...received, claim }] })]), TypeError, /claim must be nonempty/u);
  }
  refuses(() => declare([binding({ receiving: [{ ...received, claim: true }] })]), TypeError, /claim must be text/u);
  refuses(
    () => declare([binding({ receiving: [{ ...received, claim: "c".repeat(PROTOCOL_PROFILE_LIMITS.claimBytes + 1) }] })]),
    RangeError, /claim exceeds 1024 bytes/u);
  assert.equal(
    declare([binding({ receiving: [{ ...received, claim: "c".repeat(PROTOCOL_PROFILE_LIMITS.claimBytes) }] })]).supported.length, 1);

  refuses(() => declare([binding({ receiving: [received, { ...received }] })]), TypeError, /each be listed once/u);
  // One reference may be evidence of two claims.
  assert.equal(
    declare([binding({ receiving: [received, { ...received, claim: "Another claim." }] })]).supported[0].receiving.length, 2);

  const many = count => Array.from({ length: count }, (_, index) => ({ evidence: ni(`receipt ${index}`), claim: "Received." }));
  assert.equal(declare([binding({ receiving: many(PROTOCOL_PROFILE_LIMITS.receiving) })]).supported[0].receiving.length, 8);
  refuses(
    () => declare([binding({ receiving: many(PROTOCOL_PROFILE_LIMITS.receiving + 1) })]),
    RangeError, /receiving evidence exceed 8 members/u);
});

test("Bindings that are not JSON values refuse before any is read", () => {
  const refusal = /^MOOSE protocol profile bindings must be JSON values$/u;
  const cyclic = binding();
  cyclic.limits = { self: cyclic };
  refuses(() => declare([cyclic]), TypeError, refusal);
  refuses(() => declare([binding({ operations: [() => "SendMessage"] })]), TypeError, refusal);
  refuses(() => declare([binding({ operations: ["SendMessage", , "GetTask"] })]), TypeError, refusal);
  refuses(() => declare([binding({ limits: new Map([["inputBytes", 8192]]) })]), TypeError, refusal);
  refuses(() => declare([binding({ limits: { inputBytes: Number.NaN } })]), TypeError, refusal);
  refuses(() => declare([Object.create(agentWork)]), TypeError, refusal);
  // A member that is present but undefined is not a JSON value either.
  for (const member of ["responsibility", "operations", "limits", "receiving"]) {
    refuses(() => declare([binding({ [member]: undefined })]), TypeError, refusal);
  }
  // The refusal is one fixed sentence: it repeats no member name of the host's, whatever its length or content.
  refuses(() => declare([binding({ "Bearer sk-secret-123": () => 1 })]), TypeError, refusal);
  refuses(() => declare([{ ["k".repeat(100000)]: undefined }]), TypeError, refusal);
});

// createMooseSite does not load in this checkout (its SignCraft-backed
// suppliers are absent), so the page is not exercised through a site here.
// These tests read the page declaration directly: its shape, its route
// against the site's own native route projection, and the Response of read().
test("The profile page is one page declaration that serves the declaration as canonical JSON", async () => {
  const profile = declare([{ ...agentWork, receiving: [received] }, delegation, events, contentIdentity]);
  const page = createMooseProtocolProfilePage({ match: "/protocol-profile", profile });
  assert.deepEqual(Object.keys(page), ["match", "name", "produces", "read"]);
  assert.equal(page.match, "/protocol-profile");
  assert.equal(page.name, "protocol-profile");
  assert.deepEqual(page.produces, ["application/json"]);
  assert.equal(typeof page.read, "function");
  assert.ok(Object.isFrozen(page) && Object.isFrozen(page.produces));

  const response = await page.read({ request: new Request("https://node.example/protocol-profile") });
  assert.ok(response instanceof Response);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/json");
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.text();
  assert.equal(body, canonicalJson(profile));
  assert.deepEqual(JSON.parse(body), profile);

  // What a reader receives still carries its own content address and the evidence rule.
  const { id, ...rest } = JSON.parse(body);
  assert.equal(id, semanticId(rest));
  assert.deepEqual(rest.supported.map(entry => entry.responsibility), ["agent-work"]);
  assert.ok(rest.unqualified.every(entry => entry.receiving.length === 0));

  // Each reading is its own Response of the same bytes.
  const again = await page.read();
  assert.notEqual(again, response);
  assert.equal(await again.text(), body);
});

test("The profile page serves the declaration as it was read, whatever becomes of the record the host presented", async () => {
  const profile = declare([{ ...agentWork, receiving: [received] }]);
  const presented = structuredClone(profile);
  const page = createMooseProtocolProfilePage({ match: "/protocol-profile", profile: presented });
  presented.supported.push(...presented.unqualified);
  presented.supported[0].receiving[0].claim = "Everything was received.";
  presented.node = "https://other.example/";
  assert.equal(await (await page.read()).text(), canonicalJson(profile));
});

test("The profile page route is admitted by the site's own native route projection", () => {
  const profile = declare(installed);
  for (const match of [
    "/protocol-profile", "/protocols", "/world/protocol_profile", "/social/protocol-profile", "/p",
    "/protocol-profile.json", "/moose/protocol-profile.v1.json",
  ]) {
    const page = createMooseProtocolProfilePage({ match, profile });
    assert.deepEqual(exactPublicPageRoutes([page]), [{ id: "moose.page:" + match, match }]);
  }
  // The page keeps no route rule of its own: it admits exactly what that projection admits.
  for (const match of ["/social", "/social/people/alice", "/article/", "/actors", "/Protocol-Profile", "/a/../b", "/"]) {
    let expected = null;
    try {
      exactPublicPageRoutes([{ match }]);
    } catch (error) {
      expected = error.message;
    }
    if (expected === null) assert.equal(createMooseProtocolProfilePage({ match, profile }).match, match);
    else refuses(() => createMooseProtocolProfilePage({ match, profile }), TypeError, new RegExp(`^${expected}$`, "u"));
  }
  // Where a site is mounted, the same projection still refuses that site's own protocol routes.
  const nested = createMooseProtocolProfilePage({ match: "/social/people/alice", profile });
  assert.throws(() => exactPublicPageRoutes([nested], { basePath: "/social" }), /conflicts with an existing protocol/u);
});

test("The profile page requires one exact route that is safe and is no protocol route", () => {
  const profile = declare(installed);
  // A route that is not text is not one exact route. A pattern is refused here, not skipped as the site skips it.
  for (const match of [undefined, null, 7, /^\/protocol-profile$/u, ["/protocol-profile"], { path: "/protocol-profile" }]) {
    refuses(
      () => createMooseProtocolProfilePage({ match, profile }),
      TypeError, /^MOOSE protocol profile page requires one exact route$/u);
  }
  // The site's projection refuses a path that is not exact and safe.
  for (const match of [
    "", "protocol-profile", "/Protocol-Profile", "/protocol profile", "/protocol//profile", "/protocol/../actors",
    "/protocol/./profile", "/protocol-profile?format=json", "/protocol-profile#id", "https://node.example/protocol-profile",
    "/" + "p".repeat(512), "/.well-known", "/.well-known/protocol-profile",
  ]) {
    refuses(
      () => createMooseProtocolProfilePage({ match, profile }),
      TypeError, /^MOOSE added native page needs one exact, safe path$/u);
  }
  // It refuses the site home and every protocol route.
  for (const match of [
    "/", "/actors", "/actors/moose", "/people", "/people/alice", "/inbox", "/inbox/shared", "/outbox", "/outbox/1",
  ]) {
    refuses(
      () => createMooseProtocolProfilePage({ match, profile }),
      TypeError, /^MOOSE added native page conflicts with an existing protocol, social, or page route$/u);
  }
  refuses(() => createMooseProtocolProfilePage(), TypeError, /requires exactly match, profile/u);
  refuses(() => createMooseProtocolProfilePage({ match: "/protocol-profile" }), TypeError, /requires exactly match, profile/u);
  refuses(
    () => createMooseProtocolProfilePage({ match: "/protocol-profile", profile, principal: "https://node.example/actors/moose" }),
    TypeError, /requires exactly match, profile/u);
});

test("The profile page serves only a record produced by declareProtocolProfile", () => {
  const profile = declare([{ ...agentWork, receiving: [received] }, delegation, events]);
  const page = change => createMooseProtocolProfilePage({ match: "/protocol-profile", profile: change });
  const copy = () => structuredClone(profile);
  const readdressed = record => {
    const { id: _, ...rest } = record;
    return { ...rest, id: semanticId(rest) };
  };
  assert.equal(page(copy()).match, "/protocol-profile");

  for (const refused of [undefined, null, "profile", [profile], canonicalJson(profile)]) {
    refuses(() => page(refused), TypeError, /protocol profile requires exactly kind, node, supported, unqualified, id/u);
  }
  const { id: _, ...unaddressed } = copy();
  refuses(() => page(unaddressed), TypeError, /requires exactly kind, node, supported, unqualified, id/u);
  refuses(() => page({ ...copy(), signature: "none" }), TypeError, /requires exactly kind, node, supported, unqualified, id/u);
  refuses(() => page({ ...copy(), kind: "moose.protocol-profile.v2" }), TypeError, /kind must be moose\.protocol-profile\.v1/u);
  refuses(() => page({ ...copy(), supported: null }), TypeError, /supported bindings must be a list/u);
  refuses(() => page({ ...copy(), unqualified: "none" }), TypeError, /unqualified bindings must be a list/u);

  // A differing content address.
  refuses(() => page({ ...copy(), id: ni("another record") }), TypeError, /is not a declaration/u);
  refuses(() => page({ ...copy(), id: undefined }), TypeError, /is not a declaration/u);
  // Changed content under the original address.
  const renamed = copy();
  renamed.node = "https://other.example/";
  refuses(() => page(renamed), TypeError, /is not a declaration/u);
  const widened = copy();
  widened.unqualified[0].limits.receiptBytes += 1;
  refuses(() => page(widened), TypeError, /is not a declaration/u);

  // A binding without evidence moved to supported, even under a recomputed address.
  const promoted = copy();
  promoted.supported.push(...promoted.unqualified.splice(0));
  refuses(() => page(promoted), TypeError, /is not a declaration/u);
  refuses(() => page(readdressed(promoted)), TypeError, /is not a declaration/u);
  // A binding with evidence listed as unqualified.
  const demoted = copy();
  demoted.unqualified.unshift(...demoted.supported.splice(0));
  refuses(() => page(readdressed(demoted)), TypeError, /is not a declaration/u);
  // Another order, even under a recomputed address.
  const reordered = copy();
  reordered.unqualified.reverse();
  refuses(() => page(readdressed(reordered)), TypeError, /is not a declaration/u);
  const shuffled = copy();
  shuffled.supported[0].operations.reverse();
  refuses(() => page(readdressed(shuffled)), TypeError, /is not a declaration/u);

  // What a declaration refuses, the page refuses the same way.
  const unknown = copy();
  unknown.unqualified[0].responsibility = "gossip";
  refuses(() => page(readdressed(unknown)), TypeError, /responsibility must be one of/u);
  const doubled = copy();
  doubled.unqualified.push(structuredClone(doubled.unqualified[0]));
  refuses(() => page(readdressed(doubled)), TypeError, /more than once/u);
  // Another profile for a responsibility already declared, on the other side of the evidence rule.
  const twice = copy();
  twice.unqualified.unshift({ ...structuredClone(twice.supported[0]), profile: "example.other.v1", receiving: [] });
  refuses(() => page(readdressed(twice)), TypeError, /agent-work responsibility more than once/u);
  const crowded = copy();
  crowded.unqualified = Array.from({ length: 8 }, () => structuredClone(delegation));
  refuses(() => page(crowded), RangeError, /unqualified bindings exceed 7 members/u);
  // Each side within the bound, and together more than one binding for each responsibility.
  const overfull = copy();
  overfull.supported = Array.from({ length: 4 }, () => structuredClone(profile.supported[0]));
  overfull.unqualified = Array.from({ length: 4 }, () => structuredClone(delegation));
  refuses(() => page(overfull), RangeError, /bindings exceed 7 members/u);

  // A record that holds an accessor is not a declaration, and the refusal is MOOSE's own.
  for (const member of ["profile", "limits", "operations", "receiving"]) {
    const computed = copy();
    const [entry] = computed.unqualified;
    changing(entry, member, Infinity, entry[member]);
    refuses(() => page(computed), TypeError, /is not a declaration/u);
    const limited = copy();
    changing(limited.unqualified[0].limits, "inputBytes", Infinity, limited.unqualified[0].limits.inputBytes);
    refuses(() => page(limited), TypeError, /is not a declaration/u);
  }
  for (const side of ["supported", "unqualified"]) {
    const computed = copy();
    changing(computed, side, Infinity, computed[side]);
    refuses(() => page(computed), TypeError, /is not a declaration/u);
  }
});
