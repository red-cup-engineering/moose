/**
 * M-EVENT-1 (specifications/protocol-composition.md): an event is formed from
 * an act the World already holds, through the CloudEvents owner.
 *
 * The CloudEvents, canonical JSON and content-address owners are the actual
 * sources, and every event formed here is read again by the owner's
 * `validateCloudEvent`. Gateway outcomes come from the actual
 * `createWorldGateway` over a doubled native port. The speech record and the
 * `action-admission` object are literals shaped from `src/world.mjs` and
 * `src/engine.mjs`; the engine and SignCraft history are not executed.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { canonicalJson } from "@red-cup-engineering/json-engine";
import { validateCloudEvent } from "@red-cup-engineering/json-engine/validate-cloudevent";
import { semanticId } from "@red-cup-engineering/semiotic-content-address-system";
import {
  WORLD_GATEWAY_LIMITS, admitWorldGatewayCall, createWorldGateway, worldGatewayBinding,
} from "../src/world-gateway.mjs";
import {
  WORLD_EVENT_LIMITS,
  WORLD_EVENT_TYPES,
  worldActionEvent,
  worldCallEvent,
  worldSpeechEvent,
} from "../src/protocol/occurrence-event.mjs";
import { worldAct } from "../src/protocol/world-act.mjs";

const [SPEECH_ADMITTED, ACTION_ADMITTED, ACTION_CONTESTED, CALL_OBSERVED] = WORLD_EVENT_TYPES;
const SOURCE = "https://meadow.example/worlds/meadow";
const WORLD = "meadow";
const DIMENSION = "meadow.example";
const ROOM = "room:glade";

const ni = name => semanticId({ fixture: name });

/** Read one event again with the CloudEvents owner and return it. */
function conformant(event) {
  const admission = validateCloudEvent({ event });
  assert.deepEqual(admission.violations, []);
  assert.equal(admission.ok, true);
  return event;
}

/** The identity an event must have: the content address of its act with what the event says of it. */
function addressed({ mooseact, type, subject, time, data }) {
  return semanticId({
    kind: "moose.world-event.v1", act: mooseact, type, subject, ...(time === undefined ? {} : { time }), data,
  });
}

function deeplyFrozen(value) {
  if (value === null || typeof value !== "object") return true;
  return Object.isFrozen(value) && Object.values(value).every(deeplyFrozen);
}

/** A refusal is a TypeError or a RangeError whose prose begins "MOOSE ". */
const refusal = (kind, pattern) => error => {
  assert.equal(Object.getPrototypeOf(error), kind.prototype);
  assert.match(error.message, /^MOOSE /u);
  assert.match(error.message, pattern);
  return true;
};

// The speech record of src/world.mjs (speechFields). Its world and dimension
// name where it was spoken, not the World that received it.
const speech = Object.freeze({
  activityId: "https://orchard.example/activities/1",
  noteId: "https://orchard.example/notes/1",
  actor: "https://orchard.example/actors/ann",
  recipient: "https://meadow.example/groups/glade",
  dimension: "orchard.example",
  world: "orchard",
  content: "The lamp is lit.",
});
const speechOptions = (changes = {}) => ({
  source: SOURCE, world: WORLD, dimension: DIMENSION, speech, room: ROOM, ...changes,
});

// The object of an action-admission Cell as src/engine.mjs tells it under
// the subject "tick:<n>".
const admission = Object.freeze({
  id: ni("proposal one"),
  actor: "actor:ann",
  command: "take brass lamp",
  source: "player",
  parents: [ni("history head one")],
  effects: [{ subject: "item:lamp", predicate: "held-by", object: "actor:ann" }],
  admitted: true,
  after: [],
});
const actionOptions = (changes = {}) => ({
  source: SOURCE, world: WORLD, dimension: DIMENSION, tick: 7, admission, ...changes,
});

// One actual gateway over a doubled native port. The port answers as the
// execution body would: nothing yet, an executing result, or a finished one.
const PRINCIPAL = "did:example:alice";
const SESSION = "harness:lantern-session";
const HAND = "session:lantern-session";
const BEARER = "bearer-secret-0123456789";
const OUTPUT = "You take the brass lamp.";
const AT = "2026-12-05T00:00:00.000Z";
const declaration = Object.freeze({
  world: WORLD,
  state: ni("state authority"),
  issuer: "https://gateway.example/actors/gateway",
  recipient: "https://meadow.example/actors/meadow",
  catalogue: ni("catalogue"),
});
const binding = worldGatewayBinding(declaration);
const context = Object.freeze({ principal: Object.freeze({ subject: PRINCIPAL }), session: SESSION });
const call = Object.freeze({ verb: "take", operation: ni("take operation"), input: { thing: "brass lamp" } });

