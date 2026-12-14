// Aplicação (SPA com rotas por hash). Todas as telas, exceto o scanner, ficam aqui.

import { api, setUnauthorizedHandler } from './api.js';
import { h, mount, toast, confirmDialog, fmtNota, fmtData } from './ui.js';
import { OPTIONS, MAX_QUESTIONS, buildSheetSVG } from './layout.js';
import { scanView } from './scan-view.js';

const root = document.getElementById('app');
let me = null;
let cleanup = null; // função chamada ao sair de uma tela (ex.: desligar a câmera)

const NAV = [
  ['#/provas', 'Provas e gabaritos'],
  ['#/escanear', 'Escanear'],
  ['#/resultados', 'Resultados'],
  ['#/alunos', 'Alunos'],
];

setUnauthorizedHandler(() => {
  me = null;
  render();
});

// ---------------------------------------------------------------- casca
function shell(content, active) {
  const nav = [...NAV];
  if (me.papel === 'inspetor') nav.push(['#/usuarios', 'Usuários']);
  return [
    h(
      'header',
      { class: 'topbar' },
      h(
        'div',
        { class: 'topbar-in' },
        h('a', { class: 'brand', href: '#/provas' }, h('img', { src: './public/img/brasao.png', alt: '' }), h('div', {}, h('b', {}, 'Gabarito Scanner'), h('span', {}, 'Colégio Anjo da Guarda'))),
        h('div', { class: 'spacer' }),
        h(
          'div',
          { class: 'who' },
          h('div', {}, me.nome, ' · ', me.papel === 'inspetor' ? 'Inspetor' : 'Professor'),
          h('button', { onclick: logout }, 'Sair'),
        ),
      ),
    ),
    h('nav', { class: 'nav', 'aria-label': 'Principal' }, h('div', { class: 'nav-in' }, nav.map(([href, label]) => h('a', { href, 'aria-current': active === href ? 'page' : false }, label)))),
    h('main', {}, content),
  ];
}

async function logout() {
  try {
    await api.post('/api/logout');
  } finally {
    me = null;
    render();
  }
}

// ---------------------------------------------------------------- login
function loginView(online = true) {
  const err = h('div', { class: 'notice bad', hidden: true });
  const user = h('input', { type: 'text', id: 'u', placeholder: 'Seu usuário', autocomplete: 'username', autocapitalize: 'none', required: true });
  const pass = h('input', { type: 'password', id: 'p', placeholder: 'Sua senha', autocomplete: 'current-password', required: true });
  const btn = h('button', { class: 'btn', type: 'submit', style: 'width:100%' }, 'Entrar no painel');
  const form = h(
    'form',
    {
      onsubmit: async (e) => {
        e.preventDefault();
        btn.disabled = true;
        err.hidden = true;
        try {
          const r = await api.post('/api/login', { usuario: user.value, senha: pass.value });
          me = r.usuario;
          location.hash = location.hash && location.hash !== '#/login' ? location.hash : '#/provas';
          render();
        } catch (ex) {
          err.textContent = ex.message;
          err.hidden = false;
          btn.disabled = false;
        }
      },
    },
    err,
    h('div', { class: 'field' }, h('label', { for: 'u' }, 'Usuário'), user),
    h('div', { class: 'field' }, h('label', { for: 'p' }, 'Senha'), pass),
    btn,
  );
  if (!online) {
    user.disabled = pass.disabled = btn.disabled = true;
    err.textContent = 'Servidor indisponível. Para entrar, abra o site pelo servidor Node.js do colégio.';
    err.hidden = false;
  }
  const sample = [1, 3, 0, 2, 4];
  const sheet = h('div', { class: 'sample-paper', 'aria-hidden': 'true' },
    h('div', { class: 'sample-title' }, 'Folha de respostas'),
    h('div', { class: 'sample-rule' }),
    sample.map((marked, i) => h('div', { class: 'sample-row' },
      h('b', {}, String(i + 1).padStart(2, '0')),
      OPTIONS.map((letter, k) => h('span', { class: k === marked ? 'filled' : '' }, letter)))),
  );
  mount(root, h('div', { class: 'login' },
    h('header', { class: 'login-bar' },
      h('div', { class: 'college' }, h('img', { src: './public/img/brasao.png', alt: '' }),
        h('div', {}, h('small', {}, 'Colégio'), h('strong', {}, 'Anjo da Guarda'))),
      h('span', { class: 'staff-label' }, 'Portal da equipe')),
    h('main', { class: 'login-layout' },
      h('section', { class: 'scanner-intro' },
        h('h1', {}, 'Scanner de ', h('em', {}, 'gabaritos')),
        h('p', {}, 'Correção de provas por imagem e registro de notas por aluno.'),
        h('div', { class: 'scan-demo', 'aria-hidden': 'true' }, sheet, h('div', { class: 'scan-beam' }))),
      h('section', { class: 'signin' },
        h('h2', {}, 'Acesso da equipe'),
        h('p', {}, 'Entre com o usuário cadastrado pelo colégio para publicar gabaritos e corrigir provas.'),
        form)),
  ));
}

