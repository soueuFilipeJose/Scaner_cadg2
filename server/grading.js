// Regras de correção — ficam no servidor para que a nota nunca dependa do navegador.

export const OPTIONS = ['A', 'B', 'C', 'D', 'E'];

/**
 * @param {string[]} gabarito  letras corretas, uma por questão
 * @param {number[]} anuladas  índices (base 0) de questões anuladas — valem ponto para todos
 * @param {(string|null)[]} respostas  'A'..'E' | null (branco) | '*' (dupla marcação)
 *
 * Em branco e dupla marcação contam como erro (a própria folha diz que serão anuladas).
 */
export function grade(gabarito, anuladas, respostas) {
  const n = gabarito.length;
  const nulls = new Set(anuladas || []);
  let acertos = 0;
  const detalhe = [];
  for (let i = 0; i < n; i++) {
    const ok = nulls.has(i) || (OPTIONS.includes(respostas[i]) && respostas[i] === gabarito[i]);
    if (ok) acertos++;
    detalhe.push(ok);
  }
  const nota = n ? Math.round((acertos / n) * 1000) / 100 : 0; // 0..10 com 2 casas
  return { acertos, total: n, nota, detalhe };
}

export function validAnswers(arr, n) {
  return Array.isArray(arr) && arr.length === n && arr.every((a) => a === null || a === '*' || OPTIONS.includes(a));
}
