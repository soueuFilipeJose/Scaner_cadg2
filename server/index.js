// Servidor do Gabarito Scanner — API + arquivos estáticos.

import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Store } from './store.js';
import { Sessions, LoginLimiter, hashPassword, verifyPassword, randomPassword, parseCookies } from './auth.js';
import { grade, validAnswers, OPTIONS } from './grading.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const COOKIE = 'gs_sid';
const MAX_Q = 30;

export function createApp({ store }) {
  const sessions = new Sessions();
  const limiter = new LoginLimiter();
  const app = express();
  if (process.env.TRUST_PROXY) app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // ---- cabeçalhos de segurança
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    // câmera liberada só para a própria origem
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
    );
    next();
  });

  app.use(express.json({ limit: '200kb' }));

  // ---- proteção CSRF: cookie SameSite=Strict + verificação de Origin
  app.use('/api', (req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const origin = req.headers.origin;
      if (origin) {
        let host;
        try {
          host = new URL(origin).host;
        } catch {
          host = null;
        }
        if (host !== req.headers.host) return res.status(403).json({ erro: 'Origem não permitida.' });
      }
    }
    next();
  });

  // ---- sessão
  app.use('/api', (req, res, next) => {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    const s = sessions.get(token);
    if (s) {
      const user = store.read().users.find((u) => u.id === s.userId);
      if (user) {
        req.user = user;
        req.sessionToken = token;
      }
    }
    next();
  });

  const needAuth = (req, res, next) => (req.user ? next() : res.status(401).json({ erro: 'Faça login para continuar.' }));
  const needInspetor = (req, res, next) =>
    req.user?.papel === 'inspetor' ? next() : res.status(403).json({ erro: 'Apenas inspetores podem fazer isso.' });

  const publicUser = (u) => ({ id: u.id, nome: u.nome, usuario: u.usuario, papel: u.papel });
  const clean = (v, max = 120) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);

  // ======================= AUTH =======================
  app.post('/api/login', (req, res) => {
    const usuario = clean(req.body?.usuario, 60).toLowerCase();
    const senha = String(req.body?.senha ?? '');
    const ip = req.ip;
    if (limiter.isLocked(ip, usuario)) {
      return res.status(429).json({ erro: 'Muitas tentativas. Aguarde 15 minutos e tente de novo.' });
    }
    const user = store.read().users.find((u) => u.usuario === usuario);
    // verifica sempre (mesmo sem usuário) para não vazar, pelo tempo, se o login existe
    const ok = verifyPassword(senha, user?.senhaHash ?? 'scrypt$00$00') && !!user;
    if (!ok) {
      limiter.fail(ip, usuario);
      return res.status(401).json({ erro: 'Usuário ou senha incorretos.' });
    }
    limiter.success(ip, usuario);
    const token = sessions.create(user.id);
    const secure = req.secure || process.env.COOKIE_SECURE === '1';
    res.setHeader(
      'Set-Cookie',
      `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${sessions.ttlSeconds()}${secure ? '; Secure' : ''}`,
    );
    res.json({ usuario: publicUser(user) });
  });

  app.post('/api/logout', (req, res) => {
    sessions.destroy(req.sessionToken);
    res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
    res.json({ ok: true });
  });

  app.get('/api/me', (req, res) => {
    if (!req.user) return res.status(401).json({ erro: 'Não autenticado.' });
    res.json({ usuario: publicUser(req.user) });
  });

  app.post('/api/me/senha', needAuth, (req, res) => {
    const { atual, nova } = req.body ?? {};
    if (!verifyPassword(String(atual ?? ''), req.user.senhaHash)) return res.status(400).json({ erro: 'Senha atual incorreta.' });
    if (String(nova ?? '').length < 8) return res.status(400).json({ erro: 'A nova senha precisa ter pelo menos 8 caracteres.' });
    store.mutate((d) => {
      d.users.find((u) => u.id === req.user.id).senhaHash = hashPassword(String(nova));
    });
    res.json({ ok: true });
  });

  // ======================= USUÁRIOS (inspetor) =======================
  app.get('/api/usuarios', needAuth, needInspetor, (req, res) => {
    res.json(store.read().users.map(publicUser));
  });

  app.post('/api/usuarios', needAuth, needInspetor, (req, res) => {
    const nome = clean(req.body?.nome);
    const usuario = clean(req.body?.usuario, 60).toLowerCase();
    const senha = String(req.body?.senha ?? '');
    const papel = req.body?.papel === 'inspetor' ? 'inspetor' : 'professor';
    if (!nome || !/^[a-z0-9._-]{3,40}$/.test(usuario)) return res.status(400).json({ erro: 'Informe o nome e um usuário (3–40 letras minúsculas, números, . _ -).' });
    if (senha.length < 8) return res.status(400).json({ erro: 'A senha precisa ter pelo menos 8 caracteres.' });
    if (store.read().users.some((u) => u.usuario === usuario)) return res.status(409).json({ erro: 'Esse usuário já existe.' });
    const user = { id: crypto.randomUUID(), nome, usuario, papel, senhaHash: hashPassword(senha), criadoEm: new Date().toISOString() };
    store.mutate((d) => d.users.push(user));
    res.status(201).json(publicUser(user));
  });

  app.delete('/api/usuarios/:id', needAuth, needInspetor, (req, res) => {
    if (req.params.id === req.user.id) return res.status(400).json({ erro: 'Você não pode remover a si mesmo.' });
    const found = store.mutate((d) => {
      const i = d.users.findIndex((u) => u.id === req.params.id);
      if (i < 0) return false;
      d.users.splice(i, 1);
      return true;
    });
    if (!found) return res.status(404).json({ erro: 'Usuário não encontrado.' });
    sessions.destroyAllFor(req.params.id);
    res.json({ ok: true });
  });

  // ======================= ALUNOS =======================
  const alunoFrom = (b) => ({ nome: clean(b?.nome), turma: clean(b?.turma, 30), matricula: clean(b?.matricula, 30) });

  app.get('/api/alunos', needAuth, (req, res) => {
    res.json(store.read().alunos.slice().sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')));
  });

  app.post('/api/alunos', needAuth, (req, res) => {
    const a = alunoFrom(req.body);
    if (!a.nome) return res.status(400).json({ erro: 'Informe o nome do aluno.' });
    const aluno = { id: crypto.randomUUID(), ...a };
    store.mutate((d) => d.alunos.push(aluno));
    res.status(201).json(aluno);
  });

  // Importa uma lista: [{nome, turma, matricula}]
  app.post('/api/alunos/importar', needAuth, (req, res) => {
    const lista = Array.isArray(req.body?.alunos) ? req.body.alunos.slice(0, 2000) : [];
    const novos = lista.map(alunoFrom).filter((a) => a.nome);
    if (!novos.length) return res.status(400).json({ erro: 'Nenhum aluno válido na lista.' });
    const criados = store.mutate((d) => {
      const out = [];
      for (const a of novos) {
        const dup = d.alunos.some((x) => x.nome.toLowerCase() === a.nome.toLowerCase() && x.turma.toLowerCase() === a.turma.toLowerCase());
        if (dup) continue;
        const aluno = { id: crypto.randomUUID(), ...a };
        d.alunos.push(aluno);
        out.push(aluno);
      }
      return out;
    });
    res.status(201).json({ criados: criados.length, ignorados: novos.length - criados.length });
  });

  app.put('/api/alunos/:id', needAuth, (req, res) => {
    const a = alunoFrom(req.body);
    if (!a.nome) return res.status(400).json({ erro: 'Informe o nome do aluno.' });
    const updated = store.mutate((d) => {
      const al = d.alunos.find((x) => x.id === req.params.id);
      if (!al) return null;
      Object.assign(al, a);
      return al;
    });
    if (!updated) return res.status(404).json({ erro: 'Aluno não encontrado.' });
    res.json(updated);
  });

  app.delete('/api/alunos/:id', needAuth, (req, res) => {
    const found = store.mutate((d) => {
      const i = d.alunos.findIndex((x) => x.id === req.params.id);
      if (i < 0) return false;
      d.alunos.splice(i, 1);
      d.resultados = d.resultados.filter((r) => r.alunoId !== req.params.id);
      return true;
    });
    if (!found) return res.status(404).json({ erro: 'Aluno não encontrado.' });
    res.json({ ok: true });
  });

  // ======================= PROVAS (gabaritos) =======================
  function provaFrom(b) {
    const numQuestoes = Math.max(1, Math.min(MAX_Q, Math.floor(Number(b?.numQuestoes)) || 0));
    const gabarito = Array.isArray(b?.gabarito) ? b.gabarito.slice(0, numQuestoes) : [];
    while (gabarito.length < numQuestoes) gabarito.push(null);
    const anuladas = [...new Set((Array.isArray(b?.anuladas) ? b.anuladas : []).map(Number))].filter((i) => Number.isInteger(i) && i >= 0 && i < numQuestoes);
    return {
      titulo: clean(b?.titulo, 60),
      serie: clean(b?.serie, 40),
      disciplina: clean(b?.disciplina, 60),
      numQuestoes,
      gabarito: gabarito.map((g) => (OPTIONS.includes(g) ? g : null)),
      anuladas,
    };
  }

  const provaCompleta = (p) => p.gabarito.every((g, i) => g || p.anuladas.includes(i));
  const provaView = (p, d = store.read()) => ({ ...p, completa: provaCompleta(p), corrigidas: d.resultados.filter((r) => r.provaId === p.id).length });

  app.get('/api/provas', needAuth, (req, res) => {
    const d = store.read();
    res.json(d.provas.slice().sort((a, b) => b.criadoEm.localeCompare(a.criadoEm)).map((p) => provaView(p, d)));
  });

  app.get('/api/provas/:id', needAuth, (req, res) => {
    const p = store.read().provas.find((x) => x.id === req.params.id);
    if (!p) return res.status(404).json({ erro: 'Prova não encontrada.' });
    res.json(provaView(p));
  });

  app.post('/api/provas', needAuth, (req, res) => {
    const p = provaFrom(req.body);
    if (!p.titulo) return res.status(400).json({ erro: 'Dê um título à prova (ex.: AV 25).' });
    const prova = { id: crypto.randomUUID(), ...p, publicada: false, criadoPor: req.user.id, criadoPorNome: req.user.nome, criadoEm: new Date().toISOString() };
    store.mutate((d) => d.provas.push(prova));
    res.status(201).json(provaView(prova));
  });

  // Recalcula as notas já lançadas sempre que o gabarito muda.
  function regrade(d, prova) {
    for (const r of d.resultados.filter((x) => x.provaId === prova.id)) {
      const resp = r.respostas.slice(0, prova.numQuestoes);
      while (resp.length < prova.numQuestoes) resp.push(null);
      r.respostas = resp;
      Object.assign(r, pickGrade(grade(prova.gabarito, prova.anuladas, resp)));
    }
  }
  const pickGrade = (g) => ({ acertos: g.acertos, total: g.total, nota: g.nota });

  app.put('/api/provas/:id', needAuth, (req, res) => {
    const p = provaFrom(req.body);
    if (!p.titulo) return res.status(400).json({ erro: 'Dê um título à prova.' });
    const result = store.mutate((d) => {
      const prova = d.provas.find((x) => x.id === req.params.id);
      if (!prova) return null;
      Object.assign(prova, p);
      if (prova.publicada && !provaCompleta(prova)) prova.publicada = false; // gabarito incompleto volta a rascunho
      regrade(d, prova);
      return prova;
    });
    if (!result) return res.status(404).json({ erro: 'Prova não encontrada.' });
    res.json(provaView(result));
  });

  app.post('/api/provas/:id/publicar', needAuth, (req, res) => {
    const publicar = req.body?.publicar !== false;
    let status = 200;
    let body;
    store.mutate((d) => {
      const prova = d.provas.find((x) => x.id === req.params.id);
      if (!prova) {
        status = 404;
        body = { erro: 'Prova não encontrada.' };
      } else if (publicar && !provaCompleta(prova)) {
        status = 400;
        body = { erro: 'Preencha o gabarito de todas as questões (ou anule as que sobrarem) antes de publicar.' };
      } else {
        prova.publicada = publicar;
        body = provaView(prova, d);
      }
    });
    res.status(status).json(body);
  });

  app.delete('/api/provas/:id', needAuth, (req, res) => {
    const found = store.mutate((d) => {
      const i = d.provas.findIndex((x) => x.id === req.params.id);
      if (i < 0) return false;
      const p = d.provas[i];
      if (req.user.papel !== 'inspetor' && p.criadoPor !== req.user.id) return 'forbidden';
      d.provas.splice(i, 1);
      d.resultados = d.resultados.filter((r) => r.provaId !== req.params.id);
      return true;
    });
    if (found === 'forbidden') return res.status(403).json({ erro: 'Só quem criou a prova (ou um inspetor) pode excluí-la.' });
    if (!found) return res.status(404).json({ erro: 'Prova não encontrada.' });
    res.json({ ok: true });
  });

  // ======================= RESULTADOS =======================
  const resultadoView = (r, d = store.read()) => {
    const aluno = d.alunos.find((a) => a.id === r.alunoId);
    return { ...r, alunoNome: aluno?.nome ?? '(removido)', turma: aluno?.turma ?? '' };
  };

  // Lança (ou substitui) o resultado de um aluno. A nota é SEMPRE calculada aqui.
  app.post('/api/provas/:id/resultados', needAuth, (req, res) => {
    const d0 = store.read();
    const prova = d0.provas.find((x) => x.id === req.params.id);
    if (!prova) return res.status(404).json({ erro: 'Prova não encontrada.' });
    if (!prova.publicada) return res.status(409).json({ erro: 'O gabarito desta prova ainda não foi publicado.' });
    const aluno = d0.alunos.find((a) => a.id === req.body?.alunoId);
    if (!aluno) return res.status(400).json({ erro: 'Selecione o aluno antes de escanear.' });
    const respostas = req.body?.respostas;
    if (!validAnswers(respostas, prova.numQuestoes)) return res.status(400).json({ erro: 'Respostas inválidas para esta prova.' });

    const g = grade(prova.gabarito, prova.anuladas, respostas);
    const origem = req.body?.origem === 'manual' ? 'manual' : 'scanner';
    const resultado = store.mutate((d) => {
      let r = d.resultados.find((x) => x.provaId === prova.id && x.alunoId === aluno.id);
      const base = { respostas, ...pickGrade(g), origem, lancadoPor: req.user.nome, lancadoEm: new Date().toISOString() };
      if (r) Object.assign(r, base);
      else {
        r = { id: crypto.randomUUID(), provaId: prova.id, alunoId: aluno.id, ...base };
        d.resultados.push(r);
      }
      return r;
    });
    res.status(201).json({ ...resultadoView(resultado), detalhe: g.detalhe });
  });

  app.get('/api/provas/:id/resultados', needAuth, (req, res) => {
    const d = store.read();
    if (!d.provas.some((p) => p.id === req.params.id)) return res.status(404).json({ erro: 'Prova não encontrada.' });
    res.json(
      d.resultados
        .filter((r) => r.provaId === req.params.id)
        .map((r) => resultadoView(r, d))
        .sort((a, b) => a.alunoNome.localeCompare(b.alunoNome, 'pt-BR')),
    );
  });

  app.delete('/api/resultados/:id', needAuth, (req, res) => {
    const found = store.mutate((d) => {
      const i = d.resultados.findIndex((r) => r.id === req.params.id);
      if (i < 0) return false;
      d.resultados.splice(i, 1);
      return true;
    });
    if (!found) return res.status(404).json({ erro: 'Resultado não encontrado.' });
    res.json({ ok: true });
  });

  // CSV para abrir no Excel (BOM + ponto e vírgula; neutraliza fórmulas).
  app.get('/api/provas/:id/resultados.csv', needAuth, (req, res) => {
    const d = store.read();
    const prova = d.provas.find((p) => p.id === req.params.id);
    if (!prova) return res.status(404).json({ erro: 'Prova não encontrada.' });
    const cell = (v) => {
      let s = String(v ?? '');
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return `"${s.replace(/"/g, '""')}"`;
    };
    const head = ['Aluno', 'Turma', 'Acertos', 'Total', 'Nota', ...prova.gabarito.map((_, i) => `Q${i + 1}`)];
    const lines = [head.map(cell).join(';')];
    for (const r of d.resultados.filter((x) => x.provaId === prova.id).map((x) => resultadoView(x, d)).sort((a, b) => a.alunoNome.localeCompare(b.alunoNome, 'pt-BR'))) {
      lines.push(
        [r.alunoNome, r.turma, r.acertos, r.total, String(r.nota).replace('.', ','), ...r.respostas.map((a) => (a === null ? '-' : a === '*' ? 'DUPLA' : a))].map(cell).join(';'),
      );
    }
    const safe = prova.titulo.replace(/[^\p{L}\p{N}._-]+/gu, '_');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="resultados-${safe}.csv"`);
    res.send(`﻿${lines.join('\r\n')}`);
  });

  app.use('/api', (req, res) => res.status(404).json({ erro: 'Rota não encontrada.' }));

  // ======================= ESTÁTICOS =======================
  // O front-end é uma SPA: a casca (HTML/JS/CSS) é pública, mas NÃO contém dado algum;
  // tudo que importa (gabaritos, alunos, notas) só sai da API, atrás do login.
  const assets = path.join(__dirname, '..', 'public');
  app.use('/public', express.static(assets, { index: false }));
  app.use(express.static(assets, { index: false })); // mantém os endereços de recursos existentes
  app.get(['/', '/index.html'], (req, res) => res.sendFile(path.join(__dirname, '..', 'index.html')));

  return app;
}

// ---- inicialização
function bootstrap() {
  const store = new Store(DATA_DIR);
  store.load();
  if (!store.read().users.length) {
    const usuario = (process.env.ADMIN_USER || 'admin').toLowerCase();
    const senha = process.env.ADMIN_PASSWORD || randomPassword();
    store.mutate((d) =>
      d.users.push({ id: crypto.randomUUID(), nome: 'Administrador', usuario, papel: 'inspetor', senhaHash: hashPassword(senha), criadoEm: new Date().toISOString() }),
    );
    console.log('\n  Primeiro acesso — usuário inspetor criado:');
    console.log(`    usuário: ${usuario}`);
    console.log(`    senha:   ${process.env.ADMIN_PASSWORD ? '(a definida em ADMIN_PASSWORD)' : senha}`);
    console.log('  Troque a senha depois de entrar.\n');
  }
  const app = createApp({ store });
  app.listen(PORT, () => console.log(`Gabarito Scanner em http://localhost:${PORT}`));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) bootstrap();
