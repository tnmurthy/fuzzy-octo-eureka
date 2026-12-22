// context-page.js - client for /context (context.html): detailed sortable
// Context Table + Card view + memory hygiene pills + CSV export.
// Memory text comes from teammates and agents, so everything goes in via textContent.
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const el = (tag, props, ...kids) => {
    const n = document.createElement(tag);
    Object.assign(n, props || {});
    for (const k of kids) if (k != null) n.append(k);
    return n;
  };
  const fmtDate = (s) => (s ? new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '-');
  const fmtNum = (n) => Number(n || 0).toLocaleString();

  const VIEWS = {
    mine: { test: (e) => e.mine, help: 'Memories you wrote: on this Mac, plus any you shared from another machine.' },
    shared: { test: (e) => e.shared, help: 'Memory every teammate can read. Yours is private (only you can read it), so it is not listed here.' },
    combined: { test: () => true, help: 'This Mac\'s memory and the team\'s together, each counted once.' },
  };
  const PAGE = 50;

  let data = null;
  let view = 'combined';
  let layout = 'table';
  let sortKey = 'createdAt';
  let sortDir = -1; // -1 desc, 1 asc
  let shown = PAGE;
  const openIds = new Set();

  function renderMembers(members, teamStore) {
    const tb = $('members');
    tb.replaceChildren();
    if (!members.length) {
      tb.append(el('tr', {}, el('td', { colSpan: 8, className: 'empty', textContent: teamStore === 'on' ? 'No members found.' : 'Team sharing is off, so there is no member list. Add the Supabase settings to .env to turn it on.' })));
      return;
    }
    for (const m of members) {
      const name = el('td', {}, m.name, m.you ? el('span', { className: 'you', textContent: 'you' }) : null);
      tb.append(el('tr', {},
        name,
        el('td', { className: m.role === 'owner' ? 'role-owner' : '', textContent: m.role }),
        el('td', { className: 'num', textContent: fmtNum(m.memories) }),
        el('td', { className: 'num', textContent: fmtNum(m.runs) }),
        el('td', { textContent: m.lastRun ? fmtDate(m.lastRun) : '-' }),
        el('td', { className: 'num', textContent: fmtNum(m.aiCalls7d) }),
        el('td', { className: 'num', textContent: fmtNum(m.tokens7d) }),
        el('td', { textContent: fmtDate(m.joined) })));
    }
  }

  function badgeFor(e) {
    if (e.private) return el('span', { className: 'badge b-private', textContent: e.local ? '🔒 private · synced' : '🔒 private' });
    if (e.local && e.shared) return el('span', { className: 'badge b-synced', textContent: '🌐 shared · synced' });
    if (e.local) return el('span', { className: 'badge b-local', textContent: '⚠ local only' });
    return el('span', { className: 'badge b-team', textContent: e.mine ? '🌐 shared (other Mac)' : '🌐 teammate' });
  }

  function healthBadges(e) {
    const flags = Array.isArray(e.flags) ? e.flags : [];
    const badges = [];
    if (flags.includes('duplicate')) badges.push(el('span', { className: 'badge b-dup', textContent: `dup (${e.duplicates.length})` }));
    if (flags.includes('long')) badges.push(el('span', { className: 'badge b-long', textContent: 'long' }));
    if (flags.includes('untitled')) badges.push(el('span', { className: 'badge b-local', textContent: 'untitled' }));
    if (!badges.length) badges.push(el('span', { className: 'badge b-ok', textContent: flags.includes('local-only') ? 'unsynced' : 'ok' }));
    return el('span', { className: 'meta' }, ...badges);
  }

  function compareVal(a, b, key) {
    if (key === 'sizeChars' || key === 'estTokens') return (Number(a.sizeChars || 0) - Number(b.sizeChars || 0)) * sortDir;
    if (key === 'health') return ((a.flags || []).length - (b.flags || []).length) * sortDir;
    if (key === 'createdAt') return String(a.createdAt || '').localeCompare(String(b.createdAt || '')) * sortDir;
    return String(a[key] || '').localeCompare(String(b[key] || '')) * sortDir;
  }

  function filtered() {
    const q = $('q').value.trim().toLowerCase();
    const project = $('project').value;
    const category = $('category').value;
    const health = $('health').value;
    return data.memory
      .filter((e) => VIEWS[view].test(e)
        && (!project || e.project === project)
        && (!category || e.category === category)
        && (!health
          || (health === 'shared' && e.shared)
          || (health === 'private' && e.private)
          || (health === 'local-only' && e.local && !e.cloud)
          || (health === 'duplicate' && (e.flags || []).includes('duplicate'))
          || (health === 'long' && (e.flags || []).includes('long')))
        && (!q || `${e.id} ${e.title} ${e.content} ${e.tags.join(' ')} ${e.author} ${e.project} ${e.category}`.toLowerCase().includes(q)))
      .sort((a, b) => compareVal(a, b, sortKey));
  }

  function renderHygiene() {
    const box = $('hygiene');
    const h = data.hygiene || { duplicatePairs: 0, localOnlyCount: 0, longCount: 0, projects: [] };
    const curHealth = $('health').value;
    const curProject = $('project').value;
    const chip = (label, active, cls, onClick) => {
      const b = el('button', { type: 'button', className: `pill-btn${cls ? ` ${cls}` : ''}${active ? ' active' : ''}`, textContent: label });
      b.addEventListener('click', onClick);
      return b;
    };
    const items = [];
    if (h.duplicatePairs > 0) {
      items.push(chip(`⚠ ${h.duplicatePairs} dup pair(s)`, curHealth === 'duplicate', 'dup', () => {
        $('health').value = curHealth === 'duplicate' ? '' : 'duplicate';
        shown = PAGE; renderHygiene(); renderMemory();
      }));
    }
    if (h.localOnlyCount > 0) {
      items.push(chip(`Local only: ${h.localOnlyCount}`, curHealth === 'local-only', 'warn', () => {
        $('health').value = curHealth === 'local-only' ? '' : 'local-only';
        shown = PAGE; renderHygiene(); renderMemory();
      }));
    }
    if (h.longCount > 0) {
      items.push(chip(`Long (>1k): ${h.longCount}`, curHealth === 'long', 'warn', () => {
        $('health').value = curHealth === 'long' ? '' : 'long';
        shown = PAGE; renderHygiene(); renderMemory();
      }));
    }
    for (const p of (h.projects || []).slice(0, 8)) {
      items.push(chip(`${p.project}: ${p.count}`, curProject === p.project, '', () => {
        $('project').value = curProject === p.project ? '' : p.project;
        shown = PAGE; renderHygiene(); renderMemory();
      }));
    }
    box.replaceChildren(...items);
  }

  function renderTable(box, list) {
    const cols = [
      ['title', 'Title'],
      ['project', 'Project'],
      ['category', 'Category'],
      ['visibilityLabel', 'Visibility'],
      ['author', 'Author'],
      ['sizeChars', 'Size / ~Tok'],
      ['health', 'Health'],
      ['createdAt', 'Date'],
    ];
    const head = el('tr', {}, ...cols.map(([key, label]) => {
      const arrow = sortKey === key ? (sortDir > 0 ? ' ↑' : ' ↓') : '';
      const th = el('th', { className: `sortable${key === 'sizeChars' ? ' num' : ''}`, textContent: `${label}${arrow}` });
      th.addEventListener('click', () => {
        if (sortKey === key) sortDir *= -1;
        else { sortKey = key; sortDir = key === 'createdAt' || key === 'sizeChars' ? -1 : 1; }
        renderMemory();
      });
      return th;
    }));
    const tbody = el('tbody');
    for (const e of list.slice(0, shown)) {
      const isOpen = openIds.has(e.id);
      const sizeText = `${fmtNum(e.sizeChars || (e.content || '').length)}c · ~${fmtNum(e.estTokens || Math.ceil((e.content || '').length / 4))}`;
      const tr = el('tr', { className: 'ctx-row', tabIndex: 0 },
        el('td', { className: 'title-cell' }, el('strong', { textContent: `${isOpen ? '▾ ' : '▸ '}${e.title}` })),
        el('td', {}, el('span', { className: 'badge', textContent: e.project })),
        el('td', { textContent: e.category }),
        el('td', {}, badgeFor(e)),
        el('td', { textContent: e.author }),
        el('td', { className: 'num mono', textContent: sizeText }),
        el('td', {}, healthBadges(e)),
        el('td', { textContent: fmtDate(e.createdAt) }));
      const toggle = () => {
        if (openIds.has(e.id)) openIds.delete(e.id);
        else openIds.add(e.id);
        renderMemory();
      };
      tr.addEventListener('click', toggle);
      tr.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(); } });
      tbody.append(tr);

      if (isOpen) {
        const dupList = Array.isArray(e.duplicates) && e.duplicates.length
          ? el('div', { className: 'ctx-dups', textContent: `Similar / possible duplicates: ${e.duplicates.map((d) => `${d.title} (${Math.round(d.score * 100)}%)`).join(' · ')}` })
          : null;
        tbody.append(el('tr', { className: 'ctx-detail' },
          el('td', { colSpan: cols.length },
            el('pre', { className: 'ctx-content', textContent: e.content }),
            el('div', { className: 'meta' },
              el('span', { className: 'mono', textContent: `id: ${e.id}` }),
              ...e.tags.map((t) => el('span', { className: 'badge', textContent: `#${t}` }))),
            dupList)));
      }
    }
    box.append(el('div', { className: 'table-wrap' }, el('table', { className: 'ctx-table' }, el('thead', {}, head), tbody)));
  }

  function renderCards(box, list) {
    for (const e of list.slice(0, shown)) {
      const meta = el('div', { className: 'meta' },
        badgeFor(e),
        el('span', { className: 'badge', textContent: e.author }),
        el('span', { className: 'badge', textContent: e.project }),
        el('span', { className: 'badge', textContent: e.category }),
        ...e.tags.map((t) => el('span', { className: 'badge', textContent: `#${t}` })),
        el('span', { className: 'muted', textContent: fmtDate(e.createdAt) }));
      const card = el('div', { className: 'mem', tabIndex: 0, role: 'button', 'aria-expanded': 'false' },
        el('div', { className: 't', textContent: e.title }),
        el('div', { className: 'b', textContent: e.content }),
        meta);
      const toggle = () => card.setAttribute('aria-expanded', String(card.classList.toggle('open')));
      card.addEventListener('click', toggle);
      card.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(); } });
      box.append(card);
    }
  }

  function renderMemory() {
    const box = $('memory');
    box.replaceChildren();
    const list = filtered();
    const totalTokens = list.reduce((s, e) => s + Number(e.estTokens || Math.ceil((e.content || '').length / 4)), 0);
    $('tab-help').textContent = `${VIEWS[view].help} ${list.length} shown (~${fmtNum(totalTokens)} est. tokens). Click any row to expand.`;
    if (!list.length) {
      box.append(el('div', { className: 'empty', textContent: 'Nothing matches.' }));
      $('more').hidden = true;
      return;
    }
    if (layout === 'table') renderTable(box, list);
    else renderCards(box, list);
    $('more').hidden = list.length <= shown;
  }

  function csvCell(v) {
    const s = String(v == null ? '' : v).replace(/\r?\n/g, ' ');
    return `"${s.replace(/"/g, '""')}"`;
  }

  function exportCsv() {
    const list = filtered();
    const header = ['id', 'title', 'project', 'category', 'visibility', 'author', 'chars', 'est_tokens', 'flags', 'tags', 'created_at', 'content'];
    const rows = [header.join(','), ...list.map((e) => [
      e.id, e.title, e.project, e.category, e.visibilityLabel || (e.private ? 'private' : e.shared ? 'shared' : 'local-only'),
      e.author, e.sizeChars || (e.content || '').length, e.estTokens || '',
      (e.flags || []).join(';'), (e.tags || []).join(';'), e.createdAt || '', e.content,
    ].map(csvCell).join(','))];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = el('a', { href: URL.createObjectURL(blob), download: `context-table-${new Date().toISOString().slice(0, 10)}.csv` });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function renderAll() {
    const t = data.totals;
    $('t-members').textContent = data.teamStore === 'on' ? fmtNum(t.members) : '-';
    $('t-mine').textContent = fmtNum(t.mine);
    $('t-shared').textContent = data.teamStore === 'on' ? fmtNum(t.shared) : '-';
    $('t-private').textContent = data.teamStore === 'on' ? fmtNum(t.private) : '-';
    $('t-team').textContent = data.teamStore === 'on' ? fmtNum(t.fromTeammates) : '-';
    $('t-combined').textContent = fmtNum(t.combined);
    $('c-mine').textContent = t.mine;
    $('c-shared').textContent = t.shared;
    $('c-combined').textContent = t.combined;
    if (data.teamName) $('subtitle').textContent = `${data.teamName}: who is on the team and what the agents know.`;
    $('note').hidden = !data.note;
    $('note').textContent = data.note || '';

    const projects = [...new Set(data.memory.map((e) => e.project))].sort();
    const pSel = $('project');
    const curP = pSel.value;
    pSel.replaceChildren(el('option', { value: '', textContent: 'All projects' }), ...projects.map((p) => el('option', { value: p, textContent: p })));
    pSel.value = projects.includes(curP) ? curP : '';

    const cats = [...new Set(data.memory.map((e) => e.category))].sort();
    const cSel = $('category');
    const curC = cSel.value;
    cSel.replaceChildren(el('option', { value: '', textContent: 'All categories' }), ...cats.map((c) => el('option', { value: c, textContent: c })));
    cSel.value = cats.includes(curC) ? curC : '';

    renderMembers(data.members, data.teamStore);
    renderHygiene();
    renderMemory();
  }

  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => {
    view = b.dataset.view;
    shown = PAGE;
    document.querySelectorAll('.tab').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    if (data) renderMemory();
  }));
  $('mode-table').addEventListener('click', () => {
    layout = 'table';
    $('mode-table').setAttribute('aria-pressed', 'true');
    $('mode-cards').setAttribute('aria-pressed', 'false');
    if (data) renderMemory();
  });
  $('mode-cards').addEventListener('click', () => {
    layout = 'cards';
    $('mode-table').setAttribute('aria-pressed', 'false');
    $('mode-cards').setAttribute('aria-pressed', 'true');
    if (data) renderMemory();
  });
  $('export-csv').addEventListener('click', () => { if (data) exportCsv(); });
  ['q', 'project', 'category', 'health'].forEach((id) => {
    $(id).addEventListener(id === 'q' ? 'input' : 'change', () => { shown = PAGE; if (data) { renderHygiene(); renderMemory(); } });
  });
  $('more').addEventListener('click', () => { shown += PAGE; renderMemory(); });

  async function load() {
    try {
      const r = await fetch('/api/context/overview');
      if (r.status === 401) { location.href = '/login?redirect=/context'; return; }
      const b = await r.json();
      if (!b.ok) throw new Error(b.error || `HTTP ${r.status}`);
      data = b;
      renderAll();
    } catch (err) {
      $('note').hidden = false;
      $('note').textContent = `Could not load context: ${err.message}`;
    }
  }

  load();
  setInterval(load, 60000);
})();