function nativePortDouble() {
  const statements = new Map();
  let answer = "done";
  let submissions = 0;
  const port = {
    prepare: request => ({ requestNi: ni(`request ${request.requestKey}`), recipient: request.address }),
    recover: async () => undefined,
    send: async ({ retention, subjectBinding, admit }) => {
      admit();
      statements.set(subjectBinding.id, subjectBinding);
      submissions += 1;
      return {
        id: `submission-${submissions}`,
        request: ni(`native request ${subjectBinding.id}`),
        recipient: retention.recipient,
        requestNi: retention.requestNi,
      };
    },
    result: async ({ submission, subjectBinding }) => {
      if (answer === "none") return undefined;
      const statement = statements.get(subjectBinding);
      return {
        request: submission.request,
        recipient: submission.recipient,
        reply: ni(`native reply ${subjectBinding}`),
        result: {
          state: answer,
          subjectBinding: statement.id,
          executor: statement.subject,
          hand: HAND,
          requester: statement.issuer,
          output: OUTPUT,
          service: {
            kind: "world-gateway",
            binding: statement.binding,
            world: statement.world,
            state: statement.state,
            session: statement.session,
            bearer: BEARER,
          },
        },
      };
    },
  };
  return { port, answers: word => { answer = word; } };
}

const native = nativePortDouble();
let nonces = 0;
const gateway = createWorldGateway({
  binding: () => declaration,
  port: native.port,
  identifier: "gateway",
  now: () => AT,
  nonce: () => `nonce-${++nonces}`,
});

const terminal = await gateway.invoke(call, context);
native.answers("none");
const pending = await gateway.observe(terminal.handle, context);
native.answers("executing");
const executing = await gateway.observe(terminal.handle, context);
// Before the native request is observed the handle holds only its retention.
const unobserved = await gateway.observe({
  kind: terminal.handle.kind,
  statement: terminal.handle.statement,
  submission: {
    requestNi: terminal.handle.submission.requestNi,
    recipient: terminal.handle.submission.recipient,
  },
}, context);
native.answers("done");
const again = await gateway.observe(terminal.handle, context);
// The same call admitted a second time: equal content, another statement.
const second = await gateway.invoke(call, context);

const statement = terminal.handle.statement;
const callOptions = (changes = {}) => ({ source: SOURCE, outcome: terminal, call, ...changes });

/** A handle the gateway would give for a statement admitted with other options. */
function pendingOutcome(admitted) {
  return {
    state: "pending",
    handle: {
      kind: "feltos.world.gateway-observation",
      statement: admitted.statement,
      submission: { requestNi: ni("retained request"), recipient: admitted.statement.recipient },
    },
  };
}

function readdressed(original, changes) {
  const { id, ...said } = { ...original, ...changes };
  return { ...said, id: semanticId(said) };
}

test("The gateway double gives the actual gateway's pending, indeterminate and terminal outcomes", () => {
  assert.equal(terminal.state, "terminal");
  assert.equal(terminal.result.service.bearer, BEARER);
  assert.equal(pending.state, "pending");
  assert.equal(executing.state, "indeterminate");
  assert.equal(executing.result.state, "executing");
  assert.equal(unobserved.state, "indeterminate");
  assert.equal(typeof unobserved.reason, "string");
  assert.equal(again.state, "terminal");
  assert.equal(second.state, "terminal");
  assert.notEqual(second.handle.statement.id, statement.id);
  assert.equal(second.handle.statement.call, statement.call);
});

test("WORLD_EVENT_TYPES names exactly the four event types of the contract", () => {
  assert.deepEqual(WORLD_EVENT_TYPES, [
    "group.561.moose.world.speech.admitted.v1",
    "group.561.moose.world.action.admitted.v1",
    "group.561.moose.world.action.contested.v1",
    "group.561.moose.world.call.observed.v1",
  ]);
  assert.ok(Object.isFrozen(WORLD_EVENT_TYPES));
  assert.ok(Object.isFrozen(WORLD_EVENT_LIMITS));
  assert.equal(WORLD_EVENT_LIMITS.handleBytes, WORLD_GATEWAY_LIMITS.inputBytes);
  assert.equal(WORLD_EVENT_LIMITS.inputBytes, WORLD_GATEWAY_LIMITS.inputBytes);
});

test("A speech event is the receiving World's act under the room, with the attribute map of the contract and no time", () => {
  const event = conformant(worldSpeechEvent(speechOptions()));
  const act = worldAct({ world: WORLD, dimension: DIMENSION, native: { kind: "world-speech", id: speech.activityId } });
  assert.deepEqual(event, {
    specversion: "1.0",
    id: addressed(event),
    source: SOURCE,
    type: SPEECH_ADMITTED,
    datacontenttype: "application/json",
    subject: ROOM,
    data: {
      actor: speech.actor,
      note: speech.noteId,
      origin: { dimension: speech.dimension, world: speech.world },
    },
    mooseact: act.id,
    mooseworld: WORLD,
    moosedimension: DIMENSION,
    correlationid: speech.activityId,
  });
  assert.equal(Object.hasOwn(event, "time"), false);
  assert.equal(Object.hasOwn(event, "causationid"), false);
  assert.ok(deeplyFrozen(event));
});

