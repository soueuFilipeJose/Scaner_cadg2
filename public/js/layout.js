// Geometria da folha de respostas — FONTE ÚNICA DA VERDADE.
//
// Tanto o gerador da folha (SVG para impressão) quanto o leitor (scanner-core.js)
// usam estas constantes. Se você mudar o desenho da folha, mude aqui e os dois
// continuam sincronizados.
//
// Sistema de coordenadas "canônico": 1400 x 1100 unidades (aprox. A4 paisagem
// reduzida). A leitura mapeia a foto para este sistema usando os 4 marcadores.

export const SHEET = { width: 1400, height: 1100 };

export const OPTIONS = ['A', 'B', 'C', 'D', 'E'];
export const MAX_QUESTIONS = 30;

// Painel "RESPOSTAS" (única área analisada pelo leitor).
export const PANEL = { x: 400, y: 320, w: 980, h: 765 };

// 4 marcadores de alinhamento (quadrados pretos sólidos).
// O do canto superior esquerdo é maior: é assim que o leitor sabe a orientação
// da folha, mesmo que ela seja fotografada de cabeça para baixo.
export const MARKERS = {
  TL: { cx: 432, cy: 402, size: 46 },
  TR: { cx: 1348, cy: 402, size: 28 },
  BR: { cx: 1348, cy: 1052, size: 28 },
  BL: { cx: 432, cy: 1052, size: 28 },
};

// Grade de questões: 2 colunas x 15 linhas.
const ROWS_PER_COL = 15;
const GRID = {
  firstRowY: 430, // centro vertical da primeira linha
  rowPitch: 41,
  boxW: 60,
  boxH: 28,
  boxPitch: 74,
  columns: [
    { labelX: 470, boxX0: 520 },
    { labelX: 920, boxX0: 968 },
  ],
};

// Margem interna ignorada ao medir o preenchimento (evita a borda impressa).
export const BOX_INSET = { x: 8, y: 6 };

export function questionPosition(q) {
  const col = q < ROWS_PER_COL ? 0 : 1;
  const row = q % ROWS_PER_COL;
  return { col, row };
}

/** Retângulo (coords canônicas) da caixa da alternativa k da questão q (índices base 0). */
export function boxRect(q, k) {
  const { col, row } = questionPosition(q);
  const c = GRID.columns[col];
  const cy = GRID.firstRowY + row * GRID.rowPitch;
  return {
    x: c.boxX0 + k * GRID.boxPitch,
    y: cy - GRID.boxH / 2,
    w: GRID.boxW,
    h: GRID.boxH,
  };
}

export function labelPosition(q) {
  const { col, row } = questionPosition(q);
  return { x: GRID.columns[col].labelX, y: GRID.firstRowY + row * GRID.rowPitch };
}

// ---------------------------------------------------------------------------
// Gerador da folha (SVG). Usado na página de impressão e nos testes.
// ---------------------------------------------------------------------------

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * @param {object} o
 * @param {string} [o.titulo]  ex.: "AV 25"
 * @param {string} [o.serie]   ex.: "9º ANO"
 * @param {number} [o.numQuestoes] 1..30
 * @param {string} [o.brasaoHref] caminho da imagem do brasão
 */
