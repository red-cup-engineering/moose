// The UCAN owner's verifier cannot load in this checkout (a dependency of one
// of its dependencies is unavailable), so no real proof chain is verified
// here. `ownerDouble` below stands in for `verifyUcanInvocation` and returns a
// receipt of exactly the shape that the owner's source forms and freezes:
//   /home/user/ucan-invocation-verification-service/src/index.mjs
//   (@red-cup-engineering/ucan-invocation-verification-service, src/index.mjs)
// The double's receipt `id` and `capabilityNi` are stand-in names: the owner's
// identity function is its own and MOOSE never recomputes it. Everything else
// is real: the gateway statements come from the actual ../src/world-gateway.mjs
// and content addresses and canonical JSON from their owners.
import assert from "node:assert/strict";
import test from "node:test";
import { canonicalJson } from "@red-cup-engineering/json-engine";
import { semanticId } from "@red-cup-engineering/semiotic-content-address-system";
import { WORLD_GATEWAY_LIMITS, admitWorldGatewayCall, worldGatewayBinding } from "../src/world-gateway.mjs";
import {
  DELEGATED_ADMISSION_LIMITS,
  WORLD_OPERATION_ABILITY,
  admitDelegatedWorldCall,
  worldOperationCapability,
} from "../src/protocol/delegated-admission.mjs";

const ni = name => semanticId({ fixture: name });

const AT = "2026-12-05T00:00:00.000Z";
const SECONDS = Date.parse(AT) / 1000;
const after = ms => new Date(Date.parse(AT) + ms).toISOString();

const ACCOUNT = "did:pkh:eip155:1:0xAbCdEf0123456789aBcDeF0123456789AbCdEf01";
const CONTROLLER = "did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK";
const ACTOR = "did:key:z6MkjchhfUsD6mmvni8mCdXHw216Xrm9bQe2mBH1P5RDjVJG";
const AUDIENCE = "did:key:z6MknGc3ocHs3zdPiJbnaaqDi58NGb4pk1Sp9WxWufuXSdxf";
const INVOCATION_CID = "bafyreigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";
const DELEGATION_CID = "bafyreiaxnmoptsqiehdff2blpptvdbenxcz6xgrbojw5em36xovn2xea4y";
const SESSION = "harness:session-one";
const BEARER = "proof-bytes-that-must-never-be-copied";

const meadow = {
  world: "meadow",
  state: ni("meadow state authority"),
  issuer: "https://gateway.example/actors/gateway",
  recipient: "https://world.example/actors/meadow",
  catalogue: ni("catalogue"),
};
const orchard = { ...meadow, world: "orchard", state: ni("orchard state authority") };
const look = { verb: "look", operation: ni("look"), input: { at: "pond" } };
const lookElsewhere = { ...look, input: { at: "gate" } };
const take = { verb: "take", operation: ni("take"), input: { thing: "pebble" } };

// Real statements from the actual gateway entrance.
function admit(declaration, call) {
  worldGatewayBinding(declaration);
  return admitWorldGatewayCall(
    declaration,
    call,
    { principal: { subject: "did:example:alice" }, session: SESSION },
    { now: () => AT, nonce: () => "nonce-1" },
  );
}
const admitted = admit(meadow, look);

function readdressed(statement, changes) {
  const { id, ...said } = { ...statement, ...changes };
  return { ...said, id: semanticId(said) };
}

const authority = Object.freeze({ did: () => AUDIENCE });
const invocation = Object.freeze({ cid: Object.freeze({ toString: () => INVOCATION_CID }), bearer: BEARER });
const neverRevoked = async () => false;

/**
 * Stands in for the owner's verifyUcanInvocation. Like the owner, it asks the
 * injected observer about every proof and refuses a revoked one, then returns
 * the frozen receipt the owner's source forms. `alter` rewrites the receipt
 * body to model a receipt that answers something other than what was asked.
 */
function ownerDouble({ alter = body => body, refuse } = {}) {
  const calls = [];
  const verify = async options => {
    calls.push(options);
    if (refuse !== undefined) throw refuse;
    const proofChain = [DELEGATION_CID, INVOCATION_CID];
    for (const cid of proofChain) {
      if (await options.isRevoked(cid)) throw new TypeError(`UCAN proof ${cid} is revoked`);
    }
    const capability = Object.freeze({
      with: options.capability.with.toLowerCase(),
      can: options.capability.can,
      nb: Object.freeze(structuredClone(options.capability.nb)),
    });
    const body = alter({
      type: "UcanInvocationVerificationReceipt",
      version: 1,
      protocol: "UCAN",
      ucanVersion: "0.9.1",
      implementation: Object.freeze({
        core: "@ucanto/core@10.4.6",
        validator: "@ucanto/validator@10.0.1",
        principal: "@ucanto/principal@9.0.3",
      }),
      disposition: "authorized",
      revocationStatus: "active",
      controller: options.controller,
      actor: options.actor,
      audience: options.authority.did(),
      delegationCid: DELEGATION_CID,
      invocationCid: options.invocation.cid.toString(),
      capability,
      capabilityNi: semanticId(capability),
      proofChain: Object.freeze(proofChain),
      temporalBounds: Object.freeze({ notBefore: SECONDS - 600, expiration: SECONDS + 600, nonce: "ucan-nonce" }),
    });
    return Object.freeze({ id: semanticId(body), ...body });
  };
  return { verify, calls };
}