test("A speech event carries the utterance only when content is true", () => {
  for (const options of [speechOptions(), speechOptions({ content: false }), speechOptions({ content: undefined })]) {
    const event = conformant(worldSpeechEvent(options));
    assert.equal(Object.hasOwn(event.data, "content"), false);
    assert.equal(canonicalJson(event).includes(speech.content), false);
  }
  const disclosed = conformant(worldSpeechEvent(speechOptions({ content: true })));
  assert.equal(disclosed.data.content, speech.content);
  // With and without the utterance are two events of one act: one source and id never name two different events.
  const withheld = worldSpeechEvent(speechOptions());
  assert.notEqual(disclosed.id, withheld.id);
  assert.equal(disclosed.mooseact, withheld.mooseact);
  assert.equal(disclosed.id, addressed(disclosed));
  // The identity of the event without the utterance is not computed over the utterance.
  const other = worldSpeechEvent(speechOptions({ speech: { ...speech, content: "Another utterance entirely." } }));
  assert.equal(canonicalJson(other), canonicalJson(withheld));

  for (const content of ["true", 1, null, {}]) {
    assert.throws(() => worldSpeechEvent(speechOptions({ content })), refusal(TypeError, /content must be true or false/u));
  }
});

test("A speech event names the receiving World and Dimension and carries the record's own as its origin", () => {
  const here = conformant(worldSpeechEvent(speechOptions()));
  assert.equal(here.mooseworld, WORLD);
  assert.equal(here.moosedimension, DIMENSION);
  assert.deepEqual(here.data.origin, { dimension: "orchard.example", world: "orchard" });

  // The same utterance received by another World is that World's own act.
  const there = conformant(worldSpeechEvent(speechOptions({ world: "harbour" })));
  assert.notEqual(there.mooseact, here.mooseact);
  assert.notEqual(there.id, here.id);
  assert.equal(there.correlationid, here.correlationid);

  // A World with no Dimension given has no moosedimension attribute.
  const { dimension, ...undimensioned } = speechOptions();
  const plain = conformant(worldSpeechEvent(undimensioned));
  assert.equal(Object.hasOwn(plain, "moosedimension"), false);
  assert.notEqual(plain.mooseact, here.mooseact);
});

test("An action event is admitted or contested by the admission, under the acting Thing, with no time and no command text", () => {
  const admitted = conformant(worldActionEvent(actionOptions()));
  const act = worldAct({ world: WORLD, dimension: DIMENSION, native: { kind: "engine-admission", id: admission.id } });
  assert.deepEqual(admitted, {
    specversion: "1.0",
    id: addressed(admitted),
    source: SOURCE,
    type: ACTION_ADMITTED,
    datacontenttype: "application/json",
    subject: admission.actor,
    data: {
      tick: 7,
      actor: admission.actor,
      admitted: true,
      source: "player",
      causes: admission.parents,
      after: [],
    },
    mooseact: act.id,
    mooseworld: WORLD,
    moosedimension: DIMENSION,
    correlationid: admission.id,
    causationid: admission.parents[0],
  });
  assert.equal(Object.hasOwn(admitted, "time"), false);
  assert.ok(deeplyFrozen(admitted));

  const contested = conformant(worldActionEvent(actionOptions({ admission: { ...admission, admitted: false } })));
  assert.equal(contested.type, ACTION_CONTESTED);
  assert.equal(contested.data.admitted, false);
  assert.equal(contested.mooseact, admitted.mooseact);
  assert.notEqual(contested.id, admitted.id);

  for (const event of [admitted, contested]) {
    const bytes = canonicalJson(event);
    for (const withheld of ["take brass lamp", "brass", "held-by", "item:lamp"]) {
      assert.equal(bytes.includes(withheld), false);
    }
  }
});

test("An action event that follows no other proposal names a causation only when the admission has exactly one text parent, and lists every parent as a cause", () => {
  const one = ni("history head one");
  const two = ni("history head two");
  const formed = parents => conformant(worldActionEvent(actionOptions({ admission: { ...admission, parents } })));

  const none = formed([]);
  assert.equal(Object.hasOwn(none, "causationid"), false);
  assert.deepEqual(none.data.causes, []);

  const single = formed([one]);
  assert.equal(single.causationid, one);
  assert.deepEqual(single.data.causes, [one]);

  const both = formed([one, two]);
  assert.equal(Object.hasOwn(both, "causationid"), false);
  assert.deepEqual(both.data.causes, [one, two]);

  const record = formed([{ revision: one }]);
  assert.equal(Object.hasOwn(record, "causationid"), false);
  assert.deepEqual(record.data.causes, [{ revision: one }]);

  for (const event of [none, single, both, record]) assert.deepEqual(event.data.after, []);
});

