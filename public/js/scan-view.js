// Tela "Escanear": escolhe prova + aluno, abre a câmera (ou aceita uma foto), lê a folha e mostra a nota na hora.
//
// A foto NUNCA sai do aparelho: a leitura roda aqui no navegador e só as respostas
// (A–E / branco / dupla) vão para o servidor, que calcula e grava a nota.

import { api } from './api.js';
import { h, mount, toast, fmtNota } from './ui.js';
import { OPTIONS, boxRect } from './layout.js';
import { readSheet, toGray, detectMarkers, boxQuad, applyH } from './scanner-core.js';

const LIVE_W = 480; // largura do quadro usado só para detectar os marcadores ao vivo
const CAPTURE_MAX = 1600; // maior lado da imagem usada na leitura final
const STABLE_FRAMES = 3; // quadros seguidos com os 4 marcadores antes de capturar sozinho

const FLAG_TEXT = { dupla: 'dupla marcação', branco: 'em branco', fraca: 'marca fraca' };

export async function scanView(provaId) {
  const [provas, alunos] = await Promise.all([api.get('/api/provas'), api.get('/api/alunos')]);
  const publicadas = provas.filter((p) => p.publicada);
  let prova = publicadas.find((p) => p.id === provaId) || null;
  let resultados = prova ? await api.get(`/api/provas/${prova.id}/resultados`) : [];

  let aluno = null;
  let stream = null;
  let timer = null;
  let busy = false;
  let closed = false;
  let openingCamera = false;
  let stable = 0;
  let cooldownUntil = 0;
  let autoOn = true;
  let last = null; // { read, saved, aluno, canvas }

  // ------------------------------------------------------------ elementos
  const video = h('video', { hidden: true, playsinline: true, muted: true, autoplay: true });
  video.muted = true;
  const shot = h('canvas', { hidden: true });
  const clean = document.createElement('canvas'); // cópia da foto sem desenhos, para redesenhar o resultado
  const liveCanvas = document.createElement('canvas');
  const empty = h('div', { class: 'empty' });
  const chipL = h('span', { class: 'chip' }, '');
  const chipR = h('span', { class: 'chip' }, '');
  const hud = h('div', { class: 'hud' }, chipL, chipR);
  const viewer = h('div', { class: 'viewer' }, video, shot, empty, hud);
  const resultBox = h('div', {});
  const counter = h('p', { class: 'muted small', style: 'margin:10px 0 0' });
  const msgBox = h('div', {});
  const search = h('input', { type: 'search', placeholder: 'Buscar aluno ou turma…', 'aria-label': 'Buscar aluno' });
  const listBox = h('div', { class: 'picklist', role: 'list' });
  const fileInput = h('input', {
    type: 'file',
    accept: 'image/*',
    class: 'sr',
    id: 'foto',
    onchange: async (e) => {
      const f = e.target.files?.[0];
      e.target.value = '';
      if (f) await scanFile(f);
    },
  });

  // ------------------------------------------------------------ lista de alunos
  const doneMap = () => new Map(resultados.map((r) => [r.alunoId, r]));

  function filtered() {
    const q = search.value.trim().toLowerCase();
    return alunos.filter((a) => !q || `${a.nome} ${a.turma}`.toLowerCase().includes(q));
  }

  function paintList() {
    const done = doneMap();
    counter.textContent = `${done.size} de ${alunos.length} alunos já corrigidos nesta prova.`;
    const rows = filtered();
    mount(
      listBox,
      rows.length
        ? rows.map((a) => {
            const r = done.get(a.id);
            return h(
              'button',
              {
                type: 'button',
                class: 'pick',
                role: 'listitem',
                'aria-pressed': String(aluno?.id === a.id),
                onclick: () => selectAluno(a),
              },
              h('span', {}, a.nome, a.turma ? h('span', { class: 'muted small' }, ` · ${a.turma}`) : ''),
              r ? h('span', { class: 'done' }, `✓ ${fmtNota(r.nota)}`) : '',
            );
          })
        : h('p', { class: 'muted small', style: 'padding:10px 12px;margin:0' }, alunos.length ? 'Ninguém encontrado.' : 'Cadastre alunos na aba "Alunos".'),
    );
  }
  search.addEventListener('input', paintList);

  function selectAluno(a) {
    if (busy || closed) return;
    aluno = a;
    last = null;
    backToLive();
    paintControls();
    paintList();
    paintHud();
  }

  function nextAluno() {
    const rows = filtered();
    const done = doneMap();
    const start = aluno ? rows.findIndex((a) => a.id === aluno.id) : -1;
    for (let i = 1; i <= rows.length; i++) {
      const a = rows[(start + i) % rows.length];
      if (!done.has(a.id) && a.id !== aluno?.id) return selectAluno(a);
    }
    toast('Todos os alunos desta lista já têm nota.', 'ok');
  }

  // ------------------------------------------------------------ câmera
  function paintEmpty() {
    if (stream || !shot.hidden) {
      empty.hidden = true;
      return;
    }
    empty.hidden = false;
    mount(
      empty,
      h('p', {}, prova ? 'Escolha o aluno e abra a câmera — ou envie uma foto da folha.' : 'Escolha uma prova publicada para começar.'),
      !window.isSecureContext && h('p', { class: 'small' }, 'A câmera só funciona em endereço seguro (https:// ou localhost). Você ainda pode enviar uma foto.'),
    );
  }

  function paintHud(markers) {
    if (!stream || !shot.hidden) {
      chipL.hidden = chipR.hidden = !stream && shot.hidden;
    }
    chipL.hidden = !stream || !shot.hidden;
    chipR.hidden = !stream || !shot.hidden;
    if (!stream) return;
    chipR.textContent = aluno ? aluno.nome : 'Selecione um aluno';
    chipR.className = 'chip';
    if (!aluno) {
      chipL.textContent = 'Escolha o aluno ao lado';
      chipL.className = 'chip';
    } else if (markers === 4) {
      chipL.textContent = autoOn ? 'Folha encontrada — segure firme…' : 'Folha encontrada';
      chipL.className = 'chip good';
    } else {
      chipL.textContent = 'Enquadre a área RESPOSTAS (4 quadrados pretos)';
      chipL.className = 'chip';
    }
  }

  async function startCamera() {
    if (stream || openingCamera || closed || !aluno) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      toast('Este navegador não permite usar a câmera aqui. Use "Enviar foto".', 'bad');
      return;
    }
    openingCamera = true;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
      if (closed) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      video.srcObject = stream;
      await video.play().catch(() => {});
      if (closed || !stream) return;
      shot.hidden = true;
      video.hidden = false;
      stable = 0;
      timer = setInterval(tick, 350);
      paintEmpty();
      paintHud(0);
      paintControls();
    } catch (ex) {
      stream = null;
      const denied = ex?.name === 'NotAllowedError';
      toast(denied ? 'Permissão da câmera negada. Libere nas configurações do navegador ou use "Enviar foto".' : 'Não consegui abrir a câmera. Use "Enviar foto".', 'bad');
    } finally {
      openingCamera = false;
    }
  }

  function stopCamera() {
    clearInterval(timer);
    timer = null;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    video.srcObject = null;
    paintEmpty();
    paintHud();
    paintControls();
  }

  function backToLive() {
    shot.hidden = true;
    video.hidden = !stream;
    mount(resultBox);
    mount(msgBox);
    stable = 0;
    paintEmpty();
    paintHud();
  }

  // Detecta os marcadores ao vivo (quadro pequeno, barato) e captura sozinho quando estabiliza.
  function tick() {
    if (busy || !stream || !shot.hidden || video.readyState < 2 || !video.videoWidth) return;
    const w = LIVE_W;
    const hgt = Math.round((video.videoHeight / video.videoWidth) * w);
    liveCanvas.width = w;
    liveCanvas.height = hgt;
    const ctx = liveCanvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, w, hgt);
    const img = ctx.getImageData(0, 0, w, hgt);
    const det = detectMarkers(toGray(img.data, w, hgt), w, hgt);
    stable = det.ok ? stable + 1 : 0;
    paintHud(det.ok ? 4 : 0);
    if (autoOn && aluno && prova && stable >= STABLE_FRAMES && Date.now() > cooldownUntil) capture(true);
  }

  async function capture(auto = false) {
    if (busy) return;
    if (!prova) return toast('Escolha uma prova publicada.', 'bad');
    if (!aluno) return toast('Selecione o aluno antes de escanear.', 'bad');
    if (!stream || !video.videoWidth) return;
    const scale = Math.min(1, CAPTURE_MAX / Math.max(video.videoWidth, video.videoHeight));
    shot.width = Math.round(video.videoWidth * scale);
    shot.height = Math.round(video.videoHeight * scale);
    shot.getContext('2d', { willReadFrequently: true }).drawImage(video, 0, 0, shot.width, shot.height);
    await process(auto);
  }

  async function scanFile(file) {
    if (busy || closed) return;
    if (!prova) return toast('Escolha uma prova publicada.', 'bad');
    if (!aluno) return toast('Selecione o aluno antes de enviar a foto.', 'bad');
    if (file.size > 25 * 1024 * 1024) return toast('Foto muito grande (máx. 25 MB).', 'bad');
    busy = true;
    let bmp;
    try {
      bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      if (closed) return;
      const scale = Math.min(1, CAPTURE_MAX / Math.max(bmp.width, bmp.height));
      shot.width = Math.round(bmp.width * scale);
      shot.height = Math.round(bmp.height * scale);
      shot.getContext('2d', { willReadFrequently: true }).drawImage(bmp, 0, 0, shot.width, shot.height);
      await process(false);
    } catch {
      toast('Não consegui abrir essa imagem.', 'bad');
    } finally {
      bmp?.close();
      busy = false;
    }
  }

  // ------------------------------------------------------------ leitura + gravação
  async function process(auto) {
    const who = aluno;
    busy = true;
    try {
      const ctx = shot.getContext('2d', { willReadFrequently: true });
      clean.width = shot.width;
      clean.height = shot.height;
      clean.getContext('2d').drawImage(shot, 0, 0);
      const img = ctx.getImageData(0, 0, shot.width, shot.height);
      const read = readSheet(img.data, shot.width, shot.height, { numQuestions: prova.numQuestoes });
      if (!read.ok) {
        if (auto) {
          cooldownUntil = Date.now() + 2500;
          stable = 0;
          mount(msgBox, h('div', { class: 'notice warn' }, read.message));
        } else {
          mount(msgBox, h('div', { class: 'notice bad' }, read.message));
          shot.hidden = false; // mostra a foto para o usuário entender o que a câmera viu
          video.hidden = true;
          paintEmpty();
          paintHud();
        }
        return;
      }
      mount(msgBox);
      const saved = await api.post(`/api/provas/${prova.id}/resultados`, { alunoId: who.id, respostas: read.answers, origem: 'scanner' });
      if (!closed) afterSave(read, saved, who);
    } catch (ex) {
      toast(ex.message, 'bad');
      cooldownUntil = Date.now() + 2500;
    } finally {
      busy = false;
    }
  }

  function afterSave(read, saved, who) {
    last = { read, saved, aluno: who };
    const i = resultados.findIndex((r) => r.alunoId === who.id);
    if (i >= 0) resultados[i] = saved;
    else resultados.push(saved);
    repaintShot();
    shot.hidden = false;
    video.hidden = true;
    paintEmpty();
    paintHud();
    paintList();
    paintResult();
  }

  function repaintShot() {
    const ctx = shot.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(clean, 0, 0);
    drawOverlay(ctx, last.read.H, prova, last.saved.respostas, last.saved.detalhe);
  }

  function paintResult() {
    if (!last) return mount(resultBox);
    const { read, saved, aluno: who } = last;
    const pass = saved.nota >= 6;
    const flagged = read.flags.map((f, i) => [f, i]).filter(([f]) => f !== 'ok');
    const editing = h('div', { hidden: true });
    mount(
      resultBox,
      h(
        'div',
        { class: `result ${pass ? 'pass' : 'fail'}` },
        h('div', { class: 'nota' }, fmtNota(saved.nota)),
        h('div', { class: 'who2' }, who.nome),
        h('div', { class: 'muted' }, `${saved.acertos} de ${saved.total} acertos · salva`),
      ),
      read.warnings.map((w) => h('div', { class: 'notice warn' }, w)),
      flagged.length > 0 &&
        h(
          'div',
          {},
          h('p', { class: 'small', style: 'margin:0' }, h('b', {}, 'Confira estas questões'), ' (contam como erro até serem corrigidas):'),
          h('div', { class: 'chips' }, flagged.map(([f, i]) => h('span', { class: 'chip' }, `Q${i + 1}: ${FLAG_TEXT[f]}`))),
        ),
      h(
        'div',
        { class: 'row', style: 'margin:12px 0' },
        h('button', { class: 'btn', onclick: nextAluno }, 'Próximo aluno'),
        h('button', { class: 'btn secondary', onclick: () => (editing.hidden = !editing.hidden) }, 'Corrigir leitura'),
        h('button', { class: 'btn secondary', onclick: () => selectAluno(who) }, 'Escanear de novo'),
      ),
      editing,
    );
    paintEditor(editing);
  }

  // Edição manual: o professor ajusta qualquer resposta e a nota é recalculada pelo servidor.
  function paintEditor(box) {
    const { saved, aluno: who } = last;
    const resp = [...saved.respostas];
    const g = h('div', { class: 'qgrid' });
    const paint = () =>
      mount(
        g,
        resp.map((a, i) =>
          h(
            'div',
            { class: 'q' },
            h('span', { class: 'n' }, String(i + 1).padStart(2, '0')),
            h(
              'div',
              { class: 'opts', role: 'group', 'aria-label': `Questão ${i + 1}` },
              OPTIONS.map((o) =>
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'opt',
                    'aria-pressed': String(a === o),
                    onclick: () => {
                      resp[i] = resp[i] === o ? null : o;
                      paint();
                    },
                  },
                  o,
                ),
              ),
            ),
          ),
        ),
      );
    paint();
    mount(
      box,
      h('h3', {}, 'Corrigir respostas lidas'),
      g,
      h(
        'button',
        {
          class: 'btn gold',
          style: 'margin-top:12px',
          onclick: async () => {
            if (busy || closed) return;
            busy = true;
            try {
              const s = await api.post(`/api/provas/${prova.id}/resultados`, { alunoId: who.id, respostas: resp, origem: 'manual' });
              if (closed) return;
              const i = resultados.findIndex((r) => r.alunoId === who.id);
              if (i >= 0) resultados[i] = s;
              last = { ...last, saved: s, read: { ...last.read, flags: s.respostas.map((a) => (a ? 'ok' : 'branco')), warnings: [] } };
              last.saved = s;
              repaintShot();
              paintList();
              paintResult();
              toast('Correção salva.', 'ok');
            } catch (ex) {
              toast(ex.message, 'bad');
            } finally {
              busy = false;
            }
          },
        },
        'Salvar correção',
      ),
    );
  }

  // ------------------------------------------------------------ controles
  const controls = h('div', { class: 'row', style: 'margin-top:12px' });
  function paintControls() {
    fileInput.disabled = !prova || !aluno;
    mount(
      controls,
      stream ? h('button', { class: 'btn', onclick: () => capture(false), disabled: !aluno }, 'Capturar agora') : h('button', { class: 'btn', onclick: startCamera, disabled: !prova || !aluno }, 'Abrir câmera'),
      stream && h('button', { class: 'btn secondary', onclick: stopCamera }, 'Desligar câmera'),
      h('label', { class: 'btn secondary', for: 'foto', style: 'margin:0;cursor:pointer' + (fileInput.disabled ? ';opacity:.5;pointer-events:none' : '') }, 'Enviar foto'),
      stream &&
        h(
          'label',
          { class: 'row', style: 'margin:0;gap:6px;font-weight:600' },
          h('input', {
            type: 'checkbox',
            checked: autoOn,
            style: 'width:20px;height:20px',
            onchange: (e) => {
              autoOn = e.target.checked;
              paintHud();
            },
          }),
          'Captura automática',
        ),
    );
  }

  // ------------------------------------------------------------ montagem
  const provaPick = h(
    'select',
    { 'aria-label': 'Prova', onchange: (e) => (location.hash = e.target.value ? `#/escanear/${e.target.value}` : '#/escanear') },
    h('option', { value: '' }, 'Escolha a prova…'),
    publicadas.map((p) => h('option', { value: p.id, selected: p.id === prova?.id }, `${p.titulo}${p.serie ? ` — ${p.serie}` : ''}`)),
  );

  paintList();
  paintEmpty();
  paintControls();
  chipL.hidden = chipR.hidden = true;

  const nodes = [
    h('div', { class: 'page-head' }, h('h1', {}, 'Escanear gabaritos')),
    !publicadas.length && h('div', { class: 'notice warn' }, 'Nenhum gabarito publicado ainda. Crie uma prova, preencha o gabarito correto e clique em "Publicar".'),
    h(
      'div',
      { class: 'scan-layout' },
      h(
        'div',
        { class: 'card' },
        h('div', { class: 'field' }, h('label', {}, '1. Prova'), provaPick),
        h('label', {}, '2. Aluno'),
        search,
        listBox,
        counter,
      ),
      h('div', {}, h('div', { class: 'card' }, h('label', {}, '3. Escaneie a folha'), viewer, controls, fileInput, msgBox), h('div', { class: 'card' }, resultBox)),
    ),
  ];

  return {
    nodes,
    cleanup: () => {
      closed = true;
      clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    },
  };
}