function request(changes = {}) {
  return {
    verify: ownerDouble().verify,
    invocation,
    authority,
    isRevoked: neverRevoked,
    controller: CONTROLLER,
    actor: ACTOR,
    account: ACCOUNT,
    statement: admitted.statement,
    call: admitted.call,
    now: () => after(1000),
    ...changes,
  };
}

const withBounds = bounds => request({
  verify: ownerDouble({
    alter: body => ({ ...body, temporalBounds: Object.freeze({ nonce: null, ...bounds }) }),
  }).verify,
});

function deeplyFrozen(value) {
  if (value === null || typeof value !== "object") return true;
  return Object.isFrozen(value) && Object.values(value).every(deeplyFrozen);
}

function everyKey(value) {
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, child]) => [...(Array.isArray(value) ? [] : [key]), ...everyKey(child)]);
}

function everyLeaf(value) {
  if (value === null || typeof value !== "object") return [value];
  return Object.values(value).flatMap(everyLeaf);
}

const refusal = (kind, message) => error => {
  assert.equal(Object.getPrototypeOf(error), kind.prototype);
  assert.match(error.message, /^MOOSE /u);
  assert.match(error.message, message);
  return true;
};

test("The World operation ability is world/invoke, an ability the UCAN owner's grammar admits", () => {
  // The owner's ABILITY grammar, from its source.
  const ownerAbility = /^[a-z][a-z0-9-]*(?:\/[a-zA-Z][a-zA-Z0-9-]*)+$/u;
  assert.equal(WORLD_OPERATION_ABILITY, "world/invoke");
  assert.match(WORLD_OPERATION_ABILITY, ownerAbility);
});

test("The delegated admission bounds on a call input and an admission window are the gateway's own", () => {
  assert.equal(DELEGATED_ADMISSION_LIMITS.inputBytes, WORLD_GATEWAY_LIMITS.inputBytes);
  assert.equal(DELEGATED_ADMISSION_LIMITS.lifetimeMs, WORLD_GATEWAY_LIMITS.lifetimeMs);
  assert.ok(Object.isFrozen(DELEGATED_ADMISSION_LIMITS));
});

test("A World operation capability names the owning account, the ability, and the World, state, operation and verb of the admitted statement and call", () => {
  const capability = worldOperationCapability({
    account: ACCOUNT, statement: admitted.statement, call: admitted.call,
  });
  assert.deepEqual(capability, {
    with: ACCOUNT.toLowerCase(),
    can: "world/invoke",
    nb: { world: "meadow", state: meadow.state, operation: look.operation, verb: "look" },
  });
  assert.ok(deeplyFrozen(capability));
  assert.deepEqual(
    worldOperationCapability({ account: ACCOUNT, statement: admitted.statement, call: admitted.call, exact: false }),
    capability,
  );
});

test("An exact World operation capability also names the statement's call identity, and only then does another input give another capability", () => {
  const elsewhere = admit(meadow, lookElsewhere);
  const exact = worldOperationCapability({
    account: ACCOUNT, statement: admitted.statement, call: admitted.call, exact: true,
  });
  assert.deepEqual(exact.nb, {
    world: "meadow", state: meadow.state, operation: look.operation, verb: "look", call: admitted.statement.call,
  });
  assert.equal(exact.nb.call, semanticId(admitted.call));
  assert.notEqual(
    canonicalJson(worldOperationCapability({ account: ACCOUNT, ...elsewhere, exact: true })),
    canonicalJson(exact),
  );
  assert.equal(
    canonicalJson(worldOperationCapability({ account: ACCOUNT, ...elsewhere })),
    canonicalJson(worldOperationCapability({ account: ACCOUNT, ...admitted })),
  );
});

test("A World operation capability refuses a call input that is not in Unicode NFC, so an exact capability binds one spelling of the input", () => {
  const composed = admit(meadow, { ...look, input: { at: "caf\u00e9" } });
  const decomposed = { ...look, input: { at: "cafe\u0301" } };
  // The two inputs differ in bytes, and the content-address owner names them alike.
  assert.notEqual(canonicalJson(decomposed.input), canonicalJson(composed.call.input));
  assert.equal(semanticId(decomposed), composed.statement.call);
  for (const exact of [true, false]) {
    assert.throws(
      () => worldOperationCapability({ account: ACCOUNT, statement: composed.statement, call: decomposed, exact }),
      refusal(TypeError, /gateway call input must be in Unicode NFC/u),
    );
    // A statement the gateway admitted over the decomposed spelling itself is refused as well.
    assert.throws(
      () => worldOperationCapability({ account: ACCOUNT, ...admit(meadow, decomposed), exact }),
      refusal(TypeError, /gateway call input must be in Unicode NFC/u),
    );
  }
  assert.throws(
    () => worldOperationCapability({
      account: ACCOUNT, ...admit(meadow, { ...look, input: { "cafe\u0301": "pond", nested: [{ at: "pond" }] } }),
    }),
    refusal(TypeError, /gateway call input must be in Unicode NFC/u),
  );
  assert.equal(
    worldOperationCapability({ account: ACCOUNT, ...composed, exact: true }).nb.call,
    composed.statement.call,
  );
});