// ---------------------------------------------------------------- provas
async function provasView() {
  const list = await api.get('/api/provas');
  const cards = list.map((p) =>
    h(
      'div',
      { class: 'card' },
      h('div', { class: 'row between' }, h('h3', { style: 'margin:0' }, p.titulo), h('span', { class: `badge ${p.publicada ? 'ok' : 'draft'}` }, p.publicada ? 'Publicado' : 'Rascunho')),
      h('p', { class: 'muted small', style: 'margin:.4em 0 .8em' }, [p.serie, p.disciplina, `${p.numQuestoes} questões`].filter(Boolean).join(' · '), h('br'), `${p.corrigidas} corrigida${p.corrigidas === 1 ? '' : 's'}`),
      h(
        'div',
        { class: 'row' },
        h('a', { class: 'btn small', href: `#/provas/${p.id}` }, 'Gabarito'),
        h('a', { class: 'btn small secondary', href: `#/folha/${p.id}` }, 'Folha para imprimir'),
        p.publicada && h('a', { class: 'btn small gold', href: `#/escanear/${p.id}` }, 'Escanear'),
      ),
    ),
  );
  return {
    active: '#/provas',
    nodes: [
      h('div', { class: 'page-head' }, h('h1', {}, 'Provas e gabaritos'), h('a', { class: 'btn', href: '#/provas/nova' }, '+ Nova prova')),
      list.length ? h('div', { class: 'grid' }, cards) : h('div', { class: 'card' }, h('p', {}, 'Nenhuma prova ainda.'), h('p', { class: 'muted' }, 'Crie a primeira, preencha o gabarito correto e publique para liberar a correção.')),
    ],
  };
}

