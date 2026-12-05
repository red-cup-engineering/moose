import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import test from "node:test";
import {
  messageFromJson,
  messageToJson,
  partToJson,
  taskFromJson,
  taskToJson,
} from "@red-cup-engineering/a2a-engine/json-wire";
import {
  agentCardSignatureEvidence,
  canonicalizeAgentCard,
  ephemeralAgentCardSigning,
} from "@red-cup-engineering/a2a-engine/signed-agent-card";
import {
  A2A_PROTOCOL_VERSION,
  A2A_V1_TASK_STATES,
  ROLE_AGENT,
  ROLE_USER,
  TASK_STATE,
  admitA2AV1Message,
  admitA2AV1Task,
  isFinalTaskState,
} from "@red-cup-engineering/a2a-engine/v1-core";
import { canonicalJson, isJsonValue } from "@red-cup-engineering/json-engine";
import { isNiUri, semanticId } from "@red-cup-engineering/semiotic-content-address-system";
import {
  WORLD_GATEWAY_LIMITS,
  createWorldGateway,
  worldGatewayBinding,
  worldGatewayCatalogue,
} from "../src/world-gateway.mjs";
import {
  WORLD_AGENT_EXTENSION,
  WORLD_AGENT_LIMITS,
  WORLD_AGENT_PROFILE,
  selectWorldOperation,
  worldAgentCard,
  worldAgentTask,
} from "../src/protocol/operation-agent.mjs";
import { worldAct } from "../src/protocol/world-act.mjs";

const ni = name => semanticId({ fixture: name });

// The installed owner catalogue. An installed operation holds more than its
// address, verb and description: here, as in a World library, its behaviour.
const look = {
  ref: ni("operation look"),
  verb: "look",
  description: "Read what the caller's Thing perceives in a direction.",
  perform: () => undefined,
};
const give = {
  ref: ni("operation give"),
  verb: "give",
  description: "Hand one carried Thing to another Thing in the same Area.",
  perform: () => undefined,
};
const operations = [look, give];
const declaration = {
  world: "meadow",
  state: ni("state authority"),
  issuer: "https://gateway.example/actors/gateway",
  recipient: "https://world.example/actors/meadow",
  catalogue: worldGatewayCatalogue(operations),
};
const binding = worldGatewayBinding(declaration);
const cardOptions = {
  actor: "https://world.example/actors/meadow",
  name: "Meadow",
  description: "The operations the Meadow World installs.",
  version: "1.0.0",
  interface: { url: "https://world.example/a2a/jsonrpc", protocolBinding: "JSONRPC" },
  binding,
  operations,
};

// What the native result holds and no Task may carry. The last is the part the session and the hand share: MOOSE
// copies nothing from the native result, so no Task read through this file's own interpreter holds it either.
const SESSION = "harness:lantern-41";
const HAND = "session:lantern-41";
const BEARER = "bearer-7c1f-not-for-disclosure";
const context = { principal: { subject: "did:example:alice" }, session: SESSION };
const REPLY = ni("native reply");
const call = { verb: "look", operation: look.ref, input: { toward: "north" } };
const seen = { state: "completed", seen: ["a lantern", "a gate"] };

/** The native result the execution body retains, as ./world-gateway checks it. */
function nativeResult(statement, body, hand = HAND) {
  return {
    ...body,
    subjectBinding: statement.id,
    executor: statement.subject,
    hand,
    requester: statement.issuer,
    service: {
      kind: "world-gateway",
      binding: statement.binding,
      world: statement.world,
      state: statement.state,
      session: statement.session,
      bearer: BEARER,
    },
  };
}

/**
 * A double of the native request and reply port, as ./world-gateway calls it.
 * `custody` is what `send` does with the request: "sent" retains it,
 * "uncertain" admits it and then loses its acknowledgement, and "stalled"
 * never reaches admission until the test releases it. `answer` is the native
 * result body the execution body has retained, if any, and `hand` is the hand
 * the World recognized for the admitted session.
 */
function nativePort({ custody = "sent", answer, hand = HAND } = {}) {
  const stalled = Promise.withResolvers();
  const port = {
    sends: 0,
    answer,
    statement: undefined,
    release: stalled.resolve,
    prepare: request => ({ requestNi: ni(`request ${request.requestKey}`), recipient: request.address }),
    async send(request) {
      port.sends += 1;
      port.statement = request.subjectBinding;
      if (custody === "stalled") await stalled.promise;
      request.admit();
      if (custody === "uncertain") throw new Error("the native transport lost its acknowledgement");
      return {
        id: "submission-1",
        request: ni(`native ${request.requestKey}`),
        recipient: request.address,
        requestNi: request.retention.requestNi,
      };
    },
    recover: async () => undefined,
    result: async ({ submission }) => port.answer === undefined ? undefined : {
      request: submission.request,
      recipient: submission.recipient,
      reply: REPLY,
      result: nativeResult(port.statement, port.answer, hand),
    },
  };
  return port;
}

/** The real gateway over the doubled port, with its clock and nonce handed in. */
function gateway(port, waitMs = 1000, bound = declaration) {
  return createWorldGateway({
    binding: () => bound,
    port,
    identifier: "meadow-gateway",
    now: () => "2026-12-05T00:00:00.000Z",
    nonce: () => "nonce-1",
    waitMs,
  });
}

/** One real invocation. `session` and `hand` are another admitted session, `bound` another World's declaration. */
async function invoked({ custody, answer, waitMs, session = SESSION, hand = HAND, bound = declaration } = {}) {
  const port = nativePort({ custody, answer, hand });
  const outcome = await gateway(port, waitMs, bound).invoke(call, { ...context, session });
  return { port, outcome };
}

/** A World's own interpreter: it says what its native result means and discloses only what it names. */
function interpret(result) {
  if (result.state === "completed") return { state: "completed", output: { seen: result.seen } };
  if (result.state === "refused") return { state: "rejected", output: { reason: result.reason } };
  return { state: "failed" };
}

/**
 * Every Task goes through the A2A owner: its wire codec leaves the Task as it
 * is, its Task admission accepts it, and its inward codec reads the Parts.
 * Returns the serialized wire Task.
 */
function ownerAdmits(task) {
  const wire = taskToJson(task);
  assert.deepEqual(wire, task);
  const serialized = JSON.stringify(wire);
  const admitted = admitA2AV1Task(JSON.parse(serialized));
  assert.equal(admitted.id, task.id);
  assert.equal(admitted.status.state, task.status.state);
  assert.deepEqual(taskToJson(taskFromJson(JSON.parse(serialized))), task);
  return serialized;
}

function carriesNoSecret(serialized) {
  for (const secret of [BEARER, HAND, SESSION, "lantern-41"]) {
    assert.equal(serialized.includes(secret), false, `the Task carries ${secret}`);
  }
}

function deeplyFrozen(value) {
  if (value === null || typeof value !== "object") return true;
  return Object.isFrozen(value) && Object.values(value).every(deeplyFrozen);
}