test("An action event that follows another proposal names that proposal as its one direct predecessor, not the round's history head", () => {
  // src/engine.mjs: a second command by one actor in a round is executed on
  // the first proposal and told with `after: [first.id]`, while `parents`
  // are the heads the whole round began from.
  const head = ni("history head one");
  const other = ni("history head two");
  const first = ni("proposal one");
  const earlier = ni("proposal zero");
  const formed = changes => conformant(worldActionEvent(actionOptions({
    admission: { ...admission, id: ni("proposal two"), ...changes },
  })));

  const follows = formed({ parents: [head], after: [first] });
  assert.equal(follows.causationid, first);
  assert.deepEqual(follows.data.causes, [head]);
  assert.deepEqual(follows.data.after, [first]);

  // The proposal it follows is the one predecessor however many heads the round had.
  assert.equal(formed({ parents: [head, other], after: [first] }).causationid, first);
  assert.equal(formed({ parents: [], after: [first] }).causationid, first);

  // More than one, or one that is not text, names none; the single parent is
  // then behind them and is not named either. Every entry stays in the data.
  const several = formed({ parents: [head], after: [earlier, first] });
  assert.equal(Object.hasOwn(several, "causationid"), false);
  assert.deepEqual(several.data.after, [earlier, first]);
  const record = formed({ parents: [head], after: [{ proposal: first }] });
  assert.equal(Object.hasOwn(record, "causationid"), false);
  assert.deepEqual(record.data.after, [{ proposal: first }]);
});

test("An action event refuses one text predecessor that is empty, blank or past the text bound", () => {
  const withAdmission = changes => () => worldActionEvent(actionOptions({ admission: { ...admission, ...changes } }));
  const longest = "h".repeat(WORLD_EVENT_LIMITS.textBytes);

  for (const list of ["parents", "after"]) {
    for (const blank of ["", " ", "\t\n"]) {
      assert.throws(withAdmission({ [list]: [blank] }), refusal(TypeError, /predecessor must be nonempty/u));
    }
    // A lone surrogate is no JSON text: the JSON owner refuses the list.
    assert.throws(withAdmission({ [list]: ["\ud800"] }), refusal(TypeError, new RegExp(`${list} must be a JSON value`, "u")));
    assert.throws(withAdmission({ [list]: [`${longest}h`] }), refusal(RangeError, /predecessor exceeds 2048 bytes/u));
    assert.equal(conformant(withAdmission({ [list]: [longest] })()).causationid, longest);
  }
});

test("A call event carries its state, operation and verb under the operation address, at the statement's admission instant", () => {
  const event = conformant(worldCallEvent(callOptions()));
  const act = worldAct({ world: WORLD, native: { kind: "gateway-call", id: statement.id } });
  assert.deepEqual(event, {
    specversion: "1.0",
    id: addressed(event),
    source: SOURCE,
    type: CALL_OBSERVED,
    time: AT,
    datacontenttype: "application/json",
    subject: call.operation,
    data: { state: "terminal", operation: call.operation, verb: "take" },
    mooseact: act.id,
    mooseworld: WORLD,
    correlationid: statement.id,
  });
  assert.equal(event.time, statement.at);
  assert.equal(Object.hasOwn(event, "moosedimension"), false);
  assert.equal(Object.hasOwn(event, "causationid"), false);
  assert.ok(deeplyFrozen(event));
});

test("A call event built from a terminal outcome carries no bearer, session, hand, principal, nonce, input or result", () => {
  assert.ok(canonicalJson(terminal.result).includes(BEARER));
  for (const outcome of [terminal, pending, executing, unobserved, again]) {
    const bytes = canonicalJson(conformant(worldCallEvent(callOptions({ outcome }))));
    for (const withheld of [BEARER, SESSION, HAND, "lantern-session", PRINCIPAL, statement.nonce, OUTPUT, "brass lamp",
      terminal.reply, statement.issuer, statement.recipient]) {
      assert.equal(bytes.includes(withheld), false, `the event carries ${withheld}`);
    }
  }
});

test("Each observed state of one call is a distinct event of the same act", () => {
  const events = [pending, executing, terminal].map(outcome => conformant(worldCallEvent(callOptions({ outcome }))));
  assert.deepEqual(events.map(event => event.data.state), ["pending", "indeterminate", "terminal"]);
  assert.equal(new Set(events.map(event => event.id)).size, 3);
  assert.equal(new Set(events.map(event => event.mooseact)).size, 1);
  assert.equal(new Set(events.map(event => event.correlationid)).size, 1);
  assert.equal(new Set(events.map(event => event.time)).size, 1);

  // The gateway's word is copied: both indeterminate outcomes are one state.
  assert.equal(canonicalJson(worldCallEvent(callOptions({ outcome: unobserved }))), canonicalJson(events[1]));
});

test("Forming the same act twice gives equal bytes", () => {
  const reordered = record => Object.fromEntries(Object.entries(record).reverse());

  assert.equal(
    canonicalJson(worldSpeechEvent(speechOptions({ content: true }))),
    canonicalJson(worldSpeechEvent(reordered(speechOptions({ content: true, speech: reordered(speech) })))),
  );
  assert.equal(
    canonicalJson(worldActionEvent(actionOptions())),
    canonicalJson(worldActionEvent(reordered(actionOptions({ admission: reordered(admission) })))),
  );
  // The same terminal state read at invoke and observed again later.
  assert.equal(
    canonicalJson(worldCallEvent(callOptions())),
    canonicalJson(worldCallEvent(reordered(callOptions({ outcome: again, call: reordered(call) })))),
  );
  assert.equal(
    JSON.stringify(worldCallEvent(callOptions())),
    JSON.stringify(worldCallEvent(callOptions({ outcome: again }))),
  );
});

