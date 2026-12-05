// What holds across the protocol readings together (see
// specifications/protocol-composition.md): one act keeps one identity in
// every lane, the readings share one reading of the gateway's records, and
// their import closure and purity are as the specification states.
//
// The gateway statement is a real one from ../src/world-gateway.mjs. The
// observation handle around it is written here in the gateway's shape, and
// the UCAN owner's verifier is a double of its receipt, as in
// ./protocol-delegated-admission.test.mjs.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { TASK_STATE } from "@red-cup-engineering/a2a-engine/v1-core";
import { validateCloudEvent } from "@red-cup-engineering/json-engine/validate-cloudevent";
import { semanticId } from "@red-cup-engineering/semiotic-content-address-system";
import { admitWorldGatewayCall } from "../src/world-gateway.mjs";
import { admitDelegatedWorldCall, worldOperationCapability } from "../src/protocol/delegated-admission.mjs";
import {
  GATEWAY_OBSERVATION_KIND, GATEWAY_STATEMENT_KIND, GATEWAY_STATEMENT_MEMBERS, GATEWAY_VERB,
  gatewayOutcome, isGatewayStatement,
} from "../src/protocol/gateway-reading.mjs";
import { worldCallEvent } from "../src/protocol/occurrence-event.mjs";
import { worldAgentTask } from "../src/protocol/operation-agent.mjs";
import { isHttpsReference, isNamedReference } from "../src/protocol/reference.mjs";
import { readWorldActLane, worldAct, worldActFace, worldActFaces } from "../src/protocol/world-act.mjs";

const ni = name => semanticId({ fixture: name });
const AT = "2026-12-05T00:00:00.000Z";
const SECONDS = Date.parse(AT) / 1000;
const SOURCE = "https://world.example/worlds/meadow";
const ACCOUNT = "did:pkh:eip155:1:0xabcdef0123456789abcdef0123456789abcdef01";
const CONTROLLER = "did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK";
const ACTOR = "did:key:z6MkjchhfUsD6mmvni8mCdXHw216Xrm9bQe2mBH1P5RDjVJG";
const AUDIENCE = "did:key:z6MknGc3ocHs3zdPiJbnaaqDi58NGb4pk1Sp9WxWufuXSdxf";
const SESSION = "harness:lantern-41";

const meadow = {
  world: "meadow",
  state: ni("meadow state authority"),
  issuer: "https://gateway.example/actors/gateway",
  recipient: "https://world.example/actors/meadow",
  catalogue: ni("catalogue"),
};
const look = { verb: "look", operation: ni("look"), input: { at: "pond" } };
const { statement, call } = admitWorldGatewayCall(
  meadow, look,
  { principal: { subject: "did:example:alice" }, session: SESSION },
  { now: () => AT, nonce: () => "nonce-1" },
);
const handle = {
  kind: GATEWAY_OBSERVATION_KIND,
  statement,
  submission: {
    id: "submission-1", request: ni("native request"), recipient: statement.recipient, requestNi: ni("prepared request"),
  },
};
const pending = { state: "pending", handle };

/** Stands in for the UCAN owner's verifyUcanInvocation: the receipt its source forms for what it was asked. */
async function verify(options) {
  const body = {
    type: "UcanInvocationVerificationReceipt",
    version: 1,
    protocol: "UCAN",
    ucanVersion: "0.9.1",
    disposition: "authorized",
    revocationStatus: "active",
    controller: options.controller,
    actor: options.actor,
    audience: options.authority.did(),
    delegationCid: "bafy-delegation",
    invocationCid: "bafy-invocation",
    capability: options.capability,
    capabilityNi: semanticId(options.capability),
    proofChain: ["bafy-delegation", "bafy-invocation"],
    temporalBounds: { notBefore: SECONDS - 600, expiration: SECONDS + 600, nonce: "ucan-nonce" },
  };
  return { id: semanticId(body), ...body };
}

const delegated = () => admitDelegatedWorldCall({
  verify,
  invocation: {},
  authority: { did: () => AUDIENCE },
  isRevoked: async () => false,
  controller: CONTROLLER,
  actor: ACTOR,
  account: ACCOUNT,
  statement,
  call,
  now: () => new Date(Date.parse(AT) + 1000).toISOString(),
});

