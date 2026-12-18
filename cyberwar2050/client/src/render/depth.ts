// Draw order. World objects sort by their base y (depth = y), so anything standing north of a
// building's base is drawn behind its roof/facade. Flat layers sit far below, overlays far above.
export const DEPTH = {
  ground: -1_000_000,
  decal: -900_000,
  groundLight: -800_000,
  shadow: -700_000, // entity shadows (always on the ground, below everything standing)
  overlay: 1_000_000, // name tags, bars, beams
  atmosphere: 2_000_000, // rain, vignette, scanlines (screen space)
} as const;

/** Flying things (drones, airborne grenades) sort a little south of their ground position. */
export const AIR_BIAS = 24;