test("Two acts with equal content give different event identities", () => {
  const first = worldSpeechEvent(speechOptions({ content: true }));
  const repeated = worldSpeechEvent(speechOptions({
    content: true,
    speech: { ...speech, activityId: "https://orchard.example/activities/2" },
  }));
  assert.deepEqual(repeated.data, first.data);
  assert.notEqual(repeated.id, first.id);
  assert.notEqual(repeated.mooseact, first.mooseact);

  const proposal = worldActionEvent(actionOptions());
  const sameCommand = worldActionEvent(actionOptions({ admission: { ...admission, id: ni("proposal two") } }));
  assert.deepEqual(sameCommand.data, proposal.data);
  assert.notEqual(sameCommand.id, proposal.id);

  const firstCall = worldCallEvent(callOptions());
  const secondCall = conformant(worldCallEvent(callOptions({ outcome: second })));
  assert.deepEqual(secondCall.data, firstCall.data);
  assert.equal(secondCall.time, firstCall.time);
  assert.notEqual(secondCall.id, firstCall.id);
  assert.notEqual(secondCall.mooseact, firstCall.mooseact);
});

test("No event carries an arrival time, and no option admits one", () => {
  const untimed = ["specversion", "id", "source", "type", "datacontenttype", "subject", "data",
    "mooseact", "mooseworld", "moosedimension", "correlationid"];
  assert.deepEqual(Object.keys(worldSpeechEvent(speechOptions())).sort(), [...untimed].sort());
  assert.deepEqual(Object.keys(worldActionEvent(actionOptions())).sort(), [...untimed, "causationid"].sort());

  const arrival = "2026-12-05T09:30:00.000Z";
  assert.throws(() => worldSpeechEvent(speechOptions({ time: arrival })), refusal(TypeError, /requires exactly/u));
  assert.throws(() => worldActionEvent(actionOptions({ time: arrival })), refusal(TypeError, /requires exactly/u));
  assert.throws(() => worldCallEvent(callOptions({ time: arrival })), refusal(TypeError, /requires exactly/u));
  assert.throws(() => worldCallEvent(callOptions({ now: () => arrival })), refusal(TypeError, /requires exactly/u));
});

test("A source that is not an absolute URI refuses for every event", () => {
  const forms = [
    source => worldSpeechEvent(speechOptions({ source })),
    source => worldActionEvent(actionOptions({ source })),
    source => worldCallEvent(callOptions({ source })),
  ];
  for (const form of forms) {
    for (const source of ["/worlds/meadow", "worlds/meadow", "//meadow.example/worlds/meadow", "meadow", "1world:meadow"]) {
      assert.throws(() => form(source), refusal(TypeError, /source must be an absolute URI/u));
    }
    for (const source of [undefined, null, 7, ["https://meadow.example/"]]) {
      assert.throws(() => form(source), refusal(TypeError, /source/u));
    }
    assert.throws(() => form(" "), refusal(TypeError, /source must be nonempty/u));
    assert.throws(
      () => form(`https://meadow.example/${"a".repeat(WORLD_EVENT_LIMITS.sourceBytes)}`),
      refusal(RangeError, /source exceeds 2048 bytes/u),
    );
    conformant(form("urn:example:world:meadow"));
  }
});

test("A refusal by the CloudEvents owner is MOOSE's refusal and keeps the owner's as its cause", () => {
  const refused = (form, pattern) => assert.throws(form, error => {
    refusal(TypeError, /refused by the CloudEvents owner/u)(error);
    assert.match(error.message, pattern);
    assert.ok(error.cause instanceof TypeError);
    return true;
  });
  // A scheme and then text that is no RFC 3986 URI.
  refused(() => worldSpeechEvent(speechOptions({ source: "https://meadow.example/the meadow" })), /source/u);
  // A control character is not a CloudEvents String.
  refused(() => worldSpeechEvent(speechOptions({ room: "room:\u0007glade" })), /subject/u);
  refused(() => worldActionEvent(actionOptions({ admission: { ...admission, parents: ["head\none"] } })), /extension/u);

  // A statement whose admission instant is not an RFC 3339 date-time is not
  // rewritten into one: the gateway admits it and the event refuses.
  const dated = admitWorldGatewayCall(declaration, call, context, { now: () => "2026-12-05", nonce: () => "nonce-d" });
  assert.equal(dated.statement.at, "2026-12-05");
  refused(() => worldCallEvent(callOptions({ outcome: pendingOutcome(dated) })), /date-time/u);
});

