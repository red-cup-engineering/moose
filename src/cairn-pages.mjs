import { retainedCarrier } from "@red-cup-engineering/semiotic-content-address-system";

/**
 * Source-owned MOOSE consumer of the original CAIRN FARS knowledge port.
 * Returns ONE page declaration for createMooseSite({ pages }), not a second
 * catalog, web server, actor registry, graph or credential authority.
 *
 * createMooseSite projects this source page into its existing exact native
 * route inventory and serves it through the original Living Web application.
 */
const EXACT = /^\/[a-z0-9](?:[a-z0-9/_-]*[a-z0-9])?$/u;
const MAX_PAGE_BYTES = 128 * 1024;
const EVENT_STREAM = "text/event-stream";
const JSON_MEDIA = "application/json";
const MAX_CONTINUATION_LENGTH = 512;

async function readPublicSource(read) {
  try {
    return await read();
  } catch (error) {
    if (error?.code === "CAIRN_FARS_SOURCE_READ_UNAVAILABLE") return null;
    throw error;
  }
}

function cairnPageBinding({ match, cairn, principal }) {
  if (typeof match !== "string" || !EXACT.test(match) ||
      match.includes("//") || match.split("/").some(part => part === "." || part === "..") ||
      match === "/actors" || match.startsWith("/actors/") ||
      match.startsWith("/.well-known/") ||
      match === "/social" ||
      ["/people", "/inbox", "/outbox",
       "/social/people", "/social/actors", "/social/inbox", "/social/outbox"]
        .some(prefix => match === prefix || match.startsWith(prefix + "/"))) {
    throw new TypeError("MOOSE CAIRN page requires one exact non-protocol route");
  }
  if (cairn?.kind !== "cairn.fars/v1") {
    throw new TypeError("MOOSE requires original CAIRN FARS reader");
  }
  if (typeof principal !== "string" || !principal.trim()) {
    throw new TypeError("MOOSE CAIRN principal must be selected by the host");
  }
  return { match, cairn, principal };
}

function cairnDocumentReader(options) {
  const { match, cairn, principal } = cairnPageBinding(options);
  const { documentOptions = {} } = options;
  if (typeof cairn.readSigncraft !== "function") {
    throw new TypeError("MOOSE requires original CAIRN FARS document reader");
  }
  if (documentOptions === null || typeof documentOptions !== "object" || Array.isArray(documentOptions)) {
    throw new TypeError("MOOSE CAIRN document options must be a record");
  }
  const readDocument = typeof cairn.bindSigncraftDocument === "function"
    ? cairn.bindSigncraftDocument({ principal, options: documentOptions })
    : cairn.readSigncraft.bind(cairn, { principal, options: retainedCarrier(documentOptions) });
  return { match, cairn, readDocument };
}

/**
 * Bind one SignCraft document reading through CAIRN to a source-provided TUFTE
 * projection. Both presentation and source authority are checked on each read.
 */
export function createMooseCairnPage(options = {}) {
  const { match, readDocument } = cairnDocumentReader(options);
  const { projectDocument } = options;
  if (typeof projectDocument !== "function") {
    throw new TypeError("MOOSE CAIRN needs the original TUFTE document projection");
  }
  return Object.freeze({
    match,
    name: "cairn-signcraft-document",
    read: async context => {
      // CAIRN alone consults the original SignCraft source-authorized reader.
      // The LWS site also checks authorizePublicRead BEFORE calling this page.
      const document = await readPublicSource(readDocument);
      if (document === null) return null;
      const page = await projectDocument(document, context);
      if (!page || typeof page.title !== "string" || !page.title.trim() ||
          !Array.isArray(page.tiles) || page.tiles.length > 64) {
        throw new TypeError("MOOSE CAIRN projection must return one bounded TUFTE page");
      }
      // A count of tiles is not a byte budget: one tile can carry megabytes.
      // Bound the adapter's JSON projection; the original renderer/host still
      // owns its independent HTTP response-size and public-reading policy.
      let serialized;
      try { serialized = JSON.stringify(page); }
      catch { throw new TypeError("MOOSE CAIRN projection must be serializable and bounded"); }
      if (typeof serialized !== "string" ||
          new TextEncoder().encode(serialized).byteLength > MAX_PAGE_BYTES) {
        throw new RangeError("MOOSE CAIRN projection exceeds 128 KiB source page budget");
      }
      // Return exactly the representation that passed the byte limit.
      // Raw projections can carry toJSON, accessors or later mutation: returning
      // the original object lets the renderer serve data we never measured.
      const admitted = JSON.parse(serialized);
      if (!admitted || typeof admitted !== "object" || Array.isArray(admitted) ||
          typeof admitted.title !== "string" || !admitted.title.trim() ||
          !Array.isArray(admitted.tiles) || admitted.tiles.length > 64) {
        throw new TypeError("MOOSE CAIRN serialized projection must retain one bounded TUFTE page");
      }
      return admitted;
    },
  });
}

