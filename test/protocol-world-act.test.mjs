import assert from "node:assert/strict";
import test from "node:test";
import { TASK_STATE } from "@red-cup-engineering/a2a-engine/v1-core";
import { canonicalJson } from "@red-cup-engineering/json-engine";
import { semanticId } from "@red-cup-engineering/semiotic-content-address-system";
import { admitWorldGatewayCall, worldGatewayBinding } from "../src/world-gateway.mjs";
import {
  WORLD_ACT_KINDS,
  WORLD_ACT_LANES,
  WORLD_ACT_LIMITS,
  joinWorldActFaces,
  readWorldActLane,
  worldAct,
  worldActFace,
  worldActFaces,
} from "../src/protocol/world-act.mjs";

const A2A = "@red-cup-engineering/a2a-engine";
const ACTIVITYPUB = "@red-cup-engineering/activitypub-engineering-services-section";
const JSON_ENGINE = "@red-cup-engineering/json-engine";
const UCAN = "@red-cup-engineering/ucan-invocation-verification-service";

const ni = name => semanticId({ fixture: name });

// One actual gateway admission statement: the native identity of a gateway call.
const declaration = {
  world: "meadow",
  state: ni("state authority"),
  issuer: "https://gateway.example/actors/gateway",
  recipient: "https://world.example/actors/meadow",
  catalogue: ni("catalogue"),
};
const binding = worldGatewayBinding(declaration);
const { statement } = admitWorldGatewayCall(
  declaration,
  { verb: "look", operation: ni("look"), input: {} },
  { principal: { subject: "did:example:alice" }, session: "harness:one" },
  { now: () => "2026-12-05T00:00:00.000Z", nonce: () => "nonce-1" },
);

const act = worldAct({
  world: binding.world,
  dimension: "commons",
  native: { kind: "gateway-call", id: statement.id },
});

const submitted = { lane: "agent-work", owner: A2A, identity: statement.id, state: TASK_STATE.SUBMITTED };
const working = { ...submitted, state: TASK_STATE.WORKING, receipt: ni("task snapshot") };
const delivered = {
  lane: "federation",
  owner: ACTIVITYPUB,
  identity: "https://world.example/activities/1",
  state: "delivered",
  receipt: "https://world.example/receipts/1",
};
const formed = { lane: "events", owner: JSON_ENGINE, identity: ni("event"), state: "formed" };
const authorized = { lane: "delegation", owner: UCAN, identity: ni("ucan receipt"), state: "authorized" };
const everyFace = [submitted, working, delivered, formed, authorized];

function permutations(items) {
  if (items.length < 2) return [items];
  return items.flatMap((item, index) =>
    permutations(items.filter((_, other) => other !== index)).map(rest => [item, ...rest]));
}

function deeplyFrozen(value) {
  if (value === null || typeof value !== "object") return true;
  return Object.isFrozen(value) && Object.values(value).every(deeplyFrozen);
}

/** A record with a correct content address over content the module never formed. */
const addressed = rest => ({ ...rest, id: semanticId(rest) });

function refuses(attempt, name) {
  assert.throws(attempt, error => {
    assert.equal(error.name, name);
    assert.match(error.message, /^MOOSE /u);
    return true;
  });
}

const numbered = (count, from = 0) => Array.from({ length: count }, (_, index) =>
  ({ lane: "agent-work", owner: A2A, identity: `task-${from + index}`, state: TASK_STATE.SUBMITTED }));

test("The module names exactly the three act kinds, the six lanes and its bounds", () => {
  assert.deepEqual(WORLD_ACT_KINDS, ["engine-admission", "gateway-call", "world-speech"]);
  assert.deepEqual(WORLD_ACT_LANES,
    ["federation", "agent-work", "delegation", "events", "deltas", "settlement"]);
  assert.deepEqual(WORLD_ACT_LIMITS, { worldBytes: 4096, textBytes: 2048, stateBytes: 128, faces: 64 });
  assert.ok([WORLD_ACT_KINDS, WORLD_ACT_LANES, WORLD_ACT_LIMITS].every(Object.isFrozen));
});

