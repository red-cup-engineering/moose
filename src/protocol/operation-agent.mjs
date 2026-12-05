import { messageToJson, taskToJson } from "@red-cup-engineering/a2a-engine/json-wire";
import {
  A2A_PROTOCOL_VERSION, A2A_V1_TASK_STATES, ROLE_USER, TASK_STATE,
} from "@red-cup-engineering/a2a-engine/v1-core";
import { UNBOUNDED_JSON_ENVELOPE, canonicalizeJson, freezeJson, isJsonRecord } from "@red-cup-engineering/json-engine";
import { compareText, isNiUri } from "@red-cup-engineering/semiotic-content-address-system";
import { WORLD_GATEWAY_LIMITS, worldGatewayBinding, worldGatewayCatalogue } from "../world-gateway.mjs";
import {
  GATEWAY_OBSERVATION_KIND, GATEWAY_STATEMENT_MEMBERS, GATEWAY_VERB, gatewayOutcome, isGatewayStatement,
} from "./gateway-reading.mjs";
import { worldAct } from "./world-act.mjs";
import { WORLD_AGENT_EXTENSION, WORLD_AGENT_LIMITS, WORLD_AGENT_PROFILE } from "./world-agent-names.mjs";

/**
 * A World's operations read as an A2A agent (M-AGENT-1 and M-AGENT-2, see
 * specifications/protocol-composition.md).
 *
 * Three readings and nothing more: the installed operation catalogue of a
 * gateway binding as an unsigned Agent Card, one Message the A2A owner already
 * admitted as one gateway call, and one outcome of the gateway's `invoke` or
 * `observe` as one A2A Task. The vocabulary and the wire codec are the A2A
 * owner's; the outcome is the gateway's own observation.
 *
 * It is NOT an A2A server, a Task store, an Agent Card signer or verifier, a
 * wire codec, a cancellation or a retry. It calls no gateway and no port, so
 * it can resend nothing; it holds no Task between readings, reads no clock and
 * grants no standing. A Task state read here is the agent-work lane's word for
 * the gateway's observation and never authority for an effect. The host signs
 * the card with the A2A owner's `signAgentCard`, stores Tasks in the A2A
 * owner's store, and answers `CancelTask` as not cancelable.
 */
export { WORLD_AGENT_EXTENSION, WORLD_AGENT_LIMITS, WORLD_AGENT_PROFILE };

const JSON_MEDIA = "application/json";
/** The only words a World's interpreter may say, and the A2A owner's states for them. */
const FINAL_STATES = Object.freeze({
  completed: TASK_STATE.COMPLETED,
  failed: TASK_STATE.FAILED,
  rejected: TASK_STATE.REJECTED,
});
/**
 * The A2A 1.0 state for work whose state is not known: the one state the A2A
 * owner lists in A2A_V1_TASK_STATES and does not name in its TASK_STATE record.
 */
const UNSPECIFIED = A2A_V1_TASK_STATES.find(state => !Object.values(TASK_STATE).includes(state));
if (UNSPECIFIED === undefined) {
  throw new TypeError("MOOSE world agent needs the A2A owner's state for work whose state is not known");
}
/**
 * The members the A2A owner fills with an empty default when they are unset,
 * on a Message and on a Part.
 */
const UNSET_MESSAGE_MEMBERS = Object.freeze(["contextId", "taskId", "metadata", "extensions", "referenceTaskIds"]);
const UNSET_PART_MEMBERS = Object.freeze(["metadata", "filename", "mediaType"]);
/** A native identity that names no call: `readableWorld` reads a World, not an act. */
const NO_CALL = "no gateway call";
const encoder = new TextEncoder();

function text(value, name, limit = WORLD_AGENT_LIMITS.textBytes) {
  if (typeof value !== "string") throw new TypeError(`MOOSE ${name} must be text`);
  if (value.length > limit || encoder.encode(value).byteLength > limit) {
    throw new RangeError(`MOOSE ${name} exceeds ${limit} bytes`);
  }
  if (!value.trim() || !value.isWellFormed()) {
    throw new TypeError(`MOOSE ${name} must be nonempty well-formed text`);
  }
  return value;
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
    const allowed = [...required, ...optional.map(key => `${key} (optional)`)].join(", ");
    throw new TypeError(`MOOSE ${name} must be a record of exactly ${allowed}`);
  }
  return { __proto__: null, ...value };
}

