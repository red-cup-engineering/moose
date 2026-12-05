# ActivityPub++ composition in MOOSE

Status: source-owned architecture, module contracts and staged plan.
Owner: Red Cup Engineering / MOOSE. This document does not certify a deployed
node, a second independent peer, or any supplier's conformance.

## Requirement

MOOSE is to become the Dimension-side server of the
[ActivityPub++ architecture](https://github.com/red-cup-engineering/activitypub-engineering-services-section/blob/main/content/text/documents/articles/specifications/2026-09-27-specification-of-activitypub-plus-plus.md):
ActivityPub for federation, A2A for agent work, UCAN for delegated authority,
CloudEvents for events, RFC 6902 for deltas and x402 for settlement, each kept
with its source owner. That specification forbids one compound packet and
requires that a cross-protocol adapter retain each protocol's own identity,
refusal, authorization and acknowledgement. It leaves the mappings open.

This document supplies the mappings that are MOOSE's to give
([M-MSG-1, M-CHAN-1, M-ACTOR-1, M-FMT-1](dimension-world-coordination.md)):
how one act in a World appears in each protocol, and which protocol may answer
which question about it.

## Design

### One act, several faces

A **World act** is something a World already identifies for itself:

| Act kind | Native identity | Present owner |
| --- | --- | --- |
| `engine-admission` | The proposal `id` in an `action-admission` Cell | `./engine` over SignCraft history |
| `gateway-call` | The gateway admission statement `id` | `./world-gateway` and the native request port |
| `world-speech` | The ActivityStreams activity IRI of the utterance | `./world` (`receiveWorldSpeech`) |

Each protocol gives the act a **face** with that protocol's own identifier and
that protocol's own state word. MOOSE holds only the cross-reference. It never
translates one protocol's state into another's, and a question about an act is
answered only from the lane competent for it:

| Lane | Standard and edition | Owner MOOSE calls | A face in this lane is evidence of |
| --- | --- | --- | --- |
| `federation` | ActivityPub (W3C REC 2018-01-23), ActivityStreams 2.0 (W3C REC 2017-05-23) | `@red-cup-engineering/activitypub-engineering-services-section` | Signed addressing and delivery custody |
| `agent-work` | A2A 1.0 | `@red-cup-engineering/a2a-engine` (`./v1-core`, `./json-wire`, `./durable-task-store`, `./signed-agent-card`) | A Message or Task and its status |
| `delegation` | UCAN 0.9.1 | `@red-cup-engineering/ucan-invocation-verification-service` | One verified capability for one audience |
| `events` | CloudEvents 1.0.2 | `@red-cup-engineering/json-engine` (`./form-cloudevent`, `./validate-cloudevent`) | That an event representation was formed |
| `deltas` | RFC 6902, RFC 8785, RFC 6920 | `@red-cup-engineering/json-engine` (`./json-patch`) | A verified base-to-result revision |
| `settlement` | x402 v2 | The x402 section | A payment event and nothing more |

Content identity throughout is the existing
`@red-cup-engineering/semiotic-content-address-system` `semanticId`: the RFC 6920
name of that owner's deterministic CBOR (RFC 8949) of a value. It is not a name
of canonical JSON. Canonical JSON (RFC 8785) is `@red-cup-engineering/json-engine`
and is used here only to order and compare.

The composition layer is `src/protocol/`. Every module in it is a projection or
an admission: it performs no IO, reads no clock it was not handed, stores
nothing, and verifies no foreign cryptography. MOOSE gains no Task table, event
log, UCAN parser, CloudEvents codec, Agent Card verifier or delivery queue.

### Laws

| ID | Law | Decisive receiving condition |
| --- | --- | --- |
| M-ACT-1 | An act keeps its native identity. A face records one lane's own identifier and state word and is never rewritten into another lane's. | Joining two cross-references of the same act in either order, or twice, gives the same record. Two different states for one identifier are both kept. A lane with no face reads as empty, whatever the other lanes hold. One gateway call is the same act in the agent-work, events and delegation lanes. |
| M-AGENT-1 | A World's Agent Card lists exactly the installed operation catalogue of its gateway binding, by operation address. | A catalogue that differs from the binding refuses. An operation without a description refuses. The card names the one ActivityPub Actor and claims neither streaming nor push notifications. |
| M-AGENT-2 | An A2A Task for a World operation is a reading of the gateway's own observation. It has the statement's identity, is never resent, and is final only when the World's own interpreter says so. | `not-submitted` yields no Task. `pending` and `indeterminate` yield non-final states. A terminal result without an interpreter refuses. The interpreter is handed the native result without the session, the hand and the bearer, and no part of the Task carries them. |
| M-DELEG-1 | Delegated authority is one premise at the effect boundary. The UCAN owner verifies the proof for the exact capability MOOSE names, at admission time and against current revocation, and local standing is still required. | A receipt for another audience, capability, world, operation or call refuses. An expired window or an expired statement refuses. Nothing in the result says the act is allowed. |
| M-EVENT-1 | An event is formed from an act the World already holds, through the CloudEvents owner. Its identity is the content address of the act with what the event says of it, and it carries a time only when the act has one. | Forming the same reading of the same act twice gives equal bytes. Two acts with equal content give different event identities. One `source` and `id` never name two different events. No event carries arrival time, a bearer, a session or undisclosed content. |
| M-PROFILE-1 | A node declares a protocol binding as supported only with its exact standard edition, owner edition, limits and receiving evidence, and declares one binding for a responsibility. | A binding without receiving evidence appears as unqualified, never as supported. A duplicate or unknown responsibility refuses. |

### What stays with each owner

| Owner | Retained responsibility |
| --- | --- |
| ActivityPub services | Signatures, keys, inboxes, outboxes, delivery, request-key custody, WebFinger and NodeInfo. |
| A2A engine and A2A server | Message, Task, Part and Artifact vocabulary and wire codec, the Task store, Agent Card signing, and the HTTP and JSON-RPC face. |
| UCAN verifier | Proof DAG, signature, audience, attenuation, time bounds and revocation. |
| JSON services | Canonical JSON, CloudEvents forming and validation, JSON Patch and addressed transfer. |
| FeltOS | Listeners, sessions, storage of handles and faces, delivery of events, and commitment of effects. |
| World library | Which account owns a World, what a native result means, and local standing. |
| **MOOSE** | The act identity, the face cross-reference, the World-to-skill and outcome-to-Task readings, the exact capability for a World operation, the act-to-event attribute map, and the node's protocol declaration. |

## Module contracts

All entries are named exports of ES modules under `src/protocol/`, exported as
`@red-cup-engineering/moose/protocol/<name>`. Results are frozen. A refusal is a
thrown `TypeError` (shape, identity or authority) or `RangeError` (size) whose
message begins `MOOSE `; where an owner refused, the owner's error is its
`cause`. Two refusals are not MOOSE's and are thrown on unchanged: the UCAN
owner's refusal of an invocation, and whatever a World's own interpreter throws.

Rules that hold in every module:

- **Exact records.** Every record takes exactly its named members. An unknown
  member refuses instead of being dropped, and an optional member is read only
  when the record holds it itself, whatever `Object.prototype` holds.
- **One spelling.** The content-address owner names NFC-equivalent spellings
  alike. Text that enters a content-addressed MOOSE record (an act, a face, a
  capability, a profile) must therefore be well-formed Unicode in NFC, and
  text that is not refuses instead of being rewritten. This is narrower than
  the gateway, which admits a logical World under any spelling: a World whose
  name is not NFC has no act, Agent Card, Task, call event or delegated
  admission here. A host normalizes before gateway admission.
- **Named bounds.** Every reading is bounded by an exported limit constant:
  `WORLD_ACT_LIMITS`, `WORLD_AGENT_LIMITS`, `DELEGATED_ADMISSION_LIMITS`,
  `WORLD_EVENT_LIMITS` and `PROTOCOL_PROFILE_LIMITS`. Bounds the gateway owns
  are read from `WORLD_GATEWAY_LIMITS` and not restated.
- **One reference rule.** Where a record names something it does not hold (a
  face's receipt, a standard, receiving evidence), the name is an
  `ni:///sha-256` content address or one HTTPS URL without credentials in the
  URL standard's own spelling. It is recorded, never fetched or verified.

Three modules under `src/protocol/` are not package entries. `gateway-reading`
holds the one reading of the gateway's statement, handle and outcome shapes
that the entries share, because `./world-gateway` keeps its own readers
private; it goes when the gateway exports them. `reference` holds the reference
rule. `world-agent-names` holds the world agent profile's names and bounds
apart from its readings.

Only `./protocol/operation-agent` needs the A2A owner installed. The other four
entries, the node profile included, load without it.

### `./protocol/world-act`

- `WORLD_ACT_KINDS`: `engine-admission`, `gateway-call`, `world-speech`.
- `WORLD_ACT_LANES`: `federation`, `agent-work`, `delegation`, `events`,
  `deltas`, `settlement`.
- `WORLD_ACT_LIMITS`: `worldBytes` 4096 (the gateway's own bound on a logical
  World, also used for a Dimension), `textBytes` 2048, `stateBytes` 128 and
  `faces` 64.
- `worldAct({ world, dimension, native: { kind, id } })` returns
  `{ kind: "moose.world-act.v1", world, dimension?, native, id }`. `id` is
  `semanticId` of the rest.
- `worldActFace({ lane, owner, identity, state, receipt })` returns one face.
  `owner` is the package that issued the identifier, `identity` is that owner's
  original identifier, `state` is that owner's own state word, and the optional
  `receipt` is a reference to the owner's receipt.
- `worldActFaces(act, faces)` returns
  `{ kind: "moose.world-act-faces.v1", act, faces, id }` with faces in one
  canonical order and exact duplicates removed. A list of more than 64 entries
  refuses before duplicates are removed.
- `joinWorldActFaces(left, right)` requires the same act and returns the union.
  It is commutative, associative and idempotent. A presented record must be
  exactly the canonical record of its faces under its own content address;
  a union of more than 64 distinct faces refuses, in whatever order or
  grouping it is joined.
- `readWorldActLane(record, lane)` returns
  `{ lane, identities: [{ identity, owner, states: [{ state, receipt? }] }] }`,
  grouped by owner and identity. MOOSE does not order an owner's states; that
  owner's reader decides which is current.

### `./protocol/operation-agent`

Imports the A2A vocabulary from `@red-cup-engineering/a2a-engine/v1-core` and
reads every Message and writes every Task through the A2A owner's codec,
`@red-cup-engineering/a2a-engine/json-wire`.

- `WORLD_AGENT_PROFILE` is `moose.world-agent.v1`. `WORLD_AGENT_EXTENSION` is
  the extension URI of the card: the `ni` name of the record `{ profile }`.
  `WORLD_AGENT_LIMITS`: `operations` 256, `textBytes` 2048, `descriptionBytes`
  4096, `verbBytes` 128 and `messageBytes` (twice the gateway's `inputBytes`).
- `worldAgentCard({ actor, name, description, version, interface, binding, operations })`
  returns an unsigned Agent Card. `binding` is a `worldGatewayBinding` and
  `operations` is the installed owner catalogue; `worldGatewayCatalogue(operations)`
  must equal `binding.catalogue`. Each skill has the operation address as its
  `id`, the verb as its `name`, the operation's description, the one tag
  `moose.world-agent.v1` (A2A 1.0 requires tags), and JSON input and output
  modes. `capabilities` states `streaming: false` and
  `pushNotifications: false`, and carries the one extension, whose `params`
  name the profile, the ActivityPub Actor, the logical World, its state
  authority, the binding and the catalogue. The host signs the card with the
  A2A owner's `signAgentCard`.
- `selectWorldOperation(message, { operations })` reads one A2A Message already
  admitted by the A2A owner. The role must be `ROLE_USER` and the Message must
  hold exactly one data Part whose value is exactly `{ operation, verb, input }`
  for an installed operation. It returns
  `{ call: { verb, operation, input }, messageId, contextId? }`. Any other
  Part, a second Part, any other Message or Part member with content, or an
  unknown operation refuses; nothing is dropped. Two things are not carried and
  lose nothing: a member the A2A owner left at its empty default, and a
  declaration of the world agent extension alone.
- `worldAgentTask(outcome, { interpret, contextId })` reads one outcome of the
  gateway's `invoke` or `observe`:

  | Gateway outcome | A2A reading |
  | --- | --- |
  | `not-submitted` | `null`. No Task exists for work that was never submitted. |
  | `pending` | `TASK_STATE_SUBMITTED` |
  | `indeterminate`, native result `executing` | `TASK_STATE_WORKING` |
  | `indeterminate`, otherwise | `TASK_STATE_UNSPECIFIED` |
  | `terminal` | `interpret(result)` returns `{ state, output? }` with state `completed`, `failed` or `rejected` |
  | `pending`, or any outcome with a result, whose handle names no native request | Refuses. Nothing was retained that a Task could stand for. |

  The Task `id` is the statement `id`. Its metadata holds the `gateway-call`
  act and the original request and reply names. A terminal output becomes one
  Artifact named by the reply address, bounded by the gateway's result limit.
  The Task is in A2A wire form. The native result is never copied: it holds
  the session, the hand and the bearer. The native result must be bound to the
  statement and hold the statement's own session exactly. `interpret` is handed
  the result without its `hand` and without its service's `session` and
  `bearer`. Its output is still screened for a verbatim copy of any of the
  three in a text or a member name. The screen is a backstop and fails closed;
  a part or another spelling of them is the World's own disclosure.

The gateway has no cancellation. A host answers `CancelTask` as not cancelable.
A repeated Message is resolved by the host to the original handle through the
A2A owner's `claim`; MOOSE supplies no retry.

### `./protocol/delegated-admission`

- `WORLD_OPERATION_ABILITY` is `world/invoke`.
- `DELEGATED_ADMISSION_LIMITS`: `textBytes` 4096, `subjectBytes` 2048,
  `sessionBytes` 2048, `nonceBytes` 128, `instantBytes` 40, `receiptBytes`
  65536, and the gateway's own `inputBytes` and `lifetimeMs`. The three
  statement-member bounds restate literals of `./world-gateway`, which does not
  export them.
- `worldOperationCapability({ account, statement, call, exact })` returns the
  exact `{ with, can, nb }` to hand the UCAN owner. `account` is the
  `did:pkh:eip155` resource of the account that owns the World, supplied by the
  World library; `with` is that account in lower case, as the UCAN owner names
  it. `nb` is `{ world, state, operation, verb }` from the admitted statement
  and call, plus `call` (the statement's call identity) when `exact` is true.
  The statement is read first, and more strictly than the other readings do,
  because this one is a premise of authority: every member is bounded NFC
  text, the subject is not `anonymous`, the binding, state and catalogue are
  content addresses, `at` and `until` are instants that name their zone and
  span at most one gateway lifetime, the statement is the content its `id`
  names, and it binds this exact call. A call input that is not in NFC
  refuses, so that an `exact` capability binds one spelling of the input.
- `admitDelegatedWorldCall({ verify, invocation, authority, isRevoked, controller, actor, account, statement, call, exact, now })`
  calls `verify`, the owner's `verifyUcanInvocation`, with that capability, and
  then checks that the returned receipt is the owner's authorized, active
  version 1 receipt for this authority, controller, actor and capability.
  `now` is required: it is the host's clock, read once, after the owner has
  answered, and it must lie inside both the receipt's time bounds and the
  statement's admission window. The receipt's bounds are read in whole seconds
  as the UCAN owner's library reads them: the `notBefore` second is still too
  early and the expiration second is no longer valid. It returns
  `{ kind: "moose.delegated-world-call.v1", statement, call, subject, controller, actor, audience, capability, receipt }`
  where `receipt` is
  `{ id, delegationCid, invocationCid, proofChain, temporalBounds: { notBefore, expiration } }`
  in the owner's own member names. The owner's disposition words, the
  invocation, its nonce and the proof bytes are not carried.

The result is a premise. The host still runs its ordinary authorization, and
runs this admission again at the effect boundary so that revocation is current.
The account, controller and actor are the host's recognitions; MOOSE records
them beside the gateway subject and asserts no equivalence between them.

### `./protocol/occurrence-event`

Forms every event with `@red-cup-engineering/json-engine/form-cloudevent`.

- `WORLD_EVENT_TYPES`: `group.561.moose.world.speech.admitted.v1`,
  `group.561.moose.world.action.admitted.v1`,
  `group.561.moose.world.action.contested.v1` and
  `group.561.moose.world.call.observed.v1`.
- `WORLD_EVENT_LIMITS`: `sourceBytes` 2048, `textBytes` 2048, `contentBytes`
  4096, `causesBytes` 8192, and the gateway's own `inputBytes` for a handle
  (`handleBytes`) and a call input (`inputBytes`).
- `worldSpeechEvent({ source, world, dimension, speech, room, content })` reads
  the admitted speech record. `world` and `dimension` are the logical World and
  Dimension that received the utterance; the record's own `world` and
  `dimension` name where it was spoken and are carried as `data.origin`.
- `worldActionEvent({ source, world, dimension, tick, admission })` reads one
  `action-admission` Cell object, which must have exactly the eight members
  `./engine` tells today.
- `worldCallEvent({ source, outcome, call })` reads one gateway outcome that
  has a handle. The statement names its call only by content address, so the
  host presents the call and it is addressed again against the statement.

| Attribute | Value |
| --- | --- |
| `id` | `semanticId({ kind: "moose.world-event.v1", act, type, subject, time?, data })`, where `act` is the World act `id` and the rest is what the event says |
| `source` | The absolute URI the host gives for the World where it happened |
| `type` | One of `WORLD_EVENT_TYPES` |
| `subject` | The room, the acting Thing, or the operation address |
| `time` | The statement's admission instant for a call. Absent otherwise: a World tick is not a civil instant and arrival time is never used |
| `mooseact` | The World act `id` |
| `mooseworld`, `moosedimension` | The logical World and Dimension that hold the act. A call event has no Dimension: the statement names none |
| `correlationid` | The original activity IRI, proposal `id` or statement `id` |
| `causationid` | Action events only: the one direct causal predecessor, when there is exactly one and it is text. A nonempty `after` holds the direct predecessors and the parents are then the round's shared base; otherwise the parents are direct |
| `data` | The smallest record the type needs. Speech: `{ actor, note, origin, content? }`, with the utterance only when `content` is true. Action: `{ tick, actor, admitted, source, causes, after }` and never the command text. Call: `{ state, operation, verb }` and never the result, subject, session or bearer |

Two readings of one act that say different things are two events of that act
and share `mooseact`: a speech event with and without its utterance, the
observed states of one call. The identity of an event without the utterance is
not computed over the utterance. Identity is up to the NFC equivalence of the
content-address owner.

MOOSE delivers nothing. A host selects a channel and states that channel's
delivery properties.

### `./protocol/node-profile`

- `PROTOCOL_RESPONSIBILITIES`: the lanes above and `content-identity`.
- `PROTOCOL_PROFILE_LIMITS`: `bindings` (one for each responsibility),
  `operations` 32, `limits` 16, `receiving` 8, `textBytes` 256, `urlBytes`
  2048 and `claimBytes` 1024.
- `MOOSE_PROTOCOL_BINDINGS`: the bindings this edition implements (agent-work,
  delegation, events and content-identity), each with its standard, edition,
  reference, profile name, operations and limits, without an owner edition and
  with no receiving evidence. A binding's limits are every limit its MOOSE
  module exports, read from that module. The content-identity binding names
  RFC 6920 over deterministic CBOR (RFC 8949), which is what the
  content-address owner computes.
- `declareProtocolProfile({ node, bindings })` returns
  `{ kind: "moose.protocol-profile.v1", node, supported, unqualified, id }`.
  A binding is exactly
  `{ responsibility, standard: { name, edition, reference }, owner: { package, edition }, profile, operations, limits, receiving: [{ evidence, claim }] }`.
  It is `supported` only with at least one evidence reference. A responsibility
  is declared once. Both lists are in the order of `PROTOCOL_RESPONSIBILITIES`,
  so the same bindings declare the same record in whatever order the host
  lists them. The owner edition and the evidence are what the host says they
  are; nothing is fetched or read from an installed package.
- `createMooseProtocolProfilePage({ match, profile })` returns one page for
  `createMooseSite({ pages })` that serves the declaration as canonical JSON
  under the host's ordinary public-read authority. `profile` must be exactly a
  record `declareProtocolProfile` gives. The route rule is the site's own
  native route projection.

A binding names one standard. A responsibility that composes several, as
federation does, cannot yet be declared whole; this edition lists no
federation, deltas or settlement binding.

## Staged plan

Stage 1 is this change. Later stages are listed with the owner whose change
they need; none is claimed here.

| Stage | Work | Needs |
| --- | --- | --- |
| 1 | The five modules above, with tests against the actual JSON, content-address and A2A owners. | Done in source. Installed-package and host receiving outstanding. |
| 2 | Per-intent outcomes in engine receipts, and the intent origin recorded in the `action-admission` Cell, so that a typed command can be an A2A Task and an admitted effect names its delegation. `worldActionEvent` then reads the wider Cell object. | `./engine` in MOOSE. |
| 2 | Speech and emote recorded as World occurrences, so that they have an identity an event can use. | `./engine` in MOOSE. |
| 2 | Readout deltas: which perception frames are eligible for addressed transfer, and the missing-base rule. | `json-engine` `./json-patch`; MOOSE supplies eligibility only. |
| 3 | The gateway's own statement, handle and outcome readers and its statement-member bounds as exports, replacing `gateway-reading`. | `./world-gateway` at its source in FeltOS. |
| 3 | A World, Area or Thing as a UCAN resource in place of an EVM account. | UCAN verifier. |
| 3 | An Agent Card admitter and verifier, and the HTTP and JSON-RPC face. | A2A engine and A2A server. |
| 3 | Join, Leave, Move, Arrive and Invite as publishable activities, and Group membership. | ActivityPub services. |
| 3 | The binding from a local actor handle to its ActivityPub Actor, account and keys. | FeltOS and the World library, recorded through `canonical-identity`. |
| 3 | Several standards under one declared responsibility. | `./protocol/node-profile` in MOOSE. |
| 4 | Settlement: a payment bound to one exact operation and never used as authority. | x402 section and the World library. |
| 4 | A signed two-Dimension exchange of one delegated operation with its Task, events and faces. | Two independently configured hosts (M-DIST-2). |

## Receiving

Source tests (`test/protocol-*.test.mjs`) run the modules against the actual
`json-engine`, `semiotic-content-address-system` and `a2a-engine` sources, and
against the actual `./world-gateway` over a doubled native port. The supplier
sources were read at these revisions, not installed from the registry:

| Supplier | Edition | Revision |
| --- | --- | --- |
| `json-engine` | 0.5.6-dev.0 | `d747b33e80451c2d8ae046c9d2a0ec1d9e370008` |
| `semiotic-content-address-system` | 0.1.9 | `ffecfdb3ad6c4a627dd8d980ac5a4c050003b281` |
| `a2a-engine` | 0.1.6-dev.0 | `1e87102d182884d1be42a0c2a5f43de57d1d8495` |
| `ucan-invocation-verification-service` (read, not run) | 0.1.5-dev.0 | `e7addeb76f71942c3a120addd1405c778e0776a7` |

The UCAN owner's verifier is doubled from its source contract; no real proof
chain is verified in MOOSE's tests. The `action-admission` and speech records
in the tests are literals shaped from `src/engine.mjs` and `src/world.mjs`; the
engine and SignCraft history are not executed. The earliest published
`json-engine` edition that exports `./form-cloudevent` was not established, so
MOOSE's existing `json-engine` range is unchanged and unconfirmed for it.

These tests establish the mappings and refusals. They do not establish an
installed package, a signed card served by a host, a UCAN verified by the
installed owner, an event delivered to a consumer, or exchange between two
nodes.

Observed in the suppliers and left with them: `json-engine` `formCloudEvent`
reads its optional request attributes through the prototype chain, and its
canonicalization measures a whole string before comparing it to a string
bound; `a2a-engine` `./json-wire` validates JSON recursively and exhausts the
stack at several thousand levels of nesting. MOOSE refuses an event with an
attribute it did not give and bounds what it hands either owner.
