import { isNiUri } from "@red-cup-engineering/semiotic-content-address-system";

/**
 * How the protocol readings name something they do not hold: a receipt of a
 * face, a standard, a piece of receiving evidence. One rule, for ./world-act
 * and ./node-profile alike. It is not a package entry, and it fetches and
 * verifies nothing.
 */

/**
 * An HTTPS URL without credentials, in the spelling the URL standard gives
 * it. One resource has one spelling, and nothing is left for two readers to
 * parse differently.
 */
export function isHttpsReference(value) {
  if (typeof value !== "string" || !URL.canParse(value)) return false;
  const { protocol, username, password, href } = new URL(value);
  return protocol === "https:" && !username && !password && href === value;
}

/** A content address of the content-address owner, or an HTTPS reference. */
export function isNamedReference(value) {
  return isNiUri(value) || isHttpsReference(value);
}