test("A speech event refuses anything but the complete bounded speech record and a room", () => {
  const withSpeech = changes => () => worldSpeechEvent(speechOptions({ speech: { ...speech, ...changes } }));
  const { content, ...withoutContent } = speech;

  assert.throws(() => worldSpeechEvent(), refusal(TypeError, /world speech event requires exactly/u));
  assert.throws(() => worldSpeechEvent(null), refusal(TypeError, /world speech event requires exactly/u));
  assert.throws(() => worldSpeechEvent(speechOptions({ speech: withoutContent })), refusal(TypeError, /speech record requires exactly/u));
  assert.throws(withSpeech({ published: "2026-12-05T00:00:00Z" }), refusal(TypeError, /speech record requires exactly/u));
  assert.throws(() => worldSpeechEvent(speechOptions({ speech: [speech] })), refusal(TypeError, /speech record requires exactly/u));
  for (const member of Object.keys(speech)) {
    assert.throws(withSpeech({ [member]: "" }), refusal(TypeError, new RegExp(`${member} must be nonempty`, "u")));
    assert.throws(withSpeech({ [member]: 5 }), refusal(TypeError, new RegExp(`${member} must be text`, "u")));
    assert.throws(withSpeech({ [member]: "\ud800" }), refusal(TypeError, new RegExp(`${member} must be nonempty well-formed`, "u")));
  }
  // Each member has its own bound: one byte past it refuses and the bound itself is read.
  const bounds = { activityId: 2048, noteId: 2048, actor: 2048, recipient: 2048, dimension: 4096, world: 4096, content: 4096 };
  assert.deepEqual(Object.keys(bounds), Object.keys(speech));
  for (const [member, bound] of Object.entries(bounds)) {
    assert.throws(withSpeech({ [member]: "a".repeat(bound + 1) }),
      refusal(RangeError, new RegExp(`speech record ${member} exceeds ${bound} bytes`, "u")));
    // Bytes are counted, not characters.
    assert.throws(withSpeech({ [member]: "\u00e9".repeat(bound / 2 + 1) }),
      refusal(RangeError, new RegExp(`speech record ${member} exceeds ${bound} bytes`, "u")));
    conformant(worldSpeechEvent(speechOptions({ content: true, speech: { ...speech, [member]: "a".repeat(bound) } })));
  }
  assert.equal(WORLD_EVENT_LIMITS.textBytes, 2048);
  assert.equal(WORLD_EVENT_LIMITS.contentBytes, 4096);

  // The activity IRI is the act's native identity and is read by worldAct.
  assert.throws(withSpeech({ activityId: "https://orchard.example/café" }), refusal(TypeError, /Unicode NFC/u));

  for (const room of [undefined, "", 3, null]) {
    assert.throws(() => worldSpeechEvent(speechOptions({ room })), refusal(TypeError, /room/u));
  }
  assert.throws(() => worldSpeechEvent(speechOptions({ room: "r".repeat(WORLD_EVENT_LIMITS.textBytes + 1) })),
    refusal(RangeError, /room exceeds/u));
  for (const world of [undefined, "", 3]) {
    assert.throws(() => worldSpeechEvent(speechOptions({ world })), refusal(TypeError, /World/u));
  }
  assert.throws(() => worldSpeechEvent(speechOptions({ dimension: "" })), refusal(TypeError, /Dimension/u));
});

test("An action event refuses anything but one action-admission object and its tick", () => {
  const withAdmission = changes => () => worldActionEvent(actionOptions({ admission: { ...admission, ...changes } }));
  const { after, ...withoutAfter } = admission;

  assert.throws(() => worldActionEvent(), refusal(TypeError, /world action event requires exactly/u));
  for (const tick of [undefined, -1, 1.5, "7", Number.MAX_SAFE_INTEGER + 1, NaN]) {
    assert.throws(() => worldActionEvent(actionOptions({ tick })), refusal(TypeError, /tick must be a nonnegative safe integer/u));
  }
  conformant(worldActionEvent(actionOptions({ tick: 0 })));

  assert.throws(() => worldActionEvent(actionOptions({ admission: withoutAfter })), refusal(TypeError, /admission requires exactly/u));
  assert.throws(withAdmission({ origin: { session: SESSION } }), refusal(TypeError, /admission requires exactly/u));
  assert.throws(() => worldActionEvent(actionOptions({ admission: null })), refusal(TypeError, /admission requires exactly/u));
  assert.throws(withAdmission({ admitted: "true" }), refusal(TypeError, /true or false admitted/u));
  assert.throws(withAdmission({ command: 7 }), refusal(TypeError, /text command/u));
  for (const member of ["parents", "effects", "after"]) {
    assert.throws(withAdmission({ [member]: "none" }), refusal(TypeError, /lists of parents, effects and after/u));
  }
  assert.throws(withAdmission({ actor: "" }), refusal(TypeError, /actor must be nonempty/u));
  assert.throws(withAdmission({ source: 9 }), refusal(TypeError, /source must be text/u));
  assert.throws(withAdmission({ id: "" }), refusal(TypeError, /native identifier/u));
  assert.throws(withAdmission({ id: 12 }), refusal(TypeError, /native identifier/u));
  assert.throws(withAdmission({ parents: [undefined] }), refusal(TypeError, /parents must be a JSON value/u));
  assert.throws(withAdmission({ parents: Array.from({ length: 200 }, (_, index) => ni(`head ${index}`)) }),
    refusal(RangeError, /parents exceeds 8192 bytes of canonical JSON/u));
  assert.throws(withAdmission({ after: [undefined] }), refusal(TypeError, /after must be a JSON value/u));
  assert.throws(withAdmission({ after: Array.from({ length: 200 }, (_, index) => ni(`proposal ${index}`)) }),
    refusal(RangeError, /after exceeds 8192 bytes of canonical JSON/u));

  // A list longer than the bound refuses on its length, before any member is read.
  for (const list of ["parents", "after"]) {
    assert.throws(withAdmission({ [list]: new Array(WORLD_EVENT_LIMITS.causesBytes + 1).fill("h") }), error => {
      refusal(RangeError, new RegExp(`${list} exceeds 8192 bytes of canonical JSON`, "u"))(error);
      assert.equal(error.cause.code, "array-length-limit");
      return true;
    });
  }
});

