import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Store } from '../server/store.js';
import { createApp } from '../server/index.js';
import { hashPassword } from '../server/auth.js';
import { grade } from '../server/grading.js';

let server;
let base;
let dir;
let store;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-test-'));
  store = new Store(dir);
  store.load();
  store.mutate((d) => {
    d.users.push({ id: crypto.randomUUID(), nome: 'Inspetora', usuario: 'insp', papel: 'inspetor', senhaHash: hashPassword('senha-insp-1'), criadoEm: '' });
    d.users.push({ id: crypto.randomUUID(), nome: 'Bloqueada', usuario: 'bloq', papel: 'professor', senhaHash: hashPassword('senha-bloq-123'), criadoEm: '' });
    d.users.push({ id: crypto.randomUUID(), nome: 'Prof. Ana', usuario: 'ana', papel: 'professor', senhaHash: hashPassword('senha-ana-123'), criadoEm: '' });
  });
  const app = createApp({ store });
  await new Promise((r) => (server = app.listen(0, '127.0.0.1', r)));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await store.flush();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function client() {
  let cookie = '';
  const call = async (method, url, body, headers = {}) => {
    const res = await fetch(base + url, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* csv etc. */
    }
    return { status: res.status, json, text, headers: res.headers };
  };
  return { call, cookie: () => cookie, login: (u, p) => call('POST', '/api/login', { usuario: u, senha: p }) };
}

test('nota: acertos, branco, dupla e anuladas', () => {
  const g = grade(['A', 'B', 'C', 'D'], [3], ['A', 'X', null, '*']);
  // Q1 certa; Q2 errada ('X' inválida nunca chega aqui); Q3 branco; Q4 anulada → ponto
  assert.equal(g.acertos, 2);
  assert.equal(g.nota, 5);
  assert.deepEqual(g.detalhe, [true, false, false, true]);
});

test('rotas protegidas exigem login', async () => {
  const c = await client();
  for (const [m, u] of [['GET', '/api/provas'], ['GET', '/api/alunos'], ['GET', '/api/usuarios'], ['POST', '/api/provas'], ['GET', '/api/provas/x/resultados.csv']]) {
    const r = await c.call(m, u, m === 'POST' ? {} : undefined);
    assert.equal(r.status, 401, `${m} ${u}`);
  }
});

test('login errado é recusado e bloqueia após 5 tentativas', async () => {
  const c = await client();
  for (let i = 0; i < 5; i++) assert.equal((await c.login('bloq', 'errada')).status, 401);
  assert.equal((await c.login('bloq', 'senha-bloq-123')).status, 429); // bloqueada mesmo com a senha certa
});

test('CSRF: origem diferente é recusada', async () => {
  const c = await client();
  const r = await c.call('POST', '/api/login', { usuario: 'insp', senha: 'senha-insp-1' }, { Origin: 'https://site-malicioso.example' });
  assert.equal(r.status, 403);
});

