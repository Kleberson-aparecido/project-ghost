(function () {
  'use strict';

  const source = document.getElementById('source');
  const analyzeButton = document.getElementById('analyze');
  const errorBox = document.getElementById('error');
  const summary = document.getElementById('summary');
  const findings = document.getElementById('findings');
  const status = document.getElementById('status');
  const audit = document.getElementById('audit');
  const checks = document.getElementById('checks');
  const exampleButtons = [...document.querySelectorAll('[data-example]')];

  function escapeHtml(value) {
    return String(value)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function formatScenarioValue(value) {
    if (value === true) return 'verdadeiro';
    if (value === false) return 'falso';
    return String(value);
  }

  function loadExample(key) {
    const example = window.FrestaAnalyzer.EXAMPLES[key];
    if (!example) return;
    source.value = example.source;
    exampleButtons.forEach((button) => {
      button.classList.toggle('active', button.dataset.example === key);
    });
    analyze();
  }

  function renderSummary(result) {
    const metrics = [
      [result.summary.errors, 'erros'],
      [result.summary.warnings, 'alertas'],
      [result.summary.rules, 'regras'],
      [result.summary.fields, 'campos']
    ];
    summary.innerHTML = metrics.map(([value, label]) =>
      `<div class="metric"><strong>${value}</strong><span>${label}</span></div>`
    ).join('');
  }

  function renderFindings(result) {
    if (!result.findings.length) {
      findings.innerHTML = `<div class="empty"><strong>Nenhuma falha encontrada dentro dos domínios declarados.</strong><br>Isso não prova que a regra comercial esteja certa; prova que não há contradição, lacuna obrigatória, conflito de prioridade nem caminho morto detectável neste modelo.</div>`;
      return;
    }
    findings.innerHTML = result.findings.map((finding) => {
      const scenario = finding.scenario
        ? `<dl class="scenario">${Object.entries(finding.scenario).map(([field, value]) =>
            `<div><dt>${escapeHtml(field)}</dt><dd>${escapeHtml(formatScenarioValue(value))}</dd></div>`
          ).join('')}</dl>`
        : '<p><strong>Sem cenário:</strong> a condição é impossível dentro do domínio declarado.</p>';
      const rules = finding.rules && finding.rules.length
        ? `<div class="rules">${finding.rules.map((rule) => `<span class="chip">${escapeHtml(rule)}</span>`).join('')}</div>`
        : '';
      return `
        <article class="finding ${escapeHtml(finding.severity)}">
          <div class="finding-head">
            <h3>${escapeHtml(finding.id)} · ${escapeHtml(finding.title)}</h3>
            <span class="severity ${escapeHtml(finding.severity)}">${escapeHtml(finding.severity)}</span>
          </div>
          ${rules}
          <p><strong>Menor cenário encontrado</strong></p>
          ${scenario}
          <p>${escapeHtml(finding.explanation)}</p>
          <p class="suggestion"><strong>Correção sugerida:</strong> ${escapeHtml(finding.suggestion)}</p>
        </article>`;
    }).join('');
  }

  function renderChecks(result) {
    audit.hidden = false;
    checks.innerHTML = `
      <table class="checks">
        <thead><tr><th>Pergunta ao solver</th><th>Existe cenário?</th><th>Modelos</th><th>Nós DPLL</th></tr></thead>
        <tbody>
          ${result.checks.map((check) => `
            <tr>
              <td>${escapeHtml(check.label)}</td>
              <td>${check.satisfiable ? 'sim' : 'não'}</td>
              <td>${check.modelsExamined}${check.truncated ? ' (limite)' : ''}</td>
              <td>${check.nodes}</td>
            </tr>`).join('')}
        </tbody>
      </table>`;
  }

  function analyze() {
    errorBox.hidden = true;
    errorBox.textContent = '';
    try {
      const result = window.FrestaAnalyzer.analyzeText(source.value);
      renderSummary(result);
      renderFindings(result);
      renderChecks(result);
      status.textContent = result.summary.total
        ? `${result.summary.total} achado(s) com cenário auditável.`
        : 'Análise concluída sem achados.';
    } catch (error) {
      summary.innerHTML = '';
      findings.innerHTML = '';
      audit.hidden = true;
      status.textContent = 'Corrija a entrada para analisar.';
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    }
  }

  exampleButtons.forEach((button) => {
    button.addEventListener('click', () => loadExample(button.dataset.example));
  });
  analyzeButton.addEventListener('click', analyze);
  source.addEventListener('input', () => {
    exampleButtons.forEach((button) => button.classList.remove('active'));
    status.textContent = 'Texto alterado. Clique em Analisar falhas.';
  });

  loadExample('loja');
})();
