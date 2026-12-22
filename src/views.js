import { bedHeight } from "./terrain.js";

// Position (metres), orientation (radians), focal length in frame heights,
// direction to the sun, diffuse daylight fraction and exposure.
export const views = {
  dusk: {
    x: -92, y: 2.2, z: 0, yaw: -Math.PI / 2, pitch: .032, focal: 1.12,
    sun: [-1, .072, 0], heightFraction: .14, wind: 4,
  },
  clouds: {
    x: -2980, y: 272, z: -2384, yaw: -Math.PI / 2, pitch: -.43, focal: 1.19,
    sun: [-.46, .89, -.3], clouds: "scattered",
  },
  overcast: {
    x: -5, y: .48, z: -7.31, yaw: -Math.PI / 2, pitch: .034, focal: 1.55,
    sun: [-1, .21, .2], clouds: "overcast", wind: 9,
  },
  wind: {
    x: .38, y: 2.3, z: 20.2, yaw: Math.PI + .136, pitch: -.31, focal: 1.37,
    sun: [-.94, .32, -.16], clouds: "scattered", wind: 18,
  },
  foam: {
    x: 1.931, y: .86, z: -.4, yaw: -1.23, pitch: -.84, focal: 1.48, followGround: true,
    sun: [-.45, .83, .32], daylight: 1,
  },
  breaker: { x: .34, crouch: true, z: 2.26, yaw: -1.2, pitch: -.16, focal: 1.12, followGround: true },
  lace: { x: 2.72, crouch: true, z: -.42, yaw: -1.06, pitch: -.32, focal: .84, followGround: true },
  swash: { x: 2.51, crouch: true, z: -2, yaw: -.45, pitch: -.19, followGround: true },
  caustics: {
    x: -.96, y: .22, z: .626, yaw: -.92245, pitch: -1.3755, focal: .51,
    sun: [-.2, .87, .56], daylight: .55,
  },
  inland: { x: .38, y: 1.65, z: 10.2, yaw: 1.45, pitch: -.45 },
  ripples: {
    x: 5.932, y: .783, z: 3.009, yaw: .021, pitch: -.568, focal: 1.08,
    sun: [-.95, .21, .22],
  },
  rocks: {
    x: .84, y: 2.89, z: 1.65, yaw: -.251, pitch: -.222,
    exposure: .74, sun: [-.10, .072, .99],
  },
  intertidal: {
    x: .28, y: .307, z: 6.53, yaw: -Math.PI / 2, pitch: -.08, focal: 2.02,
    sun: [.7, .68, .23], daylight: .65,
  },
  pebbles: {
    x: 4.44, y: .65, z: -1.92, pitch: -.54, daylight: 1, sun: [-.45, .83, .32],
  },
  strand: {
    x: 2.989, y: .37, z: -7.046, pitch: -Math.PI / 2, focal: .83,
    exposure: 1.235, daylight: .6, sun: [.55, .71, .38],
  },
};

export function eyeHeight(preset, height, along, rocks) {
  const eye = (preset.y ?? 1.65) * height / 1.65;
  if (!preset.followGround) return eye;

  const bed = bedHeight(preset.x, along);
  let ground = bed;
  for (const rock of rocks) {
    const r2 = ((preset.x - rock.x) / rock.rx) ** 2 + ((along - rock.z) / rock.rz) ** 2;
    // The tangent 1 - r²/2 bounds sqrt(1 - r²) from above. Extend it
    // past the rim for a continuous climb. The vertical radius is .64 of the height.
    ground = Math.max(ground, rock.top - .32 * rock.height * r2);
  }
  return ground + (preset.crouch ? height : Math.max(.22, eye - bed));
}
