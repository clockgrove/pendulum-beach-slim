// Position (metres), orientation (radians), focal length in frame heights,
// direction to the sun, diffuse daylight fraction and exposure.
export const views = {
  ripples: { x: 5.93, y: .74, z: 1, pitch: -.42, focal: 1.03, sun: [-.95, .21, .22] },
  rocks: { x: .84, y: 2.77, z: 1.65, yaw: -.238, pitch: -.217, exposure: .8, sun: [-.10,.072,.99] },
  intertidal: { x: .28, y: .307, z: 6.6, yaw: -Math.PI/2, pitch: -.08,
    focal: 1.86, sun: [.7,.68,.23], daylight: .65 },
  pebbles: { x: 4.44, y: .65, z: -1.92, pitch: -.54, daylight: 1, sun: [-.45,.83,.32] },
  strand: { x: 3, y: .285, z: -7, pitch: -Math.PI/2, daylight: .6, sun: [.55,.71,.38] },
};