function refuses(attempt, name) {
  assert.throws(attempt, error => {
    assert.equal(error.name, name);
    assert.match(error.message, /^MOOSE /u);
    return true;
  });
}

/** An unfrozen copy of a gateway outcome with one change, to present what the gateway never returned. */
function changed(outcome, change) {
  const copy = structuredClone(outcome);
  change(copy);
  return copy;
}

/** A statement with a correct content address over content the gateway never admitted. */
function readdressed(statement, change) {
  const { id, ...said } = statement;
  const other = { ...said, ...change };
  return { ...other, id: semanticId(other) };
}

test("A World's Agent Card lists exactly the installed operation catalogue of its gateway binding, by operation address", () => {
  const card = worldAgentCard(cardOptions);
  const byAddress = [look, give].sort((left, right) => left.ref < right.ref ? -1 : 1);

  assert.deepEqual(card.skills, byAddress.map(operation => ({
    id: operation.ref,
    name: operation.verb,
    description: operation.description,
    tags: [WORLD_AGENT_PROFILE],
    inputModes: ["application/json"],
    outputModes: ["application/json"],
  })));
  assert.equal(worldGatewayCatalogue(card.skills.map(skill => ({ ref: skill.id }))), binding.catalogue);
  assert.deepEqual(card.defaultInputModes, ["application/json"]);
  assert.deepEqual(card.defaultOutputModes, ["application/json"]);
  assert.deepEqual(card.supportedInterfaces, [{
    url: "https://world.example/a2a/jsonrpc",
    protocolBinding: "JSONRPC",
    protocolVersion: A2A_PROTOCOL_VERSION,
  }]);
  assert.equal(card.name, "Meadow");
  assert.equal(card.description, "The operations the Meadow World installs.");
  assert.equal(card.version, "1.0.0");
  assert.equal(Object.hasOwn(card, "signatures"), false);
  assert.equal(isJsonValue(card), true);
  assert.equal(deeplyFrozen(card), true);

  // The card is a reading of the catalogue, not of the order it was installed in.
  assert.equal(
    canonicalJson(worldAgentCard({ ...cardOptions, operations: [give, look] })),
    canonicalJson(card),
  );
  assert.equal(operations[0], look);
});

test("The card names the one ActivityPub Actor and claims neither streaming nor push notifications", () => {
  const { capabilities } = worldAgentCard(cardOptions);

  assert.equal(capabilities.streaming, false);
  assert.equal(capabilities.pushNotifications, false);
  assert.deepEqual(Object.keys(capabilities).sort(), ["extensions", "pushNotifications", "streaming"]);
  assert.deepEqual(capabilities.extensions, [{
    uri: WORLD_AGENT_EXTENSION,
    params: {
      profile: "moose.world-agent.v1",
      actor: "https://world.example/actors/meadow",
      world: "meadow",
      state: declaration.state,
      binding: binding.id,
      catalogue: binding.catalogue,
    },
  }]);
  assert.equal(WORLD_AGENT_PROFILE, "moose.world-agent.v1");
  assert.equal(isNiUri(WORLD_AGENT_EXTENSION), true);
  assert.equal(WORLD_AGENT_EXTENSION, semanticId({ profile: WORLD_AGENT_PROFILE }));
});

test("A catalogue that differs from the binding refuses", () => {
  const dig = { ref: ni("operation dig"), verb: "dig", description: "Open the ground." };
  const elsewhere = worldGatewayBinding({ ...declaration, catalogue: worldGatewayCatalogue([look]) });

  refuses(() => worldAgentCard({ ...cardOptions, operations: [look] }), "TypeError");
  refuses(() => worldAgentCard({ ...cardOptions, operations: [look, give, dig] }), "TypeError");
  refuses(() => worldAgentCard({ ...cardOptions, operations: [look, dig] }), "TypeError");
  refuses(() => worldAgentCard({ ...cardOptions, binding: elsewhere }), "TypeError");
  assert.deepEqual(
    worldAgentCard({ ...cardOptions, binding: elsewhere, operations: [look] }).skills.map(skill => skill.id),
    [look.ref],
  );

  // The gateway owner refuses a catalogue that is empty or repeats an address.
  refuses(() => worldAgentCard({ ...cardOptions, operations: [] }), "TypeError");
  refuses(() => worldAgentCard({ ...cardOptions, operations: [look, give, look] }), "TypeError");
  assert.throws(
    () => worldAgentCard({ ...cardOptions, operations: [look, look] }),
    error => error.cause instanceof TypeError && /unique/u.test(error.cause.message),
  );
});

test("An operation without a description refuses", () => {
  const { description, ...undescribed } = give;
  const catalogueOf = installed => worldGatewayBinding({ ...declaration, catalogue: worldGatewayCatalogue(installed) });

  for (const operation of [undescribed, { ...give, description: "" }, { ...give, description: "  " },
    { ...give, description: 7 }, { ...give, description: null }]) {
    const installed = [look, operation];
    refuses(() => worldAgentCard({ ...cardOptions, binding: catalogueOf(installed), operations: installed }), "TypeError");
  }
  const verbose = [look, { ...give, description: "d".repeat(WORLD_AGENT_LIMITS.descriptionBytes + 1) }];
  refuses(() => worldAgentCard({ ...cardOptions, binding: catalogueOf(verbose), operations: verbose }), "RangeError");
});

