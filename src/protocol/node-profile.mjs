import { canonicalJson, freezeJson, isJsonRecord, isJsonValue } from "@red-cup-engineering/json-engine";
import { compareText, semanticId } from "@red-cup-engineering/semiotic-content-address-system";
import { exactPublicPageRoutes } from "../source-page-routes.mjs";
import { WORLD_GATEWAY_LIMITS } from "../world-gateway.mjs";
import { DELEGATED_ADMISSION_LIMITS, WORLD_OPERATION_ABILITY } from "./delegated-admission.mjs";
import { WORLD_EVENT_LIMITS, WORLD_EVENT_TYPES } from "./occurrence-event.mjs";
import { isHttpsReference, isNamedReference } from "./reference.mjs";
import { WORLD_ACT_LANES, WORLD_ACT_LIMITS } from "./world-act.mjs";
// Not ./operation-agent: a node declares its profile whether or not it installed the A2A owner.
import { WORLD_AGENT_LIMITS, WORLD_AGENT_PROFILE } from "./world-agent-names.mjs";

/**
 * A node's declaration of its protocol bindings (M-PROFILE-1, see
 * specifications/protocol-composition.md).
 *
 * A binding names one protocol responsibility with its exact standard
 * edition, owner package and edition, profile, operations, limits and
 * receiving evidence. This module lists the bindings this edition of MOOSE
 * implements, reads a host's declaration into one canonical content-addressed
 * record, and returns ONE page declaration for createMooseSite({ pages }) that
 * serves that record as JSON.
 *
 * It is NOT conformance evidence, a discovery or negotiation protocol, a
 * NodeInfo document or an Agent Card. It fetches no evidence, verifies no
 * receipt and reads no installed package: the owner edition and the evidence
 * are what the host says they are. `supported` means only that the host named
 * receiving evidence for the binding; a binding without any is `unqualified`,
 * however complete its implementation. A node declares one binding for a
 * responsibility. The page adds no web server, route inventory, route rule or
 * authority: the site judges the route and serves the page under the host's
 * ordinary public-read authority.
 */
export const PROTOCOL_RESPONSIBILITIES = Object.freeze([...WORLD_ACT_LANES, "content-identity"]);

/**
 * Every reading is bounded. Sizes are UTF-8 bytes; the others count the
 * members of one list or record. `bindings` is one for each responsibility.
 * `urlBytes` bounds the node, a standard's reference and an evidence
 * reference; `textBytes` bounds every other text but a claim.
 */
export const PROTOCOL_PROFILE_LIMITS = Object.freeze({
  bindings: PROTOCOL_RESPONSIBILITIES.length,
  operations: 32,
  limits: 16,
  receiving: 8,
  textBytes: 256,
  urlBytes: 2048,
  claimBytes: 1024,
});

/**
 * The bindings this edition implements. Each is without its owner edition and
 * without receiving evidence: the host adds `owner: { package, edition }` for
 * what it installed and `receiving` for what it received before declaring.
 * The profile names of the last three are the record kinds of
 * ./delegated-admission, ./occurrence-event and ./world-act.
 *
 * The limits of a binding are every limit its MOOSE module exports, taken
 * from that module; the agent-work binding adds the gateway's own bounds on a
 * call input and a Task output, which ./operation-agent enforces.
 *
 * A content identity is the RFC 6920 name of the content-address owner's
 * deterministic CBOR (RFC 8949) of a value. It is not a name of canonical
 * JSON (RFC 8785), which belongs to the deltas responsibility.
 */