// Desenha, sobre a foto, o que foi lido: verde = certo, vermelho = errado (com a correta tracejada), âmbar = branco/dupla.
function drawOverlay(ctx, H, prova, respostas, detalhe) {
  const lw = Math.max(2, ctx.canvas.width / 420);
  ctx.save();
  ctx.lineWidth = lw;
  const path = (quad) => {
    ctx.beginPath();
    quad.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
  };
  for (let q = 0; q < prova.numQuestoes; q++) {
    const ans = respostas[q];
    const k = OPTIONS.indexOf(ans);
    if (k >= 0) {
      const color = detalhe[q] ? '#1f7a4d' : '#b3362f';
      path(boxQuad(H, q, k));
      ctx.fillStyle = `${color}55`;
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.stroke();
      const right = OPTIONS.indexOf(prova.gabarito[q]);
      if (!detalhe[q] && right >= 0) {
        ctx.setLineDash([lw * 2, lw * 2]);
        ctx.strokeStyle = '#1f7a4d';
        path(boxQuad(H, q, right));
        ctx.stroke();
        ctx.setLineDash([]);
      }
    } else if (!detalhe[q]) {
      const a = boxRect(q, 0);
      const e = boxRect(q, OPTIONS.length - 1);
      const quad = [applyH(H, a.x - 4, a.y - 3), applyH(H, e.x + e.w + 4, a.y - 3), applyH(H, e.x + e.w + 4, e.y + e.h + 3), applyH(H, a.x - 4, e.y + e.h + 3)];
      ctx.strokeStyle = '#d99a1a';
      ctx.lineWidth = lw * 1.4;
      path(quad);
      ctx.stroke();
      ctx.lineWidth = lw;
    }
  }
  ctx.restore();
}