function httpsUrl(value, name) {
  text(value, name);
  const url = URL.canParse(value) ? new URL(value) : undefined;
  if (url?.protocol !== "https:" || url.username || url.password || url.hash || url.href !== value) {
    throw new TypeError(`MOOSE ${name} must be one canonical HTTPS IRI without credentials or fragment`);
  }
  return url;
}

/**
 * Ask the gateway owner. Whatever it throws for a presented value is MOOSE's
 * refusal and stays as the cause.
 */
function gatewayOwner(read, name) {
  try {
    return read();
  } catch (error) {
    throw new TypeError(`MOOSE ${name} is refused by the gateway owner: ${error.message}`, { cause: error });
  }
}

/**
 * Ask the A2A owner's wire codec. Whatever it throws for a presented value is
 * MOOSE's refusal and stays as the cause.
 */
function a2aOwner(read, name) {
  try {
    return read();
  } catch (error) {
    throw new TypeError(`MOOSE ${name} is refused by the A2A owner`, { cause: error });
  }
}

/**
 * One JSON value through the JSON owner, refused past `limit` bytes of
 * canonical JSON: its frozen canonical copy. No value within `limit` bytes
 * holds more than `limit` nodes, members, elements, key bytes or string bytes,
 * so the owner stops at the first of those bounds it meets. The refusal names
 * no part of the value; the owner's own error, with its path, is the cause.
 */
function boundedJson(value, limit, name) {
  const oversized = `MOOSE ${name} exceeds ${limit} bytes of canonical JSON`;
  if (typeof value === "string" && value.length > limit) throw new RangeError(oversized);
  try {
    return canonicalizeJson(value, {
      ...UNBOUNDED_JSON_ENVELOPE,
      maxCanonicalBytes: limit,
      maxNodes: limit,
      maxObjectMembers: limit,
      maxArrayLength: limit,
      maxStringBytes: limit,
      maxKeyBytes: limit,
    }).value;
  } catch (error) {
    if (typeof error?.code === "string" && error.code.endsWith("-limit")) {
      throw new RangeError(oversized, { cause: error });
    }
    throw new TypeError(`MOOSE ${name} must be a JSON value`, { cause: error });
  }
}

/**
 * One reading of the installed owner catalogue: each operation's address, verb
 * and description, read once, and the catalogue name the gateway owner gives
 * those addresses. An installed operation may hold more than this module reads.
 */
function installed(operations) {
  if (!Array.isArray(operations)) {
    throw new TypeError("MOOSE world agent operations must be the installed owner catalogue");
  }
  if (operations.length > WORLD_AGENT_LIMITS.operations) {
    throw new RangeError(`MOOSE world agent operations exceed ${WORLD_AGENT_LIMITS.operations} operations`);
  }
  const read = [];
  for (const operation of operations) {
    if (operation === null || typeof operation !== "object") {
      throw new TypeError("MOOSE world agent operation must be an installed operation record");
    }
    const { ref, verb, description } = operation;
    if (!isNiUri(ref)) throw new TypeError("MOOSE world agent operation address must be an ni name");
    if (typeof verb !== "string" || !GATEWAY_VERB.test(verb)) {
      throw new TypeError("MOOSE world agent operation verb must be a canonical owner verb");
    }
    if (verb.length > WORLD_AGENT_LIMITS.verbBytes) {
      throw new RangeError(`MOOSE world agent operation verb exceeds ${WORLD_AGENT_LIMITS.verbBytes} bytes`);
    }
    read.push({ ref, verb, description });
  }
  return {
    operations: read,
    catalogue: gatewayOwner(() => worldGatewayCatalogue(read), "world agent operation catalogue"),
  };
}

/**
 * A Task names its World through the act owner. A World that owner refuses can
 * have no Task, so it gets no card: the act owner reads the World here as it
 * does for a Task, and its refusal is the card's.
 */
function readableWorld(world) {
  worldAct({ world, native: { kind: "gateway-call", id: NO_CALL } });
}

