import * as THREE from "three";
import rutexLogoUrl from "@/assets/rutex-logo.jpg";

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

/** Fine woven cloth grain used as a subtle PBR bump map. */
export function makeFabricBumpTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const image = ctx.createImageData(size, size);
  const random = seededRandom(0x52555445);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const weave = Math.sin((x + y) * 0.85) * 7 + Math.sin((x - y) * 0.85) * 4;
      const grain = (random() - 0.5) * 16;
      const value = Math.max(0, Math.min(255, 138 + weave + grain));
      const i = (y * size + x) * 4;
      image.data[i] = value;
      image.data[i + 1] = value;
      image.data[i + 2] = value;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(7, 10);
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 2;
  return texture;
}

/** Warm amber-brown iris with a dark limbal ring and soft fibrous spokes. */
export function makeIrisTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const c = size / 2;
  ctx.clearRect(0, 0, size, size);
  const outer = ctx.createRadialGradient(c - 10, c - 12, 10, c, c, c);
  outer.addColorStop(0, "#7c502b");
  outer.addColorStop(0.36, "#5d3819");
  outer.addColorStop(0.68, "#3d220e");
  outer.addColorStop(0.88, "#1e1109");
  outer.addColorStop(1, "#0e0805");
  ctx.fillStyle = outer;
  ctx.beginPath();
  ctx.arc(c, c, c - 1, 0, Math.PI * 2);
  ctx.fill();

  const random = seededRandom(17);
  ctx.save();
  ctx.translate(c, c);
  for (let i = 0; i < 96; i += 1) {
    const angle = random() * Math.PI * 2;
    const inner = 62 + random() * 16;
    const outerRadius = c * (0.72 + random() * 0.2);
    ctx.strokeStyle = random() > 0.5
      ? `rgba(190, 128, 70, ${0.1 + random() * 0.18})`
      : `rgba(22, 11, 6, ${0.1 + random() * 0.2})`;
    ctx.lineWidth = 1.4 + random() * 2.4;
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
    ctx.lineTo(
      Math.cos(angle + (random() - 0.5) * 0.1) * outerRadius,
      Math.sin(angle + (random() - 0.5) * 0.1) * outerRadius,
    );
    ctx.stroke();
  }
  ctx.restore();

  // Limbal ring.
  ctx.strokeStyle = "rgba(14, 8, 5, 0.9)";
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(c, c, c - 6, 0, Math.PI * 2);
  ctx.stroke();

  // Large soft pupil.
  const pupil = ctx.createRadialGradient(c, c, 6, c, c, 60);
  pupil.addColorStop(0, "#040303");
  pupil.addColorStop(0.8, "#050404");
  pupil.addColorStop(1, "rgba(6,4,4,0)");
  ctx.fillStyle = pupil;
  ctx.beginPath();
  ctx.arc(c, c, 58, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#050404";
  ctx.beginPath();
  ctx.arc(c, c, 44, 0, Math.PI * 2);
  ctx.fill();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Small dark leaping-figure emblem screened on the sneaker tongue. */
export function makeTongueMarkTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = "#17120f";
  ctx.strokeStyle = "#17120f";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  // Ball held in the raised hand.
  ctx.beginPath();
  ctx.arc(26, 30, 10, 0, Math.PI * 2);
  ctx.fill();
  // Head.
  ctx.beginPath();
  ctx.arc(68, 18, 9.5, 0, Math.PI * 2);
  ctx.fill();
  // Torso.
  ctx.lineWidth = 13;
  ctx.beginPath();
  ctx.moveTo(64, 34);
  ctx.lineTo(58, 66);
  ctx.stroke();
  // Raised arm.
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(64, 40);
  ctx.lineTo(46, 34);
  ctx.lineTo(33, 28);
  ctx.stroke();
  // Trailing arm.
  ctx.beginPath();
  ctx.moveTo(62, 42);
  ctx.lineTo(82, 52);
  ctx.lineTo(101, 40);
  ctx.stroke();
  // Split legs in mid-air.
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(58, 66);
  ctx.lineTo(34, 84);
  ctx.lineTo(22, 108);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(62, 66);
  ctx.lineTo(82, 86);
  ctx.lineTo(108, 100);
  ctx.stroke();
  // Shoes.
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(22, 108);
  ctx.lineTo(10, 104);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(108, 100);
  ctx.lineTo(118, 106);
  ctx.stroke();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** Soft contact shadow used under the avatar's feet. */
export function makeContactShadowTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, "rgba(10, 16, 24, 0.66)");
  gradient.addColorStop(0.36, "rgba(10, 16, 24, 0.42)");
  gradient.addColorStop(0.68, "rgba(10, 16, 24, 0.14)");
  gradient.addColorStop(1, "rgba(10, 16, 24, 0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Load the real RUTEX logo JPG and lift it cleanly off its pale studio
 * backdrop. Flood-filling from the border strips the connected grey background
 * and drop shadow while keeping the enclosed white letterforms and the navy /
 * teal emblem intact. The result is cropped tightly and never redrawn as text.
 */
export function loadRutexDecalTexture(
  renderer: THREE.WebGLRenderer,
): Promise<{ texture: THREE.CanvasTexture; aspect: number } | null> {
  if (typeof document === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => {
      const w = image.naturalWidth || image.width;
      const h = image.naturalHeight || image.height;
      const source = document.createElement("canvas");
      source.width = w;
      source.height = h;
      const sctx = source.getContext("2d", { willReadFrequently: true });
      if (!sctx) {
        resolve(null);
        return;
      }
      sctx.drawImage(image, 0, 0, w, h);
      const imageData = sctx.getImageData(0, 0, w, h);
      const px = imageData.data;
      const total = w * h;
      const candidate = new Uint8Array(total);
      for (let i = 0; i < total; i += 1) {
        const r = px[i * 4];
        const g = px[i * 4 + 1];
        const b = px[i * 4 + 2];
        const mx = Math.max(r, g, b);
        const mn = Math.min(r, g, b);
        const chroma = mx - mn;
        const lum = (r + g + b) / 3;
        if (chroma < 26 || (lum > 190 && chroma < 35)) candidate[i] = 1;
      }
      const removed = new Uint8Array(total);
      const queue = new Int32Array(total);
      let head = 0;
      let tail = 0;
      const seed = (index: number) => {
        if (candidate[index] && !removed[index]) {
          removed[index] = 1;
          queue[tail++] = index;
        }
      };
      for (let x = 0; x < w; x += 1) {
        seed(x);
        seed((h - 1) * w + x);
      }
      for (let y = 0; y < h; y += 1) {
        seed(y * w);
        seed(y * w + w - 1);
      }
      while (head < tail) {
        const index = queue[head++];
        const x = index % w;
        const y = (index - x) / w;
        if (x > 0) seed(index - 1);
        if (x < w - 1) seed(index + 1);
        if (y > 0) seed(index - w);
        if (y < h - 1) seed(index + w);
      }
      const alpha = new Uint8Array(total);
      for (let i = 0; i < total; i += 1) alpha[i] = removed[i] ? 0 : 255;
      // One-pixel box blur gives antialiased decal edges without shrinking.
      const smooth = new Uint8Array(total);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          let sum = 0;
          let n = 0;
          for (let dy = -1; dy <= 1; dy += 1) {
            const yy = y + dy;
            if (yy < 0 || yy >= h) continue;
            for (let dx = -1; dx <= 1; dx += 1) {
              const xx = x + dx;
              if (xx < 0 || xx >= w) continue;
              sum += alpha[yy * w + xx];
              n += 1;
            }
          }
          smooth[y * w + x] = Math.round(sum / n);
        }
      }
      let minX = w;
      let maxX = -1;
      let minY = h;
      let maxY = -1;
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          if (smooth[y * w + x] > 10) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < minX || maxY < minY) {
        resolve(null);
        return;
      }
      const pad = 3;
      minX = Math.max(0, minX - pad);
      minY = Math.max(0, minY - pad);
      maxX = Math.min(w - 1, maxX + pad);
      maxY = Math.min(h - 1, maxY + pad);
      const cw = maxX - minX + 1;
      const ch = maxY - minY + 1;
      const out = document.createElement("canvas");
      out.width = cw;
      out.height = ch;
      const octx = out.getContext("2d");
      if (!octx) {
        resolve(null);
        return;
      }
      const outData = octx.createImageData(cw, ch);
      for (let y = 0; y < ch; y += 1) {
        for (let x = 0; x < cw; x += 1) {
          const src = (y + minY) * w + (x + minX);
          const dst = (y * cw + x) * 4;
          outData.data[dst] = px[src * 4];
          outData.data[dst + 1] = px[src * 4 + 1];
          outData.data[dst + 2] = px[src * 4 + 2];
          outData.data[dst + 3] = smooth[src];
        }
      }
      octx.putImageData(outData, 0, 0);
      const texture = new THREE.CanvasTexture(out);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      texture.needsUpdate = true;
      resolve({ texture, aspect: cw / ch });
    };
    image.onerror = () => resolve(null);
    image.src = rutexLogoUrl;
  });
}
