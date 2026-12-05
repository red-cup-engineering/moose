import { canonicalJson, isJsonRecord } from "@red-cup-engineering/json-engine";
import { compareText, semanticId } from "@red-cup-engineering/semiotic-content-address-system";
import { isNamedReference } from "./reference.mjs";

/**
 * The World act and its cross-reference of protocol faces (M-ACT-1, see
 * specifications/protocol-composition.md).
 *
 * A World act is something a World already identifies for itself. Each
 * protocol lane gives it a face: that lane's own identifier and that lane's
 * own state word. This module names the act and holds the cross-reference as
 * a grow-only set of faces, and nothing more.
 *
 * It is NOT a state machine, a Task table, an event log or a translation
 * between protocols. It never maps one lane's state onto another's, never
 * decides which of an owner's states is current, verifies no receipt or
 * signature, and performs no IO, storage or clock reading. Whether a face is
 * true is the question of the owner that issued its identifier.
 */
export const WORLD_ACT_KINDS = Object.freeze(["engine-admission", "gateway-call", "world-speech"]);
export const WORLD_ACT_LANES = Object.freeze([
  "federation", "agent-work", "delegation", "events", "deltas", "settlement",
]);

/**
 * Every reading is bounded. `worldBytes` is the bound the gateway binding
 * already places on a logical World; the others are this module's own.
 * Sizes are UTF-8 bytes. `faces` bounds both a presented face list as it is
 * read, before duplicates are removed, and the distinct faces a record holds.
 */
export const WORLD_ACT_LIMITS = Object.freeze({
  worldBytes: 4096,
  textBytes: 2048,
  stateBytes: 128,
  faces: 64,
});

const ACT_KIND = "moose.world-act.v1";
const FACES_KIND = "moose.world-act-faces.v1";
const encoder = new TextEncoder();

/**
 * Bounded nonempty text, kept exactly as given. Text that is not in Unicode
 * NFC refuses instead of being rewritten: the content-address owner names
 * NFC-equivalent spellings alike, so admitting both would let two different
 * records share one `id`.
 */
