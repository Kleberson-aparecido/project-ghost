# FRESTA — Motor de Descoberta de Falhas em Sistemas de Regras

O **FRESTA** encontra falhas lógicas em conjuntos de regras de negócio e devolve o **menor cenário concreto** capaz de reproduzir cada problema. Ele não testa exemplos escolhidos a mão: ele formula perguntas de satisfatibilidade e procura uma testemunha dentro dos domínios declarados.

> Investigação preliminar de originalidade: o mecanismo específico deste projeto — DSL em português para regras de loja/acesso, conversão para CNF, DPLL com teoria de domínios e minimização auditável do contraexemplo — foi desenhado para este portfólio. Isso **não** é garantia de que nunca existiu algo parecido no mundo, nem substitui busca patentária exaustiva ou análise jurídica de anterioridade.

## Problema

Sistemas de regras parecem simples até crescerem:

- duas regras mandam valores diferentes para a mesma saída;
- uma saída obrigatória fica sem resposta em algum cenário;
- uma regra menor é escondida por uma prioridade maior;
- uma condição nunca pode acontecer;
- uma regra existe, mas outra sempre decide antes dela.

Testes comuns só encontram os casos que alguém lembrou de testar. O FRESTA inverte a pergunta: **existe algum cenário permitido que quebra o conjunto?** Se existe, ele mostra esse cenário.

## O que ele detecta

| Falha | Pergunta feita ao solver |
|---|---|
| Contradição | Duas regras de mesma prioridade podem valer juntas e discordar da saída? |
| Lacuna | Existe cenário em que nenhuma regra define uma saída obrigatória? |
| Prioridade conflitante | Uma regra maior esconde outra em algum cenário concreto? |
| Caminho inalcançável | A condição da regra é impossível no domínio declarado? |
| Regra sombreada | Toda vez que a regra vale, uma prioridade maior já decidiu todas as saídas dela? |

Cada achado inclui regras envolvidas, menor cenário encontrado, explicação em português simples e sugestão de correção.

## Linguagem própria

A DSL é deliberadamente limitada e estruturada. Ela não tenta interpretar linguagem natural.

```text
campo quantidade inteiro entre 0 e 100
campo cidade texto opcoes "Guarulhos", "São Paulo"
campo clienteVip booleano
exige desconto
regra base prioridade 10 quando quantidade >= 1 entao desconto = 0, frete = 12
regra volume prioridade 10 quando quantidade >= 10 entao desconto = 10
```

Nesse exemplo, o FRESTA encontra:

- **contradição** em `quantidade = 10`, porque `base` e `volume` têm a mesma prioridade e discordam de `desconto`;
- **lacuna** em `quantidade = 0`, porque ninguém define `desconto`.

### Sintaxe

- `campo nome inteiro entre mínimo e máximo`
- `campo nome numero entre mínimo e máximo`
- `campo nome texto opcoes "A", "B"`
- `campo nome booleano`
- `exige saida`
- `regra nome prioridade N quando condição entao saida = valor`
- Condições: `==`, `!=`, `>`, `>=`, `<`, `<=`, `em [lista]`, `e`, `ou`, `nao` e parênteses.
- Comentários começam com `#`.
- Prioridade maior vence. Mesma prioridade discordando é contradição.

## Mecanismo

```text
DSL
 └─ parser + validação de tipos/domínios
     └─ AST das condições
         └─ perguntas de falha
             └─ conversão de Tseitin para CNF
                 └─ DPLL com propagação unitária
                     └─ teoria de domínios (intervalos, opções, booleanos)
                         └─ testemunha concreta
                             └─ minimização campo a campo
                                 └─ contraexemplo auditável
```

Detalhes de engenharia:

- **Parser próprio** com linha/coluna nos erros, rejeição de campo não declarado e de tipo incompatível.
- **AST explícita** para condições booleanas e comparações atômicas.
- **Tseitin** converte fórmulas arbitrárias com `e`, `ou` e `não` para CNF sem explosão exponencial da fórmula.
- **DPLL próprio** com propagação unitária, enumeração de modelos e cláusulas de bloqueio.
- **Teoria de domínios** poda atribuições logicamente possíveis, mas numericamente impossíveis — por exemplo `tentativas > 5 e tentativas < 3`.
- **Testemunha verificada**: todo cenário retornado é reavaliado contra a fórmula original.
- **Minimização**: cada campo é empurrado para o valor padrão mais próximo que ainda reproduz a falha, produzindo um contraexemplo pequeno e legível.
- Limites explícitos de 40 regras e 32 comparações distintas por análise para manter a busca auditável no navegador.

## Projetos parecidos e diferença honesta

Existem tecnologias maduras na mesma família ampla: solvers SAT/SMT, verificação formal, motores de regras, análise estática e testes baseados em propriedades. O FRESTA **não inventou** SAT, DPLL, Tseitin, AST ou verificação formal.

A contribuição deste projeto é a combinação aplicada:

1. DSL curta em português para regras de negócio;
2. perguntas de falha formuladas automaticamente a partir de prioridades e saídas obrigatórias;
3. solver próprio integrado a domínios de loja/acesso;
4. contraexemplo mínimo explicado para uma pessoa não especialista;
5. tudo rodando localmente, sem API paga e sem fingir IA.

## Como rodar

Abra `index.html` diretamente no navegador ou sirva a pasta:

```bash
npm start
# http://localhost:8000
```

Não há dependências, backend, login, chave de API ou envio de dados. As regras digitadas ficam no navegador.

## Como testar

```bash
npm test
```

A suíte cobre parser, AST, erros de entrada, satisfatibilidade, insatisfatibilidade, contradição, lacuna, prioridade conflitante, caminho inalcançável, regra sombreada, domínio de texto e contraexemplo mínimo.

## Arquitetura

| Arquivo | Responsabilidade |
|---|---|
| `index.html` | Estrutura da demonstração |
| `styles.css` | Visual premium azul/roxo e responsividade |
| `src/parser.js` | Tokenizer, parser, AST e validação |
| `src/solver.js` | CNF/Tseitin, DPLL, teoria de domínios, testemunha e minimização |
| `src/analyzer.js` | Perguntas de falha, achados, explicações e exemplos |
| `src/app.js` | Interface separada da lógica |
| `tests/fresta.test.js` | Testes automatizados com Node |

A lógica roda no navegador e no Node sem duplicação.

## Limites

- Não entende linguagem natural; a entrada precisa seguir a DSL.
- Não executa o sistema real nem lê banco de dados, planilha ou código de produção.
- Prova falhas dentro dos domínios declarados. Domínio errado pode esconder falha real ou criar alerta irrelevante.
- Prioridade conflitante pode ser uma exceção intencional; por isso é alerta, não erro automático.
- Saídas são literais. Ainda não há expressões aritméticas na saída, datas, listas de objetos ou regras recursivas.
- A busca tem limites de regras/comparações/modelos para continuar rápida e auditável.
- Não é garantia de originalidade mundial nem de ausência de patentes semelhantes.

## Segurança e privacidade

- Nenhum dado real é necessário para a demonstração.
- Nenhum segredo, chave ou API paga é usado.
- Não há `eval`; a DSL é interpretada pelo parser próprio.
- A interface escapa HTML ao renderizar regras, cenários e mensagens.
- Nada é enviado para servidor pela página.

## Roadmap

1. Exportar relatório de falhas em Markdown/JSON.
2. Importar regras de CSV/JSON estruturado.
3. Saídas calculadas com expressões aritméticas verificáveis.
4. Comparação entre duas versões do conjunto de regras.
5. Sugestão automática de correção mínima com nova prova após a alteração.
6. Biblioteca reutilizável para CI: falhar o build quando surgir contradição ou lacuna.

## Estado

Primeiro projeto da nova série de reconstrução, reaproveitando localmente o repositório existente `project-ghost` para manter a URL já criada. A reconstrução anterior do GHOST foi preservada fora do repositório em `_backup-ghost-reconstruido-2027-01-02`. Construído localmente para aprovação antes de qualquer publicação no GitHub; os outros 9 repositórios serão refeitos um por um nos seus mapeamentos existentes.