/** Read a presented binding again through its owner; a differing `kind` or `id` refuses. */
function admittedBinding(value) {
  const { kind, id, ...declaration } = members(
    value, ["kind", "world", "state", "issuer", "recipient", "catalogue", "id"], [],
    "world agent gateway binding");
  readableWorld(declaration.world);
  const binding = gatewayOwner(() => worldGatewayBinding(declaration), "world agent gateway binding");
  if (kind !== binding.kind || id !== binding.id) {
    throw new TypeError("MOOSE world agent gateway binding content address differs");
  }
  return binding;
}

/**
 * The unsigned Agent Card of one World (M-AGENT-1). Its skills are exactly the
 * installed operation catalogue of the gateway binding, in the order of their
 * operation addresses, so the same catalogue gives the same card. The card
 * names the one ActivityPub Actor and claims neither streaming nor push
 * notifications. It is discovery evidence and grants nothing.
 */
export function worldAgentCard(options = {}) {
  const { actor, name, description, version, interface: agentInterface, binding, operations: catalogued } = members(
    options, ["actor", "name", "description", "version", "interface", "binding", "operations"], [],
    "world agent card");
  if (httpsUrl(actor, "world agent ActivityPub Actor").search) {
    throw new TypeError("MOOSE world agent ActivityPub Actor must be one canonical HTTPS actor without a query");
  }
  text(name, "world agent name");
  text(description, "world agent description", WORLD_AGENT_LIMITS.descriptionBytes);
  text(version, "world agent version");
  const { url, protocolBinding } = members(agentInterface, ["url", "protocolBinding"], [], "world agent interface");
  httpsUrl(url, "world agent interface URL");
  text(protocolBinding, "world agent interface protocol binding");
  const selected = admittedBinding(binding);
  const { operations, catalogue } = installed(catalogued);
  if (catalogue !== selected.catalogue) {
    throw new TypeError("MOOSE world agent operations differ from the catalogue of the gateway binding");
  }
  const skills = operations
    .sort((left, right) => compareText(left.ref, right.ref))
    .map(operation => ({
      id: operation.ref,
      name: operation.verb,
      description: text(
        operation.description, "world agent operation description", WORLD_AGENT_LIMITS.descriptionBytes),
      // A2A 1.0 requires tags on a skill; the one tag says which profile reads it.
      tags: [WORLD_AGENT_PROFILE],
      inputModes: [JSON_MEDIA],
      outputModes: [JSON_MEDIA],
    }));
  return freezeJson({
    name,
    description,
    version,
    supportedInterfaces: [{ url, protocolBinding, protocolVersion: A2A_PROTOCOL_VERSION }],
    capabilities: {
      streaming: false,
      pushNotifications: false,
      extensions: [{
        uri: WORLD_AGENT_EXTENSION,
        params: {
          profile: WORLD_AGENT_PROFILE,
          actor,
          world: selected.world,
          state: selected.state,
          binding: selected.id,
          catalogue: selected.catalogue,
        },
      }],
    },
    defaultInputModes: [JSON_MEDIA],
    defaultOutputModes: [JSON_MEDIA],
    skills,
  });
}

/**
 * A record of the A2A owner without the members it left at their empty
 * default. An unset member carries nothing and reads as absent; the same
 * member with content stays, and refuses where this reading does not carry it.
 */
function carried(record, unset) {
  const empty = value => value === "" ||
    (value !== null && typeof value === "object" && Object.keys(value).length === 0);
  return Object.fromEntries(
    Object.entries(record).filter(([key, value]) => !(unset.includes(key) && empty(value))));
}

/**
 * Read one A2A Message, already admitted by the A2A owner, as one call of an
 * installed operation. The Message is bounded, put in A2A wire form by the
 * owner's codec, and read only in that form. Nothing is dropped: a member this
 * reading does not carry refuses, as do any other Part and a second Part. Two
 * things are not carried and lose nothing: a member the owner left at its
 * empty default, and the declaration of the world agent extension alone, which
 * names the profile this reading is. Selecting a call admits nothing; the
 * gateway admits it behind the authenticated entrance.
 */
