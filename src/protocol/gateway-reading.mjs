import { isJsonRecord } from "@red-cup-engineering/json-engine";
import { isNiUri, semanticId } from "@red-cup-engineering/semiotic-content-address-system";

/**
 * What the protocol readings know of the World gateway's records (see
 * ../world-gateway and specifications/protocol-composition.md).
 *
 * The gateway keeps its own readers private and MOOSE keeps that module as it
 * received it, so the shapes of its admission statement, its observation
 * handle and its outcomes are named here once, for ./operation-agent,
 * ./occurrence-event and ./delegated-admission alike. When the gateway
 * exports its own readers, this module goes.
 *
 * It is NOT the gateway and not a package entry. It admits nothing, recognizes
 * no session and executes nothing: a statement that reads well here is only
 * the content its `id` names.
 */
export const GATEWAY_OBSERVATION_KIND = "feltos.world.gateway-observation";
export const GATEWAY_STATEMENT_KIND = "feltos.world.gateway-admission";
export const GATEWAY_STATEMENT_MEMBERS = Object.freeze([
  "kind", "binding", "world", "state", "issuer", "recipient", "catalogue",
  "subject", "session", "call", "nonce", "at", "until", "id",
]);
/** The form the gateway requires of an owner verb. */
export const GATEWAY_VERB = /^[a-z][a-z0-9-]*$/u;

/** The exact member sets of the outcomes of the gateway's `invoke` and `observe`, by gateway state. */
const OUTCOME_MEMBERS = Object.freeze({
  "not-submitted": [["state", "reason"]],
  pending: [["state", "handle"]],
  indeterminate: [["state", "handle"], ["state", "handle", "reason"], ["state", "handle", "reply", "result"]],
  terminal: [["state", "handle", "reply", "result"]],
});

/**
 * Whether a value is one gateway admission statement: exactly its fourteen
 * text members, of the gateway's kind, with `id` the content address of the
 * rest. The content-address owner names NFC-equivalent spellings alike, so
 * this does not say which spelling a member carries.
 */
export function isGatewayStatement(value) {
  if (!isJsonRecord(value) || Object.keys(value).length !== GATEWAY_STATEMENT_MEMBERS.length) return false;
  const statement = { __proto__: null, ...value };
  if (GATEWAY_STATEMENT_MEMBERS.some(member => typeof statement[member] !== "string")) return false;
  const { id, ...said } = statement;
  if (said.kind !== GATEWAY_STATEMENT_KIND || !isNiUri(id)) return false;
  try {
    return semanticId(said) === id;
  } catch {
    return false;
  }
}

/**
 * One outcome of the gateway's `invoke` or `observe`, each member read once
 * into a copy without a prototype, or `null` when the value has not exactly
 * the members of one gateway outcome for its state. Nothing inside a member is
 * read here.
 */
export function gatewayOutcome(value) {
  if (!isJsonRecord(value)) return null;
  const outcome = { __proto__: null, ...value };
  const given = Object.keys(outcome);
  const shapes = typeof outcome.state === "string" && Object.hasOwn(OUTCOME_MEMBERS, outcome.state)
    ? OUTCOME_MEMBERS[outcome.state] : [];
  return shapes.some(shape => shape.length === given.length && shape.every(key => given.includes(key)))
    ? outcome : null;
}
