'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Parser = require('../src/parser.js');
const Solver = require('../src/solver.js');
const Analyzer = require('../src/analyzer.js');

test('parser lê campos, exigência, regra, AST e saídas', () => {
  const program = Parser.parseProgram(`
    campo quantidade inteiro entre 0 e 100
    campo cidade texto opcoes "Guarulhos", "São Paulo"
    exige desconto
    regra volume prioridade 10 quando quantidade >= 10 e cidade == "Guarulhos" entao desconto = 10, frete = 0
  `);
  assert.equal(program.fieldOrder.length, 2);
  assert.deepEqual(program.requirements, ['desconto']);
  assert.equal(program.rules[0].priority, 10);
  assert.equal(program.rules[0].condition.type, 'and');
  assert.deepEqual(program.rules[0].outputs, { desconto: 10, frete: 0 });
});

test('parser aceita ou, não, parênteses e lista em', () => {
  const program = Parser.parseProgram(`
    campo perfil texto opcoes "membro", "admin", "visitante"
    campo ativo booleano
    regra acesso prioridade 5 quando perfil em ["membro", "admin"] e nao ativo == falso entao acesso = "permitido"
  `);
  assert.equal(program.rules[0].condition.type, 'and');
  assert.equal(program.rules[0].condition.left.operator, 'em');
  assert.equal(program.rules[0].condition.right.type, 'not');
});

test('entrada inválida aponta linha e coluna', () => {
  assert.throws(
    () => Parser.parseProgram('campo quantidade inteiro\nregra x prioridade 1 quando quantidade >> 2 entao desconto = 1'),
    /linha 2, coluna/
  );
});

test('campo não declarado é rejeitado com orientação', () => {
  assert.throws(
    () => Parser.parseProgram('campo quantidade inteiro\nregra x prioridade 1 quando cidade == "Guarulhos" entao desconto = 1'),
    /Campo não declarado: cidade/
  );
});

test('tipo incompatível é rejeitado', () => {
  assert.throws(
    () => Parser.parseProgram('campo quantidade inteiro\nregra x prioridade 1 quando quantidade == "dez" entao desconto = 1'),
    /é numérico/
  );
});

test('solver DPLL encontra modelo satisfatível com testemunha válida', () => {
  const program = Parser.parseProgram(`
    campo quantidade inteiro entre 0 e 100
    campo vip booleano
    regra x prioridade 1 quando quantidade >= 10 ou vip == verdadeiro entao desconto = 10
  `);
  const result = Solver.findMinimalModel(program.rules[0].condition, program.fields);
  assert.equal(result.satisfiable, true);
  assert.equal(Solver.evaluateFormula(program.rules[0].condition, result.model.input), true);
  assert.deepEqual(result.model.input, { quantidade: 0, vip: true });
});

test('solver prova insatisfatibilidade de limites incompatíveis', () => {
  const program = Parser.parseProgram(`
    campo tentativas inteiro entre 0 e 10
    regra x prioridade 1 quando tentativas > 5 e tentativas < 3 entao acesso = "bloqueado"
  `);
  const result = Solver.findModels(program.rules[0].condition, program.fields);
  assert.equal(result.satisfiable, false);
  assert.equal(result.models.length, 0);
});

test('contraexemplo mínimo usa o menor limiar que dispara a falha', () => {
  const result = Analyzer.analyzeText(Analyzer.EXAMPLES.loja.source);
  const contradiction = result.findings.find((finding) => finding.type === 'contradicao');
  assert.ok(contradiction);
  assert.equal(contradiction.scenario.quantidade, 10);
  assert.equal(contradiction.scenario.clienteVip, false);
  assert.equal(contradiction.scenario.valor, 0);
});

test('detecta lacuna de saída obrigatória', () => {
  const result = Analyzer.analyzeText(Analyzer.EXAMPLES.loja.source);
  const gap = result.findings.find((finding) => finding.type === 'lacuna');
  assert.ok(gap);
  assert.equal(gap.output, 'desconto');
  assert.equal(gap.scenario.quantidade, 0);
});

test('detecta prioridade conflitante e indica a regra vencedora', () => {
  const result = Analyzer.analyzeText(Analyzer.EXAMPLES.acesso.source);
  const conflict = result.findings.find((finding) => finding.type === 'prioridade-conflitante');
  assert.ok(conflict);
  assert.deepEqual(conflict.rules, ['membro', 'promocao']);
  assert.match(conflict.explanation, /vence por prioridade/);
});

test('detecta caminho inalcançável por condição impossível', () => {
  const result = Analyzer.analyzeText(Analyzer.EXAMPLES.acesso.source);
  const unreachable = result.findings.find((finding) => finding.type === 'inalcancavel');
  assert.ok(unreachable);
  assert.deepEqual(unreachable.rules, ['bloqueio']);
  assert.equal(unreachable.scenario, null);
});

test('detecta regra totalmente sombreada por prioridade maior', () => {
  const result = Analyzer.analyzeText(`
    campo quantidade inteiro entre 0 e 100
    exige desconto
    regra geral prioridade 20 quando quantidade >= 0 entao desconto = 5
    regra morta prioridade 10 quando quantidade >= 10 entao desconto = 10
  `);
  const shadowed = result.findings.find((finding) => /totalmente sombreada/.test(finding.title));
  assert.ok(shadowed);
  assert.deepEqual(shadowed.rules, ['morta']);
});

test('exemplo limpo não produz achados', () => {
  const result = Analyzer.analyzeText(Analyzer.EXAMPLES.limpo.source);
  assert.equal(result.summary.total, 0);
  assert.equal(result.summary.errors, 0);
});

test('lacuna sem nenhuma regra produtora é detectada', () => {
  const result = Analyzer.analyzeText(`
    campo quantidade inteiro entre 0 e 10
    exige desconto
    regra frete prioridade 1 quando quantidade >= 0 entao frete = 12
  `);
  const gap = result.findings.find((finding) => finding.type === 'lacuna');
  assert.ok(gap);
  assert.match(gap.explanation, /nenhuma regra a define/);
});

test('domínio de texto limita a testemunha às opções declaradas', () => {
  const program = Parser.parseProgram(`
    campo cidade texto opcoes "Guarulhos", "São Paulo"
    regra x prioridade 1 quando cidade != "Guarulhos" entao frete = 20
  `);
  const result = Solver.findMinimalModel(program.rules[0].condition, program.fields);
  assert.equal(result.model.input.cidade, 'São Paulo');
});
