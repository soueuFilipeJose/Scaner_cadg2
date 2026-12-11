// Renderizador sintético de folhas para os testes (sem dependências).
// Desenha a folha segundo layout.js, a deforma com uma homografia (inclinação/perspectiva/rotação),
// aplica sombra e ruído e devolve RGBA — o mesmo formato que o navegador entrega ao leitor.

import { MARKERS, OPTIONS, boxRect, SHEET } from '../public/js/layout.js';
import { computeHomography, applyH } from '../public/js/scanner-core.js';

export function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param {(string|null|string[])[]} answers  por questão: 'A'..'E', null, ou ['A','C'] (dupla)
 * @param {object} o
 *   width,height: tamanho da "foto"
 *   corners: onde caem TL,TR,BR,BL do retângulo SHEET na foto (4 pontos)
 *   shade: 0..1 gradiente de sombra   noise: desvio padrão do ruído   fill: 0..1 intensidade do preenchimento
 *   seed
 */
export function renderPhoto(answers, o = {}) {
  const { width = 1200, height = 900, shade = 0, noise = 6, fill = 0.85, seed = 1 } = o;
  const rnd = mulberry32(seed);
  const corners =
    o.corners ||
    [
      { x: 60, y: 50 },
      { x: width - 60, y: 50 },
      { x: width - 60, y: height - 50 },
      { x: 60, y: height - 50 },
    ];
  const sheetCorners = [
    { x: 0, y: 0 },
    { x: SHEET.width, y: 0 },
    { x: SHEET.width, y: SHEET.height },
    { x: 0, y: SHEET.height },
  ];
  const Hinv = computeHomography(corners, sheetCorners); // foto → folha

  const rects = [];
  for (let q = 0; q < answers.length; q++) {
    const a = answers[q];
    const marked = a == null ? [] : Array.isArray(a) ? a : [a];
    for (let k = 0; k < OPTIONS.length; k++) {
      rects.push({ b: boxRect(q, k), on: marked.includes(OPTIONS[k]) });
    }
  }

  const px = new Uint8ClampedArray(width * height * 4);
  const BG = 70; // fundo fora da folha (mesa)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = applyH(Hinv, x, y);
      let v = BG;
      if (p.x >= 0 && p.y >= 0 && p.x < SHEET.width && p.y < SHEET.height) {
        v = 242; // papel
        for (const m of Object.values(MARKERS)) {
          if (Math.abs(p.x - m.cx) <= m.size / 2 && Math.abs(p.y - m.cy) <= m.size / 2) v = 18;
        }
        // caixas: borda de 2.5 u; preenchidas ficam cinza-escuro "caneta"
        for (const { b, on } of rects) {
          if (p.x < b.x - 1 || p.x > b.x + b.w + 1 || p.y < b.y - 1 || p.y > b.y + b.h + 1) continue;
          const inBorder = p.x < b.x + 2.5 || p.x > b.x + b.w - 2.5 || p.y < b.y + 2.5 || p.y > b.y + b.h - 2.5;
          if (inBorder) v = 25;
          else if (on) {
            // preenchimento irregular, como uma caneta: ~fill da área, com falhas
            const wobble = (Math.sin(p.x * 0.7) + Math.cos(p.y * 1.3)) * 10;
            v = Math.min(v, 242 - fill * 210 + wobble);
          }
        }
        // sombra: gradiente suave da esquerda para a direita
        v *= 1 - shade * (x / width);
      }
      v += (rnd() + rnd() + rnd() - 1.5) * noise * 2;
      const i = (y * width + x) * 4;
      px[i] = px[i + 1] = px[i + 2] = Math.max(0, Math.min(255, v));
      px[i + 3] = 255;
    }
  }
  return { data: px, width, height, corners };
}

/** Quatro cantos de uma folha inclinada/girada (graus) dentro de uma foto. */
export function tiltedCorners(width, height, { rot = 0, perspective = 0, scale = 0.92 } = {}) {
  const cx = width / 2;
  const cy = height / 2;
  const w = (width * scale) / 2;
  const h = (height * scale) / 2;
  const base = [
    [-w, -h],
    [w, -h],
    [w, h],
    [-w, h],
  ];
  const t = (rot * Math.PI) / 180;
  return base.map(([x, y], i) => {
    // perspectiva: puxa o lado de cima para dentro
    const k = i < 2 ? 1 - perspective : 1;
    const xx = x * k;
    return { x: cx + xx * Math.cos(t) - y * Math.sin(t), y: cy + xx * Math.sin(t) + y * Math.cos(t) };
  });
}
