// On-foot character movement. Pure and deterministic: the server runs it for authority and the
// client runs the very same code to predict the local player. Owner: agent "engine-net".
import type { CityCollider } from './physics.ts';
import type { InputFrame } from './types.ts';

export interface CharacterMotion {
  x: number;
  y: number;
  vx: number;
  vy: number;
  stamina: number;
  sprinting: boolean;
  dodgeT: number;
  dodgeCd: number;
  dodgeDx: number;
  dodgeDy: number;
}

/** Advance one tick. `downed` = crawling (DOWNED_SPEED, no sprint/dodge). Mutates m. */
export function stepCharacter(m: CharacterMotion, input: InputFrame, dt: number, collider: CityCollider, downed: boolean): void {
  // TODO(engine-net): implement (walk/sprint/stamina/dodge with acceleration for a snappy feel)
  void m; void input; void dt; void collider; void downed;
}