test("A World act keeps its native identity and is named by the content address of the rest", () => {
  const { id, ...rest } = act;
  assert.deepEqual(rest, {
    kind: "moose.world-act.v1",
    world: "meadow",
    dimension: "commons",
    native: { kind: "gateway-call", id: statement.id },
  });
  assert.equal(id, semanticId(rest));
  assert.ok(deeplyFrozen(act));

  const again = worldAct({ native: { id: statement.id, kind: "gateway-call" }, dimension: "commons", world: "meadow" });
  assert.equal(canonicalJson(again), canonicalJson(act));

  for (const kind of WORLD_ACT_KINDS) {
    const named = worldAct({ world: "meadow", native: { kind, id: "https://world.example/activities/7" } });
    assert.deepEqual(named.native, { kind, id: "https://world.example/activities/7" });
  }
});

test("A World act without a Dimension has no dimension member, and every member changes its identity", () => {
  const bare = worldAct({ world: "meadow", native: { kind: "gateway-call", id: statement.id } });
  assert.equal(Object.hasOwn(bare, "dimension"), false);
  assert.deepEqual(worldAct({ world: "meadow", dimension: undefined, native: bare.native }), bare);

  const ids = new Set([
    act.id,
    bare.id,
    worldAct({ world: "marsh", dimension: "commons", native: act.native }).id,
    worldAct({ world: "meadow", dimension: "annex", native: act.native }).id,
    worldAct({ world: "meadow", dimension: "commons", native: { kind: "engine-admission", id: statement.id } }).id,
    worldAct({ world: "meadow", dimension: "commons", native: { kind: "gateway-call", id: ni("another call") } }).id,
  ]);
  assert.equal(ids.size, 6);
});

test("A World act refuses an unknown native kind", () => {
  for (const kind of ["task", "TASK", "gateway-call ", "", undefined, null, 1]) {
    refuses(() => worldAct({ world: "meadow", native: { kind, id: statement.id } }), "TypeError");
  }
});

test("A World act refuses missing, unnamed, empty, malformed and unnormalized members", () => {
  const native = { kind: "gateway-call", id: statement.id };
  refuses(() => worldAct(), "TypeError");
  refuses(() => worldAct(null), "TypeError");
  refuses(() => worldAct([]), "TypeError");
  refuses(() => worldAct({ world: "meadow" }), "TypeError");
  refuses(() => worldAct({ native }), "TypeError");
  refuses(() => worldAct({ world: "meadow", native, session: "harness:one" }), "TypeError");
  refuses(() => worldAct({ world: "meadow", native: { ...native, state: "pending" } }), "TypeError");
  refuses(() => worldAct({ world: "meadow", native: { kind: "gateway-call" } }), "TypeError");
  for (const world of ["", "   ", 7, null, ["meadow"], "cafe\u0301", "\ud800"]) {
    refuses(() => worldAct({ world, native }), "TypeError");
  }
  for (const dimension of ["", " ", null, 0, "cafe\u0301"]) {
    refuses(() => worldAct({ world: "meadow", dimension, native }), "TypeError");
  }
  for (const id of ["", "\t", 7, null, "\udc00"]) {
    refuses(() => worldAct({ world: "meadow", native: { kind: "gateway-call", id } }), "TypeError");
  }
  assert.equal(worldAct({ world: "caf\u00e9", native }).world, "caf\u00e9");
});

test("A World act refuses a decomposed World name that the gateway binding admits", () => {
  const native = { kind: "gateway-call", id: statement.id };
  const decomposed = worldGatewayBinding({ ...declaration, world: "cafe\u0301" });
  assert.equal(decomposed.world, "cafe\u0301");
  assert.throws(() => worldAct({ world: decomposed.world, native }),
    { name: "TypeError", message: "MOOSE world act World must be nonempty well-formed text in Unicode NFC" });
  // The content-address owner names both spellings alike, so only one may be an act.
  assert.equal(semanticId({ world: "cafe\u0301" }), semanticId({ world: "caf\u00e9" }));
  assert.equal(worldAct({ world: decomposed.world.normalize("NFC"), native }).world, "caf\u00e9");
  refuses(() => worldAct({ world: "meadow", native: { kind: "world-speech", id: "https://world.example/cafe\u0301" } }),
    "TypeError");
});