export function selectWorldOperation(message, options = {}) {
  const { operations } = installed(members(options, ["operations"], [], "world operation selection").operations);
  const bounded = boundedJson(message, WORLD_AGENT_LIMITS.messageBytes, "world operation Message");
  const wire = a2aOwner(() => messageToJson(bounded), "world operation Message");
  const { messageId, role, parts, contextId, extensions } = members(
    carried(wire, UNSET_MESSAGE_MEMBERS), ["messageId", "role", "parts"], ["contextId", "extensions"],
    "world operation Message");
  if (role !== ROLE_USER) throw new TypeError(`MOOSE world operation Message role must be ${ROLE_USER}`);
  text(messageId, "world operation Message messageId");
  if (contextId !== undefined) text(contextId, "world operation Message contextId");
  if (extensions !== undefined && !(extensions.length === 1 && extensions[0] === WORLD_AGENT_EXTENSION)) {
    throw new TypeError("MOOSE world operation Message may declare only the world agent extension");
  }
  const part = parts.length === 1 ? carried(parts[0], UNSET_PART_MEMBERS) : {};
  if (!Object.hasOwn(part, "data") || Object.keys(part).length !== 1) {
    throw new TypeError("MOOSE world operation Message must hold exactly one data Part with no other Part member");
  }
  const { operation, verb, input } = members(
    part.data, ["operation", "verb", "input"], [], "world operation data Part value");
  if (!operations.some(candidate => candidate.ref === operation && candidate.verb === verb)) {
    throw new TypeError("MOOSE world operation is not installed under this address and verb");
  }
  return Object.freeze({
    call: Object.freeze({
      verb,
      operation,
      input: boundedJson(input, WORLD_GATEWAY_LIMITS.inputBytes, "world operation input"),
    }),
    messageId,
    ...(contextId === undefined ? {} : { contextId }),
  });
}

/**
 * Read the gateway's observation handle again: the statement must be the
 * content its `id` names, and the submission must name the original request
 * for the statement's audience. `sent` says whether the submission names the
 * native request the port retained, or only the request MOOSE's gateway
 * prepared.
 */
function observation(handle) {
  const { kind, statement, submission } = members(
    boundedJson(handle, WORLD_GATEWAY_LIMITS.inputBytes, "world agent task handle"),
    ["kind", "statement", "submission"], [], "world agent task handle");
  if (kind !== GATEWAY_OBSERVATION_KIND) {
    throw new TypeError(`MOOSE world agent task handle kind must be ${GATEWAY_OBSERVATION_KIND}`);
  }
  members(statement, GATEWAY_STATEMENT_MEMBERS, [], "world agent task statement");
  if (!isGatewayStatement(statement)) {
    throw new TypeError("MOOSE world agent task statement content address differs");
  }
  const sent = isJsonRecord(submission) && Object.hasOwn(submission, "request");
  members(submission, sent ? ["id", "request", "recipient", "requestNi"] : ["requestNi", "recipient"], [],
    "world agent task submission");
  if (!isNiUri(submission.requestNi) || (sent && !isNiUri(submission.request)) ||
      submission.recipient !== statement.recipient) {
    throw new TypeError(
      "MOOSE world agent task submission must name the original request for the statement's audience");
  }
  return { statement, request: submission.requestNi, sent };
}

/** Whether any text or member name inside a JSON value holds one of these texts verbatim. */
function holdsText(value, texts) {
  const pending = [value];
  while (pending.length > 0) {
    const item = pending.pop();
    if (typeof item === "string" && texts.some(held => item.includes(held))) return true;
    if (item !== null && typeof item === "object") {
      for (const member of Array.isArray(item) ? item : Object.entries(item).flat()) pending.push(member);
    }
  }
  return false;
}

/**
 * The native result as the World's interpreter is handed it: without the
 * hand, and without the session and the bearer of its service. The
 * interpreter says what a result means and needs none of the three.
 */
function withoutCredentials(result) {
  const { hand: _hand, service, ...rest } = result;
  const { session: _session, bearer: _bearer, ...named } = service;
  return freezeJson({ ...rest, service: named });
}

/**
 * The World's own reading of its terminal native result: the final state and
 * the output it discloses. MOOSE copies nothing from the native result, and
 * the interpreter is not handed the session, the hand or the bearer, so it
 * cannot disclose them by copying what it was given. The output is still the
 * only part of a Task a World writes freely, so it is bounded here and
 * screened for a verbatim copy of any of the three, in a text or in a member
 * name. The screen is a backstop and not a proof: what else the interpreter
 * discloses, a part or another spelling of them included, is the World's own
 * disclosure. It fails closed, so a session short enough to occur in honest
 * text refuses that text.
 */
