// Armazenamento em arquivo JSON (v1).
//
// Simples de propósito: dá para rodar em qualquer lugar sem banco de dados.
// Quando o volume crescer, troque este módulo por SQLite/Postgres mantendo
// a mesma interface (load / read / mutate) — o resto do servidor não muda.

import fs from 'node:fs';
import path from 'node:path';

const EMPTY = { users: [], provas: [], alunos: [], resultados: [] };

export class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'dados.json');
    this.data = structuredClone(EMPTY);
    this.queue = Promise.resolve();
  }

  load() {
    fs.mkdirSync(this.dir, { recursive: true });
    if (fs.existsSync(this.file)) {
      this.data = { ...structuredClone(EMPTY), ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
    } else {
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    }
  }

  /** Acesso somente-leitura. Não altere o objeto retornado. */
  read() {
    return this.data;
  }

  /** Altera os dados e grava em disco de forma atômica (tmp + rename), uma gravação por vez. */
  mutate(fn) {
    const result = fn(this.data);
    this.queue = this.queue.then(() => {
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    });
    return result;
  }

  flush() {
    return this.queue;
  }
}
