import * as THREE from "three";
import {
  makeEllipsoidGeometry,
  makeFootprintGeometry,
  makeLoftGeometry,
  makeSweepGeometry,
  makeTubeAlongPath,
  sampleCatmullRom,
  type LoftStation,
  type Vec3,
} from "./avatar-geometry";
import type { AvatarMaterials } from "./avatar-materials";

function makeEllipticalStrip(
  path: Vec3[],
  radiusA: number[],
  radiusB: number[],
  samples: number,
  radial = 10,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(
    path.map((p) => new THREE.Vector3(...p)),
    false,
    "centripetal",
  );
  const pts = curve.getPoints(samples);
  const a = pts.map((_, i) => {
    const t = i / (pts.length - 1);
    const idx = t * (radiusA.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.min(radiusA.length - 1, lo + 1);
    return radiusA[lo] + (radiusA[hi] - radiusA[lo]) * (idx - lo);
  });
  const b = pts.map((_, i) => {
    const t = i / (pts.length - 1);
    const idx = t * (radiusB.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.min(radiusB.length - 1, lo + 1);
    return radiusB[lo] + (radiusB[hi] - radiusB[lo]) * (idx - lo);
  });
  return makeSweepGeometry(pts, a, b, {
    radialSegments: radial,
    initialAxis: new THREE.Vector3(1, 0, 0),
  });
}

export function buildShoe(materials: AvatarMaterials, side: number): THREE.Group {
  const shoe = new THREE.Group();
  shoe.name = side > 0 ? "rutex-shoe-left" : "rutex-shoe-right";

  // Thick layered sole: darker outsole + rounded white midsole.
  const outsole = new THREE.Mesh(
    makeFootprintGeometry(0.074, 0.19, 0.059, -0.18, -0.153, { bevel: 0.006, bottomScale: 0.93 }),
    materials.outsole,
  );
  shoe.add(outsole);
  const midsole = new THREE.Mesh(
    makeFootprintGeometry(0.07, 0.194, 0.06, -0.16, -0.122, { bevel: 0.012, topScale: 0.95 }),
    materials.sole,
  );
  shoe.add(midsole);

  // Continuous upper swept from heel to toe (elliptical rings in X/Y).
  const upperStations: Array<{ z: number; y: number; rx: number; ry: number }> = [
    { z: -0.074, y: -0.096, rx: 0.034, ry: 0.026 },
    { z: -0.06, y: -0.089, rx: 0.047, ry: 0.038 },
    { z: -0.038, y: -0.084, rx: 0.054, ry: 0.046 },
    { z: -0.012, y: -0.084, rx: 0.056, ry: 0.046 },
    { z: 0.018, y: -0.091, rx: 0.055, ry: 0.038 },
    { z: 0.054, y: -0.098, rx: 0.055, ry: 0.031 },
    { z: 0.094, y: -0.105, rx: 0.054, ry: 0.026 },
    { z: 0.132, y: -0.113, rx: 0.051, ry: 0.022 },
    { z: 0.164, y: -0.119, rx: 0.045, ry: 0.018 },
    { z: 0.188, y: -0.124, rx: 0.032, ry: 0.014 },
    { z: 0.201, y: -0.126, rx: 0.014, ry: 0.008 },
  ];
  const upperCurve = new THREE.CatmullRomCurve3(
    upperStations.map((p) => new THREE.Vector3(0, p.y, p.z)),
    false,
    "centripetal",
  );
  const upperPoints = upperCurve.getPoints(38);
  const radiusAt = (key: "rx" | "ry", t: number) => {
    const idx = t * (upperStations.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.min(upperStations.length - 1, lo + 1);
    return upperStations[lo][key] + (upperStations[hi][key] - upperStations[lo][key]) * (idx - lo);
  };
  const upper = new THREE.Mesh(
    makeSweepGeometry(
      upperPoints,
      upperPoints.map((_, i) => radiusAt("rx", i / (upperPoints.length - 1))),
      upperPoints.map((_, i) => radiusAt("ry", i / (upperPoints.length - 1))),
      { radialSegments: 22, initialAxis: new THREE.Vector3(1, 0, 0) },
    ),
    materials.shoeWhite,
  );
  shoe.add(upper);

  // High-top ankle shaft.
  const shaftStations: LoftStation[] = [
    { y: -0.105, rx: 0.046, rzFront: 0.055, rzBack: 0.05, zCenter: -0.016 },
    { y: -0.07, rx: 0.052, rzFront: 0.061, rzBack: 0.056, zCenter: -0.016 },
    { y: -0.025, rx: 0.054, rzFront: 0.062, rzBack: 0.057, zCenter: -0.014 },
    { y: 0.02, rx: 0.052, rzFront: 0.059, rzBack: 0.055, zCenter: -0.012 },
    { y: 0.052, rx: 0.049, rzFront: 0.055, rzBack: 0.052, zCenter: -0.011 },
  ];
  const shaft = new THREE.Mesh(
    makeLoftGeometry(shaftStations, { radialSegments: 30, ySegments: 18, capBottom: true, capTop: true }),
    materials.shoeWhite,
  );
  shoe.add(shaft);

  // Padded rolled collar at the top of the shaft.
  const collarStations: LoftStation[] = [
    { y: 0.036, rx: 0.053, rzFront: 0.061, rzBack: 0.057, zCenter: -0.011 },
    { y: 0.046, rx: 0.056, rzFront: 0.064, rzBack: 0.06, zCenter: -0.011 },
    { y: 0.058, rx: 0.054, rzFront: 0.061, rzBack: 0.057, zCenter: -0.011 },
    { y: 0.064, rx: 0.049, rzFront: 0.055, rzBack: 0.052, zCenter: -0.011 },
  ];
  const collar = new THREE.Mesh(
    makeLoftGeometry(collarStations, { radialSegments: 32, ySegments: 10, capBottom: false, capTop: false }),
    materials.shoeTongue,
  );
  shoe.add(collar);

  // Padded tongue climbing from the instep to above the collar.
  const tongueStations: LoftStation[] = [
    { y: -0.104, rx: 0.034, rzFront: 0.007, rzBack: 0.007, zCenter: 0.122 },
    { y: -0.082, rx: 0.04, rzFront: 0.01, rzBack: 0.009, zCenter: 0.108 },
    { y: -0.052, rx: 0.042, rzFront: 0.011, rzBack: 0.009, zCenter: 0.09 },
    { y: -0.02, rx: 0.04, rzFront: 0.012, rzBack: 0.01, zCenter: 0.071 },
    { y: 0.012, rx: 0.036, rzFront: 0.011, rzBack: 0.01, zCenter: 0.052 },
    { y: 0.042, rx: 0.031, rzFront: 0.009, rzBack: 0.009, zCenter: 0.036 },
    { y: 0.06, rx: 0.026, rzFront: 0.006, rzBack: 0.006, zCenter: 0.031 },
  ];
  const tongue = new THREE.Mesh(
    makeLoftGeometry(tongueStations, { radialSegments: 24, ySegments: 22, capBottom: true, capTop: true }),
    materials.shoeTongue,
  );
  shoe.add(tongue);

  const laceZ = (y: number) => 0.117 - (y + 0.09) * 0.47;

  // Eyestay strips flanking the tongue.
  for (const s of [-1, 1]) {
    const path: Vec3[] = [
      [s * 0.042, -0.096, 0.113],
      [s * 0.046, -0.055, 0.09],
      [s * 0.044, -0.012, 0.067],
      [s * 0.039, 0.03, 0.05],
      [s * 0.034, 0.055, 0.043],
    ];
    const strip = new THREE.Mesh(
      makeEllipticalStrip(path, [0.008, 0.011, 0.012, 0.011, 0.008], [0.005, 0.007, 0.007, 0.006, 0.005], 18, 10),
      materials.shoeWhite,
    );
    shoe.add(strip);
  }

  // Criss-cross laces and eyelets.
  const laceRows = 5;
  for (let row = 0; row < laceRows; row += 1) {
    const y0 = -0.078 + row * 0.024;
    const y1 = y0 + 0.01;
    for (const dir of [-1, 1]) {
      const startX = dir * -0.036;
      const endX = dir * 0.036;
      const z0 = laceZ(y0) + 0.012;
      const z1 = laceZ(y1) + 0.013;
      const midZ = (z0 + z1) * 0.5 + 0.012;
      const lace = new THREE.Mesh(
        makeTubeAlongPath(
          [
            [startX, y0, z0],
            [0, (y0 + y1) * 0.5, midZ],
            [endX, y1, z1],
          ],
          0.0033,
          8,
          6,
          new THREE.Vector3(0, 0, 1),
        ),
        materials.lace,
      );
      shoe.add(lace);
    }
    for (const s of [-1, 1]) {
      const eyelet = new THREE.Mesh(
        makeEllipsoidGeometry(0.0048, 0.0048, 0.0022, 12, 8),
        materials.metal,
      );
      eyelet.position.set(s * 0.037, y0, laceZ(y0) + 0.01);
      shoe.add(eyelet);
    }
  }

  // Toe-cap seam wrapping over the front of the upper.
  const toeSeamPath: Vec3[] = [
    [-0.05, -0.118, 0.128],
    [-0.044, -0.102, 0.14],
    [-0.025, -0.09, 0.148],
    [0, -0.086, 0.151],
    [0.025, -0.09, 0.148],
    [0.044, -0.102, 0.14],
    [0.05, -0.118, 0.128],
  ];
  shoe.add(new THREE.Mesh(makeTubeAlongPath(toeSeamPath, 0.0021, 26, 6, new THREE.Vector3(0, 0, 1)), materials.seam));
  for (const s of [-1, 1]) {
    const sideSeam: Vec3[] = [
      [s * 0.054, -0.112, -0.036],
      [s * 0.056, -0.111, 0.01],
      [s * 0.055, -0.111, 0.06],
      [s * 0.052, -0.114, 0.105],
      [s * 0.045, -0.12, 0.135],
    ];
    shoe.add(new THREE.Mesh(makeTubeAlongPath(sideSeam, 0.0018, 22, 6, new THREE.Vector3(1, 0, 0)), materials.seam));
  }
  // Heel stabiliser and rear pull tab.
  const heelPath: Vec3[] = [
    [-0.036, -0.127, -0.073],
    [-0.026, -0.093, -0.07],
    [0, -0.077, -0.068],
    [0.026, -0.093, -0.07],
    [0.036, -0.127, -0.073],
  ];
  shoe.add(new THREE.Mesh(makeTubeAlongPath(heelPath, 0.003, 16, 6, new THREE.Vector3(0, 0, 1)), materials.shoeTongue));
  const tabPath: Vec3[] = [
    [0, 0.012, -0.062],
    [0, 0.03, -0.057],
    [0, 0.035, -0.064],
  ];
  shoe.add(new THREE.Mesh(makeEllipticalStrip(tabPath, [0.012, 0.012, 0.009], [0.004, 0.004, 0.003], 10, 8), materials.shoeTongue));

  // Subtle sculpted collar stitch line.
  const stitchPoints: Vec3[] = [];
  for (let i = 0; i <= 20; i += 1) {
    const a = (i / 20) * Math.PI * 2;
    stitchPoints.push([Math.sin(a) * 0.052, -0.006, -0.013 + Math.cos(a) * 0.059]);
  }
  // Open arc only across the visible side/front of the shaft.
  const arc = sampleCatmullRom(stitchPoints.slice(2, 17), 26);
  const seam = makeSweepGeometry(
    arc,
    arc.map(() => 0.0016),
    arc.map(() => 0.0016),
    { radialSegments: 5 },
  );
  shoe.add(new THREE.Mesh(seam, materials.seam));

  return shoe;
}