test("The card refuses a binding its owner did not form, an Actor or interface that is not canonical HTTPS, and an unbounded reading", () => {
  const { id, ...unaddressed } = binding;

  refuses(() => worldAgentCard(), "TypeError");
  refuses(() => worldAgentCard({ ...cardOptions, streaming: true }), "TypeError");
  refuses(() => worldAgentCard({ ...cardOptions, binding: declaration }), "TypeError");
  refuses(() => worldAgentCard({ ...cardOptions, binding: unaddressed }), "TypeError");
  refuses(() => worldAgentCard({ ...cardOptions, binding: { ...binding, id: ni("another binding") } }), "TypeError");
  refuses(() => worldAgentCard({ ...cardOptions, binding: { ...binding, kind: "moose.world.gateway-binding" } }), "TypeError");
  refuses(() => worldAgentCard({ ...cardOptions, binding: { ...binding, world: "orchard" } }), "TypeError");
  assert.throws(
    () => worldAgentCard({ ...cardOptions, binding: { ...binding, recipient: binding.issuer } }),
    error => error instanceof TypeError && /^MOOSE /u.test(error.message) && error.cause instanceof TypeError,
  );
  // Whatever the gateway owner throws for a presented binding is MOOSE's refusal, with that error as the cause.
  const unreadable = { toString() { throw new Error("the state authority cannot be read"); } };
  assert.throws(
    () => worldAgentCard({ ...cardOptions, binding: { ...binding, state: unreadable } }),
    error => error instanceof TypeError && /^MOOSE /u.test(error.message) &&
      error.cause.message === "the state authority cannot be read",
  );

  for (const actor of ["http://world.example/actors/meadow", "https://user:secret@world.example/actors/meadow",
    "https://world.example/actors/meadow?as=other", "https://world.example/actors/meadow#main",
    "https://WORLD.example/actors/meadow", "meadow", undefined]) {
    refuses(() => worldAgentCard({ ...cardOptions, actor }), "TypeError");
  }
  for (const agentInterface of [undefined, "https://world.example/a2a/jsonrpc", { url: "https://world.example/a2a" },
    { url: "http://world.example/a2a", protocolBinding: "JSONRPC" },
    { url: "https://world.example/a2a", protocolBinding: "" },
    { url: "https://world.example/a2a", protocolBinding: "JSONRPC", protocolVersion: "0.3" }]) {
    refuses(() => worldAgentCard({ ...cardOptions, interface: agentInterface }), "TypeError");
  }
  for (const member of ["name", "description", "version"]) {
    refuses(() => worldAgentCard({ ...cardOptions, [member]: "" }), "TypeError");
    refuses(() => worldAgentCard({ ...cardOptions, [member]: "\ud800" }), "TypeError");
    refuses(() => worldAgentCard({ ...cardOptions, [member]: "n".repeat(WORLD_AGENT_LIMITS.descriptionBytes + 1) }), "RangeError");
  }

  refuses(() => worldAgentCard({ ...cardOptions, operations: { look } }), "TypeError");
  refuses(() => worldAgentCard({ ...cardOptions, operations: [look, null] }), "TypeError");
  refuses(() => worldAgentCard({ ...cardOptions, operations: [look, { ...give, ref: "give" }] }), "TypeError");
  refuses(() => worldAgentCard({ ...cardOptions, operations: [look, { ...give, verb: "Give It" }] }), "TypeError");
  refuses(() => worldAgentCard({
    ...cardOptions,
    operations: [look, { ...give, verb: "g".repeat(WORLD_AGENT_LIMITS.verbBytes + 1) }],
  }), "RangeError");
  refuses(() => worldAgentCard({
    ...cardOptions,
    operations: Array.from({ length: WORLD_AGENT_LIMITS.operations + 1 }, () => look),
  }), "RangeError");
});

test("The A2A owner signs the card MOOSE returns, and the signature covers that card", () => {
  const card = worldAgentCard(cardOptions);
  const signing = ephemeralAgentCardSigning("https://world.example", "meadow");
  const signed = signing.sign(card);
  const { signatures, ...body } = signed;

  assert.deepEqual(body, card);
  assert.equal(signatures.length, 1);
  const publicKey = createPublicKey({ key: signing.jwks.keys[0], format: "jwk" });
  const covered = value => Buffer.from(
    `${signatures[0].protected}.${Buffer.from(canonicalizeAgentCard(value)).toString("base64url")}`);
  const signature = Buffer.from(signatures[0].signature, "base64url");
  assert.equal(verify(null, covered(signed), publicKey, signature), true);
  assert.equal(verify(null, covered(card), publicKey, signature), true);
  assert.equal(verify(null, covered({ ...card, skills: card.skills.slice(1) }), publicKey, signature), false);

  const evidence = agentCardSignatureEvidence(signed);
  assert.equal(isNiUri(evidence.card), true);
  assert.equal(evidence.kid, signing.kid);
  assert.equal(evidence.jwks, "https://world.example/.well-known/jwks.json");
});

test("A wire Message the A2A owner admits selects exactly one installed World operation, and the gateway takes that call", async () => {
  const wire = {
    messageId: "message-1",
    role: ROLE_USER,
    contextId: "context-1",
    extensions: [WORLD_AGENT_EXTENSION],
    parts: [{ data: { operation: look.ref, verb: "look", input: { toward: "north" } } }],
  };
  admitA2AV1Message(wire);
  const admitted = messageFromJson(wire);
  assert.deepEqual(admitted.parts, [{ content: { $case: "data", value: wire.parts[0].data } }]);

  const selection = selectWorldOperation(admitted, { operations });
  assert.deepEqual(selection, {
    call: { verb: "look", operation: look.ref, input: { toward: "north" } },
    messageId: "message-1",
    contextId: "context-1",
  });
  assert.equal(deeplyFrozen(selection), true);
  assert.equal(Object.isFrozen(wire.parts[0].data.input), false);

  // The plain wire form reads the same, and a Message without a context has none.
  assert.deepEqual(selectWorldOperation(wire, { operations }), selection);
  const { contextId, extensions, ...bare } = wire;
  assert.deepEqual(selectWorldOperation(messageFromJson(bare), { operations }), {
    call: selection.call,
    messageId: "message-1",
  });

  const port = nativePort({ answer: seen });
  const outcome = await gateway(port).invoke(selection.call, context);
  assert.equal(outcome.state, "terminal");
  const task = worldAgentTask(outcome, { interpret, contextId: selection.contextId });
  assert.equal(task.contextId, "context-1");
  assert.equal(task.status.state, TASK_STATE.COMPLETED);
  carriesNoSecret(ownerAdmits(task));
});