test("A World act refuses a native identity that is not plain JSON data", () => {
  class Native { kind = "gateway-call"; id = statement.id; }
  const cyclic = { kind: "gateway-call", id: statement.id };
  cyclic.self = cyclic;
  const notRecords = [
    new Native(),
    new Map([["kind", "gateway-call"], ["id", statement.id]]),
    Object.assign(Object.create(null), { kind: "gateway-call", id: statement.id }),
    cyclic,
    undefined,
  ];
  for (const native of notRecords) {
    assert.throws(() => worldAct({ world: "meadow", native }),
      { name: "TypeError", message: "MOOSE world act native identity requires exactly kind, id" });
  }
  for (const id of [() => statement.id, undefined, { toString: () => statement.id }]) {
    assert.throws(() => worldAct({ world: "meadow", native: { kind: "gateway-call", id } }),
      { name: "TypeError", message: "MOOSE world act native identifier must be text" });
  }
});

test("A refusal of shape reads no unnamed member and repeats no name the caller chose", () => {
  let read = 0;
  const junk = { get inside() { read += 1; return "junk"; } };
  const record = worldActFaces(act, [submitted]);
  const secret = "Bearer sk-live-SECRET";
  const attempts = [
    () => worldAct({ world: "meadow", native: { kind: "gateway-call", id: statement.id, junk } }),
    () => worldAct({ world: "meadow", native: { kind: "gateway-call", id: statement.id }, junk }),
    () => worldActFace({ ...submitted, junk }),
    () => worldActFaces({ ...act, junk }, []),
    () => worldActFaces(act, [{ ...submitted, junk }]),
    () => joinWorldActFaces({ ...record, junk }, record),
    () => joinWorldActFaces(record, { ...record, faces: [{ ...submitted, junk }] }),
    () => readWorldActLane({ ...record, act: { ...act, junk } }, "agent-work"),
    () => worldAct({ world: "meadow", native: { kind: "gateway-call", id: statement.id, [secret]: undefined } }),
    () => worldActFace({ ...submitted, ["k".repeat(100_000)]: undefined }),
    () => worldActFaces({ ...act, [secret]: undefined }, []),
    () => readWorldActLane({ ...record, [secret]: undefined }, "agent-work"),
  ];
  for (const attempt of attempts) {
    assert.throws(attempt, error => {
      assert.equal(error.name, "TypeError");
      assert.match(error.message, /^MOOSE world act(?: [a-z ]+)? requires exactly [a-z, ]+$/u);
      return true;
    });
  }
  assert.equal(read, 0);
});

test("A member the record does not hold itself is absent, whatever Object.prototype holds", () => {
  const native = { kind: "gateway-call", id: statement.id };
  const bare = worldAct({ world: "meadow", native });
  const record = worldActFaces(bare, [submitted]);
  const reading = readWorldActLane(record, "agent-work");
  const inherited = { dimension: "inherited", receipt: "https://world.example/receipts/inherited" };
  const held = {};
  for (const [member, value] of Object.entries(inherited)) {
    Object.defineProperty(Object.prototype, member, { value, configurable: true, enumerable: true, writable: true });
  }
  try {
    held.act = worldAct({ world: "meadow", native });
    held.face = worldActFace(submitted);
    held.record = worldActFaces(bare, [submitted]);
    held.joined = joinWorldActFaces(record, record);
    held.reading = readWorldActLane(record, "agent-work");
  } finally {
    for (const member of Object.keys(inherited)) delete Object.prototype[member];
  }
  assert.equal(Object.hasOwn(Object.prototype, "dimension") || Object.hasOwn(Object.prototype, "receipt"), false);
  assert.equal(Object.hasOwn(held.act, "dimension"), false);
  assert.equal(canonicalJson(held.act), canonicalJson(bare));
  assert.equal(Object.hasOwn(held.face, "receipt"), false);
  assert.equal(canonicalJson(held.record), canonicalJson(record));
  assert.equal(canonicalJson(held.joined), canonicalJson(record));
  assert.equal(canonicalJson(held.reading), canonicalJson(reading));
  assert.deepEqual(reading.identities[0].states, [{ state: TASK_STATE.SUBMITTED }]);
});

