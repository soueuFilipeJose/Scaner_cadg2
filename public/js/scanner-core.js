// Leitor de folha de respostas (sem dependências, roda no navegador e no Node).
//
// Pipeline:
//   1. tons de cinza + binarização adaptativa (tolera sombra/iluminação irregular)
//   2. localiza os 4 marcadores quadrados pretos (componentes conexos sólidos)
//   3. calcula a homografia folha → foto (corrige inclinação e perspectiva)
//   4. mede o preenchimento de cada caixa A–E, só dentro do painel RESPOSTAS
//   5. decide: letra marcada / em branco / dupla marcação
//
// Nada aqui envia imagem para lugar nenhum: a foto é processada localmente.

import { MARKERS, OPTIONS, MAX_QUESTIONS, BOX_INSET, boxRect } from './layout.js';

export const DEFAULTS = {
  threshold: 0.15, // diferença mínima de "escuridão" sobre o branco da folha para contar como marcada
  weakThreshold: 0.08, // abaixo do limiar, mas acima disto → "marca fraca" (sinaliza para revisão)
  minAlignment: 0.6, // fração mínima de caixas com borda reconhecida
};

// ---------------------------------------------------------------------------
// Utilidades de imagem
// ---------------------------------------------------------------------------

export function toGray(rgba, w, h) {
  const g = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) {
    g[i] = (rgba[j] * 299 + rgba[j + 1] * 587 + rgba[j + 2] * 114) / 1000;
  }
  return g;
}

function sampleGray(g, w, h, x, y) {
  if (x < 0) x = 0;
  else if (x > w - 1.001) x = w - 1.001;
  if (y < 0) y = 0;
  else if (y > h - 1.001) y = h - 1.001;
  const x0 = x | 0;
  const y0 = y | 0;
  const fx = x - x0;
  const fy = y - y0;
  const i = y0 * w + x0;
  return (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + w] * (1 - fx) + g[i + w + 1] * fx) * fy;
}

function adaptiveBinary(gray, w, h) {
  const win = Math.max(15, Math.round(w / 14) | 1);
  const half = win >> 1;
  const W1 = w + 1;
  const integral = new Float64Array(W1 * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += gray[y * w + x];
      integral[(y + 1) * W1 + x + 1] = integral[y * W1 + x + 1] + row;
    }
  }
  const bin = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - half);
    const y1 = Math.min(h - 1, y + half);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - half);
      const x1 = Math.min(w - 1, x + half);
      const sum = integral[(y1 + 1) * W1 + x1 + 1] - integral[y0 * W1 + x1 + 1] - integral[(y1 + 1) * W1 + x0] + integral[y0 * W1 + x0];
      const mean = sum / ((x1 - x0 + 1) * (y1 - y0 + 1));
      bin[y * w + x] = gray[y * w + x] < mean * 0.8 ? 1 : 0;
    }
  }
  return bin;
}

// ---------------------------------------------------------------------------
// Marcadores
// ---------------------------------------------------------------------------

function minAreaRect(queue, count, w) {
  let best = { area: Infinity, du: 0, dv: 0 };
  for (let a = 0; a < 90; a += 5) {
    const t = (a * Math.PI) / 180;
    const c = Math.cos(t);
    const s = Math.sin(t);
    let umin = Infinity;
    let umax = -Infinity;
    let vmin = Infinity;
    let vmax = -Infinity;
    for (let i = 0; i < count; i++) {
      const p = queue[i];
      const x = p % w;
      const y = (p - x) / w;
      const u = x * c + y * s;
      const v = -x * s + y * c;
      if (u < umin) umin = u;
      if (u > umax) umax = u;
      if (v < vmin) vmin = v;
      if (v > vmax) vmax = v;
    }
    const du = umax - umin + 1;
    const dv = vmax - vmin + 1;
    if (du * dv < best.area) best = { area: du * dv, du, dv };
  }
  return best;
}

function orderClockwise(pts) {
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  return pts.slice().sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
}