test("One gateway call is one act in the agent-work, events and delegation lanes, and each lane keeps its own identity and state", async () => {
  const act = worldAct({ world: statement.world, native: { kind: "gateway-call", id: statement.id } });
  const task = worldAgentTask(pending);
  const event = worldCallEvent({ source: SOURCE, outcome: pending, call });
  const premise = await delegated();
  assert.equal(validateCloudEvent({ event }).ok, true);

  // Every lane names the same act and the same native identity: the statement.
  assert.equal(task.metadata.act.id, act.id);
  assert.equal(event.mooseact, act.id);
  assert.equal(task.id, statement.id);
  assert.equal(event.correlationid, statement.id);
  assert.equal(premise.statement, statement.id);
  assert.equal(premise.call, statement.call);

  // Each lane has its own identity for it. None is another lane's.
  assert.notEqual(event.id, task.id);
  assert.notEqual(premise.receipt.id, task.id);
  assert.notEqual(premise.receipt.id, event.id);

  // The cross-reference keeps each lane's identity and state word side by side and maps none onto another.
  const faces = worldActFaces(act, [
    worldActFace({ lane: "agent-work", owner: "@red-cup-engineering/a2a-engine", identity: task.id, state: task.status.state }),
    worldActFace({ lane: "events", owner: "@red-cup-engineering/json-engine", identity: event.id, state: event.data.state }),
    worldActFace({
      lane: "delegation", owner: "@red-cup-engineering/ucan-invocation-verification-service",
      identity: premise.receipt.id, state: "authorized",
    }),
  ]);
  assert.deepEqual(readWorldActLane(faces, "agent-work").identities, [{
    identity: statement.id, owner: "@red-cup-engineering/a2a-engine", states: [{ state: TASK_STATE.SUBMITTED }],
  }]);
  assert.deepEqual(readWorldActLane(faces, "events").identities.map(entry => entry.states), [[{ state: "pending" }]]);
  assert.deepEqual(readWorldActLane(faces, "delegation").identities.map(entry => entry.states), [[{ state: "authorized" }]]);
  for (const lane of ["federation", "deltas", "settlement"]) {
    assert.deepEqual(readWorldActLane(faces, lane).identities, []);
  }
  // Authorized in one lane and submitted in another say nothing of completion in any.
  assert.equal(JSON.stringify(faces).includes(TASK_STATE.COMPLETED), false);
});

test("No lane's record carries the session, the nonce or the gateway's principal of the statement", async () => {
  const records = [
    worldAgentTask(pending),
    worldCallEvent({ source: SOURCE, outcome: pending, call }),
  ];
  for (const record of records) {
    const bytes = JSON.stringify(record);
    for (const withheld of [statement.session, statement.nonce, statement.subject]) {
      assert.equal(bytes.includes(withheld), false);
    }
  }
  // The premise names the subject it was shown for, and still no session or nonce.
  const premise = JSON.stringify(await delegated());
  assert.equal(premise.includes(statement.subject), true);
  for (const withheld of [statement.session, statement.nonce]) assert.equal(premise.includes(withheld), false);
});

test("The readings share one reading of a gateway statement: exactly its members, as text, under its own content address", () => {
  assert.equal(statement.kind, GATEWAY_STATEMENT_KIND);
  assert.deepEqual(Object.keys(statement).sort(), [...GATEWAY_STATEMENT_MEMBERS].sort());
  assert.equal(isGatewayStatement(statement), true);
  assert.equal(isGatewayStatement(structuredClone(statement)), true);
  assert.equal(GATEWAY_VERB.test(call.verb), true);

  const readdressed = changes => {
    const { id: _, ...said } = { ...statement, ...changes };
    return { ...said, id: semanticId(said) };
  };
  assert.equal(isGatewayStatement(readdressed({ world: "orchard" })), true);
  for (const changed of [
    { ...statement, world: "orchard" },
    { ...statement, id: ni("another statement") },
    { ...statement, id: "statement-1" },
    { ...statement, extra: "member" },
    readdressed({ kind: "feltos.world.gateway-observation" }),
    readdressed({ nonce: 7 }),
    (({ nonce: _, ...rest }) => rest)(statement),
    Object.entries(statement),
    JSON.stringify(statement),
    null,
    undefined,
  ]) {
    assert.equal(isGatewayStatement(changed), false);
  }
  // A member the statement does not hold itself is not read from Object.prototype.
  const { nonce: _, ...short } = statement;
  Object.prototype.nonce = statement.nonce;
  try {
    assert.equal(isGatewayStatement(short), false);
  } finally {
    delete Object.prototype.nonce;
  }
});

test("The readings share one reading of a gateway outcome: exactly the members of one outcome for its state", () => {
  const result = { state: "completed" };
  const reply = ni("reply");
  for (const outcome of [
    { state: "not-submitted", reason: "the entrance refused" },
    { state: "pending", handle },
    { state: "indeterminate", handle },
    { state: "indeterminate", handle, reason: "the port did not answer" },
    { state: "indeterminate", handle, reply, result },
    { state: "terminal", handle, reply, result },
  ]) {
    const read = gatewayOutcome(outcome);
    assert.deepEqual({ ...read }, outcome);
    assert.equal(Object.getPrototypeOf(read), null);
  }
  for (const outcome of [
    { state: "pending" },
    { state: "pending", handle, reason: "late" },
    { state: "pending", handle, reply, result },
    { state: "terminal", handle },
    { state: "terminal", handle, reply },
    { state: "not-submitted", handle },
    { state: "completed", handle, reply, result },
    { state: 7, handle },
    { handle },
    [pending],
    "pending",
    null,
    undefined,
  ]) {
    assert.equal(gatewayOutcome(outcome), null);
  }
  // Each member is read once.
  let reads = 0;
  const counted = { handle, get state() { reads += 1; return "pending"; } };
  assert.equal(gatewayOutcome(counted).state, "pending");
  assert.equal(reads, 1);
});