test("A World act bounds its World, Dimension and native identifier in UTF-8 bytes", () => {
  const native = { kind: "gateway-call", id: statement.id };
  const { worldBytes, textBytes } = WORLD_ACT_LIMITS;
  assert.equal(worldAct({ world: "w".repeat(worldBytes), native }).world.length, worldBytes);
  refuses(() => worldAct({ world: "w".repeat(worldBytes + 1), native }), "RangeError");
  assert.equal(worldAct({ world: "meadow", dimension: "d".repeat(worldBytes), native }).dimension.length, worldBytes);
  refuses(() => worldAct({ world: "meadow", dimension: "d".repeat(worldBytes + 1), native }), "RangeError");
  assert.equal(worldAct({ world: "meadow", native: { ...native, id: "i".repeat(textBytes) } }).native.id.length, textBytes);
  refuses(() => worldAct({ world: "meadow", native: { ...native, id: "i".repeat(textBytes + 1) } }), "RangeError");
  // 683 three-byte characters are 2049 bytes in 683 code units.
  refuses(() => worldAct({ world: "meadow", native: { ...native, id: "€".repeat(683) } }), "RangeError");
});

test("A face records one lane's own identifier and state word exactly as its owner gave them", () => {
  const face = worldActFace(working);
  assert.deepEqual(face, {
    lane: "agent-work",
    owner: A2A,
    identity: statement.id,
    state: "TASK_STATE_WORKING",
    receipt: ni("task snapshot"),
  });
  assert.ok(deeplyFrozen(face));
  assert.equal(Object.hasOwn(worldActFace(submitted), "receipt"), false);
  assert.deepEqual(worldActFace({ ...submitted, receipt: undefined }), worldActFace(submitted));
  assert.equal(worldActFace(delivered).receipt, "https://world.example/receipts/1");
  for (const lane of WORLD_ACT_LANES) assert.equal(worldActFace({ ...submitted, lane }).lane, lane);
  // The state word is copied, not interpreted: another lane's word stays that word.
  assert.equal(worldActFace({ ...delivered, state: TASK_STATE.COMPLETED }).state, "TASK_STATE_COMPLETED");
});

test("A face refuses a lane that is unknown", () => {
  for (const lane of ["a2a", "activitypub", "Federation", "agent work", "", undefined, null, 2, ["events"]]) {
    refuses(() => worldActFace({ ...submitted, lane }), "TypeError");
  }
});

test("A face refuses missing or unnamed members and text that is empty or not text", () => {
  refuses(() => worldActFace(), "TypeError");
  refuses(() => worldActFace(null), "TypeError");
  refuses(() => worldActFace("agent-work"), "TypeError");
  for (const member of ["lane", "owner", "identity", "state"]) {
    const { [member]: _, ...partial } = submitted;
    refuses(() => worldActFace(partial), "TypeError");
  }
  refuses(() => worldActFace({ ...submitted, current: true }), "TypeError");
  for (const member of ["owner", "identity", "state"]) {
    for (const value of ["", "  ", 1, null, {}, ["x"], "e\u0301", "\ud83d"]) {
      refuses(() => worldActFace({ ...submitted, [member]: value }), "TypeError");
    }
  }
});

test("A face refuses a receipt that is neither an ni name nor one canonical HTTPS URL", () => {
  const refused = [
    "http://world.example/receipts/1",
    "https://alice:secret@world.example/receipts/1",
    "https://@world.example/receipts/1",
    "https://:@world.example/receipts/1",
    "https://",
    "https:///receipts/1",
    "https://?receipt=1",
    "https://[",
    "https://world.example:port/receipts/1",
    "https://world.example/receipts/1 ",
    "https://world.example/\u0000receipts/1",
    "https://world.example/receipts/\u001b1",
    "https://world.example/receipts/\u007f",
    "https://world.example/receipts/\u0085",
    "https://\\\\world.example/receipts/1",
    "https://world.example\\receipts/1",
    "https://wor\u200bld.example/receipts/1",
    "https://world.example/receipts/\u202e1",
    "https://world.example/receipts/<1>",
    "https://world.example/receipts/{1}",
    "HTTPS://world.example/receipts/1",
    "ni:///sha-256;short",
    "ni:///md5;" + "A".repeat(43),
    "urn:uuid:6e8bc430-9c3a-11d9-9669-0800200c9a66",
    "receipt-1",
    "",
    null,
    7,
    { href: "https://world.example/receipts/1" },
  ];
  for (const receipt of refused) refuses(() => worldActFace({ ...submitted, receipt }), "TypeError");
  // One resource has one spelling: the URL standard's own.
  const respelled = [
    "https://w\u00f6rld.example/quittung/\u00e4#1",
    "https://world.example",
    "https://WORLD.example/receipts/1",
    "https://world.example:443/receipts/1",
    "https://world.example/a/../receipts/1",
  ];
  for (const receipt of respelled) {
    assert.equal(URL.canParse(receipt) && new URL(receipt).href !== receipt, true);
    refuses(() => worldActFace({ ...submitted, receipt }), "TypeError");
  }
  const admitted = [
    new URL("https://w\u00f6rld.example/quittung/\u00e4#1").href,
    "https://world.example/",
    "https://world.example:8443/receipts/1?of=task@world.example#first",
    "https://[2001:db8::1]/receipts/1",
    ni("receipt"),
  ];
  for (const receipt of admitted) assert.equal(worldActFace({ ...submitted, receipt }).receipt, receipt);
});