test("A World operation capability refuses a call input the content-address owner cannot name, in MOOSE's words and without repeating the input", () => {
  const colliding = { ...look, input: { "caf\u00e9-secret-key": 1, "cafe\u0301-secret-key": 2 } };
  assert.throws(
    () => worldOperationCapability({ account: ACCOUNT, statement: admitted.statement, call: colliding }),
    error => {
      refusal(TypeError, /^MOOSE gateway call input has no content address$/u)(error);
      assert.doesNotMatch(error.message, /secret/u);
      // The owner's own refusal is kept as the cause.
      assert.match(error.cause.message, /collide after NFC normalization/u);
      return true;
    },
  );
});

test("A World operation capability refuses a statement whose content address no longer matches its members", () => {
  for (const changes of [{ world: "orchard" }, { state: orchard.state }, { subject: "did:example:mallory" },
    { call: semanticId(lookElsewhere) }, { until: after(120000) }, { id: ni("another statement") }]) {
    assert.throws(
      () => worldOperationCapability({
        account: ACCOUNT, statement: { ...admitted.statement, ...changes }, call: admitted.call,
      }),
      refusal(TypeError, /content address differs/u),
    );
  }
});

test("A World operation capability refuses a statement that does not bind the presented call", () => {
  for (const call of [lookElsewhere, take, { ...look, verb: "peek" }]) {
    assert.throws(
      () => worldOperationCapability({ account: ACCOUNT, statement: admitted.statement, call }),
      refusal(TypeError, /does not bind this exact call/u),
    );
  }
  // A statement addressed again over another call identity is whole, and still not this call's.
  const other = readdressed(admitted.statement, { call: semanticId(lookElsewhere) });
  assert.throws(
    () => worldOperationCapability({ account: ACCOUNT, statement: other, call: admitted.call }),
    refusal(TypeError, /does not bind this exact call/u),
  );
});

test("A World operation capability refuses anything that is not one whole gateway admission statement and one whole call", () => {
  const { session, ...withoutSession } = admitted.statement;
  const shapes = [
    [{ statement: withoutSession }, /gateway admission requires exactly/u],
    [{ statement: { ...admitted.statement, bearer: BEARER } }, /gateway admission requires exactly/u],
    [{ statement: null }, /gateway admission requires exactly/u],
    [{ statement: readdressed(admitted.statement, { kind: "feltos.world.gateway-binding" }) }, /kind must be feltos\.world\.gateway-admission/u],
    [{ statement: { ...admitted.statement, world: 7 } }, /gateway admission world must be text/u],
    [{ statement: readdressed(admitted.statement, { world: "me\u0301adow" }) }, /Unicode NFC/u],
    [{ statement: { ...admitted.statement, subject: "alice\ud800" } }, /gateway admission subject must be nonempty well-formed text/u],
    [{ statement: readdressed(admitted.statement, { subject: "anonymous" }) }, /subject must be an authenticated principal/u],
    [{ statement: readdressed(admitted.statement, { state: "not an ni" }) }, /gateway admission state must be a canonical content address/u],
    [{ statement: readdressed(admitted.statement, { binding: "meadow" }) }, /gateway admission binding must be a canonical content address/u],
    [{ statement: readdressed(admitted.statement, { catalogue: `${meadow.catalogue}x` }) }, /gateway admission catalogue must be a canonical content address/u],
    [{ statement: readdressed(admitted.statement, { until: "later" }) }, /expiry must be an instant/u],
    // An instant without a zone is another moment on a host in another zone.
    [{ statement: readdressed(admitted.statement, { at: "2026-12-05T00:00:00", until: "2026-12-05T00:01:00" }) }, /admission time must be an instant that names its zone/u],
    [{ statement: readdressed(admitted.statement, { until: "2026-12-05T00:01:00" }) }, /admission expiry must be an instant that names its zone/u],
    [{ statement: readdressed(admitted.statement, { until: "Sat, 05 Dec 2026 00:01:00 GMT" }) }, /admission expiry must be an instant that names its zone/u],
    [{ statement: readdressed(admitted.statement, { until: after(WORLD_GATEWAY_LIMITS.lifetimeMs + 1) }) }, /one bounded gateway lifetime/u],
    [{ statement: readdressed(admitted.statement, { until: AT }) }, /one bounded gateway lifetime/u],
    [{ call: { ...admitted.call, argv: [] } }, /gateway call requires exactly verb, operation, input/u],
    [{ call: { verb: "look", operation: look.operation } }, /gateway call requires exactly verb, operation, input/u],
    [{ call: { ...admitted.call, verb: "Look" } }, /canonical owner verb/u],
    [{ call: { ...admitted.call, operation: "look" } }, /canonical content address/u],
    [{ call: { ...admitted.call, input: { at: undefined } } }, /gateway call input has no canonical JSON/u],
    [{ call: { ...admitted.call, input: { at: "\ud800" } } }, /gateway call input has no canonical JSON/u],
  ];
  for (const [changes, message] of shapes) {
    assert.throws(
      () => worldOperationCapability({ account: ACCOUNT, statement: admitted.statement, call: admitted.call, ...changes }),
      refusal(TypeError, message),
    );
  }
});