function quadArea(p) {
  let s = 0;
  for (let i = 0; i < 4; i++) {
    const a = p[i];
    const b = p[(i + 1) % 4];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/**
 * Procura os 4 marcadores. Retorna { ok, points:[TL,TR,BR,BL], count }.
 * "count" é o total de candidatos plausíveis (útil para feedback ao vivo).
 */
export function detectMarkers(gray, w, h) {
  const bin = adaptiveBinary(gray, w, h);
  const total = w * h;
  const minArea = Math.max(60, total * 0.00008);
  const maxArea = total * 0.02;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const cands = [];

  for (let start = 0; start < total; start++) {
    if (!bin[start] || visited[start]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;
    let sx = 0;
    let sy = 0;
    while (head < tail) {
      const p = queue[head++];
      const x = p % w;
      const y = (p - x) / w;
      sx += x;
      sy += y;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const np = ny * w + nx;
          if (bin[np] && !visited[np]) {
            visited[np] = 1;
            queue[tail++] = np;
          }
        }
      }
    }
    const area = tail;
    if (area < minArea || area > maxArea) continue;
    const r = minAreaRect(queue, area, w);
    const fill = area / r.area;
    const aspect = Math.max(r.du, r.dv) / Math.max(1, Math.min(r.du, r.dv));
    if (fill >= 0.78 && aspect <= 1.7) {
      cands.push({ x: sx / area, y: sy / area, area, fill });
    }
  }

  if (cands.length < 4) return { ok: false, count: cands.length, reason: 'markers' };

  cands.sort((a, b) => b.area - a.area);
  const top = cands.slice(0, 12);
  let best = null;
  for (let i = 0; i < top.length; i++)
    for (let j = i + 1; j < top.length; j++)
      for (let k = j + 1; k < top.length; k++)
        for (let l = k + 1; l < top.length; l++) {
          const set = [top[i], top[j], top[k], top[l]];
          const areas = set.map((c) => c.area);
          if (Math.max(...areas) / Math.min(...areas) > 5) continue;
          const ordered = orderClockwise(set);
          const qa = quadArea(ordered);
          if (qa < total * 0.03) continue;
          if (!best || qa > best.qa) best = { qa, ordered };
        }

  if (!best) return { ok: false, count: cands.length, reason: 'markers' };

  // Começa pelo maior marcador (= canto superior esquerdo da folha).
  let big = 0;
  best.ordered.forEach((c, i) => {
    if (c.area > best.ordered[big].area) big = i;
  });
  const points = [0, 1, 2, 3].map((i) => best.ordered[(big + i) % 4]);
  return { ok: true, points, count: cands.length };
}

// ---------------------------------------------------------------------------
// Homografia
// ---------------------------------------------------------------------------

/** Resolve a homografia 3x3 (h33 = 1) que leva src[i] → dst[i] (4 pontos). */
export function computeHomography(src, dst) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const n = 8;
  for (let i = 0; i < n; i++) A[i].push(b[i]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    if (Math.abs(A[piv][c]) < 1e-10) return null;
    [A[c], A[piv]] = [A[piv], A[c]];
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k];
    }
  }
  const h = new Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let s = A[r][n];
    for (let k = r + 1; k < n; k++) s -= A[r][k] * h[k];
    h[r] = s / A[r][r];
  }
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

export function applyH(H, x, y) {
  const d = H[6] * x + H[7] * y + H[8];
  return { x: (H[0] * x + H[1] * y + H[2]) / d, y: (H[3] * x + H[4] * y + H[5]) / d };
}

const MARKER_ORDER = ['TL', 'TR', 'BR', 'BL'];
const canonicalPoints = () => MARKER_ORDER.map((k) => ({ x: MARKERS[k].cx, y: MARKERS[k].cy }));

/** Quatro cantos (na foto) da caixa da alternativa k da questão q — para desenhar o resultado sobre a imagem. */
export function boxQuad(H, q, k) {
  const b = boxRect(q, k);
  return [applyH(H, b.x, b.y), applyH(H, b.x + b.w, b.y), applyH(H, b.x + b.w, b.y + b.h), applyH(H, b.x, b.y + b.h)];
}

// ---------------------------------------------------------------------------
// Qualidade do alinhamento (a grade impressa bate com a foto?)
// ---------------------------------------------------------------------------

function alignmentQuality(gray, w, h, H, n) {
  let good = 0;
  let tested = 0;
  for (let q = 0; q < n; q++) {
    for (let k = 0; k < OPTIONS.length; k += 2) {
      const b = boxRect(q, k);
      let border = 0;
      let outside = 0;
      let cnt = 0;
      for (const [yy, off] of [
        [b.y, -9],
        [b.y + b.h, 9],
      ]) {
        for (let x = b.x + 10; x <= b.x + b.w - 10; x += 8) {
          let dark = 255;
          for (let d = -3; d <= 3; d++) {
            const p = applyH(H, x, yy + d);
            dark = Math.min(dark, sampleGray(gray, w, h, p.x, p.y));
          }
          const o = applyH(H, x, yy + off);
          border += dark;
          outside += sampleGray(gray, w, h, o.x, o.y);
          cnt++;
        }
      }
      tested++;
      if (cnt && outside > 0 && (outside - border) / outside > 0.22) good++;
    }
  }
  return tested ? good / tested : 0;
}

// ---------------------------------------------------------------------------
// Leitura das marcações
// ---------------------------------------------------------------------------