export const MOOSE_PROTOCOL_BINDINGS = freezeJson([
  {
    responsibility: "agent-work",
    standard: { name: "Agent2Agent (A2A) Protocol", edition: "1.0", reference: "https://a2a-protocol.org/" },
    profile: WORLD_AGENT_PROFILE,
    operations: ["SendMessage", "GetTask"],
    limits: {
      ...WORLD_AGENT_LIMITS,
      inputBytes: WORLD_GATEWAY_LIMITS.inputBytes,
      resultBytes: WORLD_GATEWAY_LIMITS.resultBytes,
    },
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
    operations: [WORLD_OPERATION_ABILITY],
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
    operations: [...WORLD_EVENT_TYPES],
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

const PROFILE_KIND = "moose.protocol-profile.v1";
const JSON_MEDIA = "application/json";
const encoder = new TextEncoder();

/**
 * Bounded nonempty text, kept exactly as given. Text that is not in Unicode
 * NFC refuses instead of being rewritten: the content-address owner names
 * NFC-equivalent spellings alike, so admitting both would let two different
 * declarations share one `id`.
 */
function text(value, name, limit = PROTOCOL_PROFILE_LIMITS.textBytes) {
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
 * The named members of a plain record, each read once into a copy without a
 * prototype.
 */
function members(value, required, name) {
  if (!isJsonRecord(value) ||
      required.some(key => !Object.hasOwn(value, key)) ||
      Object.keys(value).some(key => !required.includes(key))) {
    throw new TypeError(`MOOSE ${name} requires exactly ${required.join(", ")}`);
  }
  return { __proto__: null, ...value };
}

function list(value, limit, name) {
  if (!Array.isArray(value)) throw new TypeError(`MOOSE ${name} must be a list`);
  if (value.length > limit) throw new RangeError(`MOOSE ${name} exceed ${limit} members`);
  return value;
}

/** The node: one HTTPS URL in the spelling the URL standard gives it. */
function nodeUrl(value) {
  text(value, "protocol profile node", PROTOCOL_PROFILE_LIMITS.urlBytes);
  if (URL.canParse(value)) {
    const { protocol, origin, pathname } = new URL(value);
    if (protocol === "https:" && origin + pathname === value) return value;
  }
  throw new TypeError(
    "MOOSE protocol profile node must be one canonical HTTPS URL without credentials, query or fragment");
}

function standardReference(value) {
  text(value, "protocol binding standard reference", PROTOCOL_PROFILE_LIMITS.urlBytes);
  if (isHttpsReference(value)) return value;
  throw new TypeError("MOOSE protocol binding standard reference must be one canonical HTTPS URL without credentials");
}

/** Where the receiving evidence is. It is named, never fetched or verified. */
function evidenceReference(value) {
  text(value, "protocol binding receiving evidence", PROTOCOL_PROFILE_LIMITS.urlBytes);
  if (isNamedReference(value)) return value;
  throw new TypeError(
    "MOOSE protocol binding receiving evidence must be an ni:///sha-256 name or one canonical HTTPS URL without credentials");
}

/**
 * The operations of one binding are a set: listed once each, in one order.
 * Each is read once, and the list is made of what was checked.
 */
function operationList(operations) {
  const read = list(operations, PROTOCOL_PROFILE_LIMITS.operations, "protocol binding operations")
    .map(operation => text(operation, "protocol binding operation"));
  if (new Set(read).size !== read.length) {
    throw new TypeError("MOOSE protocol binding operations must each be listed once");
  }
  return read.sort(compareText);
}

/** The limits of one binding, counted before they are read and each read once. */
function limitRecord(limits) {
  if (!isJsonRecord(limits)) throw new TypeError("MOOSE protocol binding limits must be a record");
  if (Object.keys(limits).length > PROTOCOL_PROFILE_LIMITS.limits) {
    throw new RangeError(`MOOSE protocol binding limits exceed ${PROTOCOL_PROFILE_LIMITS.limits} members`);
  }
  const read = Object.entries(limits).map(([name, value]) => {
    text(name, "protocol binding limit name");
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new TypeError(`MOOSE protocol binding limit ${name} must be a positive safe integer`);
    }
    return [name, value];
  });
  return Object.fromEntries(read.sort(([left], [right]) => compareText(left, right)));
}

/**
 * The receiving evidence of one binding: a set of references, each with the
 * claim it is evidence of, ordered by canonical JSON text (RFC 8785).
 */
function receivingList(receiving) {
  const read = list(receiving, PROTOCOL_PROFILE_LIMITS.receiving, "protocol binding receiving evidence")
    .map(entry => {
      const { evidence, claim } = members(entry, ["evidence", "claim"], "protocol binding receiving evidence");
      return {
        evidence: evidenceReference(evidence),
        claim: text(claim, "protocol binding receiving claim", PROTOCOL_PROFILE_LIMITS.claimBytes),
      };
    });
  const distinct = new Map(read.map(entry => [canonicalJson(entry), entry]));
  if (distinct.size !== read.length) {
    throw new TypeError("MOOSE protocol binding receiving evidence must each be listed once");
  }
  return [...distinct.keys()].sort(compareText).map(key => distinct.get(key));
}

function declaredBinding(binding) {
  const { responsibility, standard, owner, profile, operations, limits, receiving } = members(
    binding,
    ["responsibility", "standard", "owner", "profile", "operations", "limits", "receiving"],
    "protocol binding");
  if (!PROTOCOL_RESPONSIBILITIES.includes(responsibility)) {
    throw new TypeError(`MOOSE protocol binding responsibility must be one of ${PROTOCOL_RESPONSIBILITIES.join(", ")}`);
  }
  const { name, edition, reference } = members(standard, ["name", "edition", "reference"], "protocol binding standard");
  const { package: issuer, edition: installed } = members(owner, ["package", "edition"], "protocol binding owner");
  return {
    responsibility,
    standard: {
      name: text(name, "protocol binding standard name"),
      edition: text(edition, "protocol binding standard edition"),
      reference: standardReference(reference),
    },
    owner: {
      package: text(issuer, "protocol binding owner package"),
      edition: text(installed, "protocol binding owner edition"),
    },
    profile: text(profile, "protocol binding profile"),
    operations: operationList(operations),
    limits: limitRecord(limits),
    receiving: receivingList(receiving),
  };
}

/**
 * Read a host's bindings into one declaration. A binding with at least one
 * evidence reference is `supported`; every other binding is `unqualified`.
 * A responsibility is declared once, so it is never on both sides. Both lists
 * are in the order of `PROTOCOL_RESPONSIBILITIES`, so the same bindings
 * declare the same record in whatever order the host lists them. `id` is the
 * content address of the rest.
 */
export function declareProtocolProfile(options = {}) {
  const { node, bindings } = members(options, ["node", "bindings"], "protocol profile");
  nodeUrl(node);
  list(bindings, PROTOCOL_PROFILE_LIMITS.bindings, "protocol profile bindings");
  // The refusal names no member: a member name is the host's and is unbounded.
  if (!isJsonValue(bindings)) throw new TypeError("MOOSE protocol profile bindings must be JSON values");
  const declared = new Map();
  for (const binding of bindings.map(declaredBinding)) {
    if (declared.has(binding.responsibility)) {
      throw new TypeError(`MOOSE protocol profile declares the ${binding.responsibility} responsibility more than once`);
    }
    declared.set(binding.responsibility, binding);
  }
  const ordered = PROTOCOL_RESPONSIBILITIES
    .filter(responsibility => declared.has(responsibility))
    .map(responsibility => declared.get(responsibility));
  const record = {
    kind: PROFILE_KIND,
    node,
    supported: ordered.filter(binding => binding.receiving.length > 0),
    unqualified: ordered.filter(binding => binding.receiving.length === 0),
  };
  return freezeJson({ ...record, id: semanticId(record) });
}

/**
 * Whether a presented record is, as canonical JSON, a declaration. A presented
 * value the JSON owner refuses, such as a record with an accessor, is not.
 */
function sameRecord(presented, declared) {
  try {
    return canonicalJson(presented) === canonicalJson(declared);
  } catch {
    return false;
  }
}

/**
 * Read a presented declaration again from its own members. Anything but the
 * record declareProtocolProfile gives for those bindings refuses: another
 * order, a binding on the wrong side of the evidence rule, or a differing
 * `id`.
 */
function admittedProfile(value) {
  const { kind, node, supported, unqualified, id } = members(
    value, ["kind", "node", "supported", "unqualified", "id"], "protocol profile");
  if (kind !== PROFILE_KIND) throw new TypeError(`MOOSE protocol profile kind must be ${PROFILE_KIND}`);
  list(supported, PROTOCOL_PROFILE_LIMITS.bindings, "protocol profile supported bindings");
  list(unqualified, PROTOCOL_PROFILE_LIMITS.bindings, "protocol profile unqualified bindings");
  const declared = declareProtocolProfile({ node, bindings: [...supported, ...unqualified] });
  // The whole presented record is compared, after the bounded reading above admitted its shape.
  if (declared.id !== id || !sameRecord(value, declared)) {
    throw new TypeError(
      "MOOSE protocol profile is not a declaration: its binding order, receiving evidence or content address differs");
  }
  return declared;
}

/**
 * Serve one declaration as canonical JSON at one exact route. The route rule
 * is the site's: its own native route projection refuses an unsafe or
 * reserved path here, as createMooseSite does again where the site is
 * mounted. The bytes are those of the declaration as it was read here,
 * whatever becomes of the record the host presented.
 */
export function createMooseProtocolProfilePage(options = {}) {
  const { match, profile } = members(options, ["match", "profile"], "protocol profile page");
  if (typeof match !== "string") throw new TypeError("MOOSE protocol profile page requires one exact route");
  exactPublicPageRoutes([{ match }]);
  const body = canonicalJson(admittedProfile(profile));
  return Object.freeze({
    match,
    name: "protocol-profile",
    produces: Object.freeze([JSON_MEDIA]),
    // The site checks authorizePublicRead BEFORE calling this page.
    read: async () => new Response(body, {
      headers: { "content-type": JSON_MEDIA, "cache-control": "no-store" },
    }),
  });
}