test("A call event refuses an outcome without a handle or a statement that is not the content its id names", () => {
  const withOutcome = outcome => () => worldCallEvent(callOptions({ outcome }));
  const outcomeShape = refusal(TypeError, /requires one pending, indeterminate or terminal outcome/u);

  assert.throws(() => worldCallEvent(), refusal(TypeError, /world call event requires exactly/u));
  // Work that was never submitted has no statement to name.
  assert.throws(withOutcome({ state: "not-submitted", reason: "gateway wait ended before admission" }), outcomeShape);
  assert.throws(withOutcome({ state: "pending" }), outcomeShape);
  assert.throws(withOutcome({ state: "terminal", handle: terminal.handle }), outcomeShape);
  assert.throws(withOutcome({ state: "pending", handle: terminal.handle, reply: terminal.reply, result: terminal.result }), outcomeShape);
  assert.throws(withOutcome({ ...terminal, state: "completed" }), outcomeShape);
  assert.throws(withOutcome({ ...terminal, session: SESSION }), outcomeShape);
  assert.throws(withOutcome(undefined), outcomeShape);
  assert.throws(withOutcome([terminal]), outcomeShape);

  const withHandle = handle => withOutcome({ state: "pending", handle });
  const { submission, ...withoutSubmission } = terminal.handle;
  assert.throws(withHandle(withoutSubmission), refusal(TypeError, /handle requires exactly kind, statement, submission/u));
  assert.throws(withHandle({ ...terminal.handle, kind: "feltos.world.gateway-admission" }), refusal(TypeError, /handle kind must be/u));
  assert.throws(withHandle({ ...terminal.handle, padding: "x".repeat(WORLD_EVENT_LIMITS.handleBytes) }),
    refusal(RangeError, /handle exceeds 8192 bytes of canonical JSON/u));
  assert.throws(withHandle({ ...terminal.handle, extra: undefined }), refusal(TypeError, /handle must be a JSON value/u));
  // A list or a text longer than the whole bound refuses as itself, not after the handle is written out.
  const shapeBound = (handle, code) => assert.throws(withHandle(handle), error => {
    refusal(RangeError, /handle exceeds 8192 bytes of canonical JSON/u)(error);
    assert.equal(error.cause.code, code);
    return true;
  });
  shapeBound({ ...terminal.handle, submission: new Array(WORLD_EVENT_LIMITS.handleBytes + 1).fill(1) }, "array-length-limit");
  shapeBound({ ...terminal.handle, kind: "k".repeat(WORLD_EVENT_LIMITS.handleBytes + 1) }, "string-limit");
  shapeBound({ ...terminal.handle, ["k".repeat(WORLD_EVENT_LIMITS.handleBytes + 1)]: 1 }, "key-limit");
  shapeBound({
    ...terminal.handle,
    submission: Object.fromEntries(Array.from({ length: WORLD_EVENT_LIMITS.handleBytes + 1 }, (_, index) => [`m${index}`, 1])),
  }, "object-member-limit");

  const withStatement = changed => withHandle({ ...terminal.handle, statement: changed });
  const differs = refusal(TypeError, /statement content address differs/u);
  // A changed member under the original id.
  assert.throws(withStatement({ ...statement, world: "harbour" }), differs);
  assert.throws(withStatement({ ...statement, at: "2026-12-06T00:00:00.000Z" }), differs);
  assert.throws(withStatement({ ...statement, id: ni("another statement") }), differs);
  assert.throws(withStatement(readdressed(statement, { kind: "feltos.world.gateway-binding" })), differs);
  assert.throws(withStatement(readdressed(statement, { nonce: 4 })), differs);
  const { until, ...withoutUntil } = statement;
  assert.throws(withStatement(withoutUntil), refusal(TypeError, /statement requires exactly/u));
  assert.throws(withStatement({ ...statement, bearer: BEARER }), refusal(TypeError, /statement requires exactly/u));
});

