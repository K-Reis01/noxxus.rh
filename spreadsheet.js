/* Leitura de planilhas (XLSX, XLS, CSV) e organização em {headers, rows}.
   Cada linha = candidato; cada coluna = pergunta. Nenhuma coluna é descartada. */
const Sheet = (() => {
  const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

  async function readCsvText(file) {
    const buf = await file.arrayBuffer();
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch (e) { return new TextDecoder('windows-1252').decode(buf); } // CSV exportado do Excel antigo
  }

  async function read(file) {
    if (!window.XLSX) throw new Error('A biblioteca de leitura (SheetJS) não carregou. Conecte-se à internet ou copie xlsx.full.min.js para a pasta assets/.');
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) throw new Error('Formato não suportado. Use um arquivo XLSX, XLS ou CSV.');
    let wb;
    try {
      wb = /\.csv$/i.test(file.name)
        ? XLSX.read(await readCsvText(file), { type: 'string' })
        : XLSX.read(await file.arrayBuffer(), { type: 'array' });
    } catch (e) {
      throw new Error('Não foi possível ler o arquivo. Ele pode estar corrompido, protegido por senha ou ter sido movido.');
    }
    const name = wb.SheetNames[0];
    if (!name) throw new Error('A planilha não possui nenhuma aba.');
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '', blankrows: false });
    return parse(rows, file.name);
  }

  function parse(rows, fileName) {
    if (rows.length < 2) throw new Error('Nenhum candidato encontrado: a planilha precisa ter uma linha de cabeçalho e ao menos uma linha de dados.');
    const warnings = [], seen = {};
    const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
    const headers = Array.from({ length: width }, (_, i) => {
      let t = String(rows[0][i] ?? '').trim();
      if (!t) { t = `Coluna ${i + 1}`; warnings.push(`A coluna ${i + 1} não tem cabeçalho e foi chamada de "${t}".`); }
      if (seen[t]) { const n = `${t} (${++seen[t]})`; warnings.push(`Cabeçalho repetido "${t}": a coluna foi renomeada para "${n}".`); return n; }
      seen[t] = 1;
      return t;
    });
    const data = rows.slice(1).map(r => Array.from({ length: width }, (_, i) => String(r[i] ?? '')));

    const keys = headers.map(norm);
    let nameCol = keys.findIndex(k => ['nome', 'nome completo', 'candidato', 'name'].includes(k));
    if (nameCol < 0) nameCol = keys.findIndex(k => k.includes('nome') || k.includes('candidato'));
    if (nameCol < 0) { nameCol = 0; warnings.push('Não foi possível identificar a coluna do nome. Usando a primeira coluna; ajuste em "Coluna do nome".'); }

    return { f: fileName, t: Date.now(), h: headers, r: data, c: nameCol, warnings };
  }

  return { read, parse, norm };
})();
