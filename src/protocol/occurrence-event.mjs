import {
  UNBOUNDED_JSON_ENVELOPE, canonicalizeJson, freezeJson, isJsonRecord,
} from "@red-cup-engineering/json-engine";
import { formCloudEvent } from "@red-cup-engineering/json-engine/form-cloudevent";
import { isNiUri, semanticId } from "@red-cup-engineering/semiotic-content-address-system";
import { WORLD_GATEWAY_LIMITS } from "../world-gateway.mjs";
import {
  GATEWAY_OBSERVATION_KIND, GATEWAY_STATEMENT_MEMBERS, GATEWAY_VERB, gatewayOutcome, isGatewayStatement,
} from "./gateway-reading.mjs";
import { WORLD_ACT_LIMITS, worldAct } from "./world-act.mjs";

/**
 * A World act read as one CloudEvent (M-EVENT-1, see
 * specifications/protocol-composition.md).
 *
 * Three readings and nothing more: an admitted speech record, one
 * `action-admission` Cell object, and one gateway outcome that has a handle.
 * Each is handed to the CloudEvents owner's `formCloudEvent` with the
 * attribute map this module owns. The event's identity is the content address
 * of the act and of what the event says of it, so the same reading of the same
 * act forms the same bytes, two acts with equal content form two events, and
 * one `source` and `id` never name two different events. An event carries a
 * time only when the act has one: the admission instant of a gateway
 * statement.
 *
 * A speech record names where it was spoken, not the World that received it,
 * so `worldSpeechEvent` takes the receiving `world` and `dimension` beside
 * the record. A gateway outcome names its call only by content address, so
 * `worldCallEvent` takes the `call` and addresses it again against the
 * statement.
 *
 * It is NOT a CloudEvents codec or validator, an event log, a channel, a
 * delivery or an acknowledgement. It reads no clock, so no event carries an
 * arrival time; it stores nothing and sends nothing. It never reads a native
 * result, and no event carries a session, a hand, a bearer or the gateway's
 * principal. An event says that a representation was formed; it is not
 * evidence that anyone received it and it grants nothing. A host selects a
 * channel and states that channel's delivery properties.
 */
export const WORLD_EVENT_TYPES = Object.freeze([
  "group.561.moose.world.speech.admitted.v1",
  "group.561.moose.world.action.admitted.v1",
  "group.561.moose.world.action.contested.v1",
  "group.561.moose.world.call.observed.v1",
]);

/**
 * Every reading is bounded. Sizes are UTF-8 bytes; `causesBytes`,
 * `handleBytes` and `inputBytes` are bytes of canonical JSON. `causesBytes`
 * bounds each of an admission's `parents` and `after` lists. `contentBytes`
 * is the World's own budget for one utterance; `handleBytes` and `inputBytes`
 * are the gateway's own bounds on an observation handle and a call input. A
 * logical World and Dimension are bounded by `WORLD_ACT_LIMITS.worldBytes`.
 */
export const WORLD_EVENT_LIMITS = Object.freeze({
  sourceBytes: 2048,
  textBytes: 2048,
  contentBytes: 4096,
  causesBytes: 8192,
  handleBytes: WORLD_GATEWAY_LIMITS.inputBytes,
  inputBytes: WORLD_GATEWAY_LIMITS.inputBytes,
});

const [SPEECH_ADMITTED, ACTION_ADMITTED, ACTION_CONTESTED, CALL_OBSERVED] = WORLD_EVENT_TYPES;
const EVENT_KIND = "moose.world-event.v1";
const JSON_MEDIA = "application/json";
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/u;
/** The speech record of `./world`, member by member, with the bound on each. */
const SPEECH_MEMBERS = Object.freeze({
  activityId: WORLD_EVENT_LIMITS.textBytes,
  noteId: WORLD_EVENT_LIMITS.textBytes,
  actor: WORLD_EVENT_LIMITS.textBytes,
  recipient: WORLD_EVENT_LIMITS.textBytes,
  dimension: WORLD_ACT_LIMITS.worldBytes,
  world: WORLD_ACT_LIMITS.worldBytes,
  content: WORLD_EVENT_LIMITS.contentBytes,
});
/** The object of an `action-admission` Cell as `./engine` tells it. */
const ADMISSION_MEMBERS = Object.freeze([
  "id", "actor", "command", "source", "parents", "effects", "admitted", "after",
]);
const encoder = new TextEncoder();

function text(value, name, limit = WORLD_EVENT_LIMITS.textBytes) {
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
    const others = optional.length > 0 ? `, and optionally ${optional.join(", ")}` : "";
    throw new TypeError(`MOOSE ${name} requires exactly ${required.join(", ")}${others}`);
  }
  return { __proto__: null, ...value };
}

/**
 * One JSON value through the JSON owner, refused past `limit` bytes of
 * canonical JSON: its frozen canonical copy. No part of a value is larger
 * than the whole, so the owner is handed the same bound for every list,
 * record, text and name, and a list or record past it refuses before its
 * members are read. The owner's refusal may spell out a member name of the
 * value, so it stays in the cause and out of the message.
 */
