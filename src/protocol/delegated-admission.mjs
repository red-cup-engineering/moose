import {
  UNBOUNDED_JSON_ENVELOPE,
  canonicalJson,
  canonicalizeJson,
  isJsonRecord,
} from "@red-cup-engineering/json-engine";
import {
  canonicalizeSemioticJson,
  isNiUri,
  semanticId,
} from "@red-cup-engineering/semiotic-content-address-system";
import { WORLD_GATEWAY_LIMITS } from "../world-gateway.mjs";
import { GATEWAY_STATEMENT_KIND, GATEWAY_STATEMENT_MEMBERS, GATEWAY_VERB } from "./gateway-reading.mjs";

/**
 * Delegated authority as one premise at the effect boundary (M-DELEG-1, see
 * specifications/protocol-composition.md).
 *
 * MOOSE names the exact UCAN capability for one admitted World operation,
 * hands it to the UCAN owner's verifier, and then reads the owner's receipt
 * field by field against what it asked and against the admission instant.
 *
 * It is NOT a UCAN parser or verifier, a revocation list, an authorization
 * decision or a grant. It reads no proof, checks no signature and never looks
 * inside the invocation. Its result is a premise that says which statement,
 * call and subject one verified capability was shown for. The host still runs
 * its ordinary authorization, and runs this admission again at the effect
 * boundary so that revocation is current. The account, controller and actor
 * are the host's recognitions; they are recorded beside the gateway subject
 * and no equivalence between them is asserted.
 */
export const WORLD_OPERATION_ABILITY = "world/invoke";

/**
 * Every reading is bounded. `inputBytes` and `lifetimeMs` are the gateway's
 * own bounds on a call input and an admission window. `subjectBytes`,
 * `sessionBytes`, `nonceBytes` and `instantBytes` are the bounds the gateway
 * places on those statement members, and `textBytes` is the largest bound it
 * places on any other; `textBytes` also bounds each principal and receipt
 * identity. `receiptBytes` bounds the canonical JSON of one owner receipt.
 * Sizes are UTF-8 bytes.
 */
export const DELEGATED_ADMISSION_LIMITS = Object.freeze({
  textBytes: 4096,
  subjectBytes: 2048,
  sessionBytes: 2048,
  nonceBytes: 128,
  instantBytes: 40,
  inputBytes: WORLD_GATEWAY_LIMITS.inputBytes,
  lifetimeMs: WORLD_GATEWAY_LIMITS.lifetimeMs,
  receiptBytes: 65536,
});

const PREMISE_KIND = "moose.delegated-world-call.v1";
const STATEMENT_BOUNDS = Object.freeze({
  subject: DELEGATED_ADMISSION_LIMITS.subjectBytes,
  session: DELEGATED_ADMISSION_LIMITS.sessionBytes,
  nonce: DELEGATED_ADMISSION_LIMITS.nonceBytes,
});
const STATEMENT_ADDRESSES = Object.freeze(["binding", "state", "catalogue"]);
const ACCOUNT = /^did:pkh:eip155:[1-9][0-9]*:0x[0-9a-fA-F]{40}$/u;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/u;
const encoder = new TextEncoder();

/**
 * Bounded nonempty text, kept exactly as given. Text that is not in Unicode
 * NFC refuses: the content-address owner names NFC-equivalent spellings
 * alike, so a statement's `id` would not bind which spelling it carries.
 */
function text(value, name, limit = DELEGATED_ADMISSION_LIMITS.textBytes) {
  if (typeof value !== "string") throw new TypeError(`MOOSE ${name} must be text`);
  if (value.length > limit || encoder.encode(value).byteLength > limit) {
    throw new RangeError(`MOOSE ${name} exceeds ${limit} bytes`);
  }
  if (!value.trim() || !value.isWellFormed() || value.normalize("NFC") !== value) {
    throw new TypeError(`MOOSE ${name} must be nonempty well-formed text in Unicode NFC`);
  }
  return value;
}