async function provaEditView(id) {
  const isNew = id === 'nova';
  const base = isNew ? { titulo: '', serie: '', disciplina: '', numQuestoes: 30, gabarito: Array(30).fill(null), anuladas: [], publicada: false } : await api.get(`/api/provas/${id}`);
  const st = { ...base, gabarito: [...base.gabarito], anuladas: [...base.anuladas] };

  const titulo = h('input', { type: 'text', id: 't', value: st.titulo, placeholder: 'Ex.: AV 25', maxlength: 60 });
  const serie = h('input', { type: 'text', id: 's', value: st.serie, placeholder: 'Ex.: 9º ANO', maxlength: 40 });
  const disc = h('input', { type: 'text', id: 'd', value: st.disciplina, placeholder: 'Opcional', maxlength: 60 });
  const numQ = h('input', { type: 'number', id: 'n', min: 1, max: MAX_QUESTIONS, value: st.numQuestoes });
  const grid = h('div', { class: 'qgrid' });
  const hint = h('p', { class: 'muted small' });

  function paintGrid() {
    const n = Math.max(1, Math.min(MAX_QUESTIONS, Number(numQ.value) || 1));
    while (st.gabarito.length < n) st.gabarito.push(null);
    st.numQuestoes = n;
    const filled = st.gabarito.slice(0, n).filter((g, i) => g || st.anuladas.includes(i)).length;
    hint.textContent = `${filled} de ${n} questões definidas.`;
    // metade esquerda/direita como na folha impressa
    const half = Math.ceil(n / 2);
    const order = [];
    for (let i = 0; i < half; i++) {
      order.push(i);
      if (i + half < n) order.push(i + half);
    }
    mount(
      grid,
      order.map((i) => {
        const nul = st.anuladas.includes(i);
        return h(
          'div',
          { class: `q ${nul ? 'null' : ''}` },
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
                  'aria-pressed': String(st.gabarito[i] === o),
                  onclick: () => {
                    st.gabarito[i] = st.gabarito[i] === o ? null : o;
                    paintGrid();
                  },
                },
                o,
              ),
            ),
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'nul',
              title: 'Questão anulada: todos os alunos ganham o ponto',
              onclick: () => {
                st.anuladas = nul ? st.anuladas.filter((x) => x !== i) : [...st.anuladas, i];
                paintGrid();
              },
            },
            nul ? 'anulada' : 'anular',
          ),
        );
      }),
    );
  }
  numQ.addEventListener('input', paintGrid);
  paintGrid();

  const payload = () => ({ titulo: titulo.value, serie: serie.value, disciplina: disc.value, numQuestoes: st.numQuestoes, gabarito: st.gabarito.slice(0, st.numQuestoes), anuladas: st.anuladas.filter((i) => i < st.numQuestoes) });

  async function save(publish) {
    try {
      let p = isNew ? await api.post('/api/provas', payload()) : await api.put(`/api/provas/${id}`, payload());
      if (publish !== undefined) p = await api.post(`/api/provas/${p.id}/publicar`, { publicar: publish });
      toast(publish === true ? 'Gabarito publicado. Já pode escanear.' : publish === false ? 'Prova voltou para rascunho.' : 'Alterações salvas.', 'ok');
      if (isNew || publish === true) location.hash = publish === true ? `#/escanear/${p.id}` : `#/provas/${p.id}`;
      else render();
    } catch (ex) {
      toast(ex.message, 'bad');
    }
  }

  return {
    active: '#/provas',
    nodes: [
      h('div', { class: 'page-head' }, h('h1', {}, isNew ? 'Nova prova' : st.titulo), !isNew && h('span', { class: `badge ${st.publicada ? 'ok' : 'draft'}` }, st.publicada ? 'Publicado' : 'Rascunho')),
      h(
        'div',
        { class: 'card' },
        h('div', { class: 'fields' }, h('div', {}, h('label', { for: 't' }, 'Título da avaliação'), titulo), h('div', {}, h('label', { for: 's' }, 'Série'), serie), h('div', {}, h('label', { for: 'd' }, 'Disciplina'), disc), h('div', {}, h('label', { for: 'n' }, `Nº de questões (máx. ${MAX_QUESTIONS})`), numQ)),
      ),
      h(
        'div',
        { class: 'card' },
        h('h2', {}, 'Gabarito correto'),
        !isNew && st.corrigidas > 0 && h('div', { class: 'notice warn' }, `Já existem ${st.corrigidas} provas corrigidas. Ao salvar, as notas serão recalculadas com o novo gabarito.`),
        hint,
        grid,
      ),
      h(
        'div',
        { class: 'row', style: 'margin-top:16px' },
        h('button', { class: 'btn secondary', onclick: () => save() }, 'Salvar rascunho'),
        st.publicada ? h('button', { class: 'btn', onclick: () => save(true) }, 'Salvar alterações') : h('button', { class: 'btn gold', onclick: () => save(true) }, 'Publicar gabarito'),
        st.publicada && h('button', { class: 'btn secondary', onclick: () => save(false) }, 'Despublicar'),
        !isNew && h('a', { class: 'btn secondary', href: `#/folha/${id}` }, 'Folha para imprimir'),
        h('div', { class: 'spacer' }),
        !isNew &&
          h(
            'button',
            {
              class: 'btn danger',
              onclick: async () => {
                if (!(await confirmDialog(`Excluir "${st.titulo}" e todos os resultados dessa prova? Isso não pode ser desfeito.`, 'Excluir'))) return;
                try {
                  await api.del(`/api/provas/${id}`);
                  toast('Prova excluída.');
                  location.hash = '#/provas';
                } catch (ex) {
                  toast(ex.message, 'bad');
                }
              },
            },
            'Excluir',
          ),
      ),
    ],
  };
}