function boundedJson(value, limit, name) {
  try {
    return canonicalizeJson(value, {
      ...UNBOUNDED_JSON_ENVELOPE,
      maxCanonicalBytes: limit,
      maxObjectMembers: limit,
      maxArrayLength: limit,
      maxStringBytes: limit,
      maxKeyBytes: limit,
    }).value;
  } catch (error) {
    if (typeof error?.code === "string" && error.code.endsWith("-limit")) {
      throw new RangeError(`MOOSE ${name} exceeds ${limit} bytes of canonical JSON`, { cause: error });
    }
    if (!(error instanceof TypeError)) throw error;
    throw new TypeError(`MOOSE ${name} must be a JSON value`, { cause: error });
  }
}

/**
 * The URI the host gives for the World where the act happened. It must name
 * its scheme; the CloudEvents owner reads the rest of its syntax.
 */
function absoluteSource(value) {
  if (!SCHEME.test(text(value, "world event source", WORLD_EVENT_LIMITS.sourceBytes))) {
    throw new TypeError("MOOSE world event source must be an absolute URI, beginning with its scheme");
  }
  return value;
}

/**
 * Hand one act's attributes to the CloudEvents owner and freeze what it
 * forms. The owner's refusal is MOOSE's refusal and stays as the cause.
 * `correlationid` is the act's native identity: the activity IRI, the
 * proposal `id` or the statement `id`.
 *
 * `id` is the content address of the act with the type, subject, time and
 * data of the event. Two readings of one act that say different things, such
 * as a speech event with and without its utterance or the observed states of
 * one call, are two events of that act and share `mooseact`. The address of
 * an event without the utterance is not computed over the utterance. The
 * content-address owner names NFC-equivalent spellings alike, so identity is
 * up to that equivalence.
 *
 * Only what the act holds itself is read, whatever Object.prototype holds.
 * The owner reads an optional attribute of its request wherever it is found,
 * so an event with an attribute this module did not give refuses.
 */
function worldEvent(parts) {
  const { source, act, type, subject, time, causation, data } = { __proto__: null, ...parts };
  const extensions = {
    mooseact: act.id,
    mooseworld: act.world,
    ...(Object.hasOwn(act, "dimension") ? { moosedimension: act.dimension } : {}),
    correlationid: act.native.id,
    ...(causation === undefined ? {} : { causationid: causation }),
  };
  const said = { type, subject, ...(time === undefined ? {} : { time }), data };
  let id;
  try {
    id = semanticId({ kind: EVENT_KIND, act: act.id, ...said });
  } catch (error) {
    // The owner's refusal may spell out a member of the data; it stays in the cause.
    throw new TypeError("MOOSE world event has no content address", { cause: error });
  }
  const request = {
    id,
    source,
    type,
    subject,
    ...(time === undefined ? {} : { time }),
    datacontenttype: JSON_MEDIA,
    data,
    extensions,
  };
  let event;
  try {
    event = formCloudEvent(request);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new TypeError(`MOOSE world event is refused by the CloudEvents owner: ${error.message}`, { cause: error });
  }
  const given = ["specversion", ...Object.keys(request), ...Object.keys(extensions)];
  if (Object.keys(event).some(attribute => !given.includes(attribute))) {
    throw new TypeError("MOOSE world event holds an attribute that was not given to the CloudEvents owner");
  }
  return freezeJson(event);
}

/**
 * One admitted speech record as one event. `world` and `dimension` are the
 * logical World and Dimension that received the utterance; the record's own
 * `world` and `dimension` name where it was spoken and are carried as its
 * origin. The subject is the room it was heard in. The utterance appears only
 * when `content` is true. There is no time: the record holds none.
 */
export function worldSpeechEvent(options = {}) {
  const { source, world, dimension, speech, room, content } = members(
    options, ["source", "world", "speech", "room"], ["dimension", "content"], "world speech event");
  absoluteSource(source);
  text(room, "world speech event room");
  if (content !== undefined && typeof content !== "boolean") {
    throw new TypeError("MOOSE world speech event content must be true or false");
  }
  members(speech, Object.keys(SPEECH_MEMBERS), [], "world speech record");
  const said = Object.fromEntries(Object.entries(SPEECH_MEMBERS).map(([member, limit]) =>
    [member, text(speech[member], `world speech record ${member}`, limit)]));
  const act = worldAct({ world, dimension, native: { kind: "world-speech", id: said.activityId } });
  return worldEvent({
    source,
    act,
    type: SPEECH_ADMITTED,
    subject: room,
    data: {
      actor: said.actor,
      note: said.noteId,
      origin: { dimension: said.dimension, world: said.world },
      ...(content === true ? { content: said.content } : {}),
    },
  });
}

/**
 * The one direct causal predecessor an admission names, when there is exactly
 * one. A proposal that follows another of the same actor in its round was
 * executed on that proposal, which `after` names; its parents are then the
 * round's shared base, behind that proposal and not direct. With no `after`
 * the parents are direct. A predecessor that is not text has no attribute
 * form and is named only in the data; one that is text must be nonempty and
 * bounded as every other text attribute is.
 */