/**
 * An ISO instant as milliseconds. Only an instant that names its zone is
 * read: one without a zone is a different moment on a host in another zone,
 * and MOOSE reads no host setting it was not handed.
 */
function instant(value, name) {
  const written = text(value, name, DELEGATED_ADMISSION_LIMITS.instantBytes);
  const time = INSTANT.test(written) ? Date.parse(written) : Number.NaN;
  if (!Number.isFinite(time)) {
    throw new TypeError(`MOOSE ${name} must be an instant that names its zone`);
  }
  return time;
}

/**
 * The JSON owner's canonical copy and text of one value of at most `limit`
 * bytes. The bound is the owner's and holds while it reads: no part of a
 * value is larger than the whole, so each part is bounded alike and reading
 * stops where the bound is passed. The owner's refusal of a value it cannot
 * write is thrown on with MOOSE's context.
 */
function canonical(value, name, limit) {
  try {
    return canonicalizeJson(value, {
      ...UNBOUNDED_JSON_ENVELOPE,
      maxCanonicalBytes: limit,
      maxObjectMembers: limit,
      maxArrayLength: limit,
      maxStringBytes: limit,
      maxKeyBytes: limit,
    });
  } catch (cause) {
    if (typeof cause.code === "string" && cause.code.endsWith("-limit")) {
      throw new RangeError(`MOOSE ${name} exceeds ${limit} bytes`, { cause });
    }
    throw new TypeError(`MOOSE ${name} has no canonical JSON: ${cause.message}`, { cause });
  }
}

/**
 * The named members of a plain record. The copy has no prototype, so an
 * optional member the record does not hold itself reads as absent whatever
 * Object.prototype holds.
 */
function members(value, required, optional, name) {
  if (!isJsonRecord(value) ||
      required.some(key => !Object.hasOwn(value, key)) ||
      Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) {
    const others = optional.length > 0 ? `, and optionally ${optional.join(", ")}` : "";
    throw new TypeError(`MOOSE ${name} requires exactly ${required.join(", ")}${others}`);
  }
  return { __proto__: null, ...value };
}

/**
 * Read one gateway admission statement and the call it is presented with,
 * more strictly than the other readings of a statement do, because this one
 * is a premise of authority. Each statement member is read once into a copy,
 * within the gateway's bound for it. A statement the gateway would not execute is not read further: an
 * `anonymous` subject, or a binding, state or catalogue that is not a content
 * address. The copy's content address must be the statement's `id`, and the
 * call's content address must be the statement's `call`. Both are computed by
 * the content-address owner over the material the gateway itself addresses.
 *
 * A call input that is not in Unicode NFC refuses for the reason statement
 * text does: the owner names NFC-equivalent spellings alike, so neither the
 * statement's `call` nor an `exact` capability would bind which spelling the
 * World is handed.
 */
function admittedCall(statement, call) {
  const presented = members(statement, GATEWAY_STATEMENT_MEMBERS, [], "gateway admission");
  const said = Object.fromEntries(GATEWAY_STATEMENT_MEMBERS.map(member =>
    [member, text(presented[member], `gateway admission ${member}`, STATEMENT_BOUNDS[member])]));
  if (said.kind !== GATEWAY_STATEMENT_KIND) {
    throw new TypeError(`MOOSE gateway admission kind must be ${GATEWAY_STATEMENT_KIND}`);
  }
  if (said.subject === "anonymous") {
    throw new TypeError("MOOSE gateway admission subject must be an authenticated principal");
  }
  for (const member of STATEMENT_ADDRESSES) {
    if (!isNiUri(said[member])) {
      throw new TypeError(`MOOSE gateway admission ${member} must be a canonical content address`);
    }
  }
  const { id, ...rest } = said;
  if (semanticId(rest) !== id) {
    throw new TypeError("MOOSE gateway admission content address differs");
  }
  const at = instant(said.at, "gateway admission time");
  const until = instant(said.until, "gateway admission expiry");
  if (until <= at || until - at > DELEGATED_ADMISSION_LIMITS.lifetimeMs) {
    throw new TypeError("MOOSE gateway admission window is not one bounded gateway lifetime");
  }

  const { verb, operation, input } = members(call, ["verb", "operation", "input"], [], "gateway call");
  if (!GATEWAY_VERB.test(text(verb, "gateway call verb"))) {
    throw new TypeError("MOOSE gateway call verb must be a canonical owner verb");
  }
  if (!isNiUri(operation)) {
    throw new TypeError("MOOSE gateway call operation must be a canonical content address");
  }
  const written = canonical(input, "gateway call input", DELEGATED_ADMISSION_LIMITS.inputBytes);
  let carried;
  let identity;
  try {
    carried = canonicalizeSemioticJson(written.value);
    identity = semanticId({ verb, operation, input: carried });
  } catch (cause) {
    // The owner's refusal may spell out a member of the input; it stays in the cause.
    throw new TypeError("MOOSE gateway call input has no content address", { cause });
  }
  if (canonicalJson(carried) !== written.text) {
    throw new TypeError("MOOSE gateway call input must be in Unicode NFC");
  }
  if (identity !== said.call) {
    throw new TypeError("MOOSE gateway admission does not bind this exact call");
  }
  return { said, verb, operation, at, until };
}

