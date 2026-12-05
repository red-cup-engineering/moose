import { semanticId } from "@red-cup-engineering/semiotic-content-address-system";
import { WORLD_GATEWAY_LIMITS } from "../world-gateway.mjs";

/**
 * The names and bounds of the world agent profile, apart from the readings
 * of ./operation-agent, so that ./node-profile can declare them on a node
 * that has not installed the A2A owner. It is not a package entry:
 * ./operation-agent exports all three.
 */
export const WORLD_AGENT_PROFILE = "moose.world-agent.v1";

/** The Agent Card extension: the ni name of the record `{ profile }`. */
export const WORLD_AGENT_EXTENSION = semanticId({ profile: WORLD_AGENT_PROFILE });

/**
 * Every reading is bounded. These are the bounds of ./operation-agent, in
 * UTF-8 bytes, with `operations` counting the installed catalogue.
 * `messageBytes` bounds one Message as canonical JSON, before the A2A owner
 * reads it: the gateway's input bound twice, for one call input and the
 * Message's own members. A call input, an observation handle and a Task output
 * are bounded by the gateway's own `WORLD_GATEWAY_LIMITS` (`inputBytes`,
 * `inputBytes` and `resultBytes`).
 */
export const WORLD_AGENT_LIMITS = Object.freeze({
  operations: 256,
  textBytes: 2048,
  descriptionBytes: 4096,
  verbBytes: 128,
  messageBytes: 2 * WORLD_GATEWAY_LIMITS.inputBytes,
});