// ---------------------------------------------------------------- folha para imprimir
async function folhaView(id) {
  const p = await api.get(`/api/provas/${id}`);
  const svg = buildSheetSVG({ titulo: p.titulo, serie: p.serie, numQuestoes: p.numQuestoes });
  const box = h('div', { class: 'sheet-preview' });
  box.innerHTML = svg; // SVG gerado localmente; textos do usuário já são escapados em buildSheetSVG
  return {
    active: '#/provas',
    nodes: [
      h(
        'div',
        { class: 'page-head no-print' },
        h('h1', {}, `Folha de respostas — ${p.titulo}`),
        h('div', { class: 'row' }, h('a', { class: 'btn secondary', href: `#/provas/${id}` }, 'Voltar'), h('button', { class: 'btn', onclick: () => window.print() }, 'Imprimir')),
      ),
      h('p', { class: 'muted small no-print' }, 'Imprima em A4 (paisagem), 100% de escala, em preto e branco ou cinza. Os quatro quadrados pretos nos cantos da área de respostas são o que o scanner usa para alinhar a foto — não corte nem cubra.'),
      box,
    ],
  };
}

// ---------------------------------------------------------------- alunos
async function alunosView() {
  let alunos = await api.get('/api/alunos');
  const listBox = h('div', { class: 'table-wrap' });
  const search = h('input', { type: 'search', placeholder: 'Buscar aluno ou turma…', 'aria-label': 'Buscar' });

  function paint() {
    const q = search.value.trim().toLowerCase();
    const rows = alunos.filter((a) => !q || `${a.nome} ${a.turma} ${a.matricula}`.toLowerCase().includes(q));
    mount(
      listBox,
      rows.length
        ? h(
            'table',
            {},
            h('thead', {}, h('tr', {}, h('th', {}, 'Aluno'), h('th', {}, 'Turma'), h('th', {}, 'Matrícula'), h('th', {}))),
            h(
              'tbody',
              {},
              rows.map((a) =>
                h(
                  'tr',
                  {},
                  h('td', {}, a.nome),
                  h('td', {}, a.turma),
                  h('td', {}, a.matricula),
                  h(
                    'td',
                    { class: 'num' },
                    h(
                      'button',
                      {
                        class: 'btn small danger',
                        onclick: async () => {
                          if (!(await confirmDialog(`Remover ${a.nome}? As notas lançadas para esse aluno também serão apagadas.`, 'Remover'))) return;
                          try {
                            await api.del(`/api/alunos/${a.id}`);
                            alunos = alunos.filter((x) => x.id !== a.id);
                            paint();
                          } catch (ex) {
                            toast(ex.message, 'bad');
                          }
                        },
                      },
                      'Remover',
                    ),
                  ),
                ),
              ),
            ),
          )
        : h('p', { class: 'muted' }, alunos.length ? 'Ninguém encontrado.' : 'Nenhum aluno cadastrado ainda.'),
    );
  }
  search.addEventListener('input', paint);
  paint();

  const nome = h('input', { type: 'text', id: 'an', maxlength: 120, required: true });
  const turma = h('input', { type: 'text', id: 'at', maxlength: 30, placeholder: 'Ex.: 9º A' });
  const mat = h('input', { type: 'text', id: 'am', maxlength: 30, placeholder: 'Opcional' });
  const bulk = h('textarea', { placeholder: 'Um aluno por linha:\nMaria Souza;9º A;1023\nJoão Lima;9º A;1024\n\n(também aceita colar direto do Excel)' });

  return {
    active: '#/alunos',
    nodes: [
      h('div', { class: 'page-head' }, h('h1', {}, 'Alunos')),
      h(
        'div',
        { class: 'card' },
        h('h2', {}, 'Adicionar aluno'),
        h(
          'form',
          {
            onsubmit: async (e) => {
              e.preventDefault();
              try {
                const a = await api.post('/api/alunos', { nome: nome.value, turma: turma.value, matricula: mat.value });
                alunos = [...alunos, a].sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR'));
                nome.value = mat.value = '';
                paint();
                nome.focus();
                toast('Aluno adicionado.', 'ok');
              } catch (ex) {
                toast(ex.message, 'bad');
              }
            },
          },
          h('div', { class: 'fields' }, h('div', {}, h('label', { for: 'an' }, 'Nome'), nome), h('div', {}, h('label', { for: 'at' }, 'Turma'), turma), h('div', {}, h('label', { for: 'am' }, 'Matrícula'), mat)),
          h('button', { class: 'btn', type: 'submit', style: 'margin-top:12px' }, 'Adicionar'),
        ),
      ),
      h(
        'div',
        { class: 'card' },
        h('h2', {}, 'Importar lista'),
        h('p', { class: 'muted small' }, 'Colunas: nome; turma; matrícula (separadas por ponto e vírgula, vírgula ou tab). Nomes repetidos na mesma turma são ignorados.'),
        bulk,
        h(
          'button',
          {
            class: 'btn secondary',
            style: 'margin-top:12px',
            onclick: async () => {
              const lista = bulk.value
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean)
                .map((l) => {
                  const [n, t = '', m = ''] = l.split(/[;\t,]/).map((s) => s.trim());
                  return { nome: n, turma: t, matricula: m };
                });
              try {
                const r = await api.post('/api/alunos/importar', { alunos: lista });
                toast(`${r.criados} importado(s), ${r.ignorados} ignorado(s).`, 'ok');
                bulk.value = '';
                alunos = await api.get('/api/alunos');
                paint();
              } catch (ex) {
                toast(ex.message, 'bad');
              }
            },
          },
          'Importar',
        ),
      ),
      h('div', { class: 'card' }, h('div', { class: 'row between', style: 'margin-bottom:10px' }, h('h2', { style: 'margin:0' }, 'Lista'), h('div', { style: 'flex:1;max-width:320px' }, search)), listBox),
    ],
  };
}