/** The statement as read, and the one capability that names its operation. */
function operationPremise({ account, statement, call, exact }) {
  if (!ACCOUNT.test(text(account, "world account"))) {
    throw new TypeError("MOOSE world account must be the did:pkh:eip155 resource of the account that owns the World");
  }
  if (typeof exact !== "boolean") {
    throw new TypeError("MOOSE world operation capability exact must be true or false");
  }
  const { said, verb, operation, at, until } = admittedCall(statement, call);
  const capability = Object.freeze({
    // The UCAN owner names this resource in lower case; MOOSE asks in that form.
    with: account.toLowerCase(),
    can: WORLD_OPERATION_ABILITY,
    nb: Object.freeze({
      world: said.world,
      state: said.state,
      operation,
      verb,
      ...(exact ? { call: said.call } : {}),
    }),
  });
  return { said, at, until, capability };
}

/**
 * The exact `{ with, can, nb }` to hand the UCAN owner for one admitted World
 * operation. `account` is the World library's `did:pkh:eip155` resource of
 * the account that owns the World. Without `exact` the capability names the
 * operation of this World and state; with `exact` it names this one call.
 * The statement's content address and its binding of the call are checked
 * first, so a capability is never named for a statement that was altered.
 */
export function worldOperationCapability(options = {}) {
  const { account, statement, call, exact = false } =
    members(options, ["account", "statement", "call"], ["exact"], "world operation capability");
  return operationPremise({ account, statement, call, exact }).capability;
}

/**
 * Read the UCAN owner's receipt against what was asked. Only an authorized,
 * active version 1 receipt for this audience, controller, actor and exact
 * capability is read further. The receipt's own `id` is recorded and not
 * recomputed: its identity function belongs to the UCAN owner.
 */