test("A World operation capability refuses an account that is not a did:pkh:eip155 resource, an exact that is not a boolean, and an unknown option", () => {
  for (const account of ["did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK", "did:pkh:eip155:0:0x" + "a".repeat(40),
    "did:pkh:eip155:1:0x" + "a".repeat(39), "0x" + "a".repeat(40), "did:pkh:solana:1:" + "a".repeat(40)]) {
    assert.throws(
      () => worldOperationCapability({ account, ...admitted }),
      refusal(TypeError, /did:pkh:eip155 resource of the account that owns the World/u),
    );
  }
  assert.throws(() => worldOperationCapability({ ...admitted }), refusal(TypeError, /requires exactly account, statement, call/u));
  assert.throws(
    () => worldOperationCapability({ account: ACCOUNT, ...admitted, exact: "true" }),
    refusal(TypeError, /exact must be true or false/u),
  );
  assert.throws(
    () => worldOperationCapability({ account: ACCOUNT, ...admitted, Exact: true }),
    refusal(TypeError, /requires exactly account, statement, call, and optionally exact/u),
  );
  assert.throws(() => worldOperationCapability(), refusal(TypeError, /requires exactly/u));
});

test("A World operation capability refuses a reading beyond its size bounds with a RangeError", () => {
  const large = { ...look, input: { text: "x".repeat(DELEGATED_ADMISSION_LIMITS.inputBytes) } };
  assert.throws(
    () => worldOperationCapability({ account: ACCOUNT, statement: admitted.statement, call: large }),
    refusal(RangeError, /input exceeds 8192 bytes/u),
  );
  // The gateway's own bounds: 2048 bytes for a subject or session, 128 for a nonce, 40 for an instant.
  const members = [
    [{ world: "w".repeat(DELEGATED_ADMISSION_LIMITS.textBytes + 1) }, /gateway admission world exceeds 4096 bytes/u],
    [{ subject: "s".repeat(DELEGATED_ADMISSION_LIMITS.subjectBytes + 1) }, /gateway admission subject exceeds 2048 bytes/u],
    [{ session: "s".repeat(DELEGATED_ADMISSION_LIMITS.sessionBytes + 1) }, /gateway admission session exceeds 2048 bytes/u],
    [{ nonce: "n".repeat(DELEGATED_ADMISSION_LIMITS.nonceBytes + 1) }, /gateway admission nonce exceeds 128 bytes/u],
    [{ at: `2026-12-05T00:00:00.${"0".repeat(DELEGATED_ADMISSION_LIMITS.instantBytes)}Z` }, /gateway admission time exceeds 40 bytes/u],
  ];
  for (const [changes, message] of members) {
    assert.throws(
      () => worldOperationCapability({
        account: ACCOUNT, statement: readdressed(admitted.statement, changes), call: admitted.call,
      }),
      refusal(RangeError, message),
    );
  }
  // A member at its bound is read: the same statement with the longest subject, session and nonce.
  const longest = readdressed(admitted.statement, {
    subject: "s".repeat(DELEGATED_ADMISSION_LIMITS.subjectBytes),
    session: "s".repeat(DELEGATED_ADMISSION_LIMITS.sessionBytes),
    nonce: "n".repeat(DELEGATED_ADMISSION_LIMITS.nonceBytes),
  });
  assert.equal(
    worldOperationCapability({ account: ACCOUNT, statement: longest, call: admitted.call }).nb.world,
    "meadow",
  );
  assert.throws(
    () => worldOperationCapability({ account: ACCOUNT + "0".repeat(DELEGATED_ADMISSION_LIMITS.textBytes), ...admitted }),
    refusal(RangeError, /world account exceeds 4096 bytes/u),
  );
});

test("A call input beyond its size bound refuses where the bound is passed, before the rest of it is read", () => {
  // Each input is too large and also holds, further on, something that is not JSON.
  // The JSON owner's bound stops the reading first, so the refusal is the size.
  const beyond = [
    { a: "x".repeat(DELEGATED_ADMISSION_LIMITS.inputBytes), b: undefined },
    ["x".repeat(DELEGATED_ADMISSION_LIMITS.inputBytes + 1), () => {}],
    Array.from({ length: DELEGATED_ADMISSION_LIMITS.inputBytes + 1 }, () => undefined),
    Object.fromEntries(Array.from({ length: DELEGATED_ADMISSION_LIMITS.inputBytes + 1 }, (_, index) => [`k${index}`, undefined])),
    { ["k".repeat(DELEGATED_ADMISSION_LIMITS.inputBytes + 1)]: undefined },
  ];
  for (const input of beyond) {
    assert.throws(
      () => worldOperationCapability({ account: ACCOUNT, statement: admitted.statement, call: { ...look, input } }),
      refusal(RangeError, /gateway call input exceeds 8192 bytes/u),
    );
  }
  // An input exactly at the bound is read, as the gateway reads it.
  const filler = "x".repeat(DELEGATED_ADMISSION_LIMITS.inputBytes - canonicalJson({ text: "" }).length);
  const full = admit(meadow, { ...look, input: { text: filler } });
  assert.equal(canonicalJson(full.call.input).length, DELEGATED_ADMISSION_LIMITS.inputBytes);
  assert.equal(worldOperationCapability({ account: ACCOUNT, ...full, exact: true }).nb.call, full.statement.call);
});

