import * as THREE from "three";
import {
  makeEllipsoidGeometry,
  makeFootprintGeometry,
  makeLoftGeometry,
  makeParametricGeometry,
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

  // Sleek layered sole: slim grey outsole tucked under a rounded white midsole.
  const outsole = new THREE.Mesh(
    makeFootprintGeometry(0.098, 0.176, 0.059, -0.18, -0.165, {
      segments: 48,
      bevel: 0.0035,
      bottomScale: 0.965,
      topScale: 0.995,
    }),
    materials.outsole,
  );
  shoe.add(outsole);
  const midsole = new THREE.Mesh(
    makeFootprintGeometry(0.096, 0.178, 0.062, -0.169, -0.135, {
      segments: 48,
      bevel: 0.012,
      bottomScale: 0.97,
      topScale: 0.95,
    }),
    materials.sole,
  );
  shoe.add(midsole);
  // Thin textured foxing line where the upper meets the midsole.
  const weltPath: Vec3[] = [];
  for (let i = 0; i <= 36; i += 1) {
    const a = (i / 36) * Math.PI * 2;
    const zRaw = 0.04 + Math.cos(a) * 0.136;
    const tZ = (zRaw - (0.04 - 0.136)) / 0.272;
    const halfW = 0.061 * (1.05 - 0.18 * tZ + 0.09 * Math.sin(tZ * Math.PI));
    weltPath.push([Math.sin(a) * halfW, -0.136, zRaw]);
  }
  shoe.add(new THREE.Mesh(makeTubeAlongPath(weltPath, 0.0015, 72, 6, new THREE.Vector3(0, 1, 0)), materials.seam));

  // Continuous upper swept from heel to toe (elliptical rings in X/Y).
  const upperStations: Array<{ z: number; y: number; rx: number; ry: number }> = [
    { z: -0.082, y: -0.106, rx: 0.031, ry: 0.029 },
    { z: -0.07, y: -0.1, rx: 0.042, ry: 0.035 },
    { z: -0.05, y: -0.096, rx: 0.048, ry: 0.039 },
    { z: -0.022, y: -0.096, rx: 0.05, ry: 0.039 },
    { z: 0.01, y: -0.101, rx: 0.049, ry: 0.034 },
    { z: 0.044, y: -0.108, rx: 0.049, ry: 0.028 },
    { z: 0.076, y: -0.114, rx: 0.048, ry: 0.023 },
    { z: 0.108, y: -0.119, rx: 0.046, ry: 0.019 },
    { z: 0.136, y: -0.123, rx: 0.041, ry: 0.015 },
    { z: 0.156, y: -0.126, rx: 0.032, ry: 0.011 },
    { z: 0.17, y: -0.128, rx: 0.015, ry: 0.007 },
  ];
  const upperCurve = new THREE.CatmullRomCurve3(
    upperStations.map((p) => new THREE.Vector3(0, p.y, p.z)),
    false,
    "centripetal",
  );
  const upperSamples = 42;
  const upperPoints = upperCurve.getPoints(upperSamples);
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
      { radialSegments: 28, initialAxis: new THREE.Vector3(1, 0, 0) },
    ),
    materials.shoeWhite,
  );
  shoe.add(upper);

  // Evaluate a point on the upper shell for fitted overlay panels.
  const onUpper = (t: number, theta: number, offset: number): Vec3 => {
    const p = upperCurve.getPointAt(THREE.MathUtils.clamp(t, 0, 1));
    const rx = radiusAt("rx", t) + offset;
    const ry = radiusAt("ry", t) + offset;
    return [Math.cos(theta) * rx, p.y + Math.sin(theta) * ry, p.z];
  };
  const tOfZ = (z: number) => {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i <= 60; i += 1) {
      const tt = i / 60;
      const p = upperCurve.getPointAt(tt);
      const d = Math.abs(p.z - z);
      if (d < bestD) {
        bestD = d;
        best = tt;
      }
    }
    return best;
  };

  // Toe cap overlay wrapping over the front of the upper.
  const toeStart = tOfZ(0.1);
  const toeCap = new THREE.Mesh(
    makeParametricGeometry(26, 16, (u, v) => {
      const theta = Math.PI * (0.08 + 0.84 * u);
      const tt = toeStart + (0.985 - toeStart) * v;
      return onUpper(tt, theta, 0.0017);
    }),
    materials.shoeTongue,
  );
  shoe.add(toeCap);
  const toeEdge: Vec3[] = [];
  for (let i = 0; i <= 24; i += 1) {
    toeEdge.push(onUpper(toeStart, Math.PI * (0.08 + 0.84 * (i / 24)), 0.0024));
  }
  shoe.add(
    new THREE.Mesh(
      makeTubeAlongPath(toeEdge, 0.0014, 34, 6, new THREE.Vector3(0, 1, 0)),
      materials.seam,
    ),
  );

  // High-top ankle shaft, slimmer than a boot and tucked under the pants cuff.
  const shaftStations: LoftStation[] = [
    { y: -0.105, rx: 0.043, rzFront: 0.05, rzBack: 0.043, zCenter: -0.018 },
    { y: -0.07, rx: 0.046, rzFront: 0.052, rzBack: 0.045, zCenter: -0.018 },
    { y: -0.025, rx: 0.047, rzFront: 0.052, rzBack: 0.045, zCenter: -0.017 },
    { y: 0.018, rx: 0.046, rzFront: 0.05, rzBack: 0.044, zCenter: -0.016 },
    { y: 0.05, rx: 0.044, rzFront: 0.048, rzBack: 0.042, zCenter: -0.015 },
    { y: 0.062, rx: 0.041, rzFront: 0.045, rzBack: 0.04, zCenter: -0.015 },
  ];
  const shaft = new THREE.Mesh(
    makeLoftGeometry(shaftStations, { radialSegments: 32, ySegments: 20, capBottom: true, capTop: true }),
    materials.shoeWhite,
  );
  shoe.add(shaft);

  // Soft padded collar lip hugging the top of the shaft.
  const collarStations: LoftStation[] = [
    { y: 0.026, rx: 0.047, rzFront: 0.051, rzBack: 0.045, zCenter: -0.016 },
    { y: 0.038, rx: 0.049, rzFront: 0.053, rzBack: 0.047, zCenter: -0.015 },
    { y: 0.051, rx: 0.047, rzFront: 0.051, rzBack: 0.045, zCenter: -0.015 },
    { y: 0.06, rx: 0.042, rzFront: 0.046, rzBack: 0.041, zCenter: -0.015 },
  ];
  const collar = new THREE.Mesh(
    makeLoftGeometry(collarStations, { radialSegments: 34, ySegments: 10, capBottom: false, capTop: false }),
    materials.shoeTongue,
  );
  shoe.add(collar);

  // Padded tongue climbing from the instep up under the collar.
  const tongueStations: LoftStation[] = [
    { y: -0.113, rx: 0.028, rzFront: 0.006, rzBack: 0.006, zCenter: 0.128 },
    { y: -0.09, rx: 0.033, rzFront: 0.008, rzBack: 0.007, zCenter: 0.114 },
    { y: -0.06, rx: 0.035, rzFront: 0.009, rzBack: 0.008, zCenter: 0.094 },
    { y: -0.025, rx: 0.034, rzFront: 0.01, rzBack: 0.008, zCenter: 0.07 },
    { y: 0.01, rx: 0.031, rzFront: 0.009, rzBack: 0.008, zCenter: 0.049 },
    { y: 0.04, rx: 0.027, rzFront: 0.008, rzBack: 0.007, zCenter: 0.036 },
    { y: 0.058, rx: 0.023, rzFront: 0.005, rzBack: 0.005, zCenter: 0.033 },
  ];
  const tongue = new THREE.Mesh(
    makeLoftGeometry(tongueStations, { radialSegments: 26, ySegments: 24, capBottom: true, capTop: true }),
    materials.shoeTongue,
  );
  shoe.add(tongue);

  const tongueZ = (y: number) => 0.122 - 0.6 * (y + 0.09);
  // Small dark leaping-figure badge on the tongue.
  const badge = new THREE.Mesh(
    makeParametricGeometry(2, 2, (u, v) => [(u - 0.5) * 0.025, (v - 0.5) * 0.027, 0]),
    materials.tongueMark,
  );
  badge.position.set(0, 0.024, tongueZ(0.024) + 0.0072);
  badge.rotation.x = -0.44;
  shoe.add(badge);

  // Flat eyestay overlays flanking the tongue.
  for (const s of [-1, 1]) {
    const stripPath: Vec3[] = [];
    for (let i = 0; i <= 6; i += 1) {
      const u = i / 6;
      const y = -0.108 + u * 0.152;
      stripPath.push([
        s * (0.039 - 0.012 * u),
        y,
        tongueZ(y) - 0.008 + 0.0015 * u,
      ]);
    }
    const strip = new THREE.Mesh(
      makeEllipticalStrip(
        stripPath,
        [0.0065, 0.008, 0.0085, 0.008, 0.007, 0.006, 0.005],
        [0.0038, 0.005, 0.0052, 0.0048, 0.0042, 0.0038, 0.0032],
        22,
        10,
      ),
      materials.shoeTongue,
    );
    shoe.add(strip);
    const edge = stripPath.map(([x, y, z]) => [x + s * 0.006, y, z + 0.0012] as Vec3);
    shoe.add(
      new THREE.Mesh(
        makeTubeAlongPath(edge, 0.0011, 24, 6, new THREE.Vector3(0, 1, 0)),
        materials.seam,
      ),
    );
  }

  // Flat criss-cross laces running over the tongue, with subtle eyelets.
  const laceRows = 5;
  for (let row = 0; row < laceRows; row += 1) {
    const y0 = -0.088 + row * 0.021;
    const y1 = y0 + 0.011;
    const z0 = tongueZ(y0);
    const z1 = tongueZ(y1);
    for (const dir of [-1, 1]) {
      const x0 = dir * 0.036;
      const x1 = -dir * 0.036;
      const arch = (t: number) => 0.0068 * Math.sin(t * Math.PI);
      const raw: Vec3[] = [
        [x0, y0, z0 + 0.0015],
        [x0 * 0.45, y0 + (y1 - y0) * 0.3, z0 + (z1 - z0) * 0.3 + 0.006],
        [x1 * 0.45, y0 + (y1 - y0) * 0.7, z0 + (z1 - z0) * 0.7 + 0.006],
        [x1, y1, z1 + 0.0015],
      ];
      const pts = sampleCatmullRom(raw, 12);
      const widths = pts.map((_, i) => {
        const t = i / (pts.length - 1);
        return 0.0062 + 0.0011 * Math.sin(t * Math.PI) + arch(0) * 0;
      });
      const thick = pts.map((_, i) => {
        const t = i / (pts.length - 1);
        return 0.0018 + 0.0004 * Math.sin(t * Math.PI);
      });
      const lace = new THREE.Mesh(
        makeSweepGeometry(pts, widths, thick, {
          radialSegments: 8,
          initialAxis: new THREE.Vector3(0, 0.86, -0.5),
        }),
        materials.lace,
      );
      shoe.add(lace);
    }
    for (const s of [-1, 1]) {
      const yE = y0;
      const xE = s * 0.036;
      const zE = tongueZ(yE) + 0.002;
      const eyelet = new THREE.Mesh(
        makeEllipsoidGeometry(0.0043, 0.0043, 0.0013, 14, 8),
        materials.eyelet,
      );
      eyelet.position.set(xE, yE, zE);
      eyelet.rotation.x = -0.52;
      shoe.add(eyelet);
      const hole = new THREE.Mesh(
        makeEllipsoidGeometry(0.0019, 0.0019, 0.0007, 10, 6),
        materials.mouthDark,
      );
      hole.position.set(xE, yE, zE + 0.0009);
      hole.rotation.x = -0.52;
      shoe.add(hole);
    }
  }

  // Side quarter and heel panel seams traced along the shaft surface itself
  // (ellipse angle `phi` measured from the side apex, negative toward heel)
  // so the piping hugs the high-top instead of floating off it when the foot
  // tilts.
  const shaftAt = (y: number) => {
    const keys = shaftStations;
    if (y <= keys[0].y) return keys[0];
    const last = keys[keys.length - 1];
    if (y >= last.y) return last;
    for (let i = 0; i < keys.length - 1; i += 1) {
      const a = keys[i];
      const b = keys[i + 1];
      if (y >= a.y && y <= b.y) {
        const t = (y - a.y) / (b.y - a.y);
        return {
          y,
          rx: a.rx + (b.rx - a.rx) * t,
          rzFront: a.rzFront + (b.rzFront - a.rzFront) * t,
          rzBack: a.rzBack + (b.rzBack - a.rzBack) * t,
          zCenter: (a.zCenter ?? 0) + ((b.zCenter ?? 0) - (a.zCenter ?? 0)) * t,
        };
      }
    }
    return last;
  };
  const onShaft = (s: number, y: number, phiDeg: number, offset = 0.0012): Vec3 => {
    const st = shaftAt(y);
    const phi = (phiDeg * Math.PI) / 180;
    const rz = Math.sin(phi) >= 0 ? st.rzFront : st.rzBack;
    return [
      s * Math.cos(phi) * (st.rx + offset),
      y,
      (st.zCenter ?? 0) + Math.sin(phi) * (rz + offset),
    ];
  };
  for (const s of [-1, 1]) {
    const quarterPath: Vec3[] = [
      [0.036, 10],
      [0.014, 8],
      [-0.016, 6],
      [-0.05, 8],
      [-0.08, 14],
      [-0.1, 20],
    ].map(([y, phi]) => onShaft(s, y, phi));
    shoe.add(
      new THREE.Mesh(
        makeTubeAlongPath(quarterPath, 0.0013, 30, 6, new THREE.Vector3(0, 0, 1)),
        materials.seam,
      ),
    );
    const heelSeam: Vec3[] = [
      [-0.1, -74],
      [-0.062, -64],
      [-0.02, -56],
      [0.016, -50],
      [0.034, -46],
    ].map(([y, phi]) => onShaft(s, y, phi));
    shoe.add(
      new THREE.Mesh(
        makeTubeAlongPath(heelSeam, 0.0013, 22, 6, new THREE.Vector3(0, 0, 1)),
        materials.seam,
      ),
    );
  }

  // Heel tab and subtle heel overlay seam.
  const tabPath: Vec3[] = [
    [0, 0.024, -0.059],
    [0, 0.043, -0.058],
    [0, 0.052, -0.061],
  ];
  shoe.add(
    new THREE.Mesh(
      makeEllipticalStrip(tabPath, [0.01, 0.01, 0.008], [0.003, 0.003, 0.0025], 10, 8),
      materials.shoeTongue,
    ),
  );

  // Toe box subtle center crease stitch on the toe cap.
  const capStitch: Vec3[] = [];
  for (let i = 0; i <= 12; i += 1) {
    const u = 0.16 + (i / 12) * 0.68;
    capStitch.push(onUpper(toeStart + 0.004, Math.PI * (0.2 + u * 0.6), 0.0026));
  }
  shoe.add(
    new THREE.Mesh(
      makeTubeAlongPath(capStitch, 0.0008, 22, 5, new THREE.Vector3(0, 1, 0)),
      materials.seam,
    ),
  );

  return shoe;
}
