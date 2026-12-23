// ops-inbox.js - "Needs You" Action Inbox on the Overview tab (index.html).
// Calls GET /api/insights/inbox and wires 1-click approve antidote, safe memory
// deduplication (keeps newest + .bak backup), and repo context indexing.
// Uses textContent exclusively so untrusted run/memory titles stay safe.
(function () {
  'use strict';

  const el = (tag, props, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'style') n.style.cssText = v;
      else n[k] = v;
    }
    for (const k of kids) if (k != null) n.append(k);
    return n;
  };

  const KIND_META = {
    plan: { icon: '📋', label: 'Plan', color: 'var(--status-green)' },
    antidote: { icon: '🛡️', label: 'Antidote', color: 'var(--status-amber)' },
    hygiene: { icon: '🧹', label: 'Memory', color: 'var(--status-amber)' },
    'context-gap': { icon: '📁', label: 'Context Gap', color: 'var(--status-blue)' },
    budget: { icon: '💳', label: 'Budget', color: 'var(--status-red)' },
  };

  async function postJson(url, body) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function renderInbox(box, data) {
    const head = el('div', {
      style: 'display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:10px;',
    },
    el('div', {},
      el('strong', { textContent: `Needs You (${data.counts.total})` }),
      el('span', {
        style: 'margin-left:8px; font-size:0.75rem; color:var(--color-text-muted);',
        textContent: `${data.counts.plans} plans · ${data.counts.antidotes} antidotes · ${data.counts.duplicates} dups · ${data.counts.orphanRepos} unindexed repos`,
      })),
    el('button', {
      type: 'button',
      className: 'btn btn-secondary',
      style: 'font-size:0.72rem; padding:4px 10px;',
      textContent: '↻ Refresh',
      onclick: () => loadInbox(),
    }));

    if (!data.items || !data.items.length) {
      box.replaceChildren(
        head,
        el('div', {
          style: 'font-size:0.82rem; color:var(--status-green);',
          textContent: '✓ All clear — no pending plans, antidotes, duplicate clusters, or unindexed repos.',
        })
      );
      return;
    }

    const list = el('div', { style: 'display:flex; flex-direction:column; gap:8px;' },
      ...data.items.slice(0, 8).map((item) => {
        const meta = KIND_META[item.kind] || { icon: '•', label: item.kind, color: 'var(--color-text-muted)' };
        const border = item.priority === 'high' ? 'rgba(255,23,68,0.45)' : 'var(--border-color)';
        const actions = el('div', { style: 'display:flex; gap:6px; align-items:center; flex-wrap:wrap;' });

        if (item.action && item.action.type === 'approve-antidote') {
          const btn = el('button', {
            type: 'button',
            className: 'btn btn-primary',
            style: 'font-size:0.72rem; padding:4px 10px;',
            textContent: '✓ Approve Antidote',
          });
          btn.addEventListener('click', async () => {
            btn.disabled = true;
            try {
              await postJson('/api/insights/approve-antidote', item.action.payload);
              loadInbox();
            } catch (err) {
              btn.disabled = false;
              btn.textContent = `Error: ${err.message}`;
            }
          });
          actions.append(btn);
        } else if (item.action && item.action.type === 'dedupe-apply') {
          const btn = el('button', {
            type: 'button',
            className: 'btn btn-secondary',
            style: 'font-size:0.72rem; padding:4px 10px; border-color:var(--status-amber); color:var(--status-amber);',
            textContent: `🧹 Merge (${data.counts.duplicates})`,
          });
          btn.addEventListener('click', async () => {
            if (!confirm(`Remove ${data.counts.duplicates} redundant near-duplicate memories (keeping the newest per cluster)? A .bak backup is saved first.`)) return;
            btn.disabled = true;
            try {
              await postJson('/api/insights/dedupe-apply', {});
              loadInbox();
            } catch (err) {
              btn.disabled = false;
              btn.textContent = `Error: ${err.message}`;
            }
          });
          actions.append(btn);
        } else if (item.action && item.action.type === 'index-repo') {
          const btn = el('button', {
            type: 'button',
            className: 'btn btn-secondary',
            style: 'font-size:0.72rem; padding:4px 10px; border-color:var(--status-blue); color:var(--status-blue);',
            textContent: `📥 Index ${item.action.repo}`,
          });
          btn.addEventListener('click', async () => {
            btn.disabled = true;
            try {
              await postJson('/api/insights/index-repo', { repo: item.action.repo });
              loadInbox();
            } catch (err) {
              btn.disabled = false;
              btn.textContent = `Error: ${err.message}`;
            }
          });
          actions.append(btn);
        }

        if (item.href) {
          actions.append(el('a', {
            href: item.href,
            style: 'font-size:0.72rem; color:var(--status-blue); text-decoration:none; padding:4px 8px; border:1px solid rgba(0,176,255,0.28); border-radius:6px;',
            textContent: item.cta && !item.action ? item.cta : 'Inspect →',
          }));
        }

        return el('div', {
          style: `display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; padding:9px 12px; border-radius:8px; background:rgba(255,255,255,0.03); border:1px solid ${border};`,
        },
        el('div', { style: 'min-width:0; flex:1;' },
          el('div', { style: 'font-size:0.84rem; font-weight:600; display:flex; align-items:center; gap:6px; flex-wrap:wrap;' },
            el('span', { textContent: meta.icon }),
            el('span', { style: `font-size:0.65rem; padding:1px 6px; border-radius:999px; border:1px solid ${meta.color}; color:${meta.color}; text-transform:uppercase;`, textContent: meta.label }),
            el('span', { textContent: item.title })),
          el('div', { style: 'font-size:0.75rem; color:var(--color-text-muted); margin-top:2px;', textContent: item.detail })),
        actions);
      })
    );

    box.replaceChildren(head, list);
  }

  async function loadInbox() {
    const box = document.getElementById('id-ops-inbox');
    if (!box) return;
    try {
      const res = await fetch('/api/insights/inbox');
      if (res.status === 401) return;
      const data = await res.json();
      if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
      renderInbox(box, data);
    } catch (err) {
      box.replaceChildren(el('div', { style: 'font-size:0.78rem; color:var(--color-text-muted);', textContent: `Action Inbox unavailable (${err.message})` }));
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', loadInbox);
  else loadInbox();
  setInterval(() => { if (!document.hidden) loadInbox(); }, 60000);
})();