test("A delegated admission hands the UCAN owner its own options unchanged together with the exact capability MOOSE names", async () => {
  const owner = ownerDouble();
  const options = request({ verify: owner.verify, exact: true });
  await admitDelegatedWorldCall(options);
  assert.equal(owner.calls.length, 1);
  const [asked] = owner.calls;
  assert.deepEqual(Object.keys(asked), ["invocation", "authority", "isRevoked", "controller", "actor", "capability"]);
  assert.equal(asked.invocation, invocation);
  assert.equal(asked.authority, authority);
  assert.equal(asked.isRevoked, neverRevoked);
  assert.equal(asked.controller, CONTROLLER);
  assert.equal(asked.actor, ACTOR);
  assert.deepEqual(asked.capability, worldOperationCapability({
    account: ACCOUNT, statement: admitted.statement, call: admitted.call, exact: true,
  }));
});

test("A delegated admission returns one frozen premise naming the statement, call, subject, principals, capability and the owner's receipt identities", async () => {
  const premise = await admitDelegatedWorldCall(request());
  assert.deepEqual(premise, {
    kind: "moose.delegated-world-call.v1",
    statement: admitted.statement.id,
    call: admitted.statement.call,
    subject: "did:example:alice",
    controller: CONTROLLER,
    actor: ACTOR,
    audience: AUDIENCE,
    capability: {
      with: ACCOUNT.toLowerCase(),
      can: "world/invoke",
      nb: { world: "meadow", state: meadow.state, operation: look.operation, verb: "look" },
    },
    receipt: {
      id: premise.receipt.id,
      delegationCid: DELEGATION_CID,
      invocationCid: INVOCATION_CID,
      proofChain: [DELEGATION_CID, INVOCATION_CID],
      temporalBounds: { notBefore: SECONDS - 600, expiration: SECONDS + 600 },
    },
  });
  assert.deepEqual(Object.keys(premise),
    ["kind", "statement", "call", "subject", "controller", "actor", "audience", "capability", "receipt"]);
  assert.ok(deeplyFrozen(premise));

  // The receipt identity is the owner's own, copied and not recomputed.
  const owner = ownerDouble();
  const again = await admitDelegatedWorldCall(request({ verify: owner.verify }));
  const issued = await owner.verify(owner.calls[0]);
  assert.equal(again.receipt.id, issued.id);
  assert.deepEqual(again, premise);
});

test("Nothing in a delegated admission says the act is allowed: no member, word or boolean means granted", async () => {
  for (const exact of [false, true]) {
    const premise = await admitDelegatedWorldCall(request({ exact }));
    for (const key of everyKey(premise)) {
      assert.doesNotMatch(key, /allow|grant|authori[sz]|permit|admit|accept|approv|decision|disposition|revoc|status|standing|valid|^ok$/iu);
    }
    assert.ok(everyLeaf(premise).every(leaf => typeof leaf !== "boolean"));
    assert.doesNotMatch(canonicalJson(premise), /authorized|active|allowed|granted|permitted|approved/iu);
  }
});

test("A delegated admission carries no invocation, proof bytes, session, nonce or bearer", async () => {
  const premise = await admitDelegatedWorldCall(request({ exact: true }));
  for (const key of everyKey(premise)) {
    assert.ok(!["invocation", "session", "bearer", "nonce", "hand", "input"].includes(key));
  }
  const written = canonicalJson(premise);
  for (const secret of [SESSION, BEARER, admitted.statement.nonce, "ucan-nonce", "pond"]) {
    assert.ok(!written.includes(secret));
  }
});

test("A delegated admission refuses a receipt for another audience, controller or actor", async () => {
  const others = [
    [{ audience: CONTROLLER }, /another audience/u],
    [{ controller: AUDIENCE }, /another controller or actor/u],
    [{ actor: AUDIENCE }, /another controller or actor/u],
  ];
  for (const [changes, message] of others) {
    const { verify } = ownerDouble({ alter: body => ({ ...body, ...changes }) });
    await assert.rejects(admitDelegatedWorldCall(request({ verify })), refusal(TypeError, message));
  }
  // The audience asked for is the authority's own, whatever the receipt says of itself.
  const elsewhere = Object.freeze({ did: () => CONTROLLER });
  const { verify } = ownerDouble({ alter: body => ({ ...body, audience: AUDIENCE }) });
  await assert.rejects(
    admitDelegatedWorldCall(request({ verify, authority: elsewhere })),
    refusal(TypeError, /another audience/u),
  );
});

test("A delegated admission refuses a receipt for another capability, account or ability", async () => {
  const capabilityOf = body => body.capability;
  const others = [
    body => ({ ...capabilityOf(body), can: "world/read" }),
    body => ({ ...capabilityOf(body), with: "did:pkh:eip155:1:0x" + "b".repeat(40) }),
    body => ({ ...capabilityOf(body), with: ACCOUNT }),
    body => ({ ...capabilityOf(body), nb: {} }),
    body => ({ ...capabilityOf(body), nb: { ...capabilityOf(body).nb, verb: "peek" } }),
    body => ({ ...capabilityOf(body), nb: { ...capabilityOf(body).nb, extra: "caveat" } }),
    () => null,
    () => "world/invoke",
  ];
  const message = refusal(TypeError, /another capability than this World operation/u);
  for (const other of others) {
    const { verify } = ownerDouble({ alter: body => ({ ...body, capability: other(body) }) });
    await assert.rejects(admitDelegatedWorldCall(request({ verify })), message);
  }
  const { verify } = ownerDouble({ alter: ({ capability, ...body }) => body });
  await assert.rejects(admitDelegatedWorldCall(request({ verify })), message);
});