test("Any other Part, a second Part, another role or an unknown operation refuses, and nothing is dropped", () => {
  const value = { operation: look.ref, verb: "look", input: {} };
  const message = parts => ({ messageId: "message-2", role: ROLE_USER, parts });
  const select = candidate => () => selectWorldOperation(candidate, { operations });
  assert.deepEqual(select(message([{ data: value }]))().call, { verb: "look", operation: look.ref, input: {} });

  // Parts the A2A owner admits and this reading does not.
  for (const parts of [
    [{ text: "look north" }],
    [{ url: "https://world.example/look" }],
    [{ raw: "bG9vaw==" }],
    [{ data: value }, { data: value }],
    [{ data: value }, { text: "please" }],
    [{ data: value, metadata: { trace: "1" } }],
    [{ data: value, mediaType: "application/json" }],
    [{ data: value, filename: "call.json" }],
  ]) {
    refuses(select(messageFromJson(message(parts))), "TypeError");
    refuses(select(message(parts)), "TypeError");
  }
  // The A2A owner's codec is the one reading of a Part. Whatever it gives as one bare data Part selects the call:
  // its internal union is its own to police.
  for (const part of [{ content: { $case: "data", value } }, { content: { $case: "data", value, extra: true } }]) {
    assert.deepEqual(partToJson(part), { data: value });
    assert.deepEqual(select(message([part]))().call, { verb: "look", operation: look.ref, input: {} });
  }
  // What it gives as anything else is not read.
  for (const part of [{ content: { $case: "text", value: "look" } }, { kind: "data", data: value }]) {
    assert.equal(Object.keys(partToJson(part)).join() === "data", false);
    refuses(select(message([part])), "TypeError");
  }
  // What it refuses is MOOSE's refusal, with the owner's own refusal as the cause.
  for (const parts of [[{ content: { $case: "data" } }], [{ content: value }], [value], [[value]], [null],
    [{ data: value, text: "look" }], [{ content: { $case: "data", value }, data: value }], [], { data: value }]) {
    assert.throws(select(message(parts)), error => {
      assert.equal(error.name, "TypeError");
      assert.match(error.message, /^MOOSE /u);
      assert.match(error.cause.message, /^A2A /u);
      return true;
    });
  }

  // The data value is exactly operation, verb and input, for an installed operation.
  const dig = ni("operation dig");
  for (const data of [
    { operation: look.ref, verb: "look" },
    { ...value, session: SESSION },
    { ...value, operation: dig },
    { ...value, verb: "give" },
    { ...value, operation: give.ref },
    { ...value, operation: "look" },
    "look",
    [look.ref, "look", {}],
  ]) {
    refuses(select(messageFromJson(message([{ data }]))), "TypeError");
  }
  refuses(select(message([{ data: { ...value, input: undefined } }])), "TypeError");
  refuses(select(message([{ data: { ...value, input: { at: new Date(0) } } }])), "TypeError");

  // The Message itself: the role, and every member this reading does not carry.
  refuses(select({ ...message([{ data: value }]), role: ROLE_AGENT }), "TypeError");
  refuses(select({ ...message([{ data: value }]), role: "user" }), "TypeError");
  for (const extra of [{ taskId: "task-1" }, { referenceTaskIds: ["task-1"] }, { metadata: { bearer: BEARER } },
    { extensions: [ni("another extension")] }, { extensions: [WORLD_AGENT_EXTENSION, WORLD_AGENT_EXTENSION] },
    { extensions: WORLD_AGENT_EXTENSION }, { contextId: " " }, { contextId: 7 }, { messageId: "" }, { messageId: " " },
    { messageId: 7 }]) {
    refuses(select({ ...message([{ data: value }]), ...extra }), "TypeError");
  }
  refuses(select(undefined), "TypeError");
  refuses(select({ ...message([{ data: value }]), messageId: "m".repeat(WORLD_AGENT_LIMITS.textBytes + 1) }), "RangeError");

  // The installed catalogue is read as the card reads it.
  refuses(() => selectWorldOperation(message([{ data: value }])), "TypeError");
  refuses(() => selectWorldOperation(message([{ data: value }]), { operations: [] }), "TypeError");
  refuses(() => selectWorldOperation(message([{ data: value }]), { operations, binding }), "TypeError");
  refuses(() => selectWorldOperation(message([{ data: value }]), {
    operations: Array.from({ length: WORLD_AGENT_LIMITS.operations + 1 }, () => look),
  }), "RangeError");
});

test("A member the A2A owner left at its empty default reads as absent, and the same member with content refuses", () => {
  const value = { operation: look.ref, verb: "look", input: { toward: "north" } };
  const bare = { messageId: "message-4", role: ROLE_USER, parts: [{ data: value }] };
  const select = candidate => () => selectWorldOperation(candidate, { operations });
  const selection = select(bare)();

  // The shape the A2A owner forms and stores: its internal Part union, and every unset member at its default.
  const filled = {
    messageId: "message-4",
    contextId: "",
    taskId: "",
    role: ROLE_USER,
    parts: [{ content: { $case: "data", value }, metadata: {}, filename: "", mediaType: "" }],
    metadata: {},
    extensions: [],
    referenceTaskIds: [],
  };
  assert.deepEqual(messageToJson(filled), {
    ...filled,
    parts: [{ metadata: {}, filename: "", mediaType: "", data: value }],
  });
  assert.deepEqual(select(filled)(), selection);
  assert.deepEqual(Object.keys(selection), ["call", "messageId"]);
  assert.deepEqual(select(admitA2AV1Message({ ...bare, metadata: {}, extensions: [], referenceTaskIds: [] }))(), selection);

  // Each default alone carries nothing ...
  for (const unset of [{ contextId: "" }, { taskId: "" }, { metadata: {} }, { extensions: [] }, { referenceTaskIds: [] }]) {
    assert.deepEqual(select({ ...bare, ...unset })(), selection);
  }
  for (const unset of [{ metadata: {} }, { filename: "" }, { mediaType: "" }]) {
    assert.deepEqual(select({ ...bare, parts: [{ data: value, ...unset }] })(), selection);
  }
  // ... and the same member with content is something this reading does not carry.
  for (const set of [{ taskId: "task-1" }, { metadata: { trace: "1" } }, { referenceTaskIds: ["task-1"] },
    { extensions: [ni("another extension")] }]) {
    refuses(select({ ...filled, ...set }), "TypeError");
  }
  for (const set of [{ metadata: { trace: "1" } }, { filename: "call.json" }, { mediaType: "application/json" }]) {
    refuses(select({ ...filled, parts: [{ ...filled.parts[0], ...set }] }), "TypeError");
  }
  assert.equal(select({ ...filled, contextId: "context-4" })().contextId, "context-4");

  // Only the owner's own defaults are read so: not a member this reading carries, and not a member it does not know.
  for (const other of [{ messageId: "" }, { role: "" }, { trace: "" }, { trace: {} }, { trace: [] }]) {
    refuses(select({ ...bare, ...other }), "TypeError");
  }
  refuses(select({ ...bare, parts: [{ data: value, trace: "" }] }), "TypeError");
  // Inside the data value nothing is a default: an empty input is the input, and an empty extra member is extra.
  assert.deepEqual(select({ ...bare, parts: [{ data: { ...value, input: {} } }] })().call.input, {});
  assert.equal(select({ ...bare, parts: [{ data: { ...value, input: "" } }] })().call.input, "");
  refuses(select({ ...bare, parts: [{ data: { ...value, note: "" } }] }), "TypeError");
});

test("A Message is bounded as a whole before the A2A owner reads it, with room for one call input at the gateway's limit", () => {
  const select = candidate => () => selectWorldOperation(candidate, { operations });
  const bare = {
    messageId: "message-5",
    role: ROLE_USER,
    parts: [{ data: { operation: look.ref, verb: "look", input: {} } }],
  };
  assert.equal(WORLD_AGENT_LIMITS.messageBytes, 2 * WORLD_GATEWAY_LIMITS.inputBytes);

  // The largest Message this reading carries, in the owner's default-filled shape, fits.
  const atLimit = "x".repeat(WORLD_GATEWAY_LIMITS.inputBytes - 2);
  const largest = {
    messageId: "m".repeat(WORLD_AGENT_LIMITS.textBytes),
    contextId: "c".repeat(WORLD_AGENT_LIMITS.textBytes),
    taskId: "",
    role: ROLE_USER,
    parts: [{
      content: { $case: "data", value: { operation: look.ref, verb: "look", input: atLimit } },
      metadata: {},
      filename: "",
      mediaType: "",
    }],
    metadata: {},
    extensions: [WORLD_AGENT_EXTENSION],
    referenceTaskIds: [],
  };
  assert.equal(select(largest)().call.input, atLimit);

  // Past the bound the refusal is a size refusal, wherever the excess is, and the JSON owner stops at the first
  // bound it meets: it does not sort a million member names or walk a million elements to learn they are too many.
  const past = WORLD_AGENT_LIMITS.messageBytes + 1;
  const oversized = (candidate, code) => assert.throws(select(candidate), error => {
    assert.equal(error.name, "RangeError");
    assert.match(error.message, /^MOOSE /u);
    assert.equal(error.cause.code, code);
    return true;
  });
  const wide = Object.fromEntries(Array.from({ length: past }, (_, index) => [`member-${index}`, 0]));
  oversized({ ...bare, metadata: wide }, "object-member-limit");
  oversized({ ...bare, parts: [{ data: { operation: look.ref, verb: "look", input: wide } }] }, "object-member-limit");
  oversized({ ...bare, referenceTaskIds: Array.from({ length: past }, () => "task-1") }, "array-length-limit");
  oversized({ ...bare, metadata: { note: "n".repeat(past) } }, "string-limit");
  oversized({ ...bare, metadata: { ["n".repeat(past)]: 0 } }, "key-limit");
  oversized({ ...bare, metadata: { note: "n".repeat(WORLD_AGENT_LIMITS.messageBytes - 2) } }, "canonical-limit");
  // A text longer than the bound is refused for its size before it is read at all.
  refuses(select("\ud800".repeat(past)), "RangeError");
  refuses(select("\ud800"), "TypeError");
});

