# RUTEX GLB refinement pipeline

Offline tooling that turns the original Meshy RUTEX character GLB
(`rutex_character_complete.glb`, *"RUTEX in a Neon City Streetscape"*, task
`01a2cc23-236c-71d9-bd20-60c2c3074855`) into the healed asset shipped by the app:
`public/rutex_character_refined.glb`.

The source GLB is not committed (19 MB of raw Meshy output). The refined GLB is
committed and is what `/rutex_character_refined.glb` serves; the app layers the
material overrides from `src/components/whiteboard/rutex-glb-materials.ts` on top at load time.

## Usage

Requires Python 3 and `numpy` only.

```bash
# default: reads public/rutex_character_complete.glb, writes public/rutex_character_refined.glb
python tools/rutex-refine/build_refined.py --src path/to/rutex_character_complete.glb

# optional: dump the fitted guide curves (curves.npz) next to the working dir
python tools/rutex-refine/build_refined.py --src ... --curves
```

The build is deterministic: the same source produces a byte-identical GLB.

## Why the source needs healing

The Meshy mesh is built from interlocking *cut shells*: each material (skin,
hoodie, curls, pants, shoes, …) is a separate triangle patch with open boundary
loops that share jagged cut lines. There are no textures, skins or animations.
Viewed with the original flat materials the seams show as ragged color teeth,
stray islands and see-through slits at the neck.

## What `build_refined.py` adds

The original parts are kept (with one stray 139-vertex skin island removed from
the back-left shoulder) and new trim geometry is appended as separate parts. The
names are the keys used by `rutex-glb-materials.ts`:

| Part | Purpose |
| --- | --- |
| `Hoodie_Patch` | Hoodie-colored copy of the removed shoulder island, scaled 1.42× and lifted 5 mm, covering the hole in the hoodie shell. |
| `Hoodie_Collar` | Rolled rim tube fitted in neck-cylindrical coordinates around the hoodie neckline. |
| `Hoodie_Cuff` | Rolled rim tube around the right sleeve opening (hull of the wrist boundary). |
| `Cloth_Fade` | Vertex-colored alpha ribbon straddling the hoodie cut boundary (collar, left-hand patch, right wrist) to soften seam teeth onto skin. |
| `Neck_Wall` | Opaque skin-colored inner wall rising from the low far-side arc of the neck cut to block the view through the collar gap under the jaw. |
| `Hair_Fade` | Vertex-colored alpha ribbon along the side hairline (fade from side hair onto skin). |
| `Hair_Fringe` | 16 ellipsoid curl lobes tucked along the front hairline under the main curls (seeded RNG, deterministic). |
| `Soles_Rim` | Slim welt tube along the sole/upper seam, shifted 3.5 mm inward. |

The GLB's own material list also gains `Hair_Fade`, `Cloth_Fade` (alpha blend),
`Soles_Rim` and `Neck_Wall` so the file is viewable standalone; the app uses the
richer PBR / sheen / clearcoat materials in `rutex-glb-materials.ts`.

## Files

- `build_refined.py` — pipeline entry point (reads source GLB, writes refined GLB).
- `pieces.py` — geometry helpers (resampling, smoothing, tubes, ribbons, ellipsoid blobs, 2D convex hull).
- `boundary.py` — boundary loop tracer (also runnable standalone: `python boundary.py <glb> [PartNames…]`).
- `glbwrite.py` — minimal GLB reader/writer used to append the new parts.
- `glbinfo.py` — GLB header/accessor helpers (`python glbinfo.py [glb]` prints parts and bounds).

## Previews

- `glb-preview.html?dist=…&cy=…&cx=…&yaw=…&pitch=…&only=Part,Part&hide=Part` — standalone Three.js harness (Vite dev server) that loads the refined GLB with `applyRutexRefinements` + `addRutexLightRig`.
- `avatar-preview.html?avatar=glb&post=1` — the in-app overlay component (`RutexAvatarGLB`) with the same anchor semantics as the procedural `TutorAvatar3D`.