function text(value, name, limit) {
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
 * The named members of a plain record. Shape is checked before any member is
 * read, and the refusal names only the members this module expects. The copy
 * has no prototype, so a member the record does not hold itself reads as
 * absent whatever Object.prototype holds.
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

function receiptName(value) {
  text(value, "world act face receipt", WORLD_ACT_LIMITS.textBytes);
  if (isNamedReference(value)) return value;
  throw new TypeError(
    "MOOSE world act face receipt must be an ni:///sha-256 name or one canonical HTTPS URL without credentials");
}

/**
 * Name one act by the identity its World already gave it. `id` is the content
 * address of the rest, so the same act named twice is the same record.
 */
export function worldAct(options = {}) {
  const { world, dimension, native } = members(options, ["world", "native"], ["dimension"], "world act");
  const { kind, id } = members(native, ["kind", "id"], [], "world act native identity");
  if (!WORLD_ACT_KINDS.includes(kind)) {
    throw new TypeError(`MOOSE world act native kind must be one of ${WORLD_ACT_KINDS.join(", ")}`);
  }
  const act = {
    kind: ACT_KIND,
    world: text(world, "world act World", WORLD_ACT_LIMITS.worldBytes),
    ...(dimension === undefined ? {} : {
      dimension: text(dimension, "world act Dimension", WORLD_ACT_LIMITS.worldBytes),
    }),
    native: Object.freeze({
      kind,
      id: text(id, "world act native identifier", WORLD_ACT_LIMITS.textBytes),
    }),
  };
  return Object.freeze({ ...act, id: semanticId(act) });
}

/**
 * One lane's own identifier and state word for an act. `owner` is the package
 * that issued `identity`; `state` is that owner's word, copied and never
 * interpreted; `receipt` names the owner's receipt and is not fetched.
 */
export function worldActFace(options = {}) {
  const { lane, owner, identity, state, receipt } =
    members(options, ["lane", "owner", "identity", "state"], ["receipt"], "world act face");
  if (!WORLD_ACT_LANES.includes(lane)) {
    throw new TypeError(`MOOSE world act face lane must be one of ${WORLD_ACT_LANES.join(", ")}`);
  }
  return Object.freeze({
    lane,
    owner: text(owner, "world act face owner", WORLD_ACT_LIMITS.textBytes),
    identity: text(identity, "world act face identity", WORLD_ACT_LIMITS.textBytes),
    state: text(state, "world act face state", WORLD_ACT_LIMITS.stateBytes),
    ...(receipt === undefined ? {} : { receipt: receiptName(receipt) }),
  });
}

/** Read a presented act again from its own members; a differing `id` refuses. */
function admittedAct(value) {
  const { kind, id, ...said } = members(value, ["kind", "world", "native", "id"], ["dimension"], "world act");
  if (kind !== ACT_KIND) throw new TypeError(`MOOSE world act kind must be ${ACT_KIND}`);
  const act = worldAct(said);
  if (act.id !== id) throw new TypeError("MOOSE world act content address differs");
  return act;
}

function faceList(faces) {
  if (!Array.isArray(faces)) throw new TypeError("MOOSE world act faces must be a list");
  if (faces.length > WORLD_ACT_LIMITS.faces) {
    throw new RangeError(`MOOSE world act faces exceed ${WORLD_ACT_LIMITS.faces} faces`);
  }
  return Array.from({ length: faces.length }, (_, index) => {
    if (!Object.hasOwn(faces, index)) throw new TypeError("MOOSE world act faces must not have a hole");
    return worldActFace(faces[index]);
  });
}

/**
 * The set of faces as one record. Faces are ordered by their canonical JSON
 * text (RFC 8785), compared by UTF-16 code unit as that standard orders
 * property names. Canonical JSON is injective, so this is a total order and
 * equal text is exactly a duplicate. The order carries no meaning.
 */
function facesRecord(act, faces) {
  const distinct = new Map(faces.map(face => [canonicalJson(face), face]));
  if (distinct.size > WORLD_ACT_LIMITS.faces) {
    throw new RangeError(`MOOSE world act faces exceed ${WORLD_ACT_LIMITS.faces} faces`);
  }
  const ordered = [...distinct.keys()].sort(compareText).map(key => distinct.get(key));
  const record = { kind: FACES_KIND, act, faces: Object.freeze(ordered) };
  return Object.freeze({ ...record, id: semanticId(record) });
}

/**
 * Read a presented faces record again from its own members. The face count is
 * bounded before any face is read, and anything but the canonical record of
 * those faces refuses: another order, a duplicate or a differing `id`.
 */
function admittedFaces(value) {
  const { kind, act, faces, id } = members(value, ["kind", "act", "faces", "id"], [], "world act faces record");
  if (kind !== FACES_KIND) throw new TypeError(`MOOSE world act faces record kind must be ${FACES_KIND}`);
  const given = faceList(faces);
  const record = facesRecord(admittedAct(act), given);
  if (record.id !== id || canonicalJson(given) !== canonicalJson(record.faces)) {
    throw new TypeError("MOOSE world act faces record is not canonical: its face order, duplicates or content address differ");
  }
  return record;
}

/**
 * The cross-reference of one act: its faces in canonical order with exact
 * duplicates removed. `id` is the content address of the act and the faces.
 */
export function worldActFaces(act, faces) {
  return facesRecord(admittedAct(act), faceList(faces));
}

/**
 * The union of two cross-references of the same act. Set union over one
 * canonical order: commutative, associative and idempotent. A face is never
 * replaced, so two states for one identifier are both kept.
 */
export function joinWorldActFaces(left, right) {
  const first = admittedFaces(left);
  const second = admittedFaces(right);
  if (first.act.id !== second.act.id) {
    throw new TypeError("MOOSE world act faces join requires two records of the same act");
  }
  return facesRecord(first.act, [...first.faces, ...second.faces]);
}

/**
 * What one lane holds for an act, and only that lane. States are grouped by
 * owner and identity and listed in canonical face order, which is not a
 * history: the owner's own reader decides which state is current.
 */
export function readWorldActLane(record, lane) {
  if (!WORLD_ACT_LANES.includes(lane)) {
    throw new TypeError(`MOOSE world act lane must be one of ${WORLD_ACT_LANES.join(", ")}`);
  }
  const identities = new Map();
  for (const face of admittedFaces(record).faces) {
    if (face.lane !== lane) continue;
    const { owner, identity, state } = face;
    const key = canonicalJson([owner, identity]);
    if (!identities.has(key)) identities.set(key, { identity, owner, states: [] });
    identities.get(key).states.push(Object.freeze({
      state,
      ...(Object.hasOwn(face, "receipt") ? { receipt: face.receipt } : {}),
    }));
  }
  return Object.freeze({
    lane,
    identities: Object.freeze([...identities.values()].map(entry =>
      Object.freeze({ ...entry, states: Object.freeze(entry.states) }))),
  });
}
