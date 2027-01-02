(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.FrestaParser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  class ParseError extends Error {
    constructor(message, line, column) {
      super(`${message} (linha ${line}, coluna ${column})`);
      this.name = 'ParseError';
      this.line = line;
      this.column = column;
    }
  }

  const KEYWORDS = new Set([
    'campo', 'regra', 'prioridade', 'quando', 'entao', 'então', 'exige',
    'inteiro', 'numero', 'número', 'texto', 'booleano', 'entre', 'e', 'ou',
    'nao', 'não', 'opcoes', 'opções', 'em', 'verdadeiro', 'falso'
  ]);

  function normalizeWord(word) {
    return word.toLowerCase()
      .replace('então', 'entao')
      .replace('número', 'numero')
      .replace('não', 'nao')
      .replace('opções', 'opcoes');
  }

  function tokenize(source) {
    const tokens = [];
    let i = 0;
    let line = 1;
    let column = 1;

    function advance(count) {
      for (let n = 0; n < count; n += 1) {
        if (source[i] === '\n') { line += 1; column = 1; }
        else column += 1;
        i += 1;
      }
    }

    while (i < source.length) {
      const ch = source[i];
      if (ch === ' ' || ch === '\t' || ch === '\r') { advance(1); continue; }
      if (ch === '#') {
        while (i < source.length && source[i] !== '\n') advance(1);
        continue;
      }
      const startLine = line;
      const startColumn = column;
      if (ch === '\n' || ch === ';') {
        tokens.push({ type: 'separator', value: ch, line: startLine, column: startColumn });
        advance(1);
        continue;
      }
      if ('(),[]'.includes(ch)) {
        tokens.push({ type: ch, value: ch, line: startLine, column: startColumn });
        advance(1);
        continue;
      }
      if (ch === '"') {
        let value = '';
        advance(1);
        let closed = false;
        while (i < source.length) {
          const c = source[i];
          if (c === '"') { closed = true; advance(1); break; }
          if (c === '\n') break;
          if (c === '\\' && i + 1 < source.length) {
            const next = source[i + 1];
            value += next === 'n' ? '\n' : next;
            advance(2);
          } else {
            value += c;
            advance(1);
          }
        }
        if (!closed) throw new ParseError('Texto entre aspas não foi fechado', startLine, startColumn);
        tokens.push({ type: 'string', value, line: startLine, column: startColumn });
        continue;
      }
      const two = source.slice(i, i + 2);
      if (['>=', '<=', '==', '!='].includes(two)) {
        tokens.push({ type: 'operator', value: two, line: startLine, column: startColumn });
        advance(2);
        continue;
      }
      if ('><='.includes(ch)) {
        tokens.push({ type: 'operator', value: ch, line: startLine, column: startColumn });
        advance(1);
        continue;
      }
      const numberMatch = source.slice(i).match(/^-?\d+(?:[.,]\d+)?/);
      const previous = tokens[tokens.length - 1];
      const minusIsNumber = ch !== '-' || !previous || ['operator', '(', '[', ',', 'separator'].includes(previous.type) ||
        (previous.type === 'word' && ['entre', 'e', 'quando', 'ou', 'nao'].includes(previous.normalized));
      if (numberMatch && minusIsNumber) {
        const raw = numberMatch[0];
        tokens.push({ type: 'number', value: Number(raw.replace(',', '.')), raw, line: startLine, column: startColumn });
        advance(raw.length);
        continue;
      }
      const wordMatch = source.slice(i).match(/^[\p{L}_][\p{L}\p{N}_-]*/u);
      if (wordMatch) {
        const raw = wordMatch[0];
        const normalized = normalizeWord(raw);
        tokens.push({
          type: KEYWORDS.has(raw.toLowerCase()) ? 'word' : 'identifier',
          value: raw,
          normalized,
          line: startLine,
          column: startColumn
        });
        advance(raw.length);
        continue;
      }
      throw new ParseError(`Caractere inesperado: ${ch}`, startLine, startColumn);
    }
    tokens.push({ type: 'eof', value: '', line, column });
    return tokens;
  }

  class Parser {
    constructor(source) {
      if (typeof source !== 'string' || !source.trim()) {
        throw new ParseError('Escreva pelo menos um campo e uma regra', 1, 1);
      }
      this.tokens = tokenize(source);
      this.pos = 0;
      this.fields = {};
      this.fieldOrder = [];
      this.rules = [];
      this.requirements = [];
    }

    peek() { return this.tokens[this.pos]; }
    next() { return this.tokens[this.pos++]; }
    atEof() { return this.peek().type === 'eof'; }
    isWord(word) {
      const token = this.peek();
      return token.type === 'word' && token.normalized === word;
    }
    matchWord(word) {
      if (!this.isWord(word)) return false;
      this.next();
      return true;
    }
    expectWord(word, label) {
      if (!this.matchWord(word)) this.fail(`Esperado ${label || word}`);
    }
    matchType(type) {
      if (this.peek().type !== type) return false;
      this.next();
      return true;
    }
    expectType(type, label) {
      if (!this.matchType(type)) this.fail(`Esperado ${label || type}`);
    }
    fail(message, token) {
      const t = token || this.peek();
      throw new ParseError(message, t.line, t.column);
    }
    skipSeparators() {
      while (this.peek().type === 'separator') this.next();
    }
    expectIdentifier(label) {
      const token = this.peek();
      if (token.type !== 'identifier') this.fail(`Esperado ${label}`);
      this.next();
      return token;
    }

    parseProgram() {
      this.skipSeparators();
      while (!this.atEof()) {
        if (this.isWord('campo')) this.parseField();
        else if (this.isWord('exige')) this.parseRequirement();
        else if (this.isWord('regra')) this.parseRule();
        else this.fail('Cada linha deve começar com campo, exige ou regra');
        if (!this.atEof() && this.peek().type !== 'separator') {
          this.fail('Esperado fim da linha ou ponto e vírgula');
        }
        this.skipSeparators();
      }
      this.validateProgram();
      return {
        fields: this.fields,
        fieldOrder: this.fieldOrder,
        rules: this.rules,
        requirements: this.requirements
      };
    }

    parseField() {
      this.expectWord('campo');
      const nameToken = this.expectIdentifier('nome do campo');
      const name = nameToken.value;
      if (this.fields[name]) this.fail(`Campo duplicado: ${name}`, nameToken);
      const typeToken = this.peek();
      if (typeToken.type !== 'word' || !['inteiro', 'numero', 'texto', 'booleano'].includes(typeToken.normalized)) {
        this.fail('Tipo do campo deve ser inteiro, numero, texto ou booleano');
      }
      this.next();
      const field = { name, type: typeToken.normalized };
      if (field.type === 'inteiro' || field.type === 'numero') {
        if (this.matchWord('entre')) {
          const min = this.expectNumber('limite mínimo');
          this.expectWord('e', 'a palavra e entre os limites');
          const max = this.expectNumber('limite máximo');
          if (min > max) this.fail('Limite mínimo maior que o limite máximo', nameToken);
          if (field.type === 'inteiro' && (!Number.isInteger(min) || !Number.isInteger(max))) {
            this.fail('Campo inteiro exige limites inteiros', nameToken);
          }
          field.min = min;
          field.max = max;
        }
      } else if (field.type === 'texto' && this.matchWord('opcoes')) {
        field.options = [];
        do {
          const token = this.peek();
          if (token.type !== 'string') this.fail('Opção de texto deve estar entre aspas');
          this.next();
          if (field.options.includes(token.value)) this.fail(`Opção duplicada: ${token.value}`, token);
          field.options.push(token.value);
        } while (this.matchType(','));
        if (!field.options.length) this.fail('Informe pelo menos uma opção de texto', nameToken);
      }
      this.fields[name] = field;
      this.fieldOrder.push(name);
    }

    parseRequirement() {
      this.expectWord('exige');
      const token = this.expectIdentifier('nome da saída exigida');
      if (!this.requirements.includes(token.value)) this.requirements.push(token.value);
    }

    parseRule() {
      const start = this.peek();
      this.expectWord('regra');
      const nameToken = this.expectIdentifier('nome da regra');
      if (this.rules.some((rule) => rule.name === nameToken.value)) {
        this.fail(`Regra duplicada: ${nameToken.value}`, nameToken);
      }
      this.expectWord('prioridade');
      const priority = this.expectNumber('prioridade inteira');
      if (!Number.isInteger(priority)) this.fail('Prioridade deve ser um número inteiro');
      this.expectWord('quando');
      const condition = this.parseOr();
      this.expectWord('entao', 'a palavra entao');
      const outputs = {};
      do {
        const outputToken = this.expectIdentifier('nome da saída');
        const op = this.peek();
        if (op.type !== 'operator' || op.value !== '=') this.fail('Saída deve usar =');
        this.next();
        outputs[outputToken.value] = this.parseLiteral();
      } while (this.matchType(','));
      this.rules.push({
        name: nameToken.value,
        priority,
        condition,
        outputs,
        line: start.line
      });
    }

    expectNumber(label) {
      const token = this.peek();
      if (token.type !== 'number') this.fail(`Esperado ${label}`);
      this.next();
      return token.value;
    }

    parseLiteral() {
      const token = this.peek();
      if (token.type === 'number' || token.type === 'string') {
        this.next();
        return token.value;
      }
      if (token.type === 'word' && (token.normalized === 'verdadeiro' || token.normalized === 'falso')) {
        this.next();
        return token.normalized === 'verdadeiro';
      }
      this.fail('Esperado número, texto entre aspas, verdadeiro ou falso');
      return null;
    }

    parseOr() {
      let left = this.parseAnd();
      while (this.matchWord('ou')) {
        left = { type: 'or', left, right: this.parseAnd() };
      }
      return left;
    }

    parseAnd() {
      let left = this.parseUnary();
      while (this.isWord('e')) {
        // "e" também separa limites, mas dentro da condição ele é conjunção.
        this.next();
        left = { type: 'and', left, right: this.parseUnary() };
      }
      return left;
    }

    parseUnary() {
      if (this.matchWord('nao')) return { type: 'not', value: this.parseUnary() };
      if (this.matchType('(')) {
        const value = this.parseOr();
        this.expectType(')', 'fecha-parênteses');
        return value;
      }
      return this.parseAtom();
    }

    parseAtom() {
      const first = this.peek();
      if (first.type === 'identifier') {
        this.next();
        if (this.matchWord('em')) {
          this.expectType('[', 'abre-colchetes da lista');
          const values = [];
          if (!this.matchType(']')) {
            do { values.push(this.parseLiteral()); } while (this.matchType(','));
            this.expectType(']', 'fecha-colchetes da lista');
          }
          if (!values.length) this.fail('Lista de valores não pode ser vazia', first);
          return { type: 'atom', field: first.value, operator: 'em', value: values, line: first.line, column: first.column };
        }
        const op = this.peek();
        if (op.type !== 'operator' || op.value === '=') {
          this.fail('Condição deve usar ==, !=, >, >=, <, <= ou em');
        }
        this.next();
        return {
          type: 'atom', field: first.value, operator: op.value,
          value: this.parseLiteral(), line: first.line, column: first.column
        };
      }
      const literal = this.parseLiteral();
      const op = this.peek();
      if (op.type !== 'operator' || op.value === '=') this.fail('Esperado operador de comparação');
      this.next();
      const fieldToken = this.expectIdentifier('nome do campo');
      const flipped = { '>': '<', '>=': '<=', '<': '>', '<=': '>=', '==': '==', '!=': '!=' }[op.value];
      return {
        type: 'atom', field: fieldToken.value, operator: flipped,
        value: literal, line: fieldToken.line, column: fieldToken.column
      };
    }

    validateProgram() {
      if (!this.fieldOrder.length) throw new ParseError('Declare pelo menos um campo', 1, 1);
      if (!this.rules.length) throw new ParseError('Declare pelo menos uma regra', 1, 1);
      if (this.rules.length > 40) throw new ParseError('Limite de 40 regras por análise', 1, 1);
      const atoms = new Set();
      for (const rule of this.rules) {
        this.validateCondition(rule.condition, atoms);
        for (const [output, value] of Object.entries(rule.outputs)) {
          if (this.fields[output]) {
            throw new ParseError(`Saída ${output} não pode ter o mesmo nome de um campo de entrada`, rule.line, 1);
          }
          if (Array.isArray(value)) throw new ParseError(`Saída ${output} deve ser um valor simples`, rule.line, 1);
        }
      }
      if (atoms.size > 32) {
        throw new ParseError('Limite de 32 comparações distintas por análise para manter a busca auditável', 1, 1);
      }
    }

    validateCondition(node, atoms) {
      if (node.type === 'and' || node.type === 'or') {
        this.validateCondition(node.left, atoms);
        this.validateCondition(node.right, atoms);
        return;
      }
      if (node.type === 'not') {
        this.validateCondition(node.value, atoms);
        return;
      }
      const field = this.fields[node.field];
      if (!field) {
        throw new ParseError(`Campo não declarado: ${node.field}. Declare com campo ${node.field} ...`, node.line, node.column);
      }
      const values = node.operator === 'em' ? node.value : [node.value];
      for (const value of values) {
        if ((field.type === 'inteiro' || field.type === 'numero') && typeof value !== 'number') {
          throw new ParseError(`Campo ${node.field} é numérico, mas foi comparado com ${JSON.stringify(value)}`, node.line, node.column);
        }
        if (field.type === 'inteiro' && typeof value === 'number' && !Number.isInteger(value)) {
          throw new ParseError(`Campo ${node.field} é inteiro, mas foi comparado com ${value}`, node.line, node.column);
        }
        if (field.type === 'texto' && typeof value !== 'string') {
          throw new ParseError(`Campo ${node.field} é texto, mas foi comparado com ${JSON.stringify(value)}`, node.line, node.column);
        }
        if (field.type === 'booleano' && typeof value !== 'boolean') {
          throw new ParseError(`Campo ${node.field} é booleano; use verdadeiro ou falso`, node.line, node.column);
        }
        if (field.type === 'texto' && field.options && !field.options.includes(value)) {
          throw new ParseError(`Valor ${JSON.stringify(value)} não está nas opções de ${node.field}`, node.line, node.column);
        }
      }
      if ((field.type === 'texto' || field.type === 'booleano') && !['==', '!=', 'em'].includes(node.operator)) {
        throw new ParseError(`Campo ${node.field} só aceita ==, != ou em`, node.line, node.column);
      }
      atoms.add(atomKey(node));
    }
  }

  function atomKey(atom) {
    return `${atom.field}|${atom.operator}|${JSON.stringify(atom.value)}`;
  }

  function parseProgram(source) {
    return new Parser(source).parseProgram();
  }

  function formatCondition(node) {
    if (!node) return '';
    if (node.type === 'true') return 'sempre';
    if (node.type === 'false') return 'nunca';
    if (node.type === 'and') return `(${formatCondition(node.left)} e ${formatCondition(node.right)})`;
    if (node.type === 'or') return `(${formatCondition(node.left)} ou ${formatCondition(node.right)})`;
    if (node.type === 'not') return `não ${formatCondition(node.value)}`;
    const value = node.operator === 'em'
      ? `[${node.value.map((item) => JSON.stringify(item)).join(', ')}]`
      : JSON.stringify(node.value);
    return `${node.field} ${node.operator} ${value}`;
  }

  return { parseProgram, tokenize, atomKey, formatCondition, ParseError };
});
