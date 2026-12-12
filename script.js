/* Interface: importação, pesquisa, filtros, paginação e renderização dos candidatos.
   Todo conteúdo da planilha entra na página via textContent (sem HTML executável). */
(() => {
  const $ = id => document.getElementById(id);
  const PREVIEW = 6; // respostas visíveis antes de expandir o cartão
  const state = { data: null, index: [], query: '', filters: new Map(), cols: {}, page: 1, size: 20, open: new Set(), file: null, keep: false };

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  let toastTimer;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 4500);
  }

  function banner(msg, kind, items = []) {
    const b = $('banner'), close = el('button', null, '×');
    b.replaceChildren(); b.className = 'banner ' + (kind || '');
    close.type = 'button'; close.setAttribute('aria-label', 'Fechar aviso'); close.onclick = () => { b.hidden = true; };
    b.append(close, el('div', null, msg));
    if (items.length) {
      const ul = el('ul');
      items.slice(0, 8).forEach(i => ul.append(el('li', null, i)));
      if (items.length > 8) ul.append(el('li', null, `… e mais ${items.length - 8} aviso(s).`));
      b.append(ul);
    }
    b.hidden = false;
  }

  /* ---------- dados ---------- */
  function setData(data, keep = false) {
    state.data = data;
    state.index = data.r.map((cells, i) => ({ i, cells, s: Sheet.norm(cells.join(' | ')) }));
    state.cols = {};
    if (keep) pruneFilters();
    else { state.filters = new Map(); state.query = ''; $('search').value = ''; state.open.clear(); }
    state.page = 1;
    fillControls();
    state.data.h.forEach((_, i) => colInfo(i));
    $('empty').hidden = true; $('app').hidden = false;
    $('btnRefresh').disabled = $('btnRemove').disabled = false;
    const tag = $('loadedTag');
    tag.textContent = tag.title = `${data.f} · ${data.r.length} candidatos`;
    tag.hidden = false;
    render();
  }

  function fillControls() {
    const sel = $('nameCol');
    sel.replaceChildren(...state.data.h.map((t, i) => { const o = el('option', null, t); o.value = i; return o; }));
    sel.value = state.data.c;
  }

  /* ---------- opções de filtro: consolidadas por Normalizer, calculadas uma vez por planilha ---------- */
  const colInfo = ci => state.cols[ci] || (state.cols[ci] = Normalizer.analyze(state.data.h[ci], state.data.r.map(row => row[ci])));

  // ao atualizar a planilha, mantém só os filtros cuja pergunta e resposta ainda existem
  function pruneFilters() {
    for (const [col, set] of [...state.filters]) {
      const ci = state.data.h.indexOf(col);
      const valid = ci < 0 ? [] : [...set].filter(k => colInfo(ci).labels.has(k));
      if (valid.length) state.filters.set(col, new Set(valid)); else state.filters.delete(col);
    }
  }

  async function importFile(file, keep) {
    $('loading').hidden = false;
    await new Promise(r => setTimeout(r, 30)); // deixa o indicador aparecer
    try {
      const { warnings, ...data } = await Sheet.read(file);
      state.file = file;
      setData(data, keep);
      const n = data.r.length;
      const msg = `${keep ? 'Planilha atualizada' : 'Planilha carregada'}: ${n} candidato${n === 1 ? '' : 's'} identificado${n === 1 ? '' : 's'} em "${file.name}".`;
      if (warnings.length) banner(`${msg} Verifique os avisos:`, '', warnings);
      else { $('banner').hidden = true; toast(msg); }
    } catch (e) {
      banner(e.message || 'Erro inesperado ao importar a planilha.', 'error');
    } finally {
      $('loading').hidden = true;
    }
  }

  /* ---------- pesquisa e filtros ---------- */
  function filtered() {
    const terms = Sheet.norm(state.query).split(/\s+/).filter(Boolean);
    const fs = [...state.filters].map(([col, set]) => ({ keys: colInfo(state.data.h.indexOf(col)).keys, set }));
    return state.index.filter(r => terms.every(t => r.s.includes(t)) && fs.every(f => f.keys[r.i].some(k => f.set.has(k))));
  }

  /* ---------- renderização ---------- */
  function card(r) {
    const { h, c } = state.data, open = state.open.has(r.i), art = el('article', 'card');
    art.append(el('h3', null, r.cells[c].trim() || '(sem nome)'));
    const fields = h.map((q, i) => [q, r.cells[i]]).filter((_, i) => i !== c);
    const dl = el('dl');
    (open ? fields : fields.slice(0, PREVIEW)).forEach(([q, a]) => {
      const g = el('div'), has = a.trim() !== '';
      g.append(el('dt', null, q), el('dd', has ? null : 'empty', has ? a : '—'));
      dl.append(g);
    });
    art.append(dl);
    if (fields.length > PREVIEW) {
      const b = el('button', 'btn more', open ? 'Recolher respostas' : `Ver todas as ${fields.length} respostas`);
      b.type = 'button'; b.setAttribute('aria-expanded', open);
      b.onclick = () => { open ? state.open.delete(r.i) : state.open.add(r.i); art.replaceWith(card(r)); };
      art.append(b);
    }
    return art;
  }

  function render() {
    if (!state.data) return;
    const res = filtered(), total = res.length, pages = Math.max(1, Math.ceil(total / state.size));
    state.page = Math.min(Math.max(1, state.page), pages);
    const start = (state.page - 1) * state.size, slice = res.slice(start, start + state.size);
    $('list').replaceChildren(...slice.map(card));
    $('none').hidden = total > 0;
    $('pageNum').textContent = `Página ${state.page} de ${pages}`;
    $('info').textContent = total ? `Exibindo ${start + 1}–${start + slice.length} de ${total} candidatos.` : 'Nenhum candidato exibido.';
    $('prev').disabled = state.page <= 1;
    $('next').disabled = state.page >= pages;
    renderChips();
  }

  /* ---------- chips dos filtros ativos ---------- */
  function renderChips() {
    const chips = [];
    state.filters.forEach((set, col) => {
      const info = colInfo(state.data.h.indexOf(col));
      set.forEach(key => {
        const text = `${col}: ${info.labels.get(key)}`, chip = el('span', 'chip'), x = el('button', null, '×');
        chip.title = text; chip.append(el('span', null, text), x);
        x.type = 'button'; x.setAttribute('aria-label', `Remover filtro ${text}`);
        x.onclick = () => { set.delete(key); if (!set.size) state.filters.delete(col); state.page = 1; render(); };
        chips.push(chip);
      });
    });
    $('chips').replaceChildren(...chips);
    $('fCount').textContent = chips.length; $('fCount').hidden = !chips.length;
  }

  /* ---------- painel de filtros (seleções pendentes ficam em panel.draft) ---------- */
  const panel = { draft: new Map(), col: 0, data: null };
  const cloneFilters = m => new Map([...m].map(([c, s]) => [c, new Set(s)]));

  function renderPanelCols() {
    const nav = $('fpCols'), top = nav.scrollTop;
    nav.replaceChildren(...state.data.h.map((q, i) => {
      const b = el('button', i === panel.col ? 'active' : null), n = (panel.draft.get(q) || []).size;
      b.type = 'button'; b.title = q; b.dataset.i = i;
      b.append(el('span', 'q', q));
      if (n) b.append(el('span', 'badge', n));
      return b;
    }));
    nav.scrollTop = top;
  }

  function renderPanelOpts() {
    const q = state.data.h[panel.col], info = colInfo(panel.col), sel = panel.draft.get(q) || new Set();
    const term = Sheet.norm($('fpSearch').value), shown = info.opts.filter(o => !term || o.s.includes(term));
    $('fpTitle').textContent = q;
    let last = null;
    $('fpOpts').replaceChildren(...(shown.length ? shown.flatMap(o => {
      const out = o.group && o.group !== last ? [el('h4', 'fp-group', o.group)] : [];
      last = o.group;
      const b = el('button', 'opt' + (sel.has(o.key) ? ' on' : ''), o.label);
      b.type = 'button'; b.title = o.label; b.dataset.key = o.key; b.setAttribute('aria-pressed', sel.has(o.key));
      return [...out, b];
    }) : [el('p', 'fp-none', info.opts.length ? 'Nenhuma opção encontrada.' : 'Esta pergunta não tem respostas preenchidas.')]));
  }

  $('btnFilters').onclick = () => {
    if (panel.data !== state.data) { panel.data = state.data; panel.col = 0; }
    panel.draft = cloneFilters(state.filters);
    $('fpSearch').value = '';
    renderPanelCols(); renderPanelOpts();
    $('filterDlg').showModal();
  };
  $('fpCols').onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    panel.col = Number(b.dataset.i); $('fpSearch').value = '';
    renderPanelCols(); renderPanelOpts();
  };
  $('fpSearch').oninput = renderPanelOpts;
  $('fpOpts').onclick = e => {
    const b = e.target.closest('.opt');
    if (!b) return;
    const q = state.data.h[panel.col], set = panel.draft.get(q) || new Set(), key = b.dataset.key;
    if (set.has(key)) set.delete(key); else set.add(key);
    if (set.size) panel.draft.set(q, set); else panel.draft.delete(q);
    b.classList.toggle('on'); b.setAttribute('aria-pressed', set.has(key));
    renderPanelCols();
  };
  $('fpClear').onclick = () => { panel.draft.clear(); renderPanelCols(); renderPanelOpts(); };
  $('fpApply').onclick = () => { state.filters = cloneFilters(panel.draft); state.page = 1; $('filterDlg').close(); render(); };
  $('fpClose').onclick = () => $('filterDlg').close();
  $('filterDlg').addEventListener('click', e => { if (e.target === e.currentTarget) e.currentTarget.close(); });

  /* ---------- eventos ---------- */
  $('btnImport').onclick = () => $('fileInput').click();
  $('fileInput').onchange = e => {
    const file = e.target.files[0], keep = state.keep;
    state.keep = false; e.target.value = '';
    if (file) importFile(file, keep);
  };

  $('btnRefresh').onclick = async () => {
    if (state.file) {
      try { await state.file.slice(0, 1).arrayBuffer(); return importFile(state.file, true); }
      catch (e) { /* o navegador não deixa reabrir o arquivo: pedir de novo */ }
    }
    toast('Selecione novamente o arquivo para atualizar os dados.');
    state.keep = true; $('fileInput').click();
  };

  $('btnRemove').onclick = () => { $('confirm').returnValue = ''; $('confirm').showModal(); };
  $('confirm').addEventListener('close', () => {
    if ($('confirm').returnValue !== 'ok') return;
    Object.assign(state, { data: null, index: [], query: '', filters: new Map(), page: 1, file: null, keep: false });
    state.open.clear();
    $('search').value = '';
    $('app').hidden = true; $('empty').hidden = false; $('banner').hidden = true; $('loadedTag').hidden = true;
    $('btnRefresh').disabled = $('btnRemove').disabled = true;
    toast('Planilha removida e dados apagados deste navegador.');
  });

  $('search').oninput = e => { state.query = e.target.value; state.page = 1; render(); };
  $('size').onchange = e => { state.size = Number(e.target.value); state.page = 1; render(); };
  $('prev').onclick = () => { state.page--; render(); };
  $('next').onclick = () => { state.page++; render(); };
  $('nameCol').onchange = e => { state.data.c = Number(e.target.value); render(); };
})();