test("A call event refuses a call the statement does not bind", () => {
  const withCall = changed => () => worldCallEvent(callOptions({ call: changed }));
  const unbound = refusal(TypeError, /statement does not bind this exact call/u);

  assert.throws(withCall({ ...call, verb: "drop" }), unbound);
  assert.throws(withCall({ ...call, operation: ni("drop operation") }), unbound);
  assert.throws(withCall({ ...call, input: { thing: "tin lamp" } }), unbound);
  assert.throws(withCall({ ...call, input: {} }), unbound);

  const { call: omitted, ...withoutCall } = callOptions();
  assert.throws(() => worldCallEvent(withoutCall), refusal(TypeError, /world call event requires exactly source, outcome, call/u));
  assert.throws(withCall(undefined), refusal(TypeError, /call requires exactly verb, operation, input/u));
  assert.throws(withCall({ verb: call.verb, operation: call.operation }), refusal(TypeError, /call requires exactly verb, operation, input/u));
  assert.throws(withCall({ ...call, session: SESSION }), refusal(TypeError, /call requires exactly verb, operation, input/u));
  assert.throws(withCall({ ...call, verb: "Take" }), refusal(TypeError, /canonical owner verb/u));
  assert.throws(withCall({ ...call, verb: 3 }), refusal(TypeError, /verb must be text/u));
  assert.throws(withCall({ ...call, operation: "https://meadow.example/operations/take" }), refusal(TypeError, /canonical content address/u));
  assert.throws(withCall({ ...call, input: { thing: undefined } }), refusal(TypeError, /input must be a JSON value/u));
  // The input is material the event never carries: its refusal names no member of it.
  assert.throws(withCall({ ...call, input: { "member-kept-back": undefined } }), error => {
    refusal(TypeError, /^MOOSE gateway call input must be a JSON value$/u)(error);
    assert.match(error.cause.message, /member-kept-back/u);
    return true;
  });
  assert.throws(withCall({ ...call, input: { thing: "x".repeat(WORLD_EVENT_LIMITS.inputBytes) } }),
    refusal(RangeError, /input exceeds 8192 bytes of canonical JSON/u));

  // The call is read as the gateway addressed it, whatever its member order.
  conformant(worldCallEvent(callOptions({ call: { input: { thing: "brass lamp" }, operation: call.operation, verb: "take" } })));
});

test("An optional member is read only when the record holds it itself, whatever Object.prototype holds", () => {
  const inherited = (member, value, form) => {
    Object.prototype[member] = value;
    try {
      return form();
    } finally {
      delete Object.prototype[member];
    }
  };
  const { dimension, ...undimensionedSpeech } = speechOptions();
  const { dimension: omitted, ...undimensionedAction } = actionOptions();
  const forms = [
    () => worldSpeechEvent(speechOptions()),
    () => worldSpeechEvent(undimensionedSpeech),
    () => worldActionEvent(undimensionedAction),
    () => worldActionEvent(actionOptions({ admission: { ...admission, parents: [] } })),
    () => worldCallEvent(callOptions()),
  ];

  // An inherited `content` discloses nothing.
  const quiet = inherited("content", true, forms[0]);
  assert.equal(Object.hasOwn(quiet.data, "content"), false);
  assert.equal(canonicalJson(quiet).includes(speech.content), false);

  // No inherited member changes one byte of an event or its identity.
  for (const [member, value] of [["content", true], ["dimension", "elsewhere.example"], ["world", "elsewhere"],
    ["state", "terminal"], ["causation", ni("another proposal")], ["tick", 9]]) {
    for (const form of forms) {
      assert.equal(canonicalJson(inherited(member, value, form)), canonicalJson(form()), `an inherited ${member} is read`);
    }
  }

  // The CloudEvents owner reads an optional attribute of its request wherever
  // it is found. An event with a time or a schema MOOSE did not give refuses.
  const notGiven = refusal(TypeError, /attribute that was not given to the CloudEvents owner/u);
  for (const form of forms.slice(0, 4)) {
    assert.throws(() => inherited("time", "2026-12-05T09:30:00.000Z", form), notGiven);
  }
  for (const form of forms) {
    assert.throws(() => inherited("dataschema", "https://elsewhere.example/schema", form), notGiven);
  }
  // A call event has its own time, the statement's, and keeps it.
  assert.equal(inherited("time", "2026-12-05T09:30:00.000Z", forms[4]).time, AT);
  assert.equal(Object.hasOwn(Object.prototype, "time"), false);
});

test("A speech event needs the receiving World and a call event needs its call", () => {
  // Neither record can fill the attribute table alone, so both readings
  // refuse the shorter form.
  assert.throws(() => worldSpeechEvent({ source: SOURCE, speech, room: ROOM, content: true }),
    refusal(TypeError, /world speech event requires exactly source, world, speech, room, and optionally dimension, content/u));
  assert.throws(() => worldCallEvent({ source: SOURCE, outcome: pending }),
    refusal(TypeError, /world call event requires exactly source, outcome, call/u));

  // The record's World and Dimension are the speaker's, not the receiver's.
  const event = worldSpeechEvent(speechOptions());
  assert.notEqual(speech.world, event.mooseworld);
  assert.notEqual(speech.dimension, event.moosedimension);

  // Outside the native result an outcome names its call only by content
  // address: the operation and verb of the subject and data are not in it.
  const bytes = canonicalJson(pending);
  assert.equal(bytes.includes(call.operation), false);
  assert.equal(bytes.includes(JSON.stringify(call.verb)), false);
  assert.equal(pending.handle.statement.call, semanticId(call));
});
