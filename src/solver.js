(function (root, factory) {
  const parser = typeof module === 'object' && module.exports
    ? require('./parser.js')
    : root.FrestaParser;
  const api = factory(parser);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.FrestaSolver = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Parser) {
  'use strict';

  const { atomKey } = Parser;

  function collectAtoms(node, map) {
    const atoms = map || new Map();
    if (!node || node.type === 'true' || node.type === 'false') return atoms;
    if (node.type === 'and' || node.type === 'or') {
      collectAtoms(node.left, atoms);
      collectAtoms(node.right, atoms);
    } else if (node.type === 'not') {
      collectAtoms(node.value, atoms);
    } else if (node.type === 'atom') {
      atoms.set(atomKey(node), node);
    }
    return atoms;
  }

  function evaluateAtom(atom, input) {
    const actual = input[atom.field];
    switch (atom.operator) {
      case '==': return actual === atom.value;
      case '!=': return actual !== atom.value;
      case '>': return actual > atom.value;
      case '>=': return actual >= atom.value;
      case '<': return actual < atom.value;
      case '<=': return actual <= atom.value;
      case 'em': return atom.value.includes(actual);
      default: return false;
    }
  }

  function evaluateFormula(node, input) {
    if (!node || node.type === 'true') return true;
    if (node.type === 'false') return false;
    if (node.type === 'and') return evaluateFormula(node.left, input) && evaluateFormula(node.right, input);
    if (node.type === 'or') return evaluateFormula(node.left, input) || evaluateFormula(node.right, input);
    if (node.type === 'not') return !evaluateFormula(node.value, input);
    return evaluateAtom(node, input);
  }

  function negateOperator(operator) {
    return {
      '==': '!=', '!=': '==', '>': '<=', '>=': '<', '<': '>=', '<=': '>'
    }[operator] || null;
  }

  function defaultValue(field) {
    if (field.type === 'inteiro' || field.type === 'numero') {
      return field.min !== undefined ? field.min : 0;
    }
    if (field.type === 'texto') return field.options && field.options.length ? field.options[0] : 'outro';
    return false;
  }

  function enrichFields(fields, atoms) {
    const enriched = {};
    for (const [name, field] of Object.entries(fields)) {
      enriched[name] = { ...field, options: field.options ? [...field.options] : undefined };
    }
    for (const atom of atoms.values()) {
      const field = enriched[atom.field];
      if (!field || field.type !== 'texto') continue;
      if (!field.options) field.options = [];
      const values = atom.operator === 'em' ? atom.value : [atom.value];
      for (const value of values) {
        if (!field.options.includes(value)) field.options.push(value);
      }
    }
    return enriched;
  }

  function newConstraint(field) {
    return {
      field,
      lower: field.min !== undefined ? field.min : -Infinity,
      lowerInclusive: true,
      upper: field.max !== undefined ? field.max : Infinity,
      upperInclusive: true,
      equals: new Set(),
      notEquals: new Set(),
      allowed: field.type === 'texto'
        ? new Set(field.options && field.options.length ? field.options : ['outro'])
        : field.type === 'booleano' ? new Set([false, true]) : null,
      excluded: new Set()
    };
  }

  function applyNumeric(constraint, operator, value) {
    if (operator === '==') constraint.equals.add(value);
    else if (operator === '!=') constraint.notEquals.add(value);
    else if (operator === '>' || operator === '>=') {
      const inclusive = operator === '>=';
      if (value > constraint.lower || (value === constraint.lower && !inclusive)) {
        constraint.lower = value;
        constraint.lowerInclusive = inclusive;
      }
    } else if (operator === '<' || operator === '<=') {
      const inclusive = operator === '<=';
      if (value < constraint.upper || (value === constraint.upper && !inclusive)) {
        constraint.upper = value;
        constraint.upperInclusive = inclusive;
      }
    } else if (operator === 'em') {
      // Tratado pelo chamador como conjunto de igualdades alternativas.
      constraint.equals = new Set([...constraint.equals].filter((item) => value.includes(item)));
      if (!constraint.equals.size && !constraint._hadEquals) {
        value.forEach((item) => constraint.equals.add(item));
      }
      constraint._hadEquals = true;
    }
  }

  function applyAtom(constraint, atom, truth) {
    const field = constraint.field;
    if (atom.operator === 'em') {
      if (truth) {
        if (constraint.allowed) {
          constraint.allowed = new Set([...constraint.allowed].filter((item) => atom.value.includes(item)));
        } else {
          applyNumeric(constraint, 'em', atom.value);
        }
      } else {
        atom.value.forEach((item) => {
          constraint.excluded.add(item);
          constraint.notEquals.add(item);
          if (constraint.allowed) constraint.allowed.delete(item);
        });
      }
      return;
    }
    const operator = truth ? atom.operator : negateOperator(atom.operator);
    if (field.type === 'inteiro' || field.type === 'numero') {
      applyNumeric(constraint, operator, atom.value);
      return;
    }
    if (operator === '==') {
      constraint.allowed = new Set([...constraint.allowed].filter((item) => item === atom.value));
    } else if (operator === '!=') {
      constraint.allowed.delete(atom.value);
      constraint.excluded.add(atom.value);
    }
  }

  function numericFeasible(constraint, value) {
    const field = constraint.field;
    if (typeof value !== 'number' || Number.isNaN(value)) return false;
    if (field.type === 'inteiro' && !Number.isInteger(value)) return false;
    if (field.min !== undefined && value < field.min) return false;
    if (field.max !== undefined && value > field.max) return false;
    if (value < constraint.lower || (value === constraint.lower && !constraint.lowerInclusive)) return false;
    if (value > constraint.upper || (value === constraint.upper && !constraint.upperInclusive)) return false;
    if (constraint.equals.size && !constraint.equals.has(value)) return false;
    if (constraint.notEquals.has(value)) return false;
    return true;
  }

  function chooseNumeric(constraint) {
    const field = constraint.field;
    const fallback = defaultValue(field);
    const step = field.type === 'inteiro' ? 1 : 0.01;
    const candidates = new Set([fallback, 0]);
    if (constraint.equals.size) constraint.equals.forEach((value) => candidates.add(value));
    if (Number.isFinite(constraint.lower)) {
      candidates.add(constraint.lowerInclusive ? constraint.lower : constraint.lower + step);
      candidates.add(Math.ceil(constraint.lower));
    }
    if (Number.isFinite(constraint.upper)) {
      candidates.add(constraint.upperInclusive ? constraint.upper : constraint.upper - step);
      candidates.add(Math.floor(constraint.upper));
    }
    constraint.notEquals.forEach((value) => {
      candidates.add(value - step);
      candidates.add(value + step);
    });
    // Varredura curta ao redor do padrão ajuda em intervalos estreitos.
    for (let offset = -5; offset <= 20; offset += 1) candidates.add(fallback + offset * step);

    const feasible = [...candidates]
      .map((value) => field.type === 'inteiro' ? Math.round(value) : Math.round(value * 100) / 100)
      .filter((value) => numericFeasible(constraint, value))
      .sort((a, b) => Math.abs(a - fallback) - Math.abs(b - fallback) || a - b);
    return feasible.length ? feasible[0] : undefined;
  }

  function buildWitness(fields, atoms, assignment) {
    const constraints = {};
    for (const [name, field] of Object.entries(fields)) constraints[name] = newConstraint(field);
    for (const [key, truth] of assignment.entries()) {
      const atom = atoms.get(key);
      if (atom) applyAtom(constraints[atom.field], atom, truth);
    }
    const input = {};
    for (const [name, field] of Object.entries(fields)) {
      const constraint = constraints[name];
      if (field.type === 'inteiro' || field.type === 'numero') {
        const value = chooseNumeric(constraint);
        if (value === undefined) return null;
        input[name] = value;
      } else {
        const options = field.type === 'texto'
          ? (field.options && field.options.length ? field.options : ['outro'])
          : [false, true];
        const value = options.find((item) => constraint.allowed.has(item));
        if (value === undefined) {
          // Texto sem opções declaradas pode usar um valor fora dos literais citados.
          if (field.type === 'texto' && !field.options?.length && !constraint.excluded.has('outro')) {
            input[name] = 'outro';
          } else return null;
        } else input[name] = value;
      }
    }
    return input;
  }

  function scoreInput(fields, input) {
    let score = 0;
    let changed = 0;
    for (const [name, field] of Object.entries(fields)) {
      const fallback = defaultValue(field);
      const value = input[name];
      if (value !== fallback) changed += 1;
      if (field.type === 'inteiro' || field.type === 'numero') {
        const range = field.min !== undefined && field.max !== undefined && field.max > field.min
          ? field.max - field.min : 100;
        score += Math.min(20, Math.abs(value - fallback) / range * 20);
      } else if (field.type === 'texto') {
        const options = field.options || [];
        const index = options.indexOf(value);
        score += index >= 0 ? index : options.length + 1;
      } else if (value === true) score += 1;
    }
    return changed * 100 + score;
  }

  function minimizeInput(formula, fields, atoms, input) {
    let current = { ...input };
    for (let pass = 0; pass < 2; pass += 1) {
      for (const [name, field] of Object.entries(fields)) {
        const fallback = defaultValue(field);
        let candidates;
        if (field.type === 'inteiro' || field.type === 'numero') {
          const step = field.type === 'inteiro' ? 1 : 0.01;
          const values = new Set([fallback, current[name], 0]);
          if (field.min !== undefined) values.add(field.min);
          if (field.max !== undefined) values.add(field.max);
          for (const atom of atoms.values()) {
            if (atom.field !== name) continue;
            const literals = atom.operator === 'em' ? atom.value : [atom.value];
            for (const value of literals) {
              values.add(value - step);
              values.add(value);
              values.add(value + step);
            }
          }
          candidates = [...values]
            .map((value) => field.type === 'inteiro' ? Math.round(value) : Math.round(value * 100) / 100)
            .filter((value) =>
              (field.min === undefined || value >= field.min) &&
              (field.max === undefined || value <= field.max))
            .sort((a, b) => Math.abs(a - fallback) - Math.abs(b - fallback) || a - b);
        } else if (field.type === 'texto') {
          candidates = [...(field.options || []), current[name]]
            .filter((value, index, all) => all.indexOf(value) === index);
        } else {
          candidates = [false, true];
        }
        for (const candidate of candidates) {
          const trial = { ...current, [name]: candidate };
          if (evaluateFormula(formula, trial)) {
            current = trial;
            break;
          }
        }
      }
    }
    return current;
  }

  // Conversão de Tseitin: fórmula arbitrária -> CNF, preservando satisfatibilidade.
  function toCnf(formula, atoms) {
    const clauses = [];
    let auxCount = 0;
    function literalFor(node) {
      if (node.type === 'true') {
        const aux = `__aux_${auxCount++}`;
        clauses.push([{ variable: aux, negated: false }]);
        return { variable: aux, negated: false };
      }
      if (node.type === 'false') {
        const aux = `__aux_${auxCount++}`;
        clauses.push([{ variable: aux, negated: true }]);
        return { variable: aux, negated: false };
      }
      if (node.type === 'atom') return { variable: atomKey(node), negated: false };
      if (node.type === 'not') {
        const inner = literalFor(node.value);
        return { variable: inner.variable, negated: !inner.negated };
      }
      const left = literalFor(node.left);
      const right = literalFor(node.right);
      const aux = `__aux_${auxCount++}`;
      const notAux = { variable: aux, negated: true };
      const auxLit = { variable: aux, negated: false };
      const notLeft = { variable: left.variable, negated: !left.negated };
      const notRight = { variable: right.variable, negated: !right.negated };
      if (node.type === 'and') {
        clauses.push([notAux, left]);
        clauses.push([notAux, right]);
        clauses.push([auxLit, notLeft, notRight]);
      } else if (node.type === 'or') {
        clauses.push([notAux, left, right]);
        clauses.push([auxLit, notLeft]);
        clauses.push([auxLit, notRight]);
      }
      return auxLit;
    }
    const root = literalFor(formula);
    clauses.push([root]);
    return clauses;
  }

  function literalValue(literal, assignment) {
    if (!assignment.has(literal.variable)) return undefined;
    const value = assignment.get(literal.variable);
    return literal.negated ? !value : value;
  }

  function propagate(clauses, assignment) {
    let changed = true;
    while (changed) {
      changed = false;
      for (const clause of clauses) {
        let satisfied = false;
        const unassigned = [];
        for (const literal of clause) {
          const value = literalValue(literal, assignment);
          if (value === true) { satisfied = true; break; }
          if (value === undefined) unassigned.push(literal);
        }
        if (satisfied) continue;
        if (!unassigned.length) return false;
        if (unassigned.length === 1) {
          const literal = unassigned[0];
          assignment.set(literal.variable, !literal.negated);
          changed = true;
        }
      }
    }
    return true;
  }

  function theoryConsistent(fields, atoms, assignment) {
    const atomAssignment = new Map();
    for (const key of atoms.keys()) {
      if (assignment.has(key)) atomAssignment.set(key, assignment.get(key));
    }
    return buildWitness(fields, atoms, atomAssignment) !== null;
  }

  function findModels(formula, rawFields, options) {
    const opts = options || {};
    const maxModels = opts.maxModels || 300;
    const maxNodes = opts.maxNodes || 30000;
    const atoms = collectAtoms(formula);
    const fields = enrichFields(rawFields, atoms);
    const clauses = toCnf(formula, atoms);
    const models = [];
    const seenInputs = new Set();
    let nodes = 0;
    let truncated = false;

    function search(assignment) {
      if (models.length >= maxModels || nodes >= maxNodes) {
        truncated = true;
        return;
      }
      nodes += 1;
      const current = new Map(assignment);
      if (!propagate(clauses, current)) return;
      if (!theoryConsistent(fields, atoms, current)) return;

      const unsatisfied = clauses.filter((clause) =>
        !clause.some((literal) => literalValue(literal, current) === true));
      const unassignedAtoms = [...atoms.keys()].filter((key) => !current.has(key));
      if (!unsatisfied.length && unassignedAtoms.length) {
        const variable = unassignedAtoms[0];
        for (const value of [false, true]) {
          const next = new Map(current);
          next.set(variable, value);
          search(next);
          if (models.length >= maxModels || nodes >= maxNodes) {
            truncated = true;
            return;
          }
        }
        return;
      }
      if (!unsatisfied.length) {
        const atomAssignment = new Map();
        for (const key of atoms.keys()) atomAssignment.set(key, current.get(key) === true);
        const rawInput = buildWitness(fields, atoms, atomAssignment);
        const input = rawInput ? minimizeInput(formula, fields, atoms, rawInput) : null;
        if (input && evaluateFormula(formula, input)) {
          const signature = JSON.stringify(input);
          if (!seenInputs.has(signature)) {
            seenInputs.add(signature);
            models.push({
              input,
              atomAssignment: Object.fromEntries(atomAssignment),
              score: scoreInput(fields, input)
            });
          }
        }
        // Bloqueia esta combinação de átomos para enumerar outro modelo.
        if (atoms.size) {
          clauses.push([...atoms.keys()].map((key) => ({
            variable: key,
            negated: atomAssignment.get(key) === true
          })));
        }
        return;
      }

      unsatisfied.sort((a, b) => a.length - b.length);
      const branchLiteral = unsatisfied[0].find((literal) => !current.has(literal.variable));
      if (!branchLiteral) return;
      const variable = branchLiteral.variable;
      const isAtom = atoms.has(variable);
      // Preferir falso nos átomos tende a produzir cenários menores primeiro.
      const values = isAtom ? [false, true] : [true, false];
      for (const value of values) {
        const next = new Map(current);
        next.set(variable, value);
        search(next);
        if (models.length >= maxModels || nodes >= maxNodes) {
          truncated = true;
          return;
        }
      }
    }

    search(new Map());
    models.sort((a, b) => a.score - b.score || JSON.stringify(a.input).localeCompare(JSON.stringify(b.input)));
    return {
      models,
      satisfiable: models.length > 0,
      truncated,
      nodes,
      atomCount: atoms.size,
      clauseCount: clauses.length
    };
  }

  function findMinimalModel(formula, fields, options) {
    const result = findModels(formula, fields, options);
    return {
      ...result,
      model: result.models.length ? result.models[0] : null
    };
  }

  return {
    collectAtoms,
    evaluateAtom,
    evaluateFormula,
    buildWitness,
    scoreInput,
    toCnf,
    findModels,
    findMinimalModel,
    defaultValue
  };
});