// ---------------------------------------------------------------- resultados
async function resultadosView(id) {
  const provas = await api.get('/api/provas');
  const picker = h(
    'select',
    {
      'aria-label': 'Prova',
      onchange: (e) => (location.hash = e.target.value ? `#/resultados/${e.target.value}` : '#/resultados'),
    },
    h('option', { value: '' }, 'Escolha uma prova…'),
    provas.map((p) => h('option', { value: p.id, selected: p.id === id }, `${p.titulo}${p.serie ? ` — ${p.serie}` : ''}`)),
  );
  const head = h('div', { class: 'page-head' }, h('h1', {}, 'Resultados'), h('div', { style: 'min-width:240px' }, picker));
  if (!id) return { active: '#/resultados', nodes: [head, h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Escolha uma prova para ver as notas.'))] };

  const prova = provas.find((p) => p.id === id);
  if (!prova) return { active: '#/resultados', nodes: [head, h('div', { class: 'notice bad' }, 'Prova não encontrada.')] };
  const res = await api.get(`/api/provas/${id}/resultados`);

  const media = res.length ? res.reduce((s, r) => s + r.nota, 0) / res.length : 0;
  const maior = res.length ? Math.max(...res.map((r) => r.nota)) : 0;
  const menor = res.length ? Math.min(...res.map((r) => r.nota)) : 0;

  // % de acerto por questão (ajuda o professor a ver o que a turma errou)
  const porQ = prova.gabarito.map((g, i) => {
    if (!res.length) return 0;
    const ok = res.filter((r) => prova.anuladas.includes(i) || r.respostas[i] === g).length;
    return Math.round((ok / res.length) * 100);
  });

  return {
    active: '#/resultados',
    nodes: [
      head,
      h('div', { class: 'stats' }, stat(res.length, 'Corrigidas'), stat(fmtNota(media), 'Média'), stat(fmtNota(maior), 'Maior nota'), stat(fmtNota(menor), 'Menor nota')),
      h(
        'div',
        { class: 'card' },
        h('div', { class: 'row between', style: 'margin-bottom:8px' }, h('h2', { style: 'margin:0' }, prova.titulo), h('a', { class: 'btn small secondary', href: `/api/provas/${id}/resultados.csv` }, 'Baixar CSV (Excel)')),
        res.length
          ? h(
              'div',
              { class: 'table-wrap' },
              h(
                'table',
                {},
                h('thead', {}, h('tr', {}, h('th', {}, 'Aluno'), h('th', {}, 'Turma'), h('th', { class: 'num' }, 'Acertos'), h('th', { class: 'num' }, 'Nota'), h('th', {}, 'Lançado'), h('th', {}))),
                h(
                  'tbody',
                  {},
                  res.map((r) =>
                    h(
                      'tr',
                      {},
                      h('td', {}, r.alunoNome),
                      h('td', {}, r.turma),
                      h('td', { class: 'num' }, `${r.acertos}/${r.total}`),
                      h('td', { class: 'num' }, h('b', {}, fmtNota(r.nota))),
                      h('td', { class: 'small muted' }, `${fmtData(r.lancadoEm)} · ${r.lancadoPor}`, r.origem === 'manual' ? ' · corrigido à mão' : ''),
                      h(
                        'td',
                        { class: 'num' },
                        h(
                          'button',
                          {
                            class: 'btn small danger',
                            onclick: async () => {
                              if (!(await confirmDialog(`Apagar a nota de ${r.alunoNome}?`, 'Apagar'))) return;
                              await api.del(`/api/resultados/${r.id}`).catch((ex) => toast(ex.message, 'bad'));
                              render();
                            },
                          },
                          'Apagar',
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            )
          : h('p', { class: 'muted' }, 'Ainda não há provas corrigidas.'),
      ),
      res.length > 0 &&
        h(
          'div',
          { class: 'card' },
          h('h2', {}, 'Acerto por questão'),
          h(
            'div',
            { class: 'table-wrap' },
            h(
              'table',
              {},
              h('tbody', {}, porQ.map((pct, i) => h('tr', {}, h('td', { style: 'width:60px' }, `Q${String(i + 1).padStart(2, '0')}`), h('td', { style: 'width:50px' }, prova.anuladas.includes(i) ? 'anul.' : prova.gabarito[i]), h('td', {}, h('div', { class: 'bar' }, h('i', { style: `width:${pct}%` }))), h('td', { class: 'num', style: 'width:60px' }, `${pct}%`)))),
            ),
          ),
        ),
    ],
  };
}
const stat = (v, l) => h('div', { class: 'stat' }, h('b', {}, String(v)), h('span', {}, l));

// ---------------------------------------------------------------- usuários (inspetor)
async function usuariosView() {
  const users = await api.get('/api/usuarios');
  const f = { nome: h('input', { type: 'text', id: 'un', required: true }), usuario: h('input', { type: 'text', id: 'uu', autocapitalize: 'none', required: true }), senha: h('input', { type: 'password', id: 'us', autocomplete: 'new-password', required: true }), papel: h('select', { id: 'up' }, h('option', { value: 'professor' }, 'Professor'), h('option', { value: 'inspetor' }, 'Inspetor (gerencia usuários)')) };
  const atual = h('input', { type: 'password', id: 'sa', autocomplete: 'current-password' });
  const nova = h('input', { type: 'password', id: 'sn', autocomplete: 'new-password' });
  return {
    active: '#/usuarios',
    nodes: [
      h('div', { class: 'page-head' }, h('h1', {}, 'Usuários')),
      h(
        'div',
        { class: 'card' },
        h('h2', {}, 'Quem tem acesso'),
        h(
          'div',
          { class: 'table-wrap' },
          h(
            'table',
            {},
            h('thead', {}, h('tr', {}, h('th', {}, 'Nome'), h('th', {}, 'Usuário'), h('th', {}, 'Papel'), h('th', {}))),
            h(
              'tbody',
              {},
              users.map((u) =>
                h(
                  'tr',
                  {},
                  h('td', {}, u.nome),
                  h('td', {}, u.usuario),
                  h('td', {}, u.papel === 'inspetor' ? 'Inspetor' : 'Professor'),
                  h(
                    'td',
                    { class: 'num' },
                    u.id !== me.id &&
                      h(
                        'button',
                        {
                          class: 'btn small danger',
                          onclick: async () => {
                            if (!(await confirmDialog(`Remover o acesso de ${u.nome}?`, 'Remover'))) return;
                            await api.del(`/api/usuarios/${u.id}`).catch((ex) => toast(ex.message, 'bad'));
                            render();
                          },
                        },
                        'Remover',
                      ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
      h(
        'div',
        { class: 'card' },
        h('h2', {}, 'Adicionar professor ou inspetor'),
        h(
          'form',
          {
            onsubmit: async (e) => {
              e.preventDefault();
              try {
                await api.post('/api/usuarios', { nome: f.nome.value, usuario: f.usuario.value, senha: f.senha.value, papel: f.papel.value });
                toast('Usuário criado.', 'ok');
                render();
              } catch (ex) {
                toast(ex.message, 'bad');
              }
            },
          },
          h('div', { class: 'fields' }, h('div', {}, h('label', { for: 'un' }, 'Nome'), f.nome), h('div', {}, h('label', { for: 'uu' }, 'Usuário (login)'), f.usuario), h('div', {}, h('label', { for: 'us' }, 'Senha inicial (mín. 8)'), f.senha), h('div', {}, h('label', { for: 'up' }, 'Papel'), f.papel)),
          h('button', { class: 'btn', type: 'submit', style: 'margin-top:12px' }, 'Criar usuário'),
        ),
      ),
      h(
        'div',
        { class: 'card' },
        h('h2', {}, 'Trocar minha senha'),
        h(
          'form',
          {
            onsubmit: async (e) => {
              e.preventDefault();
              try {
                await api.post('/api/me/senha', { atual: atual.value, nova: nova.value });
                atual.value = nova.value = '';
                toast('Senha alterada.', 'ok');
              } catch (ex) {
                toast(ex.message, 'bad');
              }
            },
          },
          h('div', { class: 'fields' }, h('div', {}, h('label', { for: 'sa' }, 'Senha atual'), atual), h('div', {}, h('label', { for: 'sn' }, 'Nova senha (mín. 8)'), nova)),
          h('button', { class: 'btn secondary', type: 'submit', style: 'margin-top:12px' }, 'Alterar senha'),
        ),
      ),
    ],
  };
}

// ---------------------------------------------------------------- roteador
async function render() {
  if (cleanup) {
    cleanup();
    cleanup = null;
  }
  if (!me) {
    try {
      me = (await api.get('/api/me')).usuario;
    } catch (ex) {
      return loginView(ex.status === 401);
    }
  }
  const [, a, b] = location.hash.split('/'); // #/provas/ID
  try {
    let view;
    if (!a || a === 'login') {
      location.hash = '#/provas';
      return;
    }
    if (a === 'provas') view = b ? await provaEditView(b) : await provasView();
    else if (a === 'folha') view = await folhaView(b);
    else if (a === 'alunos') view = await alunosView();
    else if (a === 'resultados') view = await resultadosView(b);
    else if (a === 'usuarios' && me.papel === 'inspetor') view = await usuariosView();
    else if (a === 'escanear') {
      const sv = await scanView(b);
      cleanup = sv.cleanup;
      view = { active: '#/escanear', nodes: sv.nodes };
    } else view = { active: '', nodes: [h('div', { class: 'card' }, h('h1', {}, 'Página não encontrada'), h('a', { href: '#/provas' }, 'Voltar ao início'))] };
    mount(root, shell(view.nodes, view.active));
    window.scrollTo(0, 0);
    view.after?.();
  } catch (ex) {
    if (ex.status === 401) return;
    mount(root, shell([h('div', { class: 'notice bad' }, ex.message || 'Algo deu errado.'), h('a', { href: '#/provas' }, 'Voltar')], ''));
  }
}

window.addEventListener('hashchange', render);
render();