function admittedReceipt(answer, { audience, controller, actor, capability }) {
  const receipt = canonical(answer, "UCAN verification receipt", DELEGATED_ADMISSION_LIMITS.receiptBytes).value;
  if (!isJsonRecord(receipt)) {
    throw new TypeError("MOOSE UCAN verification receipt must be the UCAN owner's receipt record");
  }
  if (receipt.type !== "UcanInvocationVerificationReceipt" || receipt.version !== 1 ||
      receipt.protocol !== "UCAN" || receipt.ucanVersion !== "0.9.1") {
    throw new TypeError("MOOSE UCAN verification receipt must be the UCAN owner's version 1 receipt for UCAN 0.9.1");
  }
  if (receipt.disposition !== "authorized" || receipt.revocationStatus !== "active") {
    throw new TypeError("MOOSE UCAN verification receipt is not an authorized, active verification");
  }
  if (receipt.audience !== audience) {
    throw new TypeError("MOOSE UCAN verification receipt is for another audience");
  }
  if (receipt.controller !== controller || receipt.actor !== actor) {
    throw new TypeError("MOOSE UCAN verification receipt is for another controller or actor");
  }
  if (!isJsonRecord(receipt.capability) ||
      canonicalJson(receipt.capability) !== canonicalJson(capability)) {
    throw new TypeError("MOOSE UCAN verification receipt is for another capability than this World operation");
  }
  if (!Array.isArray(receipt.proofChain) || receipt.proofChain.length === 0) {
    throw new TypeError("MOOSE UCAN verification receipt must name its proof chain");
  }
  const bounds = receipt.temporalBounds;
  if (!isJsonRecord(bounds) || !Number.isSafeInteger(bounds.expiration) ||
      (bounds.notBefore !== null && !Number.isSafeInteger(bounds.notBefore))) {
    throw new TypeError("MOOSE UCAN verification receipt must state its time bounds in whole seconds");
  }
  return Object.freeze({
    id: text(receipt.id, "UCAN verification receipt identity"),
    delegationCid: text(receipt.delegationCid, "UCAN delegation identity"),
    invocationCid: text(receipt.invocationCid, "UCAN invocation identity"),
    proofChain: Object.freeze(receipt.proofChain.map(cid => text(cid, "UCAN proof identity"))),
    temporalBounds: Object.freeze({ notBefore: bounds.notBefore, expiration: bounds.expiration }),
  });
}

/**
 * Ask the UCAN owner whether one invocation carries the exact capability for
 * one admitted World call, and read its answer. `verify` is the owner's
 * `verifyUcanInvocation`; `invocation`, `authority`, `isRevoked`, `controller`
 * and `actor` are handed to it unchanged, with the capability MOOSE names.
 * A refusal by the owner is thrown on as the owner threw it.
 *
 * `now` is the host's clock and is required: MOOSE reads no clock of its own.
 * It is read once, after the owner has answered, and must lie inside both the
 * receipt's time bounds and the statement's admission window. The receipt's
 * bounds are read in whole seconds, as the UCAN owner reads them: the
 * `notBefore` second is still too early and the expiration second is no
 * longer valid. The statement's window is closed at both ends, as the gateway
 * reads it.
 *
 * The result is a premise and never a decision. It holds no invocation, proof
 * bytes, session or bearer: it names the statement, the call and the subject.
 */
export async function admitDelegatedWorldCall(options = {}) {
  const {
    verify, invocation, authority, isRevoked, controller, actor, account, statement, call, now,
    exact = false,
  } = members(
    options,
    ["verify", "invocation", "authority", "isRevoked", "controller", "actor", "account", "statement", "call", "now"],
    ["exact"],
    "delegated world call",
  );
  if (typeof verify !== "function") {
    throw new TypeError("MOOSE delegated world call needs the UCAN owner's verifyUcanInvocation");
  }
  if (typeof authority?.did !== "function") {
    throw new TypeError("MOOSE delegated world call needs the UCAN owner's verifier as its authority");
  }
  if (typeof now !== "function") {
    throw new TypeError("MOOSE delegated world call needs its admission time from the host");
  }
  text(controller, "delegated world call controller");
  text(actor, "delegated world call actor");
  const audience = text(authority.did(), "delegated world call audience");
  const { said, at, until, capability } = operationPremise({ account, statement, call, exact });

  const receipt = admittedReceipt(
    await verify({ invocation, authority, isRevoked, controller, actor, capability }),
    { audience, controller, actor, capability },
  );

  const time = instant(now(), "delegated world call admission time");
  const second = Math.floor(time / 1000);
  const { notBefore, expiration } = receipt.temporalBounds;
  if ((notBefore !== null && second <= notBefore) || second >= expiration) {
    throw new TypeError("MOOSE delegated world call is outside the UCAN receipt's time bounds");
  }
  if (time < at || time > until) {
    throw new TypeError("MOOSE delegated world call is outside the gateway admission window");
  }

  return Object.freeze({
    kind: PREMISE_KIND,
    statement: said.id,
    call: said.call,
    subject: said.subject,
    controller,
    actor,
    audience,
    capability,
    receipt,
  });
}