export function buildSheetSVG({ titulo = 'AV', serie = '', numQuestoes = MAX_QUESTIONS, brasaoHref = './public/img/brasao.png' } = {}) {
  const n = Math.max(1, Math.min(MAX_QUESTIONS, Math.floor(numQuestoes) || MAX_QUESTIONS));
  const sans = "font-family=\"Arial, Helvetica, 'Liberation Sans', sans-serif\"";
  const serif = "font-family=\"'Times New Roman', Times, 'Liberation Serif', serif\"";
  const parts = [];

  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SHEET.width} ${SHEET.height}" width="${SHEET.width}" height="${SHEET.height}">`);
  parts.push(`<rect width="${SHEET.width}" height="${SHEET.height}" fill="#fff"/>`);

  // ---- Coluna esquerda: identificação do colégio
  parts.push(`<text x="195" y="46" text-anchor="middle" font-size="34" font-weight="700" ${sans}>Colégio</text>`);
  parts.push(`<text x="195" y="88" text-anchor="middle" font-size="34" font-weight="700" ${sans}>ANJO DA GUARDA</text>`);
  parts.push(`<image href="${esc(brasaoHref)}" x="95" y="105" width="200" height="210" preserveAspectRatio="xMidYMid meet"/>`);

  // ---- Orientações
  parts.push(`<rect x="20" y="332" width="350" height="610" rx="18" fill="#fff" stroke="#000" stroke-width="3"/>`);
  parts.push(`<rect x="38" y="342" width="320" height="68" rx="14" fill="#e3e3e3"/>`);
  parts.push(`<text x="198" y="372" text-anchor="middle" font-size="26" font-weight="700" ${sans}>ORIENTAÇÕES PARA O</text>`);
  parts.push(`<text x="198" y="402" text-anchor="middle" font-size="26" font-weight="700" ${sans}>PREENCHIMENTO</text>`);
  const tx = 42;
  const tline = (y, t, extra = '') => parts.push(`<text x="${tx}" y="${y}" font-size="25" ${sans} ${extra}>${t}</text>`);
  tline(462, '• Preencha com seu nome,');
  tline(494, '&#160;&#160;série, segmento e data.');
  tline(556, '• <tspan text-decoration="underline">É importante indicar a <tspan font-weight="700">AV</tspan></tspan>');
  tline(588, '<tspan text-decoration="underline">correspondente.</tspan>');
  tline(654, '• As questões em branco ou');
  tline(686, '&#160;&#160;com duas respostas assi-');
  tline(718, '&#160;&#160;naladas serão anuladas.');
  tline(784, '• Não rasure a folha.');
  tline(846, 'Marca correta:');
  parts.push(`<rect x="220" y="818" width="74" height="30" fill="#bdbdbd" stroke="#000" stroke-width="2"/>`);
  tline(882, 'Marcas incorretas:');
  // exemplos de marcas incorretas
  parts.push(`<rect x="66" y="893" width="56" height="28" fill="#fff" stroke="#000" stroke-width="2"/><path d="M66 893L122 921M122 893L66 921" stroke="#000" stroke-width="2"/>`);
  parts.push(`<rect x="130" y="893" width="56" height="28" fill="#fff" stroke="#000" stroke-width="2"/><path d="M130 893L186 921" stroke="#000" stroke-width="2"/>`);
  parts.push(`<rect x="196" y="893" width="56" height="28" fill="#fff" stroke="#000" stroke-width="2"/><circle cx="224" cy="907" r="4" fill="#000"/>`);
  parts.push(`<rect x="264" y="893" width="66" height="28" fill="#bdbdbd" stroke="#000" stroke-width="2" opacity="0.55"/>`);

  // ---- Lema
  parts.push(`<text x="195" y="990" text-anchor="middle" font-size="34" font-style="italic" ${serif}>“Deus o abençoe, e assista</text>`);
  parts.push(`<text x="195" y="1034" text-anchor="middle" font-size="34" font-style="italic" ${serif}>e o acompanhe sempre!”</text>`);
  parts.push(`<text x="195" y="1078" text-anchor="middle" font-size="24" ${sans}>Santa Paula Frassinetti</text>`);

  // ---- Cabeçalho (título da AV + campos de identificação)
  parts.push(`<rect x="400" y="20" width="980" height="190" rx="22" fill="#fff" stroke="#000" stroke-width="3"/>`);
  parts.push(`<text x="890" y="92" text-anchor="middle" font-size="76" font-weight="700" ${serif}>${esc(titulo)}</text>`);
  parts.push(`<text x="890" y="156" text-anchor="middle" font-size="50" font-weight="700" ${serif}>${esc(serie)}</text>`);
  const lineField = (x1, x2, y, label) => {
    parts.push(`<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#000" stroke-width="2.5"/>`);
    parts.push(`<text x="${x1}" y="${y - 8}" font-size="24" ${sans}>${label}</text>`);
  };
  lineField(420, 770, 104, 'Nome:');
  lineField(1090, 1360, 104, 'Segmento:');
  lineField(420, 770, 190, 'Série:');
  lineField(1090, 1360, 190, 'Turma:');

  // ---- Data
  parts.push(`<rect x="400" y="228" width="980" height="72" rx="20" fill="#fff" stroke="#000" stroke-width="3"/>`);
  parts.push(`<text x="416" y="276" font-size="30" font-weight="700" ${sans}>Bebedouro,</text>`);
  parts.push(`<line x1="596" y1="278" x2="706" y2="278" stroke="#000" stroke-width="2.5"/>`);
  parts.push(`<text x="718" y="276" font-size="30" font-weight="700" ${sans}>de</text>`);
  parts.push(`<line x1="764" y1="278" x2="1158" y2="278" stroke="#000" stroke-width="2.5"/>`);
  parts.push(`<text x="1172" y="276" font-size="30" font-weight="700" ${sans}>de</text>`);
  parts.push(`<line x1="1216" y1="278" x2="1350" y2="278" stroke="#000" stroke-width="2.5"/>`);

  // ---- Painel de respostas
  parts.push(`<rect x="${PANEL.x}" y="${PANEL.y}" width="${PANEL.w}" height="${PANEL.h}" rx="22" fill="#fff" stroke="#000" stroke-width="3"/>`);
  parts.push(`<path d="M${PANEL.x + 2} ${PANEL.y + 44}V${PANEL.y + 24}a22 22 0 0 1 22-22H${PANEL.x + PANEL.w - 24}a22 22 0 0 1 22 22V${PANEL.y + 44}Z" fill="#e3e3e3"/>`);
  parts.push(`<text x="${PANEL.x + PANEL.w / 2}" y="${PANEL.y + 38}" text-anchor="middle" font-size="36" font-weight="700" letter-spacing="14" ${sans}>RESPOSTAS</text>`);

  // marcadores de alinhamento
  for (const m of Object.values(MARKERS)) {
    parts.push(`<rect x="${m.cx - m.size / 2}" y="${m.cy - m.size / 2}" width="${m.size}" height="${m.size}" fill="#000"/>`);
  }

  // questões
  for (let q = 0; q < n; q++) {
    const lp = labelPosition(q);
    parts.push(`<text x="${lp.x}" y="${lp.y + 10}" font-size="30" ${sans}>${String(q + 1).padStart(2, '0')}</text>`);
    for (let k = 0; k < OPTIONS.length; k++) {
      const b = boxRect(q, k);
      parts.push(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="#fff" stroke="#000" stroke-width="2.5"/>`);
      parts.push(`<text x="${b.x + b.w / 2}" y="${b.y + b.h / 2 + 9}" text-anchor="middle" font-size="26" ${sans}>${OPTIONS[k]}</text>`);
    }
  }

  parts.push('</svg>');
  return parts.join('');
}