test("A call input is bounded by the gateway's own input limit", () => {
  const message = input => ({
    messageId: "message-3",
    role: ROLE_USER,
    parts: [{ data: { operation: look.ref, verb: "look", input } }],
  });
  // A JSON string of n characters is n + 2 bytes of canonical JSON.
  const atLimit = "x".repeat(WORLD_GATEWAY_LIMITS.inputBytes - 2);

  assert.equal(selectWorldOperation(message(atLimit), { operations }).call.input, atLimit);
  refuses(() => selectWorldOperation(message(`${atLimit}x`), { operations }), "RangeError");
});

test("Work that was never submitted yields no Task", async () => {
  const { port, outcome } = await invoked({ custody: "stalled", waitMs: 1 });
  assert.equal(outcome.state, "not-submitted");
  assert.equal(Object.hasOwn(outcome, "handle"), false);

  assert.equal(worldAgentTask(outcome), null);
  assert.equal(worldAgentTask(outcome, { interpret, contextId: "context-1" }), null);
  refuses(() => worldAgentTask({ state: "not-submitted" }), "TypeError");
  refuses(() => worldAgentTask({ state: "not-submitted", reason: "" }), "TypeError");
  refuses(() => worldAgentTask({ ...outcome, handle: {} }), "TypeError");

  // The stopped attempt cannot retain or deliver later: the gateway refuses its admission.
  port.release();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(port.sends, 1);
});

test("A pending call reads as a submitted Task that has the statement's identity and is not final", async () => {
  const { outcome } = await invoked({ waitMs: 1 });
  assert.equal(outcome.state, "pending");
  const { statement, submission } = outcome.handle;
  const { id, ...said } = statement;

  const task = worldAgentTask(outcome, { contextId: "context-1" });
  assert.deepEqual(task, {
    id: statement.id,
    contextId: "context-1",
    status: { state: TASK_STATE.SUBMITTED },
    metadata: {
      act: worldAct({ world: "meadow", native: { kind: "gateway-call", id: statement.id } }),
      request: submission.requestNi,
    },
  });
  assert.equal(task.id, semanticId(said));
  assert.equal(isFinalTaskState(task.status.state), false);
  assert.equal(deeplyFrozen(task), true);
  assert.deepEqual(worldAgentTask(outcome, { contextId: "context-1", interpret }), task);
  assert.equal(Object.hasOwn(worldAgentTask(outcome), "contextId"), false);
  carriesNoSecret(ownerAdmits(task));
});

test("An indeterminate call reads as a non-final Task: working when the World is executing, unspecified otherwise", async () => {
  assert.equal(A2A_V1_TASK_STATES.includes("TASK_STATE_UNSPECIFIED"), true);

  // Native custody may have begun and is not observed.
  const uncertain = await invoked({ custody: "uncertain" });
  assert.equal(uncertain.outcome.state, "indeterminate");
  assert.equal(typeof uncertain.outcome.reason, "string");
  assert.equal(uncertain.outcome.handle.submission.request, undefined);
  const unobserved = worldAgentTask(uncertain.outcome);
  assert.equal(unobserved.status.state, "TASK_STATE_UNSPECIFIED");
  // The word is the A2A owner's: the one state it lists and its TASK_STATE record does not name.
  assert.deepEqual(
    A2A_V1_TASK_STATES.filter(state => !Object.values(TASK_STATE).includes(state)), [unobserved.status.state]);
  assert.deepEqual(Object.keys(unobserved.metadata), ["act", "request"]);

  // A later observation that still finds no custody reads the same, for the same Task.
  const stillUnobserved = await gateway(uncertain.port).observe(uncertain.outcome.handle, context);
  assert.equal(stillUnobserved.state, "indeterminate");
  assert.deepEqual(worldAgentTask(stillUnobserved), unobserved);
  const { reason, ...unreasoned } = uncertain.outcome;
  assert.deepEqual(worldAgentTask(unreasoned), unobserved);

  // The original started result is retained.
  const executing = await invoked({ answer: { state: "executing", step: 2 } });
  assert.equal(executing.outcome.state, "indeterminate");
  const working = worldAgentTask(executing.outcome, { interpret });
  assert.equal(working.status.state, TASK_STATE.WORKING);
  assert.equal(working.metadata.reply, REPLY);
  assert.equal(Object.hasOwn(working, "artifacts"), false);

  // The World itself does not know.
  const unknown = await invoked({ answer: { state: "indeterminate" } });
  assert.equal(unknown.outcome.state, "indeterminate");
  const unspecified = worldAgentTask(unknown.outcome, { interpret });
  assert.equal(unspecified.status.state, "TASK_STATE_UNSPECIFIED");
  assert.equal(Object.hasOwn(unspecified, "artifacts"), false);

  for (const task of [unobserved, working, unspecified]) {
    assert.equal(task.id, uncertain.outcome.handle.statement.id);
    assert.equal(isFinalTaskState(task.status.state), false);
    carriesNoSecret(ownerAdmits(task));
  }
});