/** Bind one source-admitted document to a single CAIRN-encoded SSE event. */
export function createMooseCairnEventPage(options = {}) {
  const { match, cairn, readDocument } = cairnDocumentReader(options);
  const { projectEvent } = options;
  if (typeof projectEvent !== "function" || typeof cairn.encode !== "function" ||
      !Array.isArray(cairn.codecs) ||
      !cairn.codecs.some(entry => entry.mediaType === EVENT_STREAM && entry.layer === "network" && entry.encode === true)) {
    throw new TypeError("MOOSE CAIRN event page requires the network codec and a source event projection");
  }
  return Object.freeze({
    match,
    name: "cairn-signcraft-event",
    produces: Object.freeze([EVENT_STREAM]),
    read: async context => {
      const document = await readPublicSource(readDocument);
      if (document === null) return null;
      const value = await projectEvent(document, context);
      return new Response(cairn.encode({ mediaType: EVENT_STREAM, value }), {
        headers: { "content-type": EVENT_STREAM, "cache-control": "no-store" },
      });
    },
  });
}


/** Serve the World-selected native claim page under its own public admission. */
export function createMooseCairnClaimsPage(options = {}) {
  const { match, cairn, principal } = cairnPageBinding(options);
  const { followContinuation = false, ...compactClaims } = options.compactClaims ?? {};
  const mediaType = "application/ld+json";
  if (typeof followContinuation !== "boolean") {
    throw new TypeError("MOOSE CAIRN claim continuation must be selected by the World");
  }
  if (typeof cairn.bindSigncraftClaimsCompact !== "function" || typeof cairn.encode !== "function" ||
      !Array.isArray(cairn.codecs) ||
      !cairn.codecs.some(entry => entry.mediaType === JSON_MEDIA && entry.encode === true)) {
    throw new TypeError("MOOSE CAIRN claims page requires the native compact reader and JSON codec");
  }
  if (followContinuation && (typeof cairn.bindSigncraftClaimsContinuation !== "function" ||
      typeof cairn.decode !== "function" ||
      !cairn.codecs.some(entry => entry.mediaType === JSON_MEDIA && entry.decode === true))) {
    throw new TypeError("MOOSE CAIRN continuation requires the native continuation reader and JSON decoder");
  }
  const request = { ...compactClaims, principal };
  const readClaims = followContinuation
    ? cairn.bindSigncraftClaimsContinuation(request)
    : cairn.bindSigncraftClaimsCompact(request);
  return Object.freeze({
    match,
    name: "cairn-signcraft-claims",
    produces: Object.freeze([mediaType]),
    read: async context => {
      const headers = { "cache-control": "no-store" };
      let pending;
      if (followContinuation) {
        const { searchParams } = new URL(context.request.url);
        const tokens = searchParams.getAll("cursor");
        if (tokens.length > 0) {
          try {
            if (tokens.length !== 1 || tokens[0].length > MAX_CONTINUATION_LENGTH)
              return new Response(null, { status: 400, headers });
            const cursor = cairn.decode({ mediaType: JSON_MEDIA, carrier: tokens[0] });
            if (cursor === null) return new Response(null, { status: 400, headers });
            pending = readClaims(cursor);
          } catch (error) {
            if (!(error instanceof TypeError || error instanceof RangeError || error instanceof SyntaxError)) throw error;
            return new Response(null, { status: 400, headers });
          }
        }
      }
      let value;
      try {
        value = await readPublicSource(() => pending ?? readClaims());
      } catch (error) {
        if (followContinuation && pending !== undefined &&
            error?.code === "SIGNCRAFT_CLAIM_CONTINUATION_UNAVAILABLE")
          return new Response(null, { status: 409, headers });
        throw error;
      }
      if (value === null) return null;
      headers["content-type"] = mediaType;
      const cursor = value.continuation?.["@value"];
      if (followContinuation && cursor != null) {
        const token = cairn.encode({ mediaType: JSON_MEDIA, value: cursor });
        const query = new URLSearchParams({ cursor: token });
        headers.link = `<${match}?${query}>; rel="next"`;
      }
      return new Response(cairn.encode({ mediaType: JSON_MEDIA, value }), { headers });
    },
  });
}
