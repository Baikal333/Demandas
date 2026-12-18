/* Interfaz del anonimizador. Todo ocurre en el navegador. */
(function () {
  'use strict';
  const A = window.Anonimizador;
  const F = window.Formatos;
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  if (window.pdfjsLib) window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'about:blank';

  const state = (window.__anonState = {
    doc: null,
    entities: [],
    overrides: new Map(), // clave -> {enabled, replacement}
    manual: [], // [{text, type}]
    view: 'orig',
  });
  const keyOf = (e) => e.type + '|' + e.text.toLowerCase();

  // ------------------------------------------------------------ opciones
  const catsEl = $('#cats');
  for (const c of A.CATEGORIES) {
    if (c.id === 'manual' || c.id === 'custom') continue;
    catsEl.insertAdjacentHTML('beforeend', `<label class="check"><input type="checkbox" data-cat="${c.id}" ${c.on ? 'checked' : ''}> ${esc(c.label)}</label>`);
  }
  function options() {
    const categories = {};
    $$('[data-cat]').forEach((i) => { categories[i.dataset.cat] = i.checked; });
    const custom = $('#custom').value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const [text, replacement] = l.split('=>').map((s) => s.trim());
      return { text, replacement: replacement || '' };
    });
    return {
      categories,
      style: $('input[name="style"]:checked').value,
      custom,
      extraEntities: state.manual,
    };
  }
  // Re-analizar al cambiar opciones
  $('#settings').addEventListener('change', (ev) => {
    if (ev.target.id === 'opt-meta' || ev.target.id === 'opt-images') return;
    if (state.doc) analyze();
  });
  let customTimer;
  $('#custom').addEventListener('input', () => { clearTimeout(customTimer); customTimer = setTimeout(() => state.doc && analyze(), 600); });

  // ------------------------------------------------------------ pestañas
  $$('.tab').forEach((t) => t.addEventListener('click', () => {
    $$('.tab').forEach((x) => x.classList.toggle('active', x === t));
    $$('.tabpane').forEach((p) => { p.hidden = p.dataset.pane !== t.dataset.tab; });
  }));

  // ------------------------------------------------------------ carga
  const drop = $('#drop');
  const input = $('#file');
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
  drop.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files[0]) load(e.dataTransfer.files[0]); });
  // Evita que soltar un archivo fuera de la zona lo abra en el navegador
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());
  input.addEventListener('change', () => { if (input.files[0]) load(input.files[0]); input.value = ''; });
  $('#btn-paste').addEventListener('click', () => {
    const t = $('#paste').value;
    if (!t.trim()) return showError('Pegue algún texto primero.');
    start(F.textDocument(t));
  });

  function showError(msg) { const el = $('#error'); el.textContent = msg; el.hidden = !msg; }
  function busy(on, text) { $('#busy').hidden = !on; if (text) $('#busy-text').textContent = text; }

  async function load(file) {
    showError('');
    busy(true, `Leyendo «${file.name}»…`);
    try {
      const doc = await F.loadDocument(file);
      start(doc);
    } catch (err) {
      console.error(err);
      showError(err.message || String(err));
      $('#step-review').hidden = true;
    } finally { busy(false); }
  }

  function start(doc) {
    state.doc = doc;
    state.overrides.clear();
    state.manual = [];
    showError('');
    $('#file-info').textContent = `${doc.name} · ${doc.label}`;
    $('#warnings').innerHTML = doc.warnings.map((w) => `<div class="alert warn">${esc(w)}</div>`).join('');
    $('#step-review').hidden = false;
    analyze();
    $('#step-review').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function analyze() {
    const list = A.analyze(state.doc.text, options());
    for (const e of list) {
      const o = state.overrides.get(keyOf(e));
      if (o) { if (o.enabled !== undefined) e.enabled = o.enabled; if (o.replacement !== undefined) e.replacement = o.replacement; }
    }
    state.entities = list;
    renderPreview();
    renderList();
  }

  // ------------------------------------------------------------ lista
  function renderList() {
    const q = $('#filter').value.trim().toLowerCase();
    const box = $('#entities');
    const groups = new Map();
    for (const e of state.entities) {
      if (q && !e.text.toLowerCase().includes(q) && !e.replacement.toLowerCase().includes(q)) continue;
      // Partes de nombres que solo aparecen dentro del nombre completo: no aportan nada en la lista.
      if (e.meta && e.meta.part && !e.count) continue;
      if (!groups.has(e.type)) groups.set(e.type, []);
      groups.get(e.type).push(e);
    }
    if (!groups.size) {
      box.innerHTML = `<div class="empty">${state.entities.length ? 'Ningún dato coincide con el filtro.' : 'No se han detectado datos personales. Puede añadirlos manualmente seleccionando texto en la vista previa.'}</div>`;
      return;
    }
    let html = '';
    const order = A.CATEGORIES.map((c) => c.id);
    for (const type of [...groups.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b))) {
      const items = groups.get(type);
      html += `<div class="group-h"><span>${esc(A.CAT_LABEL[type] || type)}</span><span>${items.length}</span></div>`;
      for (const e of items) {
        html += `<div class="ent ${e.enabled ? '' : 'off'}" data-id="${e.id}">
          <input type="checkbox" ${e.enabled ? 'checked' : ''} aria-label="Sustituir ${esc(e.text)}">
          <div class="orig" title="Ver en el documento">${esc(e.text)}<span class="cnt">×${e.count || 0}</span></div>
          <input class="rep" value="${esc(e.replacement)}" aria-label="Sustituto de ${esc(e.text)}">
          ${e.meta && e.meta.residual ? '<span class="badge">2.ª pasada</span>' : ''}${e.type === 'manual' || (e.meta && e.meta.extra) ? '<button class="del" type="button">quitar</button>' : ''}
        </div>`;
      }
    }
    box.innerHTML = html;
  }
  $('#filter').addEventListener('input', renderList);
  const entById = (id) => state.entities.find((e) => e.id === id);
  $('#entities').addEventListener('change', (ev) => {
    const row = ev.target.closest('.ent');
    if (!row) return;
    const e = entById(row.dataset.id);
    if (ev.target.type === 'checkbox') {
      e.enabled = ev.target.checked;
      row.classList.toggle('off', !e.enabled);
      setOverride(e, { enabled: e.enabled });
      renderPreview();
    }
  });
  $('#entities').addEventListener('input', (ev) => {
    if (!ev.target.classList.contains('rep')) return;
    const e = entById(ev.target.closest('.ent').dataset.id);
    e.replacement = ev.target.value;
    setOverride(e, { replacement: e.replacement });
    if (state.view === 'anon') schedulePreview();
  });
  $('#entities').addEventListener('click', (ev) => {
    const row = ev.target.closest('.ent');
    if (!row) return;
    if (ev.target.classList.contains('del')) {
      const e = entById(row.dataset.id);
      state.manual = state.manual.filter((m) => m.text !== e.text);
      analyze();
      return;
    }
    if (ev.target.closest('.orig')) {
      const m = $(`#preview mark[data-id="${row.dataset.id}"]`);
      if (m) { m.scrollIntoView({ block: 'center', behavior: 'smooth' }); m.animate([{ outline: '3px solid var(--accent)' }, { outline: '3px solid transparent' }], { duration: 1400 }); }
    }
  });
  function setOverride(e, patch) { state.overrides.set(keyOf(e), Object.assign(state.overrides.get(keyOf(e)) || {}, patch)); }
  $('#btn-all').addEventListener('click', () => bulk(true));
  $('#btn-none').addEventListener('click', () => bulk(false));
  function bulk(on) {
    const q = $('#filter').value.trim().toLowerCase();
    for (const e of state.entities) {
      if (q && !e.text.toLowerCase().includes(q) && !e.replacement.toLowerCase().includes(q)) continue;
      e.enabled = on; setOverride(e, { enabled: on });
    }
    renderList(); renderPreview();
  }
  $('#add-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const t = $('#add-text').value.trim();
    if (t) { addManual(t); $('#add-text').value = ''; }
  });
  function addManual(text) {
    text = text.trim().replace(/\s+/g, ' ');
    if (!text || text.length < 2) return;
    if (!state.manual.some((m) => m.text === text)) state.manual.push({ text, type: 'manual' });
    analyze();
    const e = state.entities.find((x) => x.type === 'manual' && x.text === text);
    if (e) {
      const row = $(`.ent[data-id="${e.id}"]`);
      if (row) { row.scrollIntoView({ block: 'nearest' }); row.classList.add('flash'); row.querySelector('.rep').focus(); row.querySelector('.rep').select(); }
    }
  }

  // ------------------------------------------------------------ vista previa
  $$('.seg-btn').forEach((b) => b.addEventListener('click', () => {
    state.view = b.dataset.view;
    $$('.seg-btn').forEach((x) => x.classList.toggle('active', x === b));
    renderPreview();
  }));
  let pvTimer;
  function schedulePreview() { clearTimeout(pvTimer); pvTimer = setTimeout(renderPreview, 250); }

  function renderPreview() {
    const text = state.doc.text;
    const all = state.entities.map((e) => ({ ...e, enabled: true, _real: e }));
    const ms = A.findMatches(text, all);
    const anon = state.view === 'anon';
    let html = '', last = 0, n = 0;
    const counts = new Map();
    for (const m of ms) {
      const e = m.entity._real;
      counts.set(e.id, (counts.get(e.id) || 0) + 1);
      html += esc(text.slice(last, m.start));
      const shown = anon && e.enabled ? A.adaptCase(m.match, e.replacement) : m.match;
      const title = e.enabled ? `${A.CAT_LABEL[e.type] || e.type}: ${m.match} → ${A.adaptCase(m.match, e.replacement)}` : `${m.match} (no se sustituirá)`;
      html += `<mark data-id="${e.id}" class="${e.enabled ? '' : 'off'}" title="${esc(title)}">${esc(shown)}</mark>`;
      last = m.end;
      if (e.enabled) n++;
    }
    html += esc(text.slice(last));
    const pv = $('#preview');
    pv.classList.toggle('anon', anon);
    pv.innerHTML = html || '<span class="muted">(El documento no contiene texto.)</span>';
    for (const e of state.entities) e.count = counts.get(e.id) || 0;
    $$('.ent').forEach((row) => { const e = entById(row.dataset.id); const c = row.querySelector('.cnt'); if (e && c) c.textContent = '×' + e.count; });
    $('#stats').textContent = `${n} sustitucion${n === 1 ? '' : 'es'} · ${state.entities.filter((e) => e.enabled).length} datos distintos`;
  }

  $('#preview').addEventListener('click', (ev) => {
    const m = ev.target.closest('mark');
    if (!m || String(getSelection()).trim()) return;
    const row = $(`.ent[data-id="${m.dataset.id}"]`);
    if (!row) { $('#filter').value = ''; renderList(); }
    const r = $(`.ent[data-id="${m.dataset.id}"]`);
    if (r) { r.scrollIntoView({ block: 'center', behavior: 'smooth' }); r.classList.remove('flash'); void r.offsetWidth; r.classList.add('flash'); }
  });

  // Añadir selección
  const selBtn = $('#sel-add');
  let selText = '';
  document.addEventListener('selectionchange', () => {
    const sel = getSelection();
    const t = String(sel).trim();
    if (!t || t.length < 2 || t.length > 120 || !sel.rangeCount || !$('#preview').contains(sel.anchorNode)) { selBtn.hidden = true; return; }
    selText = t;
    const r = sel.getRangeAt(0).getBoundingClientRect();
    selBtn.querySelector('span').textContent = t.length > 40 ? t.slice(0, 40) + '…' : t;
    selBtn.hidden = false;
    selBtn.style.top = Math.max(8, r.top - 38) + 'px';
    selBtn.style.left = Math.min(window.innerWidth - selBtn.offsetWidth - 8, Math.max(8, r.left)) + 'px';
  });
  selBtn.addEventListener('mousedown', (e) => e.preventDefault());
  selBtn.addEventListener('click', () => { selBtn.hidden = true; getSelection().removeAllRanges(); addManual(selText); });
  window.addEventListener('scroll', () => { selBtn.hidden = true; }, { passive: true });
  $('#preview').addEventListener('scroll', () => { selBtn.hidden = true; }, { passive: true });

  // ------------------------------------------------------------ descargas
  function save(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  const baseName = () => state.doc.name.replace(/\.[^.]+$/, '');

  // Genera el documento, lo VERIFICA releyendo el archivo resultante y, si la segunda
  // pasada encuentra datos personales, los anonimiza y vuelve a generar (hasta 3 rondas).
  const MAX_ROUNDS = 3;
  let pending = null; // resultado retenido cuando la verificación detecta problemas de integridad

  async function generateVerified() {
    const opts = { metadata: $('#opt-meta').checked, images: $('#opt-images').checked, deepParts: new Set() };
    const style = $('input[name="style"]:checked').value;
    const added = [];
    let out, report, round = 0;
    while (true) {
      round++;
      busy(true, round === 1 ? 'Generando el documento anonimizado…' : `Segunda pasada: anonimizando datos encontrados (ronda ${round})…`);
      const active = state.entities.filter((e) => e.enabled && e.replacement !== e.text);
      out = await state.doc.build(active, opts);
      busy(true, 'Verificando el documento resultante…');
      report = await state.doc.verify(out.blob, active, {
        categories: options().categories,
        metadata: opts.metadata,
        disabled: state.entities.filter((e) => !e.enabled),
      });
      const newParts = [...report.leakParts].filter((p) => !opts.deepParts.has(p));
      if ((!report.residuals.length && !newParts.length) || round >= MAX_ROUNDS) break;
      const used = new Set(state.entities.map((e) => A.norm(e.replacement)));
      for (const r of report.residuals) {
        const replacement = A.uniqueFake(r.type, r.text, used, style, r.meta);
        used.add(A.norm(replacement));
        if (!state.manual.some((m) => m.text === r.text)) state.manual.push({ text: r.text, type: r.type, replacement, residual: true });
        added.push({ ...r, replacement });
      }
      newParts.forEach((p) => opts.deepParts.add(p));
      analyze();
    }
    report.rounds = round;
    report.added = added;
    return { out, report };
  }

  const partLabel = (p) => {
    if (/^word\/document\.xml$|^content\.xml$/.test(p)) return 'cuerpo del documento (incl. textos alternativos de imágenes)';
    if (/header|footer|styles\.xml/.test(p)) return 'encabezados / pies de página';
    if (/docProps|meta\.xml/.test(p)) return 'metadatos';
    if (/comment/i.test(p)) return 'comentarios';
    if (/chart/.test(p)) return 'gráficos';
    if (/diagram/.test(p)) return 'diagramas (SmartArt)';
    if (/\.rels$/.test(p)) return 'hipervínculos';
    return p;
  };
  const partsLabel = (ps) => [...new Set(ps.map(partLabel))].join(', ');
  function renderReport(report) {
    const box = $('#report');
    const ok = (b) => `<span class="st ${b ? 'ok' : 'bad'}">${b ? '✓' : '⚠'}</span>`;
    const cut = (s, n = 160) => esc(s.length > n ? s.slice(0, n) + '…' : s);
    const integrityOk = !report.truncations.length && !report.structure.length && !report.corrupt.length;
    const left = report.residuals.length + report.leaks.length;
    let h = `<h3>Informe de verificación del documento generado</h3><ul class="checks">`;
    h += `<li>${ok(integrityOk)} <strong>Integridad del texto:</strong> ${report.paragraphs} párrafo${report.paragraphs === 1 ? '' : 's'} comparado${report.paragraphs === 1 ? '' : 's'} con el original. `;
    h += integrityOk ? 'No se ha truncado ni perdido ninguna frase.' : 'Se han encontrado diferencias (ver abajo). <strong>El archivo no se ha descargado</strong>: revise las diferencias o pulse «Descargar de todos modos».';
    h += '</li>';
    h += `<li>${ok(!report.corrupt.length)} <strong>Estructura del archivo:</strong> ${report.corrupt.length ? 'partes dañadas: ' + esc(report.corrupt.join(', ')) : 'correcta, el documento se puede abrir.'}</li>`;
    h += `<li>${ok(!left)} <strong>Segunda pasada de datos personales:</strong> `;
    if (report.added.length) h += `${report.added.length === 1 ? 'se encontró 1 dato más, que se ha anonimizado' : `se encontraron ${report.added.length} datos más, que se han anonimizado`} automáticamente; `;
    h += left ? `quedan ${left} posible(s) dato(s) sin sustituir.` : 'no queda ningún dato personal detectable.';
    h += '</li></ul>';
    if (report.added.length) {
      h += '<details open><summary>Datos anonimizados en la segunda pasada</summary><table class="rtab"><tr><th>Tipo</th><th>Dato</th><th>Sustituto</th><th>Dónde</th></tr>';
      for (const a of report.added) h += `<tr><td>${esc(A.CAT_LABEL[a.type] || a.type)}</td><td>${esc(a.text)}</td><td>${esc(a.replacement)}</td><td class="muted">${esc(partsLabel(a.parts))}</td></tr>`;
      h += '</table></details>';
    }
    if (left) {
      h += '<details open><summary>Datos que siguen presentes — revíselos</summary><ul>';
      for (const l of report.leaks) h += `<li>«${esc(l.text)}» en ${esc(partLabel(l.part))}</li>`;
      for (const r of report.residuals) h += `<li>«${esc(r.text)}» (${esc(A.CAT_LABEL[r.type] || r.type)}) en ${esc(partsLabel(r.parts))}</li>`;
      h += '</ul></details>';
    }
    if (!integrityOk) {
      h += '<details open><summary>Diferencias de integridad</summary><ul>';
      for (const s of report.structure) h += `<li>${esc(s)}</li>`;
      for (const t of report.truncations) h += `<li><strong>${esc(t.part)}, párrafo ${t.index}:</strong> ${esc(t.motivo)}${t.falta ? ` («${cut(t.falta, 80)}»)` : ''}<br><span class="muted">Original:</span> ${cut(t.original)}<br><span class="muted">Resultado:</span> ${cut(t.result)}</li>`;
      h += '</ul></details>';
    }
    box.innerHTML = h;
    box.className = 'report ' + (integrityOk && !left ? 'good' : 'warn');
    box.hidden = false;
    return integrityOk;
  }

  $('#btn-download').addEventListener('click', async () => {
    const btn = $('#btn-download');
    btn.disabled = true;
    pending = null;
    $('#btn-force').hidden = true;
    try {
      const { out, report } = await generateVerified();
      const integrityOk = renderReport(report);
      const name = `${baseName()}_ANONIMIZADO.${out.ext}`;
      if (integrityOk) save(out.blob, name);
      else { pending = { blob: out.blob, name }; $('#btn-force').hidden = false; }
      $('#report').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (err) {
      console.error(err);
      showError('No se pudo generar el documento: ' + (err.message || err));
    } finally { btn.disabled = false; busy(false); }
  });
  $('#btn-force').addEventListener('click', () => { if (pending) save(pending.blob, pending.name); });

  $('#btn-map').addEventListener('click', () => {
    const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';
    const rows = [['Tipo', 'Dato original', 'Sustituto ficticio', 'Apariciones', 'Sustituido']];
    for (const e of state.entities) rows.push([A.CAT_LABEL[e.type] || e.type, e.text, e.replacement, e.count || 0, e.enabled ? 'Sí' : 'No']);
    const csv = '\ufeff' + rows.map((r) => r.map(q).join(';')).join('\r\n');
    save(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${baseName()}_CORRESPONDENCIAS_CONFIDENCIAL.csv`);
  });

  $('#btn-reset').addEventListener('click', () => {
    state.doc = null; state.entities = [];
    $('#step-review').hidden = true;
    $('#preview').innerHTML = ''; $('#entities').innerHTML = '';
    $('#report').hidden = true; $('#btn-force').hidden = true;
    $('#paste').value = '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
})();