function interpreted(interpret, result, statement) {
  if (interpret === undefined) {
    throw new TypeError("MOOSE world agent task needs the World's own interpreter for a terminal result");
  }
  const { state, output } = members(
    interpret(withoutCredentials(result)), ["state"], ["output"], "world agent task interpretation");
  if (typeof state !== "string" || !Object.hasOwn(FINAL_STATES, state)) {
    throw new TypeError(
      `MOOSE world agent task interpretation state must be one of ${Object.keys(FINAL_STATES).join(", ")}`);
  }
  if (output === undefined) return { state: FINAL_STATES[state] };
  const disclosed = boundedJson(output, WORLD_GATEWAY_LIMITS.resultBytes, "world agent task output");
  const withheld = [statement.session, result.hand, result.service.bearer]
    .filter(secret => typeof secret === "string" && secret !== "");
  if (holdsText(disclosed, withheld)) {
    throw new TypeError(
      "MOOSE world agent task output carries the session, the hand or the bearer of the native result");
  }
  return { state: FINAL_STATES[state], output: disclosed };
}

/**
 * Read one outcome of the gateway's `invoke` or `observe` as one A2A Task
 * (M-AGENT-2). The Task has the statement's identity. Work that was never
 * submitted has no Task; a pending or indeterminate outcome is not final; a
 * terminal outcome is final only as the World's own `interpret` says of the
 * native result, which it is handed without its credentials. The native result
 * is never copied: it holds the session, the hand and the bearer. A pending
 * outcome, or one with a result, whose handle names no native request refuses:
 * nothing was retained that a Task could stand for. The Task is in A2A wire
 * form, as the A2A owner's codec returns it.
 */
export function worldAgentTask(outcome, options = {}) {
  const { interpret, contextId } = members(options, [], ["interpret", "contextId"], "world agent task options");
  if (interpret !== undefined && typeof interpret !== "function") {
    throw new TypeError("MOOSE world agent task interpreter must be the World's own function");
  }
  if (contextId !== undefined) text(contextId, "world agent task contextId");
  // Each member of the outcome is read once: what is checked is what is carried.
  const read = gatewayOutcome(outcome);
  if (read === null) {
    throw new TypeError("MOOSE world agent task requires exactly one outcome of the gateway's invoke or observe");
  }
  const given = Object.keys(read);
  const { state: observed, handle, reply, result: native, reason } = read;
  if (given.includes("reason")) text(reason, "world agent task outcome reason");
  if (observed === "not-submitted") return null;

  const { statement, request, sent } = observation(handle);
  if (!sent && (observed === "pending" || given.includes("result"))) {
    throw new TypeError(
      "MOOSE world agent task outcome is pending or holds a result, and its handle names no native request");
  }
  const act = worldAct({ world: statement.world, native: { kind: "gateway-call", id: statement.id } });
  let state = observed === "pending" ? TASK_STATE.SUBMITTED : UNSPECIFIED;
  let output;
  if (given.includes("result")) {
    if (!isNiUri(reply)) throw new TypeError("MOOSE world agent task reply must be an ni name");
    const result = boundedJson(native, WORLD_GATEWAY_LIMITS.resultBytes, "world agent task native result");
    if (!isJsonRecord(result) || result.subjectBinding !== statement.id ||
        !isJsonRecord(result.service) || result.service.session !== statement.session) {
      throw new TypeError("MOOSE world agent task native result is not bound to this statement and its session");
    }
    const unfinished = result.state === "executing" || result.state === "indeterminate";
    if (unfinished !== (observed === "indeterminate")) {
      throw new TypeError("MOOSE world agent task outcome state differs from its native result");
    }
    if (result.state === "executing") state = TASK_STATE.WORKING;
    if (observed === "terminal") ({ state, output } = interpreted(interpret, result, statement));
  }
  return freezeJson(a2aOwner(() => taskToJson({
    id: statement.id,
    ...(contextId === undefined ? {} : { contextId }),
    status: { state },
    ...(output === undefined ? {} : { artifacts: [{ artifactId: reply, parts: [{ data: output }] }] }),
    metadata: { act, request, ...(given.includes("reply") ? { reply } : {}) },
  }), "world agent task"));
}