test("A terminal result without an interpreter refuses, and the Task is final only as the World's own interpreter says", async () => {
  const { outcome } = await invoked({ answer: seen });
  assert.equal(outcome.state, "terminal");

  refuses(() => worldAgentTask(outcome), "TypeError");
  refuses(() => worldAgentTask(outcome, { contextId: "context-1" }), "TypeError");
  refuses(() => worldAgentTask(outcome, { interpret: "completed" }), "TypeError");
  refuses(() => worldAgentTask(outcome, { interpret, retry: true }), "TypeError");

  // The gateway's terminal is not a business outcome. Only these three words are one.
  for (const said of [{ state: "working" }, { state: "canceled" }, { state: "terminal" }, { state: "submitted" },
    { state: TASK_STATE.COMPLETED }, { state: "toString" }, { state: ["completed"] }, {}, { output: {} },
    { state: "completed", result: outcome.result }, "completed", null, undefined,
    Promise.resolve({ state: "completed" })]) {
    refuses(() => worldAgentTask(outcome, { interpret: () => said }), "TypeError");
  }
  refuses(() => worldAgentTask(outcome, { interpret: () => ({ state: "completed", output: { at: new Date(0) } }) }), "TypeError");

  let read;
  const states = { completed: TASK_STATE.COMPLETED, failed: TASK_STATE.FAILED, rejected: TASK_STATE.REJECTED };
  for (const [word, state] of Object.entries(states)) {
    const task = worldAgentTask(outcome, { interpret: result => { read = result; return { state: word }; } });
    assert.equal(task.status.state, state);
    assert.equal(isFinalTaskState(task.status.state), true);
    assert.equal(Object.hasOwn(task, "artifacts"), false);
    carriesNoSecret(ownerAdmits(task));
  }
  // The interpreter is handed the gateway's native result without its credentials: the hand, and the session and
  // bearer of its service. The rest is the World's to read.
  const { hand: _hand, service: { session: _session, bearer: _bearer, ...service }, ...rest } = outcome.result;
  assert.deepEqual(read, { ...rest, service });
  assert.equal(Object.isFrozen(read) && Object.isFrozen(read.service), true);
  carriesNoSecret(JSON.stringify(read));
  assert.throws(() => worldAgentTask(outcome, { interpret: () => { throw new Error("the World cannot read this"); } }),
    /the World cannot read this/u);

  const refused = await invoked({ answer: { state: "refused", reason: "the gate is locked" } });
  assert.equal(refused.outcome.state, "terminal");
  const rejected = worldAgentTask(refused.outcome, { interpret });
  assert.equal(rejected.status.state, TASK_STATE.REJECTED);
  assert.deepEqual(rejected.artifacts, [{ artifactId: REPLY, parts: [{ data: { reason: "the gate is locked" } }] }]);
  carriesNoSecret(ownerAdmits(rejected));
});

test("A terminal output becomes one Artifact named by the reply address, with its Part in A2A wire form", async () => {
  const { outcome } = await invoked({ answer: seen });
  const { statement, submission } = outcome.handle;

  const task = worldAgentTask(outcome, { interpret });
  assert.deepEqual(task, {
    id: statement.id,
    status: { state: TASK_STATE.COMPLETED },
    artifacts: [{ artifactId: REPLY, parts: [{ data: { seen: ["a lantern", "a gate"] } }] }],
    metadata: {
      act: worldAct({ world: "meadow", native: { kind: "gateway-call", id: statement.id } }),
      request: submission.requestNi,
      reply: REPLY,
    },
  });
  assert.equal(deeplyFrozen(task), true);

  // The Task holds its own frozen copy; what the interpreter returned stays the World's.
  const disclosure = { seen: ["a lantern"] };
  const copied = worldAgentTask(outcome, { interpret: () => ({ state: "completed", output: disclosure }) });
  assert.deepEqual(copied.artifacts[0].parts[0].data, disclosure);
  assert.equal(Object.isFrozen(disclosure) || Object.isFrozen(disclosure.seen), false);
  ownerAdmits(copied);

  // The A2A owner reads the wire Part into its own union; nothing was left internal.
  assert.deepEqual(taskFromJson(JSON.parse(ownerAdmits(task))).artifacts[0].parts, [
    { content: { $case: "data", value: { seen: ["a lantern", "a gate"] } } },
  ]);
  // Any JSON value is an output, and an absent one is no Artifact.
  for (const output of [null, false, 0, "", [], {}]) {
    const disclosed = worldAgentTask(outcome, { interpret: () => ({ state: "completed", output }) });
    assert.deepEqual(disclosed.artifacts, [{ artifactId: REPLY, parts: [{ data: output }] }]);
    ownerAdmits(disclosed);
  }
  const silent = worldAgentTask(outcome, { interpret: () => ({ state: "completed", output: undefined }) });
  assert.equal(Object.hasOwn(silent, "artifacts"), false);
  ownerAdmits(silent);
});

test("A Task is a reading of the gateway's own observation: the original request is observed again and never resent", async () => {
  const port = nativePort();
  const pending = await gateway(port, 1).invoke(call, context);
  assert.equal(pending.state, "pending");
  const submitted = worldAgentTask(pending, { interpret });

  // The execution body finishes. A fresh gateway observes the original handle.
  port.answer = seen;
  const terminal = await gateway(port).observe(pending.handle, context);
  assert.equal(terminal.state, "terminal");
  const completed = worldAgentTask(terminal, { interpret });

  assert.equal(completed.id, submitted.id);
  assert.equal(completed.id, pending.handle.statement.id);
  assert.deepEqual(completed.metadata.act, submitted.metadata.act);
  assert.equal(completed.metadata.request, submitted.metadata.request);
  assert.equal(submitted.status.state, TASK_STATE.SUBMITTED);
  assert.equal(completed.status.state, TASK_STATE.COMPLETED);
  carriesNoSecret(ownerAdmits(submitted));
  carriesNoSecret(ownerAdmits(completed));

  // Reading is not sending: the same outcome reads the same, and the port saw one request.
  assert.deepEqual(worldAgentTask(terminal, { interpret }), completed);
  assert.deepEqual(worldAgentTask(pending), submitted);
  assert.equal(port.sends, 1);
});

test("No part of the Task carries the session, the hand or the bearer", async () => {
  const { outcome } = await invoked({ answer: seen });
  const native = JSON.stringify(outcome.result);
  for (const secret of [BEARER, HAND, SESSION]) assert.equal(native.includes(secret), true);
  assert.equal(JSON.stringify(outcome.handle).includes(SESSION), true);

  const task = worldAgentTask(outcome, { interpret, contextId: "context-1" });
  carriesNoSecret(ownerAdmits(task));
  carriesNoSecret(canonicalJson(task));
  assert.equal(JSON.stringify(task).includes(context.principal.subject), false);

  // The interpreter is handed none of the three, so what it was given discloses none of them.
  for (const given of [result => result, result => result.service]) {
    const disclosed = worldAgentTask(outcome, { interpret: result => ({ state: "completed", output: given(result) }) });
    carriesNoSecret(ownerAdmits(disclosed));
  }
  // A World that holds them elsewhere and would disclose the native result, or any part that holds them, is refused.
  const native_ = outcome.result;
  for (const leak of [
    () => native_,
    () => native_.service,
    () => ({ token: BEARER }),
    () => ({ note: `Bearer ${BEARER}` }),
    () => ({ [BEARER]: true }),
    () => [HAND],
    () => ({ nested: [{ session: SESSION }] }),
    () => `resume ${SESSION}`,
  ]) {
    refuses(() => worldAgentTask(outcome, { interpret: () => ({ state: "completed", output: leak() }) }), "TypeError");
    refuses(() => worldAgentTask(outcome, { interpret: () => ({ state: "failed", output: leak() }) }), "TypeError");
  }

  // A refusal names no part of the refused value. A secret used as a member name stays in the JSON owner's cause.
  assert.throws(
    () => worldAgentTask(outcome, {
      interpret: () => ({ state: "completed", output: { [BEARER]: undefined } }),
    }),
    error => {
      assert.equal(error.name, "TypeError");
      assert.equal(error.message, "MOOSE world agent task output must be a JSON value");
      assert.equal(error.cause.code, "invalid-json-value");
      assert.equal(error.cause.path.includes(BEARER), true);
      return true;
    },
  );
});