test("A delegated admission refuses a receipt for another World, another operation, or another call under exact", async () => {
  const receiptFor = (other, exact) => ownerDouble({
    alter: body => ({
      ...body,
      capability: worldOperationCapability({ account: ACCOUNT, statement: other.statement, call: other.call, exact }),
    }),
  }).verify;
  const message = refusal(TypeError, /another capability than this World operation/u);

  // Another World: the same operation admitted by another World's gateway.
  await assert.rejects(admitDelegatedWorldCall(request({ verify: receiptFor(admit(orchard, look), false) })), message);
  // Another operation of this World.
  await assert.rejects(admitDelegatedWorldCall(request({ verify: receiptFor(admit(meadow, take), false) })), message);
  // Another call of this operation: refused under exact, and the same capability otherwise.
  const elsewhere = admit(meadow, lookElsewhere);
  await assert.rejects(admitDelegatedWorldCall(request({ verify: receiptFor(elsewhere, true), exact: true })), message);
  assert.equal((await admitDelegatedWorldCall(request({ verify: receiptFor(elsewhere, false) }))).call, admitted.statement.call);
  // A receipt for the operation at large does not answer an exact request, nor the reverse.
  await assert.rejects(admitDelegatedWorldCall(request({ verify: receiptFor(admitted, false), exact: true })), message);
  await assert.rejects(admitDelegatedWorldCall(request({ verify: receiptFor(admitted, true) })), message);
});

