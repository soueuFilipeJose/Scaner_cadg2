# Gabarito Scanner

Correção automática de gabaritos, feita para o **Colégio Anjo da Guarda** (Bebedouro‑SP).
Professores e inspetores publicam o gabarito correto, escolhem o aluno, fotografam a folha de respostas e a **nota aparece na hora**, já gravada no nome do aluno.

> Versão 1 (protótipo funcional). Veja [Limitações e próximos passos](#limitações-e-próximos-passos).

## Como rodar

Requer Node.js 20+ e um servidor com disco persistente para guardar alunos e notas. O GitHub Pages pode exibir a tela inicial, mas a autenticação e a correção exigem o servidor Node.js.

```bash
npm install
npm start            # http://localhost:3000
```

No primeiro start o servidor cria um usuário **inspetor** e imprime a senha no terminal. Para escolher você mesmo:

```bash
ADMIN_USER=coordenacao ADMIN_PASSWORD='uma-senha-forte' npm start
```

| Variável | Para quê | Padrão |
|---|---|---|
| `PORT` | porta HTTP | `3000` |
| `DATA_DIR` | onde fica `dados.json` | `./data` |
| `ADMIN_USER` / `ADMIN_PASSWORD` | primeiro inspetor (só usado se ainda não há usuários) | `admin` / senha aleatória |
| `TRUST_PROXY=1` | atrás de proxy reverso (Nginx, Render, Fly…) | desligado |
| `COOKIE_SECURE=1` | força cookie `Secure` | automático em HTTPS |

> **A câmera do celular só funciona em HTTPS** (ou `localhost`). Em produção, publique atrás de HTTPS. Sem HTTPS ainda dá para usar o botão "Enviar foto".

## Fluxo de uso

1. **Alunos** → cadastre ou cole a lista (`nome;turma;matrícula`).
2. **Provas e gabaritos** → *Nova prova*, marque a alternativa correta de cada questão (e *anular* se precisar) → **Publicar gabarito**.
3. **Folha para imprimir** → imprime a folha com o título/série da prova (A4 paisagem, 100%).
4. **Escanear** → escolha a prova, **selecione o aluno**, abra a câmera e enquadre a área *RESPOSTAS*. Com a captura automática ligada, a leitura acontece sozinha quando os 4 marcadores ficam estáveis. A nota aparece em seguida; *Próximo aluno* pula para o próximo sem nota.
5. **Resultados** → notas por prova, média, acerto por questão e **CSV para Excel**.

Regras de correção: em branco e dupla marcação contam como erro (como diz a própria folha); questão **anulada** vale ponto para todos; nota de 0 a 10. Se o gabarito for alterado depois, as notas já lançadas são **recalculadas**. O professor pode **corrigir a leitura** à mão antes de seguir.

## A folha de respostas

A folha (`public/js/layout.js` → `buildSheetSVG`) segue o modelo do colégio, com mudanças para facilitar a leitura:

- **4 marcadores quadrados pretos** nos cantos do painel *RESPOSTAS*. É a partir deles que o leitor corrige inclinação e perspectiva. O marcador **maior** fica no canto superior esquerdo, então a folha pode ser fotografada de qualquer lado, até de cabeça para baixo.
- **Só o painel de respostas é analisado**: cabeçalho, data, orientações e brasão são ignorados.
- Caixas A–E alinhadas em grade fixa, 2 colunas × 15 linhas (até 30 questões).

**Para mudar a folha**, edite as constantes em `public/js/layout.js` — o gerador e o leitor usam o mesmo arquivo, então nunca saem de sincronia.

Dicas para quem preenche: caneta ou lápis 2B bem forte, preencher a caixa toda, sem rasuras. Para quem fotografa: boa luz, folha plana, sem reflexo, os 4 quadrados visíveis.

## Como funciona a leitura (`public/js/scanner-core.js`)

1. Cinza + binarização adaptativa (tolera sombra e luz irregular).
2. Procura os 4 marcadores (blocos pretos sólidos e quadrados).
3. Calcula a **homografia** folha → foto e descobre a rotação certa testando a grade impressa.
4. Mede, em cada caixa, o quanto o interior é mais escuro que o papel ao redor.
5. Decide: 1 caixa acima do limiar → letra; nenhuma → branco; mais de uma → dupla.

Os limiares ficam em `DEFAULTS` (`threshold` = 0,15). Se a escola usar canetas muito claras, reduza.

**A foto nunca sai do aparelho.** Só as respostas lidas vão ao servidor, que calcula a nota (a nota que o navegador "informar" é ignorada).

## Estrutura

```
server/
  index.js     rotas da API, sessão, CSRF, cabeçalhos de segurança
  auth.js      senhas (scrypt), sessões, bloqueio de tentativas
  grading.js   regras de nota
  store.js     armazenamento em arquivo JSON (trocável por banco)
index.html                     entrada do site, servida na raiz
public/
  css/app.css      identidade visual (variáveis em :root)
  js/app.js                    telas: login, provas, alunos, resultados, usuários, folha
  js/scan-view.js              tela de escaneamento (câmera, resultado, correção manual)
  js/scanner-core.js           leitor de folha (sem dependências)
  js/layout.js                 geometria + gerador da folha (fonte única)
test/                          testes da API e do leitor
```

## Testes

```bash
npm test
```

19 testes: API (login, permissões, publicação, nota, recálculo, CSV, CSRF, bloqueio) e leitor (folha reta, girada, com perspectiva, de cabeça para baixo, sombra e ruído, marca fraca, branco, dupla).

## Segurança e privacidade

- Todas as rotas de dados exigem login; a página estática não contém dado nenhum.
- Senhas com scrypt; cookie `HttpOnly` + `SameSite=Strict`; verificação de `Origin`; bloqueio de 15 min após 5 erros de login; CSP restritiva.
- **Papéis:** *professor* publica gabaritos, escaneia e vê resultados; *inspetor* faz o mesmo e ainda gerencia usuários.
- São dados de menores de idade: defina com o colégio quem acessa, por quanto tempo guardar e como atender à **LGPD** antes de usar com alunos reais.

## Limitações e próximos passos

- **Armazenamento em arquivo JSON**: ótimo para testar, mas em hospedagens com disco efêmero os dados somem a cada deploy. Para produção, use disco persistente ou troque `server/store.js` por SQLite/Postgres.
- Sessões ficam em memória (reiniciar o servidor desconecta todos).
- Testado com folhas simuladas (rotação, perspectiva, sombra, ruído, JPEG, baixa resolução) e vídeo falso de câmera — **ainda falta testar com folhas impressas de verdade e celulares da escola**. Foi o primeiro ponto a validar.
- Uma folha por aluno/prova; não há leitura do nome ou código do aluno na folha (o aluno é escolhido antes de escanear, como pedido).
- Ideias: código do aluno impresso na folha (QR/barras), várias versões de prova (A/B), turmas e anos letivos, importação de planilha `.xlsx`, histórico/auditoria de alterações, recuperação de senha.
- **Identidade visual**: as cores em `css/app.css` (`:root`) são uma aproximação (azul‑marinho, azul e dourado, com o brasão do colégio). Ajuste para as cores oficiais do site do colégio.

## Licença

Projeto privado, sem licença definida.