test("A face bounds its owner, identity and receipt at 2048 bytes and its state word at 128", () => {
  const { textBytes, stateBytes } = WORLD_ACT_LIMITS;
  for (const member of ["owner", "identity"]) {
    assert.equal(worldActFace({ ...submitted, [member]: "x".repeat(textBytes) })[member].length, textBytes);
    refuses(() => worldActFace({ ...submitted, [member]: "x".repeat(textBytes + 1) }), "RangeError");
  }
  assert.equal(worldActFace({ ...submitted, state: "s".repeat(stateBytes) }).state.length, stateBytes);
  refuses(() => worldActFace({ ...submitted, state: "s".repeat(stateBytes + 1) }), "RangeError");
  // 65 two-byte characters are 130 bytes in 65 code units.
  refuses(() => worldActFace({ ...submitted, state: "\u00e9".repeat(65) }), "RangeError");
  refuses(() => worldActFace({ ...submitted, receipt: "https://world.example/" + "r".repeat(textBytes) }), "RangeError");
});

test("The faces of an act are one record whose identity covers the act and the faces", () => {
  const record = worldActFaces(act, [submitted, delivered]);
  const { id, ...rest } = record;
  assert.deepEqual(Object.keys(record).sort(), ["act", "faces", "id", "kind"]);
  assert.equal(record.kind, "moose.world-act-faces.v1");
  assert.deepEqual(record.act, act);
  assert.equal(record.faces.length, 2);
  assert.equal(id, semanticId(rest));
  assert.equal(id, semanticId({ kind: "moose.world-act-faces.v1", act, faces: record.faces }));
  assert.ok(deeplyFrozen(record));

  const otherAct = worldAct({ world: "meadow", dimension: "commons", native: { kind: "gateway-call", id: ni("another call") } });
  assert.notEqual(worldActFaces(otherAct, [submitted, delivered]).id, id);
  assert.notEqual(worldActFaces(act, [submitted]).id, id);
  assert.notEqual(worldActFaces(act, [submitted, { ...delivered, state: "accepted" }]).id, id);
  assert.notEqual(worldActFaces(act, []).id, id);
});

test("The faces are held in one canonical order whatever order they arrive in, with exact duplicates removed", () => {
  const expected = [...new Set(everyFace.map(face => canonicalJson(face)))].sort();
  const orders = permutations(everyFace);
  assert.equal(orders.length, 120);
  const first = worldActFaces(act, orders[0]);
  assert.deepEqual(first.faces.map(face => canonicalJson(face)), expected);
  for (const order of orders) {
    const record = worldActFaces(act, order);
    assert.equal(canonicalJson(record), canonicalJson(first));
    assert.deepEqual(record, first);
  }

  const repeated = worldActFaces(act, [...everyFace, ...everyFace.toReversed(), { ...submitted }]);
  assert.equal(repeated.faces.length, everyFace.length);
  assert.equal(canonicalJson(repeated), canonicalJson(first));
  // A duplicate is exact: the same identifier with a receipt is another face.
  assert.equal(worldActFaces(act, [submitted, { ...submitted, receipt: ni("task snapshot") }]).faces.length, 2);
});