function directPredecessor(causes, after) {
  const direct = after.length > 0 ? after : causes;
  if (direct.length !== 1 || typeof direct[0] !== "string") return undefined;
  return text(direct[0], "world action admission predecessor");
}

/**
 * One `action-admission` Cell object as one event, with the tick it was told
 * under. The type says whether the proposal was admitted or contested, and
 * the subject is the acting Thing. The command text is never carried. Every
 * parent is listed as a cause and every `after` entry beside it;
 * `causationid` names the one direct predecessor. There is no time: a World
 * tick is not a civil instant.
 */
export function worldActionEvent(options = {}) {
  const { source, world, dimension, tick, admission } = members(
    options, ["source", "world", "tick", "admission"], ["dimension"], "world action event");
  absoluteSource(source);
  if (!Number.isSafeInteger(tick) || tick < 0) {
    throw new TypeError("MOOSE world action event tick must be a nonnegative safe integer");
  }
  const { id, actor, command, source: origin, parents, effects, admitted, after } = members(
    admission, ADMISSION_MEMBERS, [], "world action admission");
  text(actor, "world action admission actor");
  text(origin, "world action admission source");
  if (typeof command !== "string" || typeof admitted !== "boolean" ||
      !Array.isArray(parents) || !Array.isArray(effects) || !Array.isArray(after)) {
    throw new TypeError(
      "MOOSE world action admission requires a text command, a true or false admitted, and lists of parents, effects and after");
  }
  const causes = boundedJson(parents, WORLD_EVENT_LIMITS.causesBytes, "world action admission parents");
  const followed = boundedJson(after, WORLD_EVENT_LIMITS.causesBytes, "world action admission after");
  const causation = directPredecessor(causes, followed);
  const act = worldAct({ world, dimension, native: { kind: "engine-admission", id } });
  return worldEvent({
    source,
    act,
    type: admitted ? ACTION_ADMITTED : ACTION_CONTESTED,
    subject: actor,
    ...(causation === undefined ? {} : { causation }),
    data: { tick, actor, admitted, source: origin, causes, after: followed },
  });
}

/**
 * Read the statement of a gateway observation handle again: it must be the
 * content its `id` names. The submission is not read.
 */
function observedStatement(handle) {
  const { kind, statement } = members(
    boundedJson(handle, WORLD_EVENT_LIMITS.handleBytes, "world call event handle"),
    ["kind", "statement", "submission"], [], "world call event handle");
  if (kind !== GATEWAY_OBSERVATION_KIND) {
    throw new TypeError(`MOOSE world call event handle kind must be ${GATEWAY_OBSERVATION_KIND}`);
  }
  members(statement, GATEWAY_STATEMENT_MEMBERS, [], "world call event statement");
  if (!isGatewayStatement(statement)) {
    throw new TypeError("MOOSE world call event statement content address differs");
  }
  return statement;
}

/**
 * The verb and operation address of the call the statement binds. The
 * statement holds only the call's content address, so the host presents the
 * call and it is addressed again over the material the gateway addresses.
 */
function boundCall(call, statement) {
  const { verb, operation, input } = members(call, ["verb", "operation", "input"], [], "gateway call");
  if (!GATEWAY_VERB.test(text(verb, "gateway call verb"))) {
    throw new TypeError("MOOSE gateway call verb must be a canonical owner verb");
  }
  if (!isNiUri(operation)) {
    throw new TypeError("MOOSE gateway call operation must be a canonical content address");
  }
  const material = boundedJson(input, WORLD_EVENT_LIMITS.inputBytes, "gateway call input");
  if (semanticId({ verb, operation, input: material }) !== statement.call) {
    throw new TypeError("MOOSE world call event statement does not bind this exact call");
  }
  return { verb, operation };
}

/**
 * One outcome of the gateway's `invoke` or `observe` as one event, with the
 * call its statement binds. The outcome must have a handle: work that was
 * never submitted has no statement to name. Each observed state of one call
 * is its own event of the same act. The time is the statement's admission
 * instant and the subject is the operation address. The native result is not
 * read, and the statement's principal, session and nonce are not carried.
 */
export function worldCallEvent(options = {}) {
  const { source, outcome, call } = members(options, ["source", "outcome", "call"], [], "world call event");
  absoluteSource(source);
  const read = gatewayOutcome(outcome);
  if (read === null || !Object.hasOwn(read, "handle")) {
    throw new TypeError(
      "MOOSE world call event requires one pending, indeterminate or terminal outcome of the gateway's invoke or observe");
  }
  const { state, handle } = read;
  const statement = observedStatement(handle);
  const { verb, operation } = boundCall(call, statement);
  const act = worldAct({ world: statement.world, native: { kind: "gateway-call", id: statement.id } });
  return worldEvent({
    source,
    act,
    type: CALL_OBSERVED,
    subject: operation,
    time: statement.at,
    data: { state, operation, verb },
  });
}