test("The native result must hold the statement's own session, code unit for code unit", async () => {
  const leak = () => ({ state: "completed", output: { resume: "harness:caf\u00e9-41" } });
  const { outcome } = await invoked({ answer: seen, session: "harness:caf\u00e9-41", hand: "session:caf\u00e9-41" });
  assert.equal(outcome.state, "terminal");
  refuses(() => worldAgentTask(outcome, { interpret: leak }), "TypeError");
  carriesNoSecret(ownerAdmits(worldAgentTask(outcome, { interpret })));

  // The content-address owner names NFC-equivalent spellings alike, so a respelled statement keeps its id. The
  // session is screened as the statement spells it, so a result that spells it otherwise is not this statement's.
  const respelled = changed(outcome, copy => {
    copy.handle.statement.session = copy.handle.statement.session.normalize("NFD");
  });
  const { id, ...said } = respelled.handle.statement;
  assert.notEqual(said.session, outcome.handle.statement.session);
  assert.equal(semanticId(said), id);
  refuses(() => worldAgentTask(respelled, { interpret: leak }), "TypeError");
  refuses(() => worldAgentTask(respelled, { interpret }), "TypeError");

  for (const change of [
    copy => { copy.result.service.session = "harness:another"; },
    copy => { delete copy.result.service.session; },
    copy => { delete copy.result.service; },
    copy => { copy.result.service = [copy.result.service]; },
  ]) {
    refuses(() => worldAgentTask(changed(outcome, change), { interpret }), "TypeError");
  }
});

test("The output screen catches a verbatim copy in a text or a member name, whatever JSON escapes, and never a number", async () => {
  const disclose = (outcome, output) => worldAgentTask(outcome, { interpret: () => ({ state: "completed", output }) });

  // A session and a hand that canonical JSON writes with escapes.
  const quoted = 'harness:lan"tern\\41';
  const escaped = (await invoked({ answer: seen, session: quoted, hand: 'session:lan"tern\\41' })).outcome;
  assert.equal(escaped.state, "terminal");
  assert.equal(escaped.result.service.session, quoted);
  assert.notEqual(JSON.stringify(quoted).slice(1, -1), quoted);
  for (const output of [quoted, { note: `resume ${quoted}` }, [[escaped.result.hand]], { [quoted]: true },
    { nested: { [`as ${escaped.result.hand}`]: [] } }]) {
    refuses(() => disclose(escaped, output), "TypeError");
  }
  assert.deepEqual(disclose(escaped, { seen: ['a "lantern"', "a\\gate"] }).artifacts[0].parts[0].data,
    { seen: ['a "lantern"', "a\\gate"] });

  // A session so short that numbers and array positions hold its digits: neither is text the World wrote.
  const short = (await invoked({ answer: seen, session: "7", hand: "mcp-session:7" })).outcome;
  assert.equal(short.result.service.session, "7");
  const counted = { count: 17, seen: [7, 0.7, -7e7], rooms: ["a", "b", "c", "d", "e", "f", "g", "h"] };
  assert.deepEqual(disclose(short, counted).artifacts[0].parts[0].data, counted);
  ownerAdmits(disclose(short, counted));
  // The screen fails closed: honest text that happens to hold so short a session refuses.
  refuses(() => disclose(short, { seen: ["7 lanterns"] }), "TypeError");
  refuses(() => disclose(short, { 7: "lanterns" }), "TypeError");

  // What the screen is not. A part or another spelling of a secret is not a verbatim copy: it is the World's own
  // disclosure, and its interpreter answers for it.
  const { outcome } = await invoked({ answer: seen });
  const partial = worldAgentTask(outcome, {
    interpret: () => ({ state: "completed", output: { resume: SESSION.slice(8) } }),
  });
  assert.deepEqual(partial.artifacts[0].parts[0].data, { resume: "lantern-41" });
});

test("The interpreted output is bounded by the gateway's own result limit", async () => {
  const { outcome } = await invoked({ answer: seen });
  // A JSON string of n characters is n + 2 bytes of canonical JSON.
  const atLimit = "x".repeat(WORLD_GATEWAY_LIMITS.resultBytes - 2);

  const task = worldAgentTask(outcome, { interpret: () => ({ state: "completed", output: atLimit }) });
  assert.equal(task.artifacts[0].parts[0].data, atLimit);
  ownerAdmits(task);
  refuses(() => worldAgentTask(outcome, { interpret: () => ({ state: "completed", output: `${atLimit}x` }) }), "RangeError");
  // A text longer than the bound is refused for its size before it is read at all.
  const unread = "\ud800".repeat(WORLD_GATEWAY_LIMITS.resultBytes + 1);
  refuses(() => worldAgentTask(outcome, { interpret: () => ({ state: "completed", output: unread }) }), "RangeError");
  refuses(() => worldAgentTask(outcome, { interpret: () => ({ state: "completed", output: "\ud800" }) }), "TypeError");
});

test("Each member of an outcome is read once, so what is checked is what the Task carries", async () => {
  const { outcome } = await invoked({ answer: seen });
  const reads = { state: 0, reply: 0 };
  const shifting = {
    get state() { reads.state += 1; return reads.state === 1 ? "terminal" : "pending"; },
    handle: outcome.handle,
    get reply() { reads.reply += 1; return reads.reply === 1 ? outcome.reply : `resume ${SESSION}`; },
    result: outcome.result,
  };

  const task = worldAgentTask(shifting, { interpret });
  assert.deepEqual(reads, { state: 1, reply: 1 });
  assert.deepEqual(task, worldAgentTask(outcome, { interpret }));
  assert.equal(task.artifacts[0].artifactId, REPLY);
  assert.equal(task.metadata.reply, REPLY);
  carriesNoSecret(ownerAdmits(task));
});

test("A World the act owner cannot name gets no card, as it can have no Task", async () => {
  // The gateway owner admits any bounded nonempty World. The act owner names the World of every Task, and refuses
  // some of those. The card follows the act owner: a World that is advertised can be read, and no other is.
  const worlds = ["meadow", "caf\u00e9", "cafe\u0301"];
  const unnamed = [];
  for (const world of worlds) {
    const bound = { ...declaration, world };
    const admitted = worldGatewayBinding(bound);
    const terminal = (await invoked({ answer: seen, bound })).outcome;
    const pending = (await invoked({ waitMs: 1, bound })).outcome;
    assert.deepEqual([terminal.state, pending.state], ["terminal", "pending"]);
    let named = true;
    try {
      worldAct({ world, native: { kind: "gateway-call", id: terminal.handle.statement.id } });
    } catch {
      named = false;
    }
    if (named) {
      assert.equal(worldAgentCard({ ...cardOptions, binding: admitted }).capabilities.extensions[0].params.world, world);
      assert.equal(worldAgentTask(terminal, { interpret }).metadata.act.world, world);
      assert.equal(worldAgentTask(pending).metadata.act.world, world);
    } else {
      unnamed.push(world);
      refuses(() => worldAgentCard({ ...cardOptions, binding: admitted }), "TypeError");
      refuses(() => worldAgentTask(terminal, { interpret }), "TypeError");
      refuses(() => worldAgentTask(pending), "TypeError");
    }
  }
  // As ./world-act reads a World today, the one that is not in Unicode NFC is the one without a name.
  assert.deepEqual(unnamed, worlds.filter(world => world.normalize("NFC") !== world));

  // A World that is not well-formed bounded text is MOOSE's own refusal, before the gateway owner addresses it.
  for (const world of ["a\ud800", "", "  ", 7, null]) {
    refuses(() => worldAgentCard({ ...cardOptions, binding: { ...binding, world } }), "TypeError");
  }
  refuses(() => worldAgentCard({ ...cardOptions, binding: { ...binding, world: "w".repeat(4097) } }), "RangeError");
});