test("Joining two cross-references of the same act in either order, or twice, gives the same record", () => {
  const left = worldActFaces(act, [submitted, delivered]);
  const right = worldActFaces(act, [working, delivered, formed]);
  const joined = joinWorldActFaces(left, right);

  assert.equal(canonicalJson(joined), canonicalJson(joinWorldActFaces(right, left)));
  assert.deepEqual(joined, joinWorldActFaces(right, left));
  assert.deepEqual(joined, worldActFaces(act, [submitted, delivered, working, formed]));
  assert.ok(deeplyFrozen(joined));

  assert.deepEqual(joinWorldActFaces(left, left), left);
  assert.deepEqual(joinWorldActFaces(joined, joined), joined);
  assert.deepEqual(joinWorldActFaces(joined, left), joined);
  assert.deepEqual(joinWorldActFaces(right, joined), joined);
  assert.deepEqual(joinWorldActFaces(left, worldActFaces(act, [])), left);
});

test("A join is associative: every order and grouping of four cross-references gives equal bytes", () => {
  const records = [
    worldActFaces(act, []),
    worldActFaces(act, [submitted, delivered]),
    worldActFaces(act, [working, delivered]),
    worldActFaces(act, [formed, authorized, submitted]),
  ];
  const whole = canonicalJson(worldActFaces(act, everyFace));
  for (const [a, b, c, d] of permutations(records)) {
    const groupings = [
      joinWorldActFaces(joinWorldActFaces(joinWorldActFaces(a, b), c), d),
      joinWorldActFaces(a, joinWorldActFaces(b, joinWorldActFaces(c, d))),
      joinWorldActFaces(joinWorldActFaces(a, b), joinWorldActFaces(c, d)),
      joinWorldActFaces(a, joinWorldActFaces(joinWorldActFaces(b, c), d)),
      joinWorldActFaces(joinWorldActFaces(a, joinWorldActFaces(b, c)), d),
    ];
    for (const joined of groupings) assert.equal(canonicalJson(joined), whole);
  }
});

test("Two different states for one identifier are both kept, in either order of joining", () => {
  const earlier = worldActFaces(act, [submitted]);
  const later = worldActFaces(act, [working]);
  for (const joined of [joinWorldActFaces(earlier, later), joinWorldActFaces(later, earlier)]) {
    assert.equal(joined.faces.length, 2);
    assert.deepEqual(new Set(joined.faces.map(face => face.state)),
      new Set([TASK_STATE.SUBMITTED, TASK_STATE.WORKING]));
    const { identities } = readWorldActLane(joined, "agent-work");
    assert.equal(identities.length, 1);
    assert.equal(identities[0].identity, statement.id);
    assert.equal(identities[0].owner, A2A);
    assert.equal(identities[0].states.length, 2);
    assert.deepEqual(identities[0].states.find(({ state }) => state === TASK_STATE.SUBMITTED),
      { state: TASK_STATE.SUBMITTED });
    assert.deepEqual(identities[0].states.find(({ state }) => state === TASK_STATE.WORKING),
      { state: TASK_STATE.WORKING, receipt: ni("task snapshot") });
  }
  assert.deepEqual(readWorldActLane(joinWorldActFaces(earlier, later), "agent-work"),
    readWorldActLane(joinWorldActFaces(later, earlier), "agent-work"));
});

test("A lane with no face reads as empty, whatever the other lanes hold", () => {
  const empty = worldActFaces(act, []);
  for (const lane of WORLD_ACT_LANES) {
    assert.deepEqual(readWorldActLane(empty, lane), { lane, identities: [] });
  }

  const held = worldActFaces(act, everyFace);
  for (const lane of ["deltas", "settlement"]) {
    assert.deepEqual(readWorldActLane(held, lane), { lane, identities: [] });
    assert.ok(deeplyFrozen(readWorldActLane(held, lane)));
  }

  // A face claiming completion in every other lane leaves this lane empty.
  for (const lane of WORLD_ACT_LANES) {
    const others = WORLD_ACT_LANES.filter(other => other !== lane)
      .map(other => ({ lane: other, owner: A2A, identity: statement.id, state: TASK_STATE.COMPLETED }));
    assert.deepEqual(readWorldActLane(worldActFaces(act, others), lane), { lane, identities: [] });
  }
});