function median(arr) {
  const s = arr.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function meanRect(gray, w, h, H, x0, y0, x1, y1, step = 2) {
  let sum = 0;
  let cnt = 0;
  for (let y = y0; y <= y1; y += step) {
    for (let x = x0; x <= x1; x += step) {
      const p = applyH(H, x, y);
      sum += sampleGray(gray, w, h, p.x, p.y);
      cnt++;
    }
  }
  return cnt ? sum / cnt : 0;
}

/**
 * Lê a folha.
 * @param {Uint8ClampedArray|Uint8Array} rgba  pixels RGBA
 * @returns {object} { ok, reason?, answers, flags, scores, markers, H, quality, baseline, ... }
 *   answers[i]: 'A'..'E' | null (em branco) | '*' (mais de uma marcada)
 *   flags[i]:   'ok' | 'branco' | 'dupla' | 'fraca'
 */
export function readSheet(rgba, width, height, opts = {}) {
  const { numQuestions = MAX_QUESTIONS, threshold = DEFAULTS.threshold, weakThreshold = DEFAULTS.weakThreshold, minAlignment = DEFAULTS.minAlignment } = opts;
  const n = Math.max(1, Math.min(MAX_QUESTIONS, numQuestions));
  const gray = toGray(rgba, width, height);

  const det = detectMarkers(gray, width, height);
  if (!det.ok) return { ok: false, reason: 'markers', markersFound: det.count, message: 'Não encontrei os 4 marcadores pretos nos cantos da área de respostas.' };

  // Testa as 4 rotações possíveis; fica com a que alinha melhor com a grade impressa.
  let best = null;
  for (let shift = 0; shift < 4; shift++) {
    const pts = [0, 1, 2, 3].map((i) => det.points[(i + shift) % 4]);
    const H = computeHomography(canonicalPoints(), pts);
    if (!H) continue;
    const quality = alignmentQuality(gray, width, height, H, n);
    if (!best || quality > best.quality + 0.05) best = { H, quality, pts, shift };
  }
  if (!best || best.quality < minAlignment) {
    return {
      ok: false,
      reason: 'alignment',
      markersFound: det.count,
      quality: best ? best.quality : 0,
      message: 'Achei os marcadores, mas a grade não alinhou. Enquadre a folha inteira, sem dobras, e evite reflexos.',
    };
  }

  const { H } = best;
  const raw = [];
  let paperSum = 0;
  for (let q = 0; q < n; q++) {
    const row = [];
    for (let k = 0; k < OPTIONS.length; k++) {
      const b = boxRect(q, k);
      const ix0 = b.x + BOX_INSET.x;
      const ix1 = b.x + b.w - BOX_INSET.x;
      const iy0 = b.y + BOX_INSET.y;
      const iy1 = b.y + b.h - BOX_INSET.y;
      const inner = meanRect(gray, width, height, H, ix0, iy0, ix1, iy1);
      // "branco" local da folha: faixas livres logo acima e abaixo da caixa
      const top = meanRect(gray, width, height, H, b.x + 6, b.y - 11, b.x + b.w - 6, b.y - 5);
      const bottom = meanRect(gray, width, height, H, b.x + 6, b.y + b.h + 5, b.x + b.w - 6, b.y + b.h + 11);
      const ref = Math.max(top, bottom, 1);
      paperSum += ref;
      row.push(Math.max(0, (ref - inner) / ref));
    }
    raw.push(row);
  }

  const baseline = median(raw.flat());
  const scores = raw.map((row) => row.map((v) => v - baseline));

  const answers = [];
  const flags = [];
  let markedBoxes = 0;
  for (let q = 0; q < n; q++) {
    const marked = [];
    let top = -Infinity;
    scores[q].forEach((v, k) => {
      if (v >= threshold) marked.push(k);
      if (v > top) top = v;
    });
    markedBoxes += marked.length;
    if (marked.length === 1) {
      answers.push(OPTIONS[marked[0]]);
      flags.push('ok');
    } else if (marked.length > 1) {
      answers.push('*');
      flags.push('dupla');
    } else {
      answers.push(null);
      flags.push(top >= weakThreshold ? 'fraca' : 'branco');
    }
  }

  const warnings = [];
  const avgPaper = paperSum / (n * OPTIONS.length);
  if (avgPaper < 70) warnings.push('Foto muito escura — melhore a iluminação.');
  if (markedBoxes > n * OPTIONS.length * 0.5) warnings.push('Muitas caixas marcadas: confira se a folha é a correta e se não há sombra forte.');

  return {
    ok: true,
    answers,
    flags,
    scores,
    baseline,
    threshold,
    quality: best.quality,
    markers: best.pts,
    H,
    warnings,
  };
}
