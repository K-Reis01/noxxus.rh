/* Normalização e agrupamento das respostas para o painel de filtros (100% local).
   Não altera a planilha: para cada pergunta devolve as opções consolidadas e, para cada linha,
   as opções a que ela pertence (uma resposta pode pertencer a várias, ex.: "Sim" e "A/B").
   Princípio: na dúvida, manter as respostas separadas. */
const Normalizer = (() => {
  const strip = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const canon = s => strip(s).toLowerCase();
  const words = s => canon(s).replace(/[^a-z0-9]+/g, ' ').trim();

  /* ---------- estados e siglas ---------- */
  const STATES = new Map(Object.entries({
    ac: 'Acre', al: 'Alagoas', ap: 'Amapá', am: 'Amazonas', ba: 'Bahia', ce: 'Ceará', df: 'Distrito Federal',
    es: 'Espírito Santo', go: 'Goiás', ma: 'Maranhão', mt: 'Mato Grosso', ms: 'Mato Grosso do Sul', mg: 'Minas Gerais',
    pa: 'Pará', pb: 'Paraíba', pr: 'Paraná', pe: 'Pernambuco', pi: 'Piauí', rj: 'Rio de Janeiro', rn: 'Rio Grande do Norte',
    rs: 'Rio Grande do Sul', ro: 'Rondônia', rr: 'Roraima', sc: 'Santa Catarina', sp: 'São Paulo', se: 'Sergipe', to: 'Tocantins',
  }));
  const NAME2UF = new Map([...STATES].map(([uf, n]) => [words(n), uf]));
  const NAMES = [...NAME2UF.keys()].sort((a, b) => b.length - a.length).map(n => n.replace(/ /g, '\\s+')).join('|');
  const UFS = [...STATES.keys()].join('|');
  const Q = `(?:${NAMES}|${UFS})`;
  // qualificador de estado no fim: "Antas (BA)", "Antas-Bahia", "Antas, BA", "Antas Bahia", "Antas BA"
  const RE_END = [
    new RegExp(`^(.*?\\S)\\s*[(\\[]\\s*${Q}\\s*[)\\]]\\s*$`, 'i'),
    new RegExp(`^(.*?\\S)\\s*[-–—/,]\\s*${Q}\\s*\\.?$`, 'i'),
    new RegExp(`^(.*?\\S)\\s+(?:${NAMES})\\s*\\.?$`, 'i'),
    new RegExp(`^(.*?\\S)\\s+(?:${UFS.toUpperCase()})\\s*\\.?$`), // sigla colada só se escrita em maiúsculas
  ];
  function stripState(raw) {
    const a = strip(raw);
    if (a.length !== raw.length) return raw;
    for (const re of RE_END) { const m = a.match(re); if (m) return raw.slice(0, m[1].length); }
    return raw;
  }

  /* ---------- comparação de textos ---------- */
  const ABBR = new Map([['ens', 'ensino'], ['sup', 'superior'], ['fund', 'fundamental'], ['comp', 'completo'],
    ['incomp', 'incompleto'], ['tec', 'tecnico'], ['sto', 'santo'], ['sta', 'santa']]);
  const tokens = s => words(s).split(' ').filter(Boolean).map(t => ABBR.get(t) || t);

  function osa(a, b) { // distância de edição com troca de letras vizinhas
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
    return d[a.length][b.length];
  }
  // erro de digitação "claro": mesma quantidade de palavras, UMA palavra diferente, com 6+ letras,
  // mesma inicial, sem números e a 1 edição de distância
  function near(a, b) {
    if (a.length !== b.length) return false;
    const diff = a.map((t, i) => (t === b[i] ? -1 : i)).filter(i => i >= 0);
    if (diff.length !== 1) return false;
    const x = a[diff[0]], y = b[diff[0]];
    return x.length >= 6 && y.length >= 6 && x[0] === y[0] && !/\d/.test(x + y) && osa(x, y) === 1;
  }

  /* ---------- Sim / Não ---------- */
  const SN = /^(sim|nao)(?:\s*[,.;:!?\-–(]|\s*$)/;
  const snOf = raw => { const m = canon(raw).trim().match(SN); return m && 'sn:' + m[1]; };
  const SN_LABEL = { 'sn:sim': 'Sim', 'sn:nao': 'Não' };

  /* ---------- CNH (só em perguntas sobre habilitação) ---------- */
  const isCnh = h => /\b(cnh|habilitacao|motorista)\b/.test(canon(h));
  const CAT_KEY = new Set(['categoria', 'categorias', 'cat', 'cnh', 'habilitacao', 'carteira']);
  const FILL = new Set(['de', 'do', 'da', 'tipo', 'na', 'no']);
  const MULTI = new Set(['ab', 'ac', 'ad', 'bc', 'bd', 'cd', 'ce', 'abc']);
  const PROC = /\b(tirando|tiro|fazendo|em processo|processo de|em andamento|iniciei|autoescola|auto escola|aulas|cursando)\b/;
  const NEG = /\b(?:ainda\s+)?nao(?:\s+(?:possuo|tenho|possui|tem|sou|tirei|fiz|habilitado|habilitada|cnh))*\b|\bnunca\b/g;
  const POS = /\b(sim|possuo|possui|tenho|habilitado|habilitada)\b/;

  // categorias A–E citadas depois de "categoria"/"CNH" ou quando a resposta inteira é só categorias.
  // "a"/"e" minúsculos só valem no fim da resposta (podem ser artigo/conjunção).
  function cnhCats(raw) {
    const toks = raw.match(/[\p{L}\p{N}]+/gu) || [], low = toks.map(canon), n = toks.length, found = new Set();
    const isCat = i => MULTI.has(low[i]) || (/^[a-e]$/.test(low[i]) && (toks[i] === toks[i].toUpperCase() || i === n - 1));
    const run = s => {
      const got = []; let i = s;
      while (i < n) {
        if ((low[i] === 'e' || low[i] === 'ou') && got.length && i + 1 < n && isCat(i + 1)) i++;
        else if (isCat(i)) { got.push(...low[i]); i++; } else break;
      }
      return { got, end: i };
    };
    toks.forEach((_, k) => {
      if (!CAT_KEY.has(low[k])) return;
      let s = k + 1;
      while (s < n && FILL.has(low[s])) s++;
      run(s).got.forEach(c => found.add(c.toUpperCase()));
    });
    if (!found.size) {
      const r = run(low[0] === 'sim' ? 1 : 0);
      if (r.got.length && r.end === n) r.got.forEach(c => found.add(c.toUpperCase()));
    }
    return [...found].sort();
  }

  // devolve [[chave, rótulo, grupo]] ou null quando a resposta é ambígua
  function cnhTags(raw) {
    const t = words(raw), cats = cnhCats(raw);
    if (/renov/.test(t)) return null;
    const catTags = cats.length ? [...cats, ...(cats.length > 1 ? [cats.join('/')] : [])].map(c => ['cnh:' + c, c, 'Categorias']) : [];
    if (PROC.test(t)) return [['cnh:proc', 'Em processo', 'Situação'], ...catTags];
    const rest = t.replace(NEG, ' ');
    if (rest !== t) return cats.length || POS.test(rest) || rest.trim().split(/\s+/).length > 2 ? null : [['sn:nao', 'Não', 'Situação']];
    return cats.length || POS.test(t) ? [['sn:sim', 'Sim', 'Situação'], ...catTags] : null;
  }

  /* ---------- opções de uma resposta ---------- */
  function itemsOf(raw, cnh) {
    const v = String(raw).replace(/\s+/g, ' ').trim();
    if (!v) return [];
    const c = cnh && cnhTags(v);
    if (c) return c.map(([k, l, g]) => ({ k, l, g }));
    const sn = snOf(v);
    if (sn) return [{ k: sn, l: SN_LABEL[sn], g: cnh ? 'Situação' : '' }];
    const w = words(v), uf = NAME2UF.get(w) || (STATES.has(w) ? w : null); // "Bahia", "BA", "ba"
    if (uf) return [{ k: 'uf:' + uf, l: STATES.get(uf), g: '' }];
    const d = stripState(v).replace(/[\s.,;:!?\-–—(\[]+$/, '').trim() || v;
    const t = tokens(d).sort();
    return [{ k: t.length ? 'g:' + t.join(' ') : 'r:' + v, d, t, g: '' }];
  }

  const isMixed = s => (s !== s.toLowerCase() && s !== s.toUpperCase() ? 1 : 0);
  const pick = vars => [...vars].sort((a, b) => isMixed(b[0]) - isMixed(a[0]) || b[1] - a[1])[0][0];

  /** values: respostas originais da coluna. Retorna {keys: chaves[] por linha, labels, opts}. */
  function analyze(header, values) {
    const cnh = isCnh(header), items = values.map(v => itemsOf(v, cnh)), groups = new Map();
    items.flat().forEach(it => {
      if (!groups.has(it.k)) groups.set(it.k, { key: it.k, label: it.l || null, group: it.g || '', t: it.t, n: 0, vars: new Map() });
      const g = groups.get(it.k);
      g.n++;
      if (it.d) g.vars.set(it.d, (g.vars.get(it.d) || 0) + 1);
    });

    // erros de digitação: uma variante rara só entra num "cabeça" 3x mais frequente (comparação sempre com o cabeça, nunca em cadeia)
    const alias = new Map(), heads = new Map();
    const cand = [...groups.values()].filter(g => g.t && g.t.length <= 6).sort((a, b) => b.n - a.n);
    if (cand.length <= 800) cand.forEach(g => {
      if (!heads.has(g.t.length)) heads.set(g.t.length, []);
      const list = heads.get(g.t.length), h = list.find(x => x.n >= 3 * g.n && near(x.t, g.t));
      if (!h) { list.push(g); return; }
      alias.set(g.key, h.key);
      g.vars.forEach((c, d) => h.vars.set(d, (h.vars.get(d) || 0) + c));
      h.n += g.n;
    });
    alias.forEach((_, k) => groups.delete(k));

    const labels = new Map(), opts = [];
    groups.forEach(g => {
      const label = g.label || pick(g.vars);
      labels.set(g.key, label);
      opts.push({ key: g.key, label, group: g.group, s: canon(label) });
    });
    const rank = o => (o.key === 'sn:sim' ? 0 : o.key === 'sn:nao' ? 1 : o.key === 'cnh:proc' ? 2 : o.group === 'Categorias' ? 3 : 4);
    opts.sort((a, b) => rank(a) - rank(b)
      || (rank(a) === 3 ? a.label.length - b.label.length : 0)
      || a.label.localeCompare(b.label, 'pt-BR', { numeric: true }));
    if (opts.some(o => o.group)) opts.forEach(o => { o.group = o.group || 'Demais respostas'; });

    const keys = items.map(its => [...new Set(its.map(i => alias.get(i.k) || i.k))]);
    return { keys, labels, opts };
  }

  return { analyze };
})();