test("A delegated admission refuses when the receipt's time bounds have expired or are not yet valid at the admission instant", async () => {
  const outside = refusal(TypeError, /outside the UCAN receipt's time bounds/u);
  // now is one second after the statement's admission instant.
  await assert.rejects(admitDelegatedWorldCall(withBounds({ notBefore: null, expiration: SECONDS - 30 })), outside);
  await assert.rejects(admitDelegatedWorldCall(withBounds({ notBefore: null, expiration: SECONDS + 1 })), outside);
  await assert.rejects(admitDelegatedWorldCall(withBounds({ notBefore: SECONDS + 2, expiration: SECONDS + 600 })), outside);
  await assert.rejects(
    admitDelegatedWorldCall({ ...withBounds({ notBefore: SECONDS + 1, expiration: SECONDS + 600 }), now: () => after(999) }),
    outside,
  );

  // The bounds are read in whole seconds, as the UCAN owner's library reads them
  // (@ipld/dag-ucan 3.4.5: too early while now <= notBefore, expired once expiration <= now).
  // The notBefore second itself is still too early, to its last millisecond.
  const fromNextSecond = withBounds({ notBefore: SECONDS + 1, expiration: SECONDS + 600 });
  await assert.rejects(admitDelegatedWorldCall(fromNextSecond), outside);
  await assert.rejects(admitDelegatedWorldCall({ ...fromNextSecond, now: () => after(1999) }), outside);
  await admitDelegatedWorldCall({ ...fromNextSecond, now: () => after(2000) });
  await admitDelegatedWorldCall(withBounds({ notBefore: SECONDS, expiration: SECONDS + 600 }));
  // The expiration second is the first that is no longer valid.
  await admitDelegatedWorldCall(withBounds({ notBefore: null, expiration: SECONDS + 2 }));
  await admitDelegatedWorldCall({ ...withBounds({ notBefore: null, expiration: SECONDS + 1 }), now: () => after(999) });
  await assert.rejects(
    admitDelegatedWorldCall({ ...withBounds({ notBefore: null, expiration: SECONDS + 1 }), now: () => after(1000) }),
    outside,
  );
});

test("A delegated admission reads the host clock once, and only after the UCAN owner has answered", async () => {
  const log = [];
  const owner = ownerDouble();
  const premise = await admitDelegatedWorldCall(request({
    verify: async options => {
      const receipt = await owner.verify(options);
      log.push("owner answered");
      return receipt;
    },
    now: () => {
      log.push("clock read");
      return after(1000);
    },
  }));
  assert.equal(premise.statement, admitted.statement.id);
  assert.deepEqual(log, ["owner answered", "clock read"]);

  // A clock that moves while the owner is answering is read where it then stands.
  const slowly = (elapsed, alter) => {
    let clock = after(1000);
    const { verify } = ownerDouble({ alter });
    return request({
      verify: async options => {
        const receipt = await verify(options);
        clock = after(elapsed);
        return receipt;
      },
      now: () => clock,
    });
  };
  // The statement's window closes during the answer.
  await assert.rejects(
    admitDelegatedWorldCall(slowly(WORLD_GATEWAY_LIMITS.lifetimeMs + 1)),
    refusal(TypeError, /outside the gateway admission window/u),
  );
  // The receipt's expiration passes during the answer, inside the statement's window.
  const brief = body => ({ ...body, temporalBounds: Object.freeze({ notBefore: null, expiration: SECONDS + 30, nonce: null }) });
  await assert.rejects(
    admitDelegatedWorldCall(slowly(30000, brief)),
    refusal(TypeError, /outside the UCAN receipt's time bounds/u),
  );
  assert.equal((await admitDelegatedWorldCall(slowly(29999, brief))).receipt.temporalBounds.expiration, SECONDS + 30);
});

test("A delegated admission refuses when the statement's admission window has expired or has not begun", async () => {
  const outside = refusal(TypeError, /outside the gateway admission window/u);
  const lifetime = WORLD_GATEWAY_LIMITS.lifetimeMs;
  await assert.rejects(admitDelegatedWorldCall(request({ now: () => after(lifetime + 1) })), outside);
  await assert.rejects(admitDelegatedWorldCall(request({ now: () => after(-1) })), outside);
  // The window is closed at both ends, as the gateway reads it.
  await admitDelegatedWorldCall(request({ now: () => AT }));
  await admitDelegatedWorldCall(request({ now: () => after(lifetime) }));
});

test("A delegated admission refuses a tampered statement before the UCAN owner is asked anything", async () => {
  const owner = ownerDouble();
  for (const changes of [{ world: "orchard" }, { subject: "did:example:mallory" }, { until: after(30000) }]) {
    await assert.rejects(
      admitDelegatedWorldCall(request({ verify: owner.verify, statement: { ...admitted.statement, ...changes } })),
      refusal(TypeError, /content address differs/u),
    );
  }
  await assert.rejects(
    admitDelegatedWorldCall(request({ verify: owner.verify, call: lookElsewhere })),
    refusal(TypeError, /does not bind this exact call/u),
  );
  assert.equal(owner.calls.length, 0);
});

test("A refusal by the UCAN owner is thrown on as the owner threw it and never becomes a premise", async () => {
  const unauthorized = Object.assign(new Error("UCAN invocation is unauthorized: proof is not for this capability"), {
    cause: new Error("proof is not for this capability"),
  });
  await assert.rejects(
    admitDelegatedWorldCall(request({ verify: ownerDouble({ refuse: unauthorized }).verify })),
    error => error === unauthorized,
  );
  const shape = new TypeError("invocation must be an official ucanto Invocation view");
  await assert.rejects(
    admitDelegatedWorldCall(request({ verify: () => { throw shape; } })),
    error => error === shape,
  );
});

test("A delegated admission asks the UCAN owner again each time, so a proof revoked since the last admission refuses", async () => {
  const owner = ownerDouble();
  const revoked = new Set();
  const options = request({ verify: owner.verify, isRevoked: async cid => revoked.has(cid) });
  const first = await admitDelegatedWorldCall(options);
  assert.equal(first.receipt.delegationCid, DELEGATION_CID);
  revoked.add(DELEGATION_CID);
  await assert.rejects(admitDelegatedWorldCall(options), {
    name: "TypeError",
    message: `UCAN proof ${DELEGATION_CID} is revoked`,
  });
  assert.equal(owner.calls.length, 2);
});

test("A delegated admission refuses a receipt that is not the owner's authorized, active version 1 receipt", async () => {
  const others = [
    [{ disposition: "unauthorized" }, /not an authorized, active verification/u],
    [{ disposition: null }, /not an authorized, active verification/u],
    [{ revocationStatus: "revoked" }, /not an authorized, active verification/u],
    [{ revocationStatus: "unknown" }, /not an authorized, active verification/u],
    [{ type: "UcanDelegationReceipt" }, /version 1 receipt for UCAN 0\.9\.1/u],
    [{ version: 2 }, /version 1 receipt for UCAN 0\.9\.1/u],
    [{ protocol: "CapTP" }, /version 1 receipt for UCAN 0\.9\.1/u],
    [{ ucanVersion: "1.0.0" }, /version 1 receipt for UCAN 0\.9\.1/u],
    [{ proofChain: [] }, /must name its proof chain/u],
    [{ proofChain: DELEGATION_CID }, /must name its proof chain/u],
    [{ proofChain: [DELEGATION_CID, 7] }, /UCAN proof identity must be text/u],
    [{ delegationCid: null }, /UCAN delegation identity must be text/u],
    [{ invocationCid: "" }, /UCAN invocation identity must be nonempty/u],
    [{ temporalBounds: null }, /time bounds in whole seconds/u],
    [{ temporalBounds: { notBefore: null, expiration: null, nonce: null } }, /time bounds in whole seconds/u],
    [{ temporalBounds: { notBefore: 1.5, expiration: SECONDS + 600, nonce: null } }, /time bounds in whole seconds/u],
    [{ temporalBounds: { expiration: SECONDS + 600, nonce: null } }, /time bounds in whole seconds/u],
  ];
  for (const [changes, message] of others) {
    const { verify } = ownerDouble({ alter: body => ({ ...body, ...changes }) });
    await assert.rejects(admitDelegatedWorldCall(request({ verify })), refusal(TypeError, message));
  }
  // A receipt that leaves a member out is refused like one that states it wrongly.
  const absent = [
    [({ disposition, ...body }) => body, /not an authorized, active verification/u],
    [({ revocationStatus, ...body }) => body, /not an authorized, active verification/u],
    [({ audience, ...body }) => body, /another audience/u],
    [({ temporalBounds, ...body }) => body, /time bounds in whole seconds/u],
    [({ proofChain, ...body }) => body, /must name its proof chain/u],
  ];
  for (const [alter, message] of absent) {
    await assert.rejects(
      admitDelegatedWorldCall(request({ verify: ownerDouble({ alter }).verify })),
      refusal(TypeError, message),
    );
  }
  for (const answer of [undefined, null, true, "authorized", [], { allowed: true }]) {
    await assert.rejects(admitDelegatedWorldCall(request({ verify: async () => answer })), refusal(TypeError, /UCAN verification receipt/u));
  }
  const issued = await ownerDouble().verify(request({ capability: worldOperationCapability({ account: ACCOUNT, ...admitted }) }));
  const { id, ...unnamed } = issued;
  await assert.rejects(
    admitDelegatedWorldCall(request({ verify: async () => unnamed })),
    refusal(TypeError, /UCAN verification receipt identity must be text/u),
  );
  // Text the JSON owner cannot write canonically refuses in MOOSE's words, with the owner's refusal as its cause.
  await assert.rejects(
    admitDelegatedWorldCall(request({ verify: async () => ({ ...issued, capabilityNi: "\ud800" }) })),
    refusal(TypeError, /UCAN verification receipt has no canonical JSON/u),
  );
});

test("A delegated admission refuses a receipt beyond its size bound with a RangeError", async () => {
  const cid = index => `${DELEGATION_CID}${String(index).padStart(5, "0")}`;
  const proofChain = Array.from({ length: 1200 }, (_, index) => cid(index));
  const { verify } = ownerDouble({ alter: body => ({ ...body, proofChain }) });
  await assert.rejects(
    admitDelegatedWorldCall(request({ verify })),
    refusal(RangeError, /receipt exceeds 65536 bytes/u),
  );
  // The bound stops the reading: what lies beyond it in the answer is never reached.
  const issued = await ownerDouble().verify(request({ capability: worldOperationCapability({ account: ACCOUNT, ...admitted }) }));
  for (const beyond of [
    { ...issued, proofChain, zz: undefined },
    { ...issued, proofChain: Array.from({ length: DELEGATED_ADMISSION_LIMITS.receiptBytes + 1 }, () => undefined) },
    Array.from({ length: DELEGATED_ADMISSION_LIMITS.receiptBytes + 1 }, () => undefined),
    "x".repeat(DELEGATED_ADMISSION_LIMITS.receiptBytes + 1),
  ]) {
    await assert.rejects(
      admitDelegatedWorldCall(request({ verify: async () => beyond })),
      refusal(RangeError, /receipt exceeds 65536 bytes/u),
    );
  }
});

test("A delegated admission refuses options that are not the owner's verifier, a verifier authority, text principals and a host clock", async () => {
  const owner = ownerDouble();
  const shapes = [
    [{ verify: undefined }, /needs the UCAN owner's verifyUcanInvocation/u],
    [{ authority: { did: AUDIENCE } }, /needs the UCAN owner's verifier as its authority/u],
    [{ authority: null }, /needs the UCAN owner's verifier as its authority/u],
    [{ authority: { did: () => 7 } }, /audience must be text/u],
    [{ controller: undefined }, /controller must be text/u],
    [{ controller: "did:key:\ud800" }, /controller must be nonempty well-formed text/u],
    [{ actor: { did: () => ACTOR } }, /actor must be text/u],
    [{ actor: "did:key:\udc00" }, /actor must be nonempty well-formed text/u],
    [{ authority: { did: () => "\ud800" } }, /audience must be nonempty well-formed text/u],
    [{ now: after(1000) }, /needs its admission time from the host/u],
    // MOOSE reads no clock of its own: a clock left undefined is not replaced by the process clock.
    [{ now: undefined }, /needs its admission time from the host/u],
    [{ account: "did:example:alice" }, /did:pkh:eip155 resource/u],
    [{ exact: 1 }, /exact must be true or false/u],
    [{ bearer: BEARER }, /delegated world call requires exactly/u],
  ];
  for (const [changes, message] of shapes) {
    await assert.rejects(
      admitDelegatedWorldCall(request({ verify: owner.verify, ...changes })),
      refusal(TypeError, message),
    );
  }
  for (const missing of ["verify", "invocation", "authority", "isRevoked", "controller", "actor", "account", "statement", "call", "now"]) {
    const { [missing]: omitted, ...rest } = request({ verify: owner.verify });
    await assert.rejects(admitDelegatedWorldCall(rest), refusal(TypeError, /delegated world call requires exactly/u));
  }
  await assert.rejects(admitDelegatedWorldCall(), refusal(TypeError, /delegated world call requires exactly/u));
  assert.equal(owner.calls.length, 0);

  // A clock that does not give an instant refuses after the owner has answered, and yields no premise.
  // An instant without a zone, or in a form that is not ISO, is not an instant here.
  for (const reading of ["soon", 1796428801000, undefined, "2026-12-05T00:00:01", "2026-12-05", "Sat, 05 Dec 2026 00:00:01 GMT", "2026-13-05T00:00:01Z"]) {
    const asked = ownerDouble();
    await assert.rejects(
      admitDelegatedWorldCall(request({ verify: asked.verify, now: () => reading })),
      refusal(TypeError, /admission time must be/u),
    );
    assert.equal(asked.calls.length, 1);
  }
  await assert.rejects(
    admitDelegatedWorldCall(request({ now: () => `2026-12-05T00:00:01.${"0".repeat(DELEGATED_ADMISSION_LIMITS.instantBytes)}Z` })),
    refusal(RangeError, /admission time exceeds 40 bytes/u),
  );
  // The same moment written with another zone is the same instant.
  const elsewhere = await admitDelegatedWorldCall(request({ now: () => "2026-12-05T01:00:01+01:00" }));
  assert.deepEqual(elsewhere, await admitDelegatedWorldCall(request()));
});