test('fluxo completo: prova → publicar → aluno → resultado → recálculo → CSV', async () => {
  const c = await client();
  const lg = await c.login('insp', 'senha-insp-1');
  assert.equal(lg.status, 200);
  assert.match(lg.headers.get('set-cookie'), /HttpOnly/);
  assert.match(lg.headers.get('set-cookie'), /SameSite=Strict/);

  // gabarito incompleto não publica
  let r = await c.call('POST', '/api/provas', { titulo: 'AV 25', serie: '9º ANO', numQuestoes: 4, gabarito: ['A', 'B', null, 'D'] });
  assert.equal(r.status, 201);
  const prova = r.json;
  assert.equal(prova.publicada, false);
  r = await c.call('POST', `/api/provas/${prova.id}/publicar`, {});
  assert.equal(r.status, 400);

  // sem publicar, não aceita resultado
  r = await c.call('POST', '/api/alunos', { nome: 'Maria Souza', turma: '9º A' });
  const maria = r.json;
  r = await c.call('POST', `/api/provas/${prova.id}/resultados`, { alunoId: maria.id, respostas: ['A', 'B', 'C', 'D'] });
  assert.equal(r.status, 409);

  // completa e publica
  r = await c.call('PUT', `/api/provas/${prova.id}`, { titulo: 'AV 25', serie: '9º ANO', numQuestoes: 4, gabarito: ['A', 'B', 'C', 'D'] });
  assert.equal(r.status, 200);
  assert.equal(r.json.completa, true);
  r = await c.call('POST', `/api/provas/${prova.id}/publicar`, {});
  assert.equal(r.status, 200);
  assert.equal(r.json.publicada, true);

  // validações
  r = await c.call('POST', `/api/provas/${prova.id}/resultados`, { alunoId: 'nao-existe', respostas: ['A', 'B', 'C', 'D'] });
  assert.equal(r.status, 400);
  r = await c.call('POST', `/api/provas/${prova.id}/resultados`, { alunoId: maria.id, respostas: ['A', 'B', 'Z', 'D'] });
  assert.equal(r.status, 400);
  r = await c.call('POST', `/api/provas/${prova.id}/resultados`, { alunoId: maria.id, respostas: ['A', 'B'] });
  assert.equal(r.status, 400);

  // a nota enviada pelo cliente é ignorada: o servidor calcula
  r = await c.call('POST', `/api/provas/${prova.id}/resultados`, { alunoId: maria.id, respostas: ['A', 'B', null, '*'], nota: 10, acertos: 4 });
  assert.equal(r.status, 201);
  assert.equal(r.json.acertos, 2);
  assert.equal(r.json.nota, 5);
  assert.equal(r.json.alunoNome, 'Maria Souza');

  // reescanear o mesmo aluno substitui (não duplica)
  r = await c.call('POST', `/api/provas/${prova.id}/resultados`, { alunoId: maria.id, respostas: ['A', 'B', 'C', 'D'] });
  assert.equal(r.json.nota, 10);
  r = await c.call('GET', `/api/provas/${prova.id}/resultados`);
  assert.equal(r.json.length, 1);

  // mudar o gabarito recalcula as notas já lançadas
  r = await c.call('PUT', `/api/provas/${prova.id}`, { titulo: 'AV 25', serie: '9º ANO', numQuestoes: 4, gabarito: ['A', 'B', 'C', 'E'] });
  assert.equal(r.status, 200);
  r = await c.call('GET', `/api/provas/${prova.id}/resultados`);
  assert.equal(r.json[0].nota, 7.5);

  // anular uma questão dá o ponto a todos
  r = await c.call('PUT', `/api/provas/${prova.id}`, { titulo: 'AV 25', serie: '9º ANO', numQuestoes: 4, gabarito: ['A', 'B', 'C', 'E'], anuladas: [3] });
  r = await c.call('GET', `/api/provas/${prova.id}/resultados`);
  assert.equal(r.json[0].nota, 10);

  // CSV
  r = await c.call('GET', `/api/provas/${prova.id}/resultados.csv`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/csv/);
  assert.ok(r.text.includes('"Maria Souza"'));
  // fetch descarta o BOM ao decodificar texto; confere os bytes crus (EF BB BF) para o Excel abrir em UTF-8
  const rawRes = await fetch(`${base}/api/provas/${prova.id}/resultados.csv`, { headers: { Cookie: c.cookie() } });
  const raw = new Uint8Array(await rawRes.arrayBuffer());
  assert.deepEqual([...raw.slice(0, 3)], [0xef, 0xbb, 0xbf]);
});

test('professor não gerencia usuários; inspetor sim', async () => {
  const prof = await client();
  await prof.login('ana', 'senha-ana-123');
  assert.equal((await prof.call('GET', '/api/usuarios')).status, 403);
  assert.equal((await prof.call('POST', '/api/usuarios', { nome: 'X', usuario: 'xxx', senha: '12345678' })).status, 403);

  const insp = await client();
  await insp.login('insp', 'senha-insp-1');
  const r = await insp.call('POST', '/api/usuarios', { nome: 'Prof. Bia', usuario: 'bia', senha: 'senha-bia-123', papel: 'professor' });
  assert.equal(r.status, 201);
  assert.equal(r.json.senhaHash, undefined); // nunca expõe hash
  assert.equal((await insp.call('POST', '/api/usuarios', { nome: 'Dup', usuario: 'bia', senha: 'senha-bia-123' })).status, 409);
  assert.equal((await insp.call('POST', '/api/usuarios', { nome: 'Fraca', usuario: 'fraca', senha: '123' })).status, 400);
});

test('logout encerra a sessão', async () => {
  const c = await client();
  await c.login('insp', 'senha-insp-1');
  assert.equal((await c.call('GET', '/api/me')).status, 200);
  await c.call('POST', '/api/logout', {});
  // o cookie foi limpo pelo servidor; reaproveitar o antigo também não deve funcionar
  const again = await c.call('GET', '/api/me');
  assert.equal(again.status, 401);
});

test('o HTML estático não contém dados nem segredos', async () => {
  const res = await fetch(`${base}/`);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.ok(!/senha|gabarito":/i.test(html.replace(/<title>.*?<\/title>/, '')));
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
});

test('a página inicial da raiz carrega os arquivos de interface', async () => {
  const home = await fetch(base + '/');
  const source = await home.text();
  const entry = await fetch(base + '/index.html');
  assert.equal(await entry.text(), source);
  for (const [, url] of source.matchAll(/(?:href|src)="([^"]+)"/g)) {
    const asset = await fetch(new URL(url, home.url));
    assert.equal(asset.status, 200, url);
    assert.doesNotMatch(asset.headers.get('content-type'), /text\/html/);
  }
});