test("A lane is read only from its own faces and does not change when another lane gains one", () => {
  const before = worldActFaces(act, [submitted, working]);
  const reading = readWorldActLane(before, "agent-work");
  const after = joinWorldActFaces(before, worldActFaces(act, [delivered, formed, authorized]));
  assert.deepEqual(readWorldActLane(after, "agent-work"), reading);
  assert.deepEqual(readWorldActLane(after, "federation"), {
    lane: "federation",
    identities: [{
      identity: "https://world.example/activities/1",
      owner: ACTIVITYPUB,
      states: [{ state: "delivered", receipt: "https://world.example/receipts/1" }],
    }],
  });
  assert.ok(deeplyFrozen(readWorldActLane(after, "federation")));

  // One identifier text in two lanes, and from two owners, stays separate.
  const shared = worldActFaces(act, [
    { lane: "events", owner: JSON_ENGINE, identity: statement.id, state: "formed" },
    { lane: "agent-work", owner: A2A, identity: statement.id, state: TASK_STATE.FAILED },
    { lane: "agent-work", owner: "another-a2a-server", identity: statement.id, state: TASK_STATE.COMPLETED },
  ]);
  assert.deepEqual(readWorldActLane(shared, "events").identities,
    [{ identity: statement.id, owner: JSON_ENGINE, states: [{ state: "formed" }] }]);
  const work = readWorldActLane(shared, "agent-work").identities;
  assert.equal(work.length, 2);
  assert.deepEqual(work.find(({ owner }) => owner === A2A).states, [{ state: TASK_STATE.FAILED }]);
  assert.deepEqual(work.find(({ owner }) => owner === "another-a2a-server").states,
    [{ state: TASK_STATE.COMPLETED }]);
});

test("Reading a lane refuses a lane that is unknown", () => {
  const record = worldActFaces(act, everyFace);
  for (const lane of ["a2a", "", undefined, null, 0, "agent-work "]) {
    refuses(() => readWorldActLane(record, lane), "TypeError");
  }
});

test("A join of different acts refuses", () => {
  const record = worldActFaces(act, [submitted]);
  const others = [
    worldAct({ world: "meadow", dimension: "commons", native: { kind: "gateway-call", id: ni("another call") } }),
    worldAct({ world: "meadow", dimension: "commons", native: { kind: "engine-admission", id: statement.id } }),
    worldAct({ world: "marsh", dimension: "commons", native: act.native }),
    worldAct({ world: "meadow", dimension: "annex", native: act.native }),
    worldAct({ world: "meadow", native: act.native }),
  ];
  for (const other of others) {
    const foreign = worldActFaces(other, [submitted]);
    refuses(() => joinWorldActFaces(record, foreign), "TypeError");
    refuses(() => joinWorldActFaces(foreign, record), "TypeError");
  }
});

test("A cross-reference is plain JSON data: it survives its own serialization and is read again", () => {
  const record = worldActFaces(act, everyFace);
  const carried = JSON.parse(JSON.stringify(record));
  assert.deepEqual(joinWorldActFaces(carried, carried), record);
  assert.deepEqual(readWorldActLane(carried, "delegation"), readWorldActLane(record, "delegation"));
  assert.deepEqual(worldActFaces(JSON.parse(JSON.stringify(act)), everyFace), record);
});

test("An act, a face list or a faces record that is not plain JSON data refuses", () => {
  class Carrier { constructor(value) { Object.assign(this, value); } }
  const record = worldActFaces(act, [submitted]);
  const cyclic = { ...record };
  cyclic.self = cyclic;
  const sparse = [submitted];
  sparse[2] = delivered;

  for (const value of [new Carrier(act), new Map(Object.entries(act)), undefined, { ...act, read: () => act }]) {
    refuses(() => worldActFaces(value, []), "TypeError");
  }
  for (const faces of [[new Carrier(submitted)], [{ ...submitted, state: undefined }], sparse, [new Date(0)],
    new Set([submitted]), undefined, null, "faces", { 0: submitted, length: 1 }]) {
    refuses(() => worldActFaces(act, faces), "TypeError");
  }
  assert.throws(() => worldActFaces(act, sparse),
    { name: "TypeError", message: "MOOSE world act faces must not have a hole" });
  for (const value of [new Carrier(record), cyclic, undefined, null, "record", [record],
    { ...record, act: new Carrier(act) }, { ...record, faces: [new Carrier(submitted)] }]) {
    refuses(() => joinWorldActFaces(value, record), "TypeError");
    refuses(() => joinWorldActFaces(record, value), "TypeError");
    refuses(() => readWorldActLane(value, "agent-work"), "TypeError");
  }
});

