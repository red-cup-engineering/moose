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
`@red-cup-engineering/semiotic-content-address-system` `semanticId`, and
canonical JSON is `@red-cup-engineering/json-engine`.

The composition layer is `src/protocol/`. Every module in it is a projection or
an admission: it performs no IO, reads no clock it was not handed, stores
nothing, and verifies no foreign cryptography. MOOSE gains no Task table, event
log, UCAN parser, CloudEvents codec, Agent Card verifier or delivery queue.

### Laws

| ID | Law | Decisive receiving condition |
| --- | --- | --- |
| M-ACT-1 | An act keeps its native identity. A face records one lane's own identifier and state word and is never rewritten into another lane's. | Joining two cross-references of the same act in either order, or twice, gives the same record. Two different states for one identifier are both kept. A lane with no face reads as empty, whatever the other lanes hold. |
| M-AGENT-1 | A World's Agent Card lists exactly the installed operation catalogue of its gateway binding, by operation address. | A catalogue that differs from the binding refuses. An operation without a description refuses. The card names the one ActivityPub Actor and claims neither streaming nor push notifications. |
| M-AGENT-2 | An A2A Task for a World operation is a reading of the gateway's own observation. It has the statement's identity, is never resent, and is final only when the World's own interpreter says so. | `not-submitted` yields no Task. `pending` and `indeterminate` yield non-final states. A terminal result without an interpreter refuses. No part of the Task carries the session, the hand or the bearer. |
| M-DELEG-1 | Delegated authority is one premise at the effect boundary. The UCAN owner verifies the proof for the exact capability MOOSE names, at admission time and against current revocation, and local standing is still required. | A receipt for another audience, capability, world, operation or call refuses. An expired window or an expired statement refuses. Nothing in the result says the act is allowed. |
| M-EVENT-1 | An event is formed from an act the World already holds, through the CloudEvents owner. Its identity comes from the act, and it carries a time only when the act has one. | Forming the same act twice gives equal bytes. Two acts with equal content give different event identities. No event carries arrival time, a bearer, a session or undisclosed content. |
| M-PROFILE-1 | A node declares a protocol binding as supported only with its exact standard edition, owner edition, limits and receiving evidence. | A binding without receiving evidence appears as unqualified, never as supported. A duplicate or unknown responsibility refuses. |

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
thrown `TypeError` (shape, identity or authority) or `RangeError` (size).

### `./protocol/world-act`

- `WORLD_ACT_KINDS`: `engine-admission`, `gateway-call`, `world-speech`.
- `WORLD_ACT_LANES`: `federation`, `agent-work`, `delegation`, `events`,
  `deltas`, `settlement`.
- `worldAct({ world, dimension, native: { kind, id } })` returns
  `{ kind: "moose.world-act.v1", world, dimension?, native, id }`. `world` and
  `dimension` are bounded nonempty text, as the gateway binding already treats
  a logical World. `id` is `semanticId` of the rest.
- `worldActFace({ lane, owner, identity, state, receipt })` returns one face.
  `owner` is the package that issued the identifier, `identity` is that owner's
  original identifier, `state` is that owner's own state word, and the optional
  `receipt` is an `ni:` name or HTTPS IRI of the owner's receipt.
- `worldActFaces(act, faces)` returns
  `{ kind: "moose.world-act-faces.v1", act, faces, id }` with faces in one
  canonical order and exact duplicates removed.
- `joinWorldActFaces(left, right)` requires the same act and returns the union.
  It is commutative, associative and idempotent.
- `readWorldActLane(record, lane)` returns
  `{ lane, identities: [{ identity, owner, states: [{ state, receipt? }] }] }`.
  MOOSE does not order an owner's states; that owner's reader decides which is
  current.

### `./protocol/operation-agent`

Imports the A2A vocabulary from `@red-cup-engineering/a2a-engine/v1-core`.

- `worldAgentCard({ actor, name, description, version, interface, binding, operations })`
  returns an unsigned Agent Card. `binding` is a `worldGatewayBinding` and
  `operations` is the installed owner catalogue; `worldGatewayCatalogue(operations)`
  must equal `binding.catalogue`. Each skill has the operation address as its
  `id`, the verb as its `name`, the operation's description, and JSON input and
  output modes. `capabilities` states `streaming: false` and
  `pushNotifications: false`, and carries one extension whose `params` name
  the profile `moose.world-agent.v1`, the ActivityPub Actor, the logical World,
  its state authority, the binding and the catalogue. The host signs the card
  with the A2A owner's `signAgentCard`.
- `selectWorldOperation(message, { operations })` reads one A2A Message already
  admitted by the A2A owner. The role must be `ROLE_USER` and the Message must
  hold exactly one data Part whose value is exactly `{ operation, verb, input }`
  for an installed operation. It returns
  `{ call: { verb, operation, input }, messageId, contextId? }`. Any other
  Part, a second Part, or an unknown operation refuses; nothing is dropped.
- `worldAgentTask(outcome, { interpret, contextId })` reads one outcome of the
  gateway's `invoke` or `observe`:

  | Gateway outcome | A2A reading |
  | --- | --- |
  | `not-submitted` | `null`. No Task exists for work that was never submitted. |
  | `pending` | `TASK_STATE_SUBMITTED` |
  | `indeterminate`, native result `executing` | `TASK_STATE_WORKING` |
  | `indeterminate`, otherwise | `TASK_STATE_UNSPECIFIED` |
  | `terminal` | `interpret(result)` returns `{ state, output? }` with state `completed`, `failed` or `rejected` |

  The Task `id` is the statement `id`. Its metadata holds the `gateway-call`
  act and the original request and reply names. A terminal output becomes one
  Artifact named by the reply address, bounded by the gateway's result limit.
  Parts are in A2A wire form. The native result is never copied: it holds the
  session and bearer.

