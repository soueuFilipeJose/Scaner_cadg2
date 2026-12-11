import test from 'node:test';
import assert from 'node:assert/strict';
import { readSheet } from '../public/js/scanner-core.js';
import { OPTIONS } from '../public/js/layout.js';
import { renderPhoto, tiltedCorners, mulberry32 } from './render.js';

function randomAnswers(n, seed) {
  const r = mulberry32(seed);
  return Array.from({ length: n }, () => OPTIONS[Math.floor(r() * 5)]);
}

function check(label, answers, photoOpts, readOpts = {}) {
  test(label, () => {
    const photo = renderPhoto(answers, photoOpts);
    const res = readSheet(photo.data, photo.width, photo.height, { numQuestions: answers.length, ...readOpts });
    assert.equal(res.ok, true, res.message);
    const want = answers.map((a) => (a == null ? null : Array.isArray(a) ? '*' : a));
    assert.deepEqual(res.answers, want);
  });
}

const A30 = randomAnswers(30, 7);

check('folha reta, bem iluminada', A30, { seed: 1 });
check('girada 8°', A30, { seed: 2, corners: tiltedCorners(1200, 900, { rot: 8 }) });
check('girada -12° com perspectiva', A30, { seed: 3, corners: tiltedCorners(1200, 900, { rot: -12, perspective: 0.08 }) });
check('de cabeça para baixo (180°)', A30, { seed: 4, corners: tiltedCorners(1200, 900, { rot: 180 }) });
check('com sombra forte e ruído', A30, { seed: 5, shade: 0.45, noise: 14 });
check('marcação leve (caneta fraca)', A30, { seed: 6, fill: 0.55 });
check('menos questões (20)', randomAnswers(20, 9), { seed: 8 });

test('branco e dupla marcação são identificados', () => {
  const a = randomAnswers(30, 11);
  a[2] = null; // branco
  a[9] = ['B', 'D']; // dupla
  a[20] = null;
  const photo = renderPhoto(a, { seed: 12, corners: tiltedCorners(1200, 900, { rot: 5 }) });
  const res = readSheet(photo.data, photo.width, photo.height, { numQuestions: 30 });
  assert.equal(res.ok, true);
  assert.equal(res.answers[2], null);
  assert.equal(res.flags[2], 'branco');
  assert.equal(res.answers[9], '*');
  assert.equal(res.flags[9], 'dupla');
  assert.equal(res.flags[20], 'branco');
  assert.equal(res.answers[0], a[0]);
});

test('folha toda em branco não vira resposta', () => {
  const photo = renderPhoto(Array(30).fill(null), { seed: 13 });
  const res = readSheet(photo.data, photo.width, photo.height, { numQuestions: 30 });
  assert.equal(res.ok, true);
  assert.ok(res.answers.every((x) => x === null));
});

test('sem a folha na imagem → pede para enquadrar', () => {
  const w = 600;
  const h = 450;
  const data = new Uint8ClampedArray(w * h * 4).fill(200);
  const res = readSheet(data, w, h, { numQuestions: 30 });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'markers');
});