test("A presented act refuses when its kind, members or content address differ", () => {
  const { id, ...rest } = act;
  refuses(() => worldActFaces({ ...act, id: ni("another act") }, []), "TypeError");
  refuses(() => worldActFaces({ ...act, id: null }, []), "TypeError");
  refuses(() => worldActFaces({ ...act, world: "marsh" }, []), "TypeError");
  refuses(() => worldActFaces(rest, []), "TypeError");
  refuses(() => worldActFaces(addressed({ ...rest, kind: "moose.world-act.v2" }), []), "TypeError");
  refuses(() => worldActFaces(addressed({ ...rest, session: "harness:one" }), []), "TypeError");
  // A correct content address does not admit a native kind the World does not have.
  refuses(() => worldActFaces(addressed({ ...rest, native: { kind: "task", id: statement.id } }), []), "TypeError");
  assert.equal(id, addressed(rest).id);
});

test("A presented faces record refuses when it is not exactly the canonical record of its faces", () => {
  const record = worldActFaces(act, everyFace);
  const { id, ...rest } = record;
  const forgeries = [
    { ...record, id: ni("another record") },
    { ...record, id: 7 },
    { ...record, id: "\ud800" },
    rest,
    { ...record, note: "current" },
    addressed({ ...rest, kind: "moose.world-act-faces.v2" }),
    addressed({ ...rest, faces: record.faces.toReversed() }),
    { ...record, faces: record.faces.toReversed() },
    addressed({ ...rest, faces: [...record.faces, record.faces[0]] }),
    { ...record, faces: record.faces.slice(1) },
    // A correct content address does not admit a face in a lane that does not exist.
    addressed({ ...rest, faces: [{ ...submitted, lane: "a2a" }] }),
    addressed({ ...rest, faces: [{ ...submitted, state: "" }] }),
    addressed({ ...rest, faces: [{ ...submitted, translated: TASK_STATE.COMPLETED }] }),
    addressed({ ...rest, act: addressed({ kind: "moose.world-act.v1", world: "meadow", native: { kind: "task", id: statement.id } }) }),
    addressed({ ...rest, act: act.id }),
  ];
  for (const forgery of forgeries) {
    refuses(() => joinWorldActFaces(forgery, record), "TypeError");
    refuses(() => joinWorldActFaces(record, forgery), "TypeError");
    refuses(() => readWorldActLane(forgery, "agent-work"), "TypeError");
  }
  assert.deepEqual(joinWorldActFaces(addressed(rest), record), record);
});

test("A faces record holds at most 64 faces, and a join that would hold more refuses", () => {
  const { faces } = WORLD_ACT_LIMITS;
  assert.equal(worldActFaces(act, numbered(faces)).faces.length, faces);
  refuses(() => worldActFaces(act, numbered(faces + 1)), "RangeError");
  // The bound is on what is read: a longer list refuses even when its faces repeat.
  refuses(() => worldActFaces(act, Array.from({ length: faces + 1 }, () => submitted)), "RangeError");

  const low = worldActFaces(act, numbered(40));
  const overlapping = worldActFaces(act, numbered(40, 24));
  const disjoint = worldActFaces(act, numbered(40, 40));
  assert.equal(joinWorldActFaces(low, overlapping).faces.length, faces);
  refuses(() => joinWorldActFaces(low, disjoint), "RangeError");
  refuses(() => joinWorldActFaces(disjoint, low), "RangeError");

  const oversized = addressed({ kind: "moose.world-act-faces.v1", act, faces: numbered(faces + 1) });
  refuses(() => readWorldActLane(oversized, "agent-work"), "RangeError");
  refuses(() => joinWorldActFaces(oversized, low), "RangeError");
});