test("An outcome the gateway does not return refuses", async () => {
  const pending = (await invoked({ waitMs: 1 })).outcome;
  const executing = (await invoked({ answer: { state: "executing" } })).outcome;
  const terminal = (await invoked({ answer: seen })).outcome;
  const read = outcome => () => worldAgentTask(outcome, { interpret });
  const unchanged = read(changed(terminal, () => {}))();
  assert.equal(unchanged.status.state, TASK_STATE.COMPLETED);
  carriesNoSecret(ownerAdmits(unchanged));

  // The outcome is exactly one of the gateway's shapes.
  for (const outcome of [undefined, null, "pending", [], {}, { state: "pending" }, { state: "completed", handle: pending.handle },
    { state: ["pending"], handle: pending.handle }, { state: "constructor", handle: pending.handle },
    { ...pending, reason: "waiting" }, { ...pending, reply: REPLY }, { ...pending, result: terminal.result },
    { ...pending, task: "task-1" }, { state: "not-submitted", handle: pending.handle },
    { state: "terminal", handle: terminal.handle, result: terminal.result },
    { state: "terminal", handle: terminal.handle, reply: REPLY },
    { state: "indeterminate", handle: executing.handle, reply: REPLY },
    { ...executing, reason: "still running" }, { state: "indeterminate", handle: pending.handle, reason: "" }]) {
    refuses(read(outcome), "TypeError");
  }
  // Pending work and a result exist only for a request the port sent. A handle that names only the request the
  // gateway prepared reads as work whose state is not known, and as nothing else.
  const retained = (await invoked({ custody: "uncertain" })).outcome.handle;
  assert.deepEqual(Object.keys(retained.submission).sort(), ["recipient", "requestNi"]);
  assert.equal(read({ state: "indeterminate", handle: retained })().status.state, "TASK_STATE_UNSPECIFIED");
  refuses(read({ state: "pending", handle: retained }), "TypeError");
  refuses(read({ state: "terminal", handle: retained, reply: REPLY, result: nativeResult(retained.statement, seen) }),
    "TypeError");
  refuses(read({
    state: "indeterminate",
    handle: retained,
    reply: REPLY,
    result: nativeResult(retained.statement, { state: "executing" }),
  }), "TypeError");

  refuses(() => worldAgentTask(pending, null), "TypeError");
  refuses(() => worldAgentTask(pending, { contextId: "" }), "TypeError");
  refuses(() => worldAgentTask(pending, { contextId: "c".repeat(WORLD_AGENT_LIMITS.textBytes + 1) }), "RangeError");

  // The handle is the gateway's observation handle, within the gateway's own bound.
  for (const change of [
    outcome => { outcome.handle.kind = "moose.world.gateway-observation"; },
    outcome => { outcome.handle.task = "task-1"; },
    outcome => { delete outcome.handle.submission; },
    outcome => { outcome.handle = JSON.stringify(outcome.handle); },
    outcome => { outcome.handle.submission.recipient = "https://elsewhere.example/actors/meadow"; },
    outcome => { outcome.handle.submission.requestNi = "request-1"; },
    outcome => { outcome.handle.submission.request = "request-1"; },
    outcome => { delete outcome.handle.submission.id; },
    outcome => { outcome.handle.submission = { requestNi: outcome.handle.submission.requestNi }; },
    outcome => { outcome.handle.submission.at = new Date(0); },
  ]) {
    refuses(read(changed(pending, change)), "TypeError");
  }
  refuses(read(changed(pending, outcome => { outcome.handle.submission.id = "s".repeat(WORLD_GATEWAY_LIMITS.inputBytes); })),
    "RangeError");
  refuses(read({ state: "pending", handle: "\ud800".repeat(WORLD_GATEWAY_LIMITS.inputBytes + 1) }), "RangeError");

  // The statement is the content its id names.
  const { statement } = pending.handle;
  for (const change of [
    outcome => { outcome.handle.statement.world = "orchard"; },
    outcome => { outcome.handle.statement.session = "harness:another"; },
    outcome => { outcome.handle.statement.id = ni("another statement"); },
    outcome => { outcome.handle.statement.id = "statement-1"; },
    outcome => { delete outcome.handle.statement.until; },
    outcome => { outcome.handle.statement = statement.id; },
    outcome => { outcome.handle.statement = readdressed(statement, { kind: "moose.world.gateway-admission" }); },
    outcome => { outcome.handle.statement = readdressed(statement, { hand: HAND }); },
    outcome => { outcome.handle.statement = readdressed(statement, { nonce: 7 }); },
    outcome => { outcome.handle.statement = readdressed(statement, { recipient: "https://elsewhere.example/actors/meadow" }); },
  ]) {
    refuses(read(changed(pending, change)), "TypeError");
  }
  // A statement the gateway could have admitted for another World reads as that World's act.
  const orchard = changed(pending, outcome => { outcome.handle.statement = readdressed(statement, { world: "orchard" }); });
  const elsewhere = read(orchard)();
  assert.equal(elsewhere.metadata.act.world, "orchard");
  assert.notEqual(elsewhere.id, statement.id);
  carriesNoSecret(ownerAdmits(elsewhere));

  // The reply and the native result belong to this statement and agree with the outcome's state.
  for (const change of [
    outcome => { outcome.reply = "reply-1"; },
    outcome => { outcome.result.subjectBinding = ni("another statement"); },
    outcome => { outcome.result = "completed"; },
    outcome => { outcome.result = [outcome.result]; },
    outcome => { outcome.result.state = "executing"; },
    outcome => { outcome.result.state = "indeterminate"; },
    outcome => { outcome.result.at = new Date(0); },
  ]) {
    refuses(read(changed(terminal, change)), "TypeError");
  }
  refuses(read(changed(executing, outcome => { outcome.result.state = "completed"; })), "TypeError");
  refuses(read(changed(executing, outcome => { outcome.reply = undefined; })), "TypeError");
  refuses(read(changed(terminal, outcome => { outcome.result.padding = "p".repeat(WORLD_GATEWAY_LIMITS.resultBytes); })),
    "RangeError");
});
