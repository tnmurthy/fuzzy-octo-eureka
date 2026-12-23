'use strict';
// spec.js - frontend logic for /spec (Dev AI Workbench).
// Renders all server/model strings with textContent only (no innerHTML injection).

(function () {
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const clear = (node) => {
    while (node.firstChild) node.removeChild(node.firstChild);
  };
  const fillList = (node, items) => {
    clear(node);
    for (const item of Array.isArray(items) ? items : []) node.appendChild(el('li', '', item));
  };
  const postJson = async (url, body) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || `Request failed (${res.status}).`);
    return data;
  };
  const sourceBadge = (data) =>
    el(
      'span',
      `badge ${data.source === 'langchain' ? 'b-langchain' : 'b-fallback'}`,
      data.source === 'langchain' ? `LangChain · ${data.model || 'local'}` : 'Local fallback'
    );

  // Top tool tabs
  document.querySelectorAll('.tool-tab[data-panel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.panel;
      document.querySelectorAll('.tool-tab[data-panel]').forEach((b) => {
        b.setAttribute('aria-selected', b.dataset.panel === target ? 'true' : 'false');
      });
      document.querySelectorAll('.panel').forEach((p) => {
        p.hidden = p.id !== target;
      });
    });
  });

  // ---- 1. Spec Generator ----
  const specForm = document.getElementById('spec-form');
  const repoSelect = document.getElementById('spec-repo');
  const promptInput = document.getElementById('spec-prompt');
  const contextInput = document.getElementById('spec-context');
  const specSubmit = document.getElementById('spec-submit');
  const specStatus = document.getElementById('spec-status');
  const resultMeta = document.getElementById('result-meta');
  const resultActions = document.getElementById('result-actions');
  const resultEmpty = document.getElementById('result-empty');
  const safetyAlert = document.getElementById('safety-alert');
  const fallbackAlert = document.getElementById('fallback-alert');
  const viewStructured = document.getElementById('view-structured');
  const viewMarkdown = document.getElementById('view-markdown');
  const outTitle = document.getElementById('out-title');
  const outBadges = document.getElementById('out-badges');
  const outSummary = document.getElementById('out-summary');
  const outFiles = document.getElementById('out-files');
  const outPlan = document.getElementById('out-plan');
  const outCriteria = document.getElementById('out-criteria');
  const outTests = document.getElementById('out-tests');
  const outQuestions = document.getElementById('out-questions');
  const secQuestions = document.getElementById('sec-questions');
  const secSubtasks = document.getElementById('sec-subtasks');
  const outSubtasks = document.getElementById('out-subtasks');
  const outMarkdown = document.getElementById('out-markdown');
  const splitSpecBtn = document.getElementById('split-spec');
  const copyMdBtn = document.getElementById('copy-md');
  const sendAskBtn = document.getElementById('send-ask');

  let currentSpec = null;
  let currentMarkdown = '';
  let activeTab = 'structured';

  const setSpecTab = (tab) => {
    activeTab = tab;
    document.querySelectorAll('.tab[data-tab]').forEach((btn) => {
      btn.setAttribute('aria-selected', btn.dataset.tab === tab ? 'true' : 'false');
    });
    if (!currentMarkdown) return;
    viewStructured.hidden = tab !== 'structured';
    viewMarkdown.hidden = tab !== 'markdown';
  };

  async function loadRepos() {
    try {
      const res = await fetch('/api/repos');
      if (!res.ok) return;
      const data = await res.json();
      for (const r of Array.isArray(data.repos) ? data.repos : []) {
        if (!r || !r.name) continue;
        const opt = document.createElement('option');
        opt.value = r.name;
        opt.textContent = r.name;
        repoSelect.appendChild(opt);
      }
    } catch (_) {}
  }

  function renderSpec(data) {
    const spec = data.spec || {};
    currentSpec = spec;
    currentMarkdown = data.markdown || '';
    resultEmpty.hidden = true;
    resultActions.hidden = false;
    secSubtasks.hidden = true;

    const memText = data.memoryCount ? ` · ${data.memoryCount} memories` : '';
    resultMeta.textContent = `${data.source === 'langchain' ? `LangChain · ${data.model || 'gemma3:4b'}` : 'Local fallback'}${memText}`;

    if (data.safety && data.safety.safe === false) {
      safetyAlert.textContent = `Safety warning: prompt matched high-risk pattern "${data.safety.matchedPattern}". Review carefully before dispatching.`;
      safetyAlert.hidden = false;
    } else safetyAlert.hidden = true;

    if (data.source === 'fallback' && data.fallbackReason) {
      fallbackAlert.textContent = `Showing deterministic fallback spec (${data.fallbackReason}). Set USE_LANGCHAIN=true and keep Ollama running for model-generated plans.`;
      fallbackAlert.hidden = false;
    } else fallbackAlert.hidden = true;

    outTitle.textContent = spec.title || 'Coding task spec';
    clear(outBadges);
    outBadges.appendChild(sourceBadge(data));
    outBadges.appendChild(el('span', 'badge', `Complexity: ${spec.complexity || 'medium'}`));
    const risk = spec.riskLevel || 'medium';
    outBadges.appendChild(el('span', `badge b-${risk}`, `Risk: ${risk}`));
    outSummary.textContent = spec.summary || '';

    const proposedSet = new Set(
      data.fileGrounding && Array.isArray(data.fileGrounding.proposed)
        ? data.fileGrounding.proposed
        : []
    );
    clear(outFiles);
    for (const f of spec.filesToInspect || []) {
      const isNew = proposedSet.has(f);
      const chip = el(
        'span',
        isNew ? 'file-chip proposed' : 'file-chip',
        isNew ? `${f} (new?)` : f
      );
      outFiles.appendChild(chip);
    }

    clear(outPlan);
    (spec.implementationPlan || []).forEach((item, idx) => {
      const li = el('li', 'step-card');
      li.appendChild(el('div', 'step-title', `${idx + 1}. ${item.step}`));
      if (item.details) li.appendChild(el('div', 'step-details', item.details));
      if (Array.isArray(item.files) && item.files.length) {
        const chips = el('div', 'file-chips');
        for (const f of item.files) chips.appendChild(el('span', 'file-chip', f));
        li.appendChild(chips);
      }
      outPlan.appendChild(li);
    });

    fillList(outCriteria, spec.acceptanceCriteria);
    clear(outTests);
    for (const t of spec.testStrategy || []) outTests.appendChild(el('li', 'mono', t));
    const qs = spec.openQuestions || [];
    secQuestions.hidden = qs.length === 0;
    fillList(outQuestions, qs);
    outMarkdown.textContent = currentMarkdown;
    setSpecTab(activeTab);
  }

  document.querySelectorAll('.chip-btn[data-prompt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      promptInput.value = btn.dataset.prompt || '';
      promptInput.focus();
    });
  });
  document.querySelectorAll('.tab[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setSpecTab(btn.dataset.tab));
  });

  splitSpecBtn.addEventListener('click', async () => {
    if (!currentSpec) return;
    splitSpecBtn.disabled = true;
    specStatus.textContent = 'Splitting into subtasks…';
    try {
      const data = await postJson('/api/dev/spec/split', {
        spec: currentSpec,
        repo: repoSelect.value,
      });
      clear(outSubtasks);
      for (const st of data.subtasks || []) {
        const li = el('li', 'step-card');
        const deps =
          st.dependsOn && st.dependsOn.length ? ` (after ${st.dependsOn.join(', ')})` : '';
        li.appendChild(el('div', 'step-title', `${st.id}: ${st.title}${deps}`));
        if (st.summary) li.appendChild(el('div', 'step-details', st.summary));
        outSubtasks.appendChild(li);
      }
      secSubtasks.hidden = false;
      setSpecTab('structured');
      specStatus.textContent = '';
    } catch (err) {
      specStatus.textContent = err.message;
    } finally {
      splitSpecBtn.disabled = false;
    }
  });

  copyMdBtn.addEventListener('click', async () => {
    if (!currentMarkdown) return;
    try {
      await navigator.clipboard.writeText(currentMarkdown);
      const prev = copyMdBtn.textContent;
      copyMdBtn.textContent = 'Copied ✓';
      setTimeout(() => {
        copyMdBtn.textContent = prev;
      }, 1500);
    } catch (_) {
      specStatus.textContent = 'Could not access clipboard — switch to Markdown tab to copy.';
    }
  });

  sendAskBtn.addEventListener('click', () => {
    if (!currentMarkdown) return;
    try {
      sessionStorage.setItem('ask.draft.request', currentMarkdown.slice(0, 8000));
      if (repoSelect.value) localStorage.setItem('ask.project', repoSelect.value);
      window.location.href = '/agents';
    } catch (_) {
      specStatus.textContent = 'Could not save draft in browser storage — copy Markdown instead.';
    }
  });

  specForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const prompt = promptInput.value.trim();
    if (!prompt) return;
    specSubmit.disabled = true;
    specStatus.textContent = 'Generating specification…';
    try {
      const data = await postJson('/api/dev/spec', {
        prompt,
        repo: repoSelect.value,
        context: contextInput.value.trim(),
      });
      renderSpec(data);
      specStatus.textContent = '';
    } catch (err) {
      specStatus.textContent = err.message;
    } finally {
      specSubmit.disabled = false;
    }
  });

  // ---- 2. PR Review ----
  document.getElementById('review-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = document.getElementById('review-submit');
    const status = document.getElementById('review-status');
    btn.disabled = true;
    status.textContent = 'Reviewing diff…';
    try {
      const data = await postJson('/api/dev/review', {
        diff: document.getElementById('review-diff').value,
      });
      const r = data.review || {};
      const badges = document.getElementById('review-badges');
      clear(badges);
      badges.appendChild(sourceBadge(data));
      badges.appendChild(
        el('span', `badge b-${r.verdict || 'comment'}`, `Verdict: ${r.verdict || 'comment'}`)
      );
      badges.appendChild(el('span', 'badge', `Risk score: ${r.riskScore ?? 0}/10`));
      document.getElementById('review-summary').textContent = r.summary || '';
      const list = document.getElementById('review-findings');
      clear(list);
      for (const f of r.findings || []) {
        const li = el('li', 'step-card');
        li.appendChild(
          el(
            'div',
            'step-title',
            `[${f.severity || 'warning'} · ${f.source || 'llm'}] ${f.file || 'unknown'}`
          )
        );
        li.appendChild(el('div', 'step-details', f.issue || ''));
        if (f.suggestion) li.appendChild(el('div', 'step-details', `Fix: ${f.suggestion}`));
        list.appendChild(li);
      }
      document.getElementById('review-empty').hidden = true;
      document.getElementById('review-out').hidden = false;
      status.textContent = '';
    } catch (err) {
      status.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  // ---- 3. Log Analyzer ----
  document.getElementById('log-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = document.getElementById('log-submit');
    const status = document.getElementById('log-status');
    btn.disabled = true;
    status.textContent = 'Diagnosing log…';
    try {
      const data = await postJson('/api/dev/analyze-log', {
        log: document.getElementById('log-input').value,
      });
      const a = data.analysis || {};
      const badges = document.getElementById('log-badges');
      clear(badges);
      badges.appendChild(sourceBadge(data));
      badges.appendChild(el('span', 'badge', `Category: ${a.category || 'unknown'}`));
      badges.appendChild(
        el(
          'span',
          `badge ${a.retryable ? 'b-low' : 'b-medium'}`,
          a.retryable ? 'Retryable' : 'Fix required'
        )
      );
      document.getElementById('log-root').textContent = a.rootCause || '';
      document.getElementById('log-fix').textContent = a.suggestedFix || '';
      const loc = [a.likelyFile, a.failingStep].filter(Boolean).join(' · ');
      document.getElementById('log-file-sec').hidden = !loc;
      document.getElementById('log-file').textContent = loc;
      document.getElementById('log-empty').hidden = true;
      document.getElementById('log-out').hidden = false;
      status.textContent = '';
    } catch (err) {
      status.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  // ---- 4. Antidote & Digest ----
  document.getElementById('antidote-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = document.getElementById('anti-submit');
    const status = document.getElementById('anti-status');
    btn.disabled = true;
    status.textContent = 'Synthesizing…';
    try {
      const data = await postJson('/api/dev/antidote', {
        incident: document.getElementById('anti-incident').value,
        repo: repoSelect.value,
      });
      const a = data.antidote || {};
      document.getElementById('anti-title').textContent = a.title || '';
      const badges = document.getElementById('anti-badges');
      clear(badges);
      badges.appendChild(sourceBadge(data));
      badges.appendChild(el('span', 'badge', a.category || 'reliability'));
      badges.appendChild(el('span', 'badge', `Scope: ${a.scope || 'repo'}`));
      document.getElementById('anti-rule').textContent = a.rule || '';
      document.getElementById('anti-rationale').textContent = a.rationale || '';
      document.getElementById('anti-out').hidden = false;
      status.textContent = '';
    } catch (err) {
      status.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('digest-btn').addEventListener('click', async () => {
    const btn = document.getElementById('digest-btn');
    const status = document.getElementById('digest-status');
    btn.disabled = true;
    status.textContent = 'Generating digest…';
    try {
      const data = await postJson('/api/dev/digest', {});
      const d = data.digest || {};
      const badges = document.getElementById('digest-badges');
      clear(badges);
      badges.appendChild(sourceBadge(data));
      document.getElementById('digest-headline').textContent = d.headline || '';
      fillList(document.getElementById('digest-highlights'), d.highlights);
      fillList(document.getElementById('digest-stalled'), d.stalledItems);
      fillList(document.getElementById('digest-costs'), d.costAlerts);
      fillList(document.getElementById('digest-next'), d.nextActions);
      document.getElementById('digest-empty').hidden = true;
      document.getElementById('digest-out').hidden = false;
      status.textContent = '';
    } catch (err) {
      status.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  // ---- 5. Ops Q&A ----
  document.querySelectorAll('.chip-btn[data-ask]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('ask-question').value = btn.dataset.ask || '';
    });
  });

  document.getElementById('ask-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = document.getElementById('ask-submit');
    const status = document.getElementById('ask-status');
    btn.disabled = true;
    status.textContent = 'Querying live state…';
    try {
      const data = await postJson('/api/dev/ask', {
        question: document.getElementById('ask-question').value,
        repo: repoSelect.value,
      });
      const badges = document.getElementById('ask-badges');
      clear(badges);
      badges.appendChild(sourceBadge(data));
      document.getElementById('ask-answer').textContent = data.answer || '';
      const calls = Array.isArray(data.toolCalls) ? data.toolCalls : [];
      document.getElementById('ask-tools-sec').hidden = calls.length === 0;
      fillList(
        document.getElementById('ask-tools'),
        calls.map((c) => `${c.name}(${JSON.stringify(c.args || {})})`)
      );
      document.getElementById('ask-empty').hidden = true;
      document.getElementById('ask-out').hidden = false;
      status.textContent = '';
    } catch (err) {
      status.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  loadRepos();
})();