The gateway has no cancellation. A host answers `CancelTask` as not cancelable.
A repeated Message is resolved by the host to the original handle through the
A2A owner's `claim`; MOOSE supplies no retry.

### `./protocol/delegated-admission`

- `WORLD_OPERATION_ABILITY` is `world/invoke`.
- `worldOperationCapability({ account, statement, call, exact })` returns the
  exact `{ with, can, nb }` to hand the UCAN owner. `account` is the
  `did:pkh:eip155` resource of the account that owns the World, supplied by the
  World library. `nb` is `{ world, state, operation, verb }` from the admitted
  statement and call, plus `call` (the statement's call identity) when `exact`
  is true. The statement's own content address and its binding of this call
  are checked first.
- `admitDelegatedWorldCall({ verify, invocation, authority, isRevoked, controller, actor, account, statement, call, exact, now })`
  calls `verify`, the owner's `verifyUcanInvocation`, with that capability, and
  then checks that the returned receipt is the owner's authorized, active
  receipt for this authority, controller, actor and capability, that `now` lies
  inside both the receipt's time bounds and the statement's admission window.
  It returns
  `{ kind: "moose.delegated-world-call.v1", statement, call, subject, controller, actor, audience, capability, receipt }`
  where `receipt` keeps the owner's receipt, delegation, invocation and proof
  identities and time bounds.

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
- `worldSpeechEvent({ source, speech, room, content })` reads the admitted
  speech record. `worldActionEvent({ source, world, dimension, tick, admission })`
  reads one `action-admission` Cell object.
  `worldCallEvent({ source, outcome })` reads one gateway outcome that has a
  handle.

| Attribute | Value |
| --- | --- |
| `id` | `semanticId({ kind: "moose.world-event.v1", act, type, state? })`, where `act` is the World act `id` |
| `source` | The absolute URI the host gives for the World where it happened |
| `type` | One of `WORLD_EVENT_TYPES` |
| `subject` | The room, the acting Thing, or the operation address |
| `time` | The statement's admission instant for a call. Absent otherwise: a World tick is not a civil instant and arrival time is never used |
| `mooseact` | The World act `id` |
| `mooseworld`, `moosedimension` | The logical World and Dimension |
| `correlationid` | The original activity IRI, proposal `id` or statement `id` |
| `causationid` | The one direct causal predecessor, when there is exactly one |
| `data` | The smallest record the type needs. Utterance content appears only when `content` is true. A call event carries its state, operation and verb and never the result, subject, session or bearer |

MOOSE delivers nothing. A host selects a channel and states that channel's
delivery properties.

### `./protocol/node-profile`

- `PROTOCOL_RESPONSIBILITIES`: the lanes above and `content-identity`.
- `MOOSE_PROTOCOL_BINDINGS`: the bindings this edition implements, each with
  its standard, edition, reference, profile name, operations and limits, and
  with no receiving evidence.
- `declareProtocolProfile({ node, bindings })` returns
  `{ kind: "moose.protocol-profile.v1", node, supported, unqualified, id }`.
  A binding names its responsibility, standard, owner package and edition,
  profile, operations, limits and receiving evidence. It is `supported` only
  with at least one evidence reference.
- `createMooseProtocolProfilePage({ match, profile })` returns one page for
  `createMooseSite({ pages })` that serves the declaration as JSON under the
  host's ordinary public-read authority.

## Staged plan

Stage 1 is this change. Later stages are listed with the owner whose change
they need; none is claimed here.

| Stage | Work | Needs |
| --- | --- | --- |
| 1 | The five modules above, with tests against the actual JSON, content-address and A2A owners. | Done in source. Installed-package and host receiving outstanding. |
| 2 | Per-intent outcomes in engine receipts, and the intent origin recorded in the `action-admission` Cell, so that a typed command can be an A2A Task and an admitted effect names its delegation. | `./engine` in MOOSE. |
| 2 | Speech and emote recorded as World occurrences, so that they have an identity an event can use. | `./engine` in MOOSE. |
| 2 | Readout deltas: which perception frames are eligible for addressed transfer, and the missing-base rule. | `json-engine` `./json-patch`; MOOSE supplies eligibility only. |
| 3 | A World, Area or Thing as a UCAN resource in place of an EVM account. | UCAN verifier. |
| 3 | An Agent Card admitter and verifier, and the HTTP and JSON-RPC face. | A2A engine and A2A server. |
| 3 | Join, Leave, Move, Arrive and Invite as publishable activities, and Group membership. | ActivityPub services. |
| 3 | The binding from a local actor handle to its ActivityPub Actor, account and keys. | FeltOS and the World library, recorded through `canonical-identity`. |
| 4 | Settlement: a payment bound to one exact operation and never used as authority. | x402 section and the World library. |
| 4 | A signed two-Dimension exchange of one delegated operation with its Task, events and faces. | Two independently configured hosts (M-DIST-2). |

## Receiving

Source tests run the modules against the actual `json-engine`,
`semiotic-content-address-system` and `a2a-engine` sources, and against the
actual `./world-gateway` over a doubled native port. The UCAN owner's verifier
is doubled from its source contract; no real proof chain is verified in MOOSE's
tests. The `action-admission` and speech records in the tests are literals
shaped from `src/engine.mjs` and `src/world.mjs`; the engine and SignCraft
history are not executed.

These tests establish the mappings and refusals. They do not establish an
installed package, a signed card served by a host, a UCAN verified by the
installed owner, an event delivered to a consumer, or exchange between two
nodes.
