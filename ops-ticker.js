// ops-ticker.js - Screen-aware Live Ops Ticker, Alerts, Tips & Sidebar Badges.
// Adapts automatically to each page/tab (/ -> Overview, Kanban, Team Chat, Runs,
// Infra, Costs, Logs, Canvas; /agents; /context; /evals).
// Pauses on hover, supports 24h dismiss per tip, zero deps, textContent only.
(function () {
  'use strict';

  const DISMISS_MS = 24 * 60 * 60 * 1000;
  const ROTATE_MS = 6000;
  const REFRESH_MS = 45000;

  const el = (tag, props, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'style') n.style.cssText = v;
      else n[k] = v;
    }
    for (const k of kids) if (k != null) n.append(k);
    return n;
  };

  function isDismissed(key) {
    try {
      const ts = Number(localStorage.getItem(`ops.tip.dismiss.${key}`) || 0);
      return ts > 0 && Date.now() - ts < DISMISS_MS;
    } catch (_) {
      return false;
    }
  }

  function dismiss(key) {
    try { localStorage.setItem(`ops.tip.dismiss.${key}`, String(Date.now())); } catch (_) {}
  }

  function activeScreen() {
    const p = location.pathname;
    if (p.startsWith('/agents/ops')) return 'studio';
    if (p.startsWith('/agents')) return 'ask';
    if (p.startsWith('/context')) return 'context';
    if (p.startsWith('/evals')) return 'evals';
    const tab = document.querySelector('.tab-content.active');
    return (tab && tab.id) || 'dashboard';
  }

  const TIPS = {
    dashboard: 'Tip: Check the Needs You Action Inbox above first — it groups plans, antidotes, duplicate memories, and unindexed repos in one spot.',
    kanban: 'Tip: Dragging a card never spends tokens — use Run Hermes / Mantis when ready. Cards with linked runs show live status and a one-click move chip.',
    agents: 'Tip: Type /remember <rule> for project memory or /remember global: <rule> for company-wide rules all agents recall.',
    runs: 'Tip: Every finished run gets a shadow eval_score (0–100) from eval-gate.js automatically — inspect rejections in Eval & Harness Lab.',
    infra: 'Tip: Always manage services via PM2 (pm2 startOrReload ecosystem.config.js --only <app>) — never kill -9, or PM2 will respawn it.',
    costs: 'Tip: Set DISPATCH_LOCAL_FIRST=true to try free local Hermes + tests before escalating tasks to paid Claude runs.',
    logs: 'Tip: Early dispatch errors (before runs.jsonl starts) are always captured in logs/dispatch.log.',
    canvas: 'Tip: OpenHands runs locally on 127.0.0.1:3000 via Docker (OrbStack) and remotely behind CanvasGate JWT auth.',
    ask: 'Tip: On multi-step plans, use Break into subtasks — free local runs queue cleanly one after another; Expert can run isolated parallel branches.',
    studio: 'Tip: Use Teammate run mode in the header to lock non-admin runs to sandbox, readonly, claude, or off without restarting.',
    context: 'Tip: Sort by Size / ~Tok to catch oversized memories crowding the top-3 retrieval cap, or click dup pair(s) to isolate repeated entries.',
    evals: 'Tip: Click "Before Fix (Legacy)" to replay why security-auth-timing used to abort with exit 42 right after passing tests.',
  };

  const cache = { telemetry: null, inbox: null, evals: null, tasks: null, context: null, runs: null };

  async function safeJson(url) {
    try {
      const r = await fetch(url);
      if (!r.ok) return null;
      return await r.json();
    } catch (_) {
      return null;
    }
  }

  async function fetchSignals(screen) {
    const reqs = [safeJson('/api/insights/inbox'), safeJson('/api/eval/lab/overview')];
    if (['dashboard', 'infra', 'agents', 'canvas', 'logs', 'costs'].includes(screen)) reqs.push(safeJson('/api/telemetry'));
    else reqs.push(Promise.resolve(cache.telemetry));
    if (['dashboard', 'kanban'].includes(screen)) reqs.push(safeJson('/api/tasks'));
    else reqs.push(Promise.resolve(cache.tasks));
    if (screen === 'context') reqs.push(safeJson('/api/context/overview'));
    else reqs.push(Promise.resolve(cache.context));
    if (['dashboard', 'runs', 'costs', 'ask', 'studio'].includes(screen)) reqs.push(safeJson('/api/runs'));
    else reqs.push(Promise.resolve(cache.runs));

    const [inbox, evals, telemetry, tasks, context, runs] = await Promise.all(reqs);
    if (inbox) cache.inbox = inbox;
    if (evals) cache.evals = evals;
    if (telemetry) cache.telemetry = telemetry;
    if (tasks) cache.tasks = tasks;
    if (context) cache.context = context;
    if (runs) cache.runs = runs;
  }

  function buildTickerItems(screen) {
    const items = [];
    const tel = cache.telemetry;
    const inbox = cache.inbox;
    const evals = cache.evals;
    const tasks = cache.tasks;
    const ctx = cache.context;
    const runs = (cache.runs && cache.runs.runs) || [];
    const latestReport = evals && evals.reports && evals.reports[0];

    // Critical infrastructure alerts surface everywhere
    if (tel && tel.services) {
      if (tel.services.ollama && tel.services.ollama.online === false) {
        items.push({ sev: 'crit', tag: 'Alert', text: 'Ollama (:11434) appears offline — local Hermes & personas are unavailable.', href: '#infra' });
      }
      if (tel.services.freefall && tel.services.freefall.online === false && screen === 'infra') {
        items.push({ sev: 'info', tag: 'Service', text: 'Freefall Brain (:8765) is currently offline.', href: '#infra' });
      }
    }

    const runningCount = runs.filter((r) => r.status === 'running').length;
    const failedRecent = runs.slice(0, 15).filter((r) => ['failed', 'timed_out'].includes(r.status)).length;

    if (screen === 'dashboard') {
      if (inbox && inbox.counts) {
        items.push({
          sev: inbox.counts.total > 0 ? 'warn' : 'ok',
          tag: 'Inbox',
          text: `${inbox.counts.total} item(s) need you · ${inbox.counts.duplicates} dup memories · ${inbox.counts.orphanRepos} unindexed repos`,
          href: '#dashboard',
        });
      }
      if (latestReport) {
        items.push({
          sev: latestReport.regressions && latestReport.regressions.length ? 'warn' : 'ok',
          tag: 'Eval',
          text: `Nightly Eval (${latestReport.date}): ${latestReport.passed}/${latestReport.total} passed · ${(latestReport.regressions || []).length} regressions`,
          href: '/evals',
        });
      }
      if (tel && tel.services && tel.services.ollama && tel.services.ollama.online) {
        const m = (tel.activeModels && tel.activeModels[0] && tel.activeModels[0].name) || 'ready';
        items.push({ sev: 'ok', tag: 'Ollama', text: `Local model online (${m}, ${tel.services.ollama.latencyMs ?? '?'} ms)`, href: '#infra' });
      }
    } else if (screen === 'kanban') {
      const unlinked = (tasks && tasks.unlinkedRuns && tasks.unlinkedRuns.length) || 0;
      const inExec = (tasks && tasks.columns && (tasks.columns.in_execution || []).length) || 0;
      const review = (tasks && tasks.columns && (tasks.columns.human_review || []).length) || 0;
      items.push({ sev: unlinked > 0 ? 'info' : 'ok', tag: 'Kanban', text: `${inExec} in execution · ${review} in review · ${unlinked} unlinked live run(s)`, href: '#runs' });
      if (runningCount > 0) items.push({ sev: 'info', tag: 'Live', text: `${runningCount} agent run(s) actively executing right now.`, href: '#runs' });
    } else if (screen === 'runs' || screen === 'ask' || screen === 'studio') {
      items.push({
        sev: failedRecent > 0 ? 'warn' : runningCount > 0 ? 'info' : 'ok',
        tag: 'Runs',
        text: `${runningCount} running · ${failedRecent} failed/timed out in last 15 runs`,
        href: screen === 'runs' ? '/evals' : '/agents',
      });
      if (inbox && inbox.counts && inbox.counts.plans > 0) {
        items.push({ sev: 'info', tag: 'Plans', text: `${inbox.counts.plans} finished plan(s) waiting for Go ahead or subtask split.`, href: '/agents' });
      }
      if (latestReport) {
        items.push({ sev: 'info', tag: 'Eval', text: `Latest eval gate: ${latestReport.passed}/${latestReport.total} passed on ${latestReport.agent}`, href: '/evals' });
      }
    } else if (screen === 'context') {
      const h = ctx && ctx.hygiene;
      if (h) {
        items.push({
          sev: h.duplicatePairs > 0 ? 'warn' : 'ok',
          tag: 'Hygiene',
          text: `${h.duplicateCount} near-duplicate entries (${h.duplicatePairs} pairs) · ${h.localOnlyCount} local-only · ${h.longCount} long (>1k chars)`,
          href: '/',
        });
      }
      if (inbox && inbox.splitProjects && inbox.splitProjects.length) {
        items.push({ sev: 'warn', tag: 'Naming', text: `Split project naming: ${inbox.splitProjects.map((g) => g.join(' vs ')).join(', ')}`, href: '/context' });
      }
    } else if (screen === 'evals') {
      if (latestReport) {
        items.push({
          sev: (latestReport.regressions || []).length ? 'warn' : 'ok',
          tag: 'Latest',
          text: `${latestReport.date}: ${latestReport.passed}/${latestReport.total} passed (${latestReport.agent}) · ${(latestReport.regressions || []).length} regression(s)`,
          href: '/evals',
        });
      }
      items.push({ sev: 'info', tag: 'Harness', text: `14-day nightly archive available · Simulator is read-only (safe to experiment).`, href: '/wiki#sec-harness' });
    } else if (screen === 'infra' && tel && tel.services) {
      const up = Object.entries(tel.services).filter(([, s]) => s && s.online).map(([k]) => k);
      items.push({ sev: 'ok', tag: 'Services', text: `Online: ${up.join(', ') || 'none'} · CPU ${tel.cpu ?? '?'}%`, href: '#infra' });
    } else if (screen === 'costs') {
      if (inbox && inbox.items) {
        const capItem = inbox.items.find((i) => i.kind === 'budget');
        if (capItem) items.push({ sev: capItem.priority === 'high' ? 'crit' : 'warn', tag: 'Budget', text: capItem.title, href: '/agents/ops' });
      }
      items.push({ sev: 'info', tag: 'Savings', text: `Local Hermes runs are $0 — pair with Eval Lab to verify quality before scaling paid runs.`, href: '/evals' });
    } else if (screen === 'agents' && tel && tel.services && tel.services.ollama) {
      items.push({ sev: tel.services.ollama.online ? 'ok' : 'crit', tag: 'Chat', text: `Ollama ${tel.services.ollama.online ? 'online' : 'offline'} (${tel.services.ollama.latencyMs ?? '?'} ms) · Use /remember to save rules.`, href: '/context' });
    }

    if (!items.length && inbox && inbox.counts) {
      items.push({ sev: inbox.counts.total > 0 ? 'info' : 'ok', tag: 'Status', text: `Ops pulse nominal · ${inbox.counts.total} item(s) in Needs You inbox`, href: '/' });
    }
    return items;
  }

  function updateSidebarBadges() {
    const inboxCount = cache.inbox && cache.inbox.counts ? cache.inbox.counts.total : 0;
    const runs = (cache.runs && cache.runs.runs) || [];
    const runningCount = runs.filter((r) => r.status === 'running').length;

    const setBadge = (btnId, count, cls) => {
      const btn = document.getElementById(btnId);
      if (!btn) return;
      let b = btn.querySelector('.ops-nav-badge');
      if (!count) {
        if (b) b.remove();
        return;
      }
      if (!b) {
        b = el('span', { className: `ops-nav-badge${cls ? ` ${cls}` : ''}` });
        btn.append(b);
      }
      b.className = `ops-nav-badge${cls ? ` ${cls}` : ''}`;
      b.textContent = String(count);
    };

    setBadge('id-nav-dashboard', inboxCount, '');
    setBadge('id-nav-runs', runningCount, 'blue');
  }

  function ensureHost() {
    let host = document.getElementById('id-ops-strip');
    if (host) return host;
    host = el('div', { id: 'id-ops-strip', className: 'ops-strip' });
    const main = document.querySelector('.main-panel, .ask-main, .lab-main, main.page');
    if (main) {
      const firstChild = main.firstElementChild;
      if (firstChild && main.classList.contains('main-panel')) main.insertBefore(host, firstChild);
      else main.insertBefore(host, firstChild);
    }
    return host;
  }

  let idx = 0;
  let paused = false;
  let curItems = [];
  let timer = null;

  function renderStrip() {
    const screen = activeScreen();
    const host = ensureHost();
    if (!host) return;
    curItems = buildTickerItems(screen);
    if (idx >= curItems.length) idx = 0;

    const nodes = [];
    if (curItems.length) {
      const item = curItems[idx];
      const dotCls = item.sev === 'crit' ? 'crit' : item.sev === 'warn' ? 'warn' : item.sev === 'ok' ? 'ok' : '';
      const link = el('a', { className: 'ops-ticker-link', href: item.href || '#', textContent: item.text });
      if (item.href && item.href.startsWith('#') && typeof window.switchTab === 'function') {
        const tab = item.href.slice(1);
        link.addEventListener('click', (e) => { e.preventDefault(); window.switchTab(tab); });
      }
      const nextBtn = el('button', { type: 'button', className: 'ops-ticker-btn', title: 'Next', textContent: '›' });
      nextBtn.addEventListener('click', () => { idx = (idx + 1) % curItems.length; renderStrip(); });
      const bar = el('div', { className: 'ops-ticker' },
        el('span', { className: `ops-ticker-dot ${dotCls}` }),
        el('span', { className: 'ops-ticker-tag', textContent: item.tag }),
        link,
        curItems.length > 1
          ? el('div', { className: 'ops-ticker-controls' },
              el('span', { style: 'font-size:0.68rem; color:var(--color-text-muted);', textContent: `${idx + 1}/${curItems.length}` }),
              nextBtn)
          : null);
      bar.addEventListener('mouseenter', () => { paused = true; });
      bar.addEventListener('mouseleave', () => { paused = false; });
      nodes.push(bar);
    }

    const tip = TIPS[screen];
    if (tip && !isDismissed(screen)) {
      const close = el('button', { type: 'button', className: 'ops-ticker-btn', title: 'Hide tip for 24 h', textContent: '×' });
      close.addEventListener('click', () => { dismiss(screen); renderStrip(); });
      nodes.push(el('div', { className: 'ops-tip' },
        el('div', { className: 'ops-tip-text', textContent: tip }),
        close));
    }

    host.replaceChildren(...nodes);
    updateSidebarBadges();
  }

  async function refresh() {
    await fetchSignals(activeScreen());
    renderStrip();
  }

  function start() {
    refresh();
    if (timer) clearInterval(timer);
    timer = setInterval(() => {
      if (!paused && !document.hidden && curItems.length > 1) {
        idx = (idx + 1) % curItems.length;
        renderStrip();
      }
    }, ROTATE_MS);
    setInterval(() => { if (!document.hidden) refresh(); }, REFRESH_MS);

    // Hook switchTab so the ticker & tip adapt instantaneously on tab switch.
    if (typeof window.switchTab === 'function' && !window.switchTab._opsTickerWrapped) {
      const orig = window.switchTab;
      const wrapped = function (tabId) {
        const res = orig.apply(this, arguments);
        idx = 0;
        renderStrip();
        fetchSignals(activeScreen()).then(renderStrip);
        return res;
      };
      wrapped._opsTickerWrapped = true;
      window.switchTab = wrapped;
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
