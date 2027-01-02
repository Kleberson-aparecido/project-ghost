(function (root, factory) {
  const parser = typeof module === 'object' && module.exports
    ? require('./parser.js')
    : root.FrestaParser;
  const solver = typeof module === 'object' && module.exports
    ? require('./solver.js')
    : root.FrestaSolver;
  const api = factory(parser, solver);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.FrestaAnalyzer = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Parser, Solver) {
  'use strict';

  const and = (left, right) => ({ type: 'and', left, right });
  const or = (left, right) => ({ type: 'or', left, right });
  const not = (value) => ({ type: 'not', value });

  function anyCondition(rules) {
    if (!rules.length) return { type: 'false' };
    return rules.map((rule) => rule.condition).reduce(or);
  }

  function formatValue(value) {
    return typeof value === 'string' ? `"${value}"` : String(value);
  }

  function analyzeProgram(program) {
    const findings = [];
    const checks = [];
    let id = 1;

    function query(label, formula) {
      const result = Solver.findMinimalModel(formula, program.fields, {
        maxModels: 300,
        maxNodes: 30000
      });
      checks.push({
        label,
        satisfiable: result.satisfiable,
        modelsExamined: result.models.length,
        nodes: result.nodes,
        truncated: result.truncated
      });
      return result;
    }

    function addFinding(finding) {
      findings.push({ id: `F${id++}`, ...finding });
    }

    // 1) Contradições e conflitos de prioridade entre pares de regras.
    for (let i = 0; i < program.rules.length; i += 1) {
      for (let j = i + 1; j < program.rules.length; j += 1) {
        const a = program.rules[i];
        const b = program.rules[j];
        const sharedOutputs = Object.keys(a.outputs).filter((output) =>
          Object.prototype.hasOwnProperty.call(b.outputs, output) && a.outputs[output] !== b.outputs[output]);
        if (!sharedOutputs.length) continue;
        const result = query(
          `Sobreposição ${a.name} × ${b.name}`,
          and(a.condition, b.condition)
        );
        if (!result.model) continue;
        for (const output of sharedOutputs) {
          if (a.priority === b.priority) {
            addFinding({
              type: 'contradicao',
              severity: 'erro',
              title: `Contradição em ${output}`,
              rules: [a.name, b.name],
              output,
              scenario: result.model.input,
              score: result.model.score,
              explanation: `As regras ${a.name} e ${b.name} têm a mesma prioridade (${a.priority}) e podem valer ao mesmo tempo, mas mandam ${output} = ${formatValue(a.outputs[output])} e ${output} = ${formatValue(b.outputs[output])}. Não há desempate definido.`,
              suggestion: 'Mude uma das prioridades, estreite uma condição ou iguale o valor da saída.'
            });
          } else {
            const winner = a.priority > b.priority ? a : b;
            const loser = winner === a ? b : a;
            addFinding({
              type: 'prioridade-conflitante',
              severity: 'alerta',
              title: `Prioridade conflitante em ${output}`,
              rules: [winner.name, loser.name],
              output,
              scenario: result.model.input,
              score: result.model.score,
              explanation: `Neste cenário, ${loser.name} pediria ${output} = ${formatValue(loser.outputs[output])}, mas ${winner.name} vence por prioridade (${winner.priority} contra ${loser.priority}) e impõe ${output} = ${formatValue(winner.outputs[output])}. Pode ser intencional; o FRESTA mostra onde a regra menor fica escondida.`,
              suggestion: 'Confirme se a exceção é intencional. Se não for, ajuste condição ou prioridade.'
            });
          }
        }
      }
    }

    // 2) Lacunas: cenário dentro do domínio sem nenhuma regra para a saída exigida.
    for (const output of program.requirements) {
      const producers = program.rules.filter((rule) =>
        Object.prototype.hasOwnProperty.call(rule.outputs, output));
      const formula = producers.length
        ? not(anyCondition(producers))
        : { type: 'true' };
      const result = query(`Lacuna de ${output}`, formula);
      if (result.model) {
        addFinding({
          type: 'lacuna',
          severity: 'erro',
          title: `Lacuna: ninguém define ${output}`,
          rules: producers.map((rule) => rule.name),
          output,
          scenario: result.model.input,
          score: result.model.score,
          explanation: producers.length
            ? `Neste cenário, nenhuma regra que define ${output} é acionada. O sistema ficaria sem resposta para uma saída declarada como obrigatória.`
            : `A saída ${output} foi declarada obrigatória, mas nenhuma regra a define.`,
          suggestion: `Crie uma regra padrão para ${output} ou amplie a condição de uma regra existente.`
        });
      }
    }

    // 3) Caminhos inalcançáveis: condição impossível ou regra totalmente sombreada.
    for (const rule of program.rules) {
      const own = query(`Alcançabilidade de ${rule.name}`, rule.condition);
      if (!own.model) {
        addFinding({
          type: 'inalcancavel',
          severity: 'erro',
          title: `Regra inalcançável: ${rule.name}`,
          rules: [rule.name],
          scenario: null,
          explanation: `A condição “${Parser.formatCondition(rule.condition)}” não pode ser verdadeira dentro dos domínios declarados. A regra nunca dispara.`,
          suggestion: 'Revise limites, opções e comparações da condição.'
        });
        continue;
      }

      const outputs = Object.keys(rule.outputs);
      const shadowedOutputs = [];
      for (const output of outputs) {
        const higher = program.rules.filter((other) =>
          other !== rule &&
          other.priority > rule.priority &&
          Object.prototype.hasOwnProperty.call(other.outputs, output));
        if (!higher.length) continue;
        const escape = query(
          `Escape de ${rule.name} em ${output}`,
          and(rule.condition, not(anyCondition(higher)))
        );
        if (!escape.model) shadowedOutputs.push(output);
      }
      if (outputs.length && shadowedOutputs.length === outputs.length) {
        addFinding({
          type: 'inalcancavel',
          severity: 'alerta',
          title: `Regra totalmente sombreada: ${rule.name}`,
          rules: [rule.name],
          scenario: own.model.input,
          score: own.model.score,
          explanation: `A condição de ${rule.name} pode acontecer, mas em todo cenário alguma regra de prioridade maior já define ${outputs.join(', ')}. Na prática, ${rule.name} nunca decide o resultado.`,
          suggestion: 'Aumente a prioridade, estreite as regras maiores ou remova a regra morta.'
        });
      }
    }

    const severityOrder = { erro: 0, alerta: 1, info: 2 };
    findings.sort((a, b) =>
      severityOrder[a.severity] - severityOrder[b.severity] ||
      (a.score ?? 9999) - (b.score ?? 9999) ||
      a.title.localeCompare(b.title));

    return {
      findings,
      checks,
      summary: {
        fields: program.fieldOrder.length,
        rules: program.rules.length,
        requirements: program.requirements.length,
        errors: findings.filter((finding) => finding.severity === 'erro').length,
        warnings: findings.filter((finding) => finding.severity === 'alerta').length,
        total: findings.length,
        truncatedChecks: checks.filter((check) => check.truncated).length
      }
    };
  }

  function analyzeText(source) {
    const program = Parser.parseProgram(source);
    return { program, ...analyzeProgram(program) };
  }

  const EXAMPLES = {
    loja: {
      title: 'Loja / delivery — desconto e frete',
      source: [
        '# Regras de uma loja: procure a contradição e a lacuna',
        'campo quantidade inteiro entre 0 e 100',
        'campo cidade texto opcoes "Guarulhos", "São Paulo", "Campinas"',
        'campo clienteVip booleano',
        'campo valor numero entre 0 e 1000',
        'exige desconto',
        'regra base prioridade 10 quando quantidade >= 1 entao desconto = 0, frete = 12',
        'regra volume prioridade 10 quando quantidade >= 10 entao desconto = 10',
        'regra vip prioridade 20 quando clienteVip == verdadeiro e valor >= 200 entao frete = 0'
      ].join('\n')
    },
    acesso: {
      title: 'Acesso / assinatura — prioridade e caminho morto',
      source: [
        '# Regras de acesso: prioridade conflitante, lacuna e regra impossível',
        'campo perfil texto opcoes "visitante", "membro", "admin"',
        'campo assinaturaAtiva booleano',
        'campo tentativas inteiro entre 0 e 10',
        'exige acesso',
        'regra membro prioridade 20 quando perfil == "membro" e assinaturaAtiva == verdadeiro entao acesso = "permitido", desconto = 15',
        'regra promocao prioridade 10 quando perfil == "membro" entao desconto = 5',
        'regra visitante prioridade 10 quando perfil == "visitante" entao acesso = "negado"',
        'regra bloqueio prioridade 30 quando tentativas > 5 e tentativas < 3 entao acesso = "bloqueado"'
      ].join('\n')
    },
    limpo: {
      title: 'Exemplo limpo — sem falha esperada',
      source: [
        '# Cobertura completa, sem sobreposição conflitante',
        'campo quantidade inteiro entre 0 e 100',
        'exige desconto',
        'regra varejo prioridade 10 quando quantidade >= 0 e quantidade < 10 entao desconto = 0',
        'regra atacado prioridade 10 quando quantidade >= 10 entao desconto = 10'
      ].join('\n')
    }
  };

  return { analyzeProgram, analyzeText, EXAMPLES };
});