test("A reference is an ni name or one HTTPS URL in the URL standard's spelling, for a receipt and for evidence alike", () => {
  for (const reference of [
    "https://world.example/", "https://world.example/receipts/1?of=task#first", "https://[2001:db8::1]/receipts/1",
  ]) {
    assert.equal(isHttpsReference(reference), true);
    assert.equal(isNamedReference(reference), true);
  }
  assert.equal(isNamedReference(ni("receipt")), true);
  assert.equal(isHttpsReference(ni("receipt")), false);
  for (const reference of [
    "http://world.example/", "https://world.example", "https://WORLD.example/", "https://world.example:443/",
    "https://alice@world.example/", "https://:secret@world.example/", "https://world.example/a/../b",
    "https://world.example/ receipts", "ni:///md5;" + "A".repeat(43), "urn:uuid:6e8bc430-9c3a-11d9-9669-0800200c9a66",
    "", null, 7, { href: "https://world.example/" },
  ]) {
    assert.equal(isNamedReference(reference), false);
  }
});

test("An optional member is read only when the record holds it itself, in every reading that has one", () => {
  const inherited = (member, value, read) => {
    Object.defineProperty(Object.prototype, member, { value, configurable: true, enumerable: true, writable: true });
    try {
      return read();
    } finally {
      delete Object.prototype[member];
    }
  };
  const task = inherited("contextId", "inherited-context", () => worldAgentTask(pending));
  assert.equal(Object.hasOwn(task, "contextId"), false);
  assert.deepEqual(task, worldAgentTask(pending));

  const capability = inherited("exact", true, () => worldOperationCapability({ account: ACCOUNT, statement, call }));
  assert.equal(Object.hasOwn(capability.nb, "call"), false);
  assert.deepEqual(capability, worldOperationCapability({ account: ACCOUNT, statement, call }));

  const act = inherited("dimension", "inherited", () => worldAct({ world: "meadow", native: { kind: "gateway-call", id: statement.id } }));
  assert.equal(Object.hasOwn(act, "dimension"), false);
});

const PROTOCOL = resolve(dirname(fileURLToPath(import.meta.url)), "../src/protocol");
const imports = file => [...readFileSync(file, "utf8").matchAll(/^(?:import|export)\b[^;]*?\bfrom\s+"([^"]+)"/gmu)]
  .map(([, specifier]) => specifier);

/** Every package a module needs to load: its own imports and those of every MOOSE module it imports. */
function closure(entry) {
  const packages = new Set();
  const seen = new Set();
  const pending_ = [resolve(PROTOCOL, entry)];
  while (pending_.length > 0) {
    const file = pending_.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const specifier of imports(file)) {
      if (specifier.startsWith(".")) pending_.push(resolve(dirname(file), specifier));
      else packages.add(specifier);
    }
  }
  return [...packages];
}

test("Only the world agent readings need the A2A owner: every other protocol entry loads on a node without it", () => {
  const needsA2a = entry => closure(entry).some(name => name.startsWith("@red-cup-engineering/a2a-engine"));
  assert.equal(needsA2a("operation-agent.mjs"), true);
  for (const entry of ["world-act.mjs", "delegated-admission.mjs", "occurrence-event.mjs", "node-profile.mjs"]) {
    assert.equal(needsA2a(entry), false, entry);
  }
});

test("The protocol modules import only their owners and MOOSE, and hold no clock, randomness, timer, network or file reading", () => {
  const OWNERS = [
    "@red-cup-engineering/json-engine",
    "@red-cup-engineering/semiotic-content-address-system",
    "@red-cup-engineering/a2a-engine",
  ];
  const files = readdirSync(PROTOCOL).filter(name => name.endsWith(".mjs"));
  assert.deepEqual(files.sort(), [
    "delegated-admission.mjs", "gateway-reading.mjs", "node-profile.mjs", "occurrence-event.mjs",
    "operation-agent.mjs", "reference.mjs", "world-act.mjs", "world-agent-names.mjs",
  ]);
  for (const name of files) {
    const source = readFileSync(resolve(PROTOCOL, name), "utf8");
    for (const specifier of imports(resolve(PROTOCOL, name))) {
      const own = specifier.startsWith("./") || specifier === "../world-gateway.mjs" || specifier === "../source-page-routes.mjs";
      assert.equal(own || OWNERS.some(owner => specifier === owner || specifier.startsWith(owner + "/")), true,
        `${name} imports ${specifier}`);
    }
    // No UCAN package is imported anywhere: the UCAN owner's verifier is handed in by the host.
    assert.equal(/ucan/iu.test(imports(resolve(PROTOCOL, name)).join(" ")), false, name);
    assert.equal(
      /\bDate\.now\b|\bnew Date\b|\bperformance\b|\bMath\.random\b|\brandomUUID\b|\bsetTimeout\b|\bsetInterval\b|\bfetch\s*\(|\bprocess\.|\bimport\s*\(/u
        .test(source),
      false, name);
  }
});
