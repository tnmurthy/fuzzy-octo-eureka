// evals-lab.js - interactive client for /evals (Eval & Harness Lab).
// Zero dependencies, DOM textContent only (no innerHTML with dynamic data).
(function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const $ = (id) => document.getElementById(id);
  const el = (tag, props, ...kids) => {
    const n = document.createElement(tag);
    Object.assign(n, props || {});
    for (const k of kids) if (k != null) n.append(k);
    return n;
  };
  const svgEl = (tag, attrs, ...kids) => {
    const n = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v));
    for (const k of kids) if (k != null) n.append(k);
    return n;
  };

  async function api(url, body) {
    const opts = body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {};
    const res = await fetch(url, opts);
    if (res.status === 401) {
      location.href = `/login?redirect=${encodeURIComponent(location.pathname)}`;
      throw new Error('signed out');
    }
    const data = await res.json();
    if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  const state = {
    overview: null,
    activePreset: 'balanced-nightly',
    disabledFlags: new Set(),
    reportDate: '',
  };

  function getConfig() {
    const minPassKind = $('min-pass-kind').value;
    return {
      reportDate: $('report-select').value,
      minPassKind,
      minPassValue: Number($('min-pass-val').value),
      penalties: {
        high: Number($('pen-high').value),
        medium: Number($('pen-med').value),
        low: Number($('pen-low').value),
      },
      disabledFlags: [...state.disabledFlags],
      scenarioId: $('scenario-select').value,
      loopEnabled: $('loop-enabled').checked,
      requireFailureOnLatest: $('loop-req-fail').checked,
      useContentHash: $('loop-content-hash').checked,
      maxRepeatedFailures: Number($('loop-max-rep').value),
      maxOscillations: Number($('loop-max-osc').value),
    };
  }

  function updateLabels() {
    const kind = $('min-pass-kind').value;
    const slider = $('min-pass-val');
    if (kind === 'count') {
      const report = (state.overview && state.overview.reports.find((r) => r.date === $('report-select').value)) || { total: 12 };
      slider.max = String(Math.max(1, report.total || 12));
      slider.step = '1';
      if (Number(slider.value) <= 1 && report.total > 1 && slider.dataset.prevKind !== 'count') {
        slider.value = String(Math.ceil(report.total * 0.75));
      }
      $('min-pass-lbl').textContent = `${slider.value} / ${slider.max}`;
    } else {
      slider.max = '1';
      slider.step = '0.05';
      if (Number(slider.value) > 1) slider.value = '0.75';
      $('min-pass-lbl').textContent = Number(slider.value).toFixed(2);
    }
    slider.dataset.prevKind = kind;
    $('pen-high-lbl').textContent = $('pen-high').value;
    $('pen-med-lbl').textContent = $('pen-med').value;
    $('pen-low-lbl').textContent = $('pen-low').value;
    $('loop-max-rep-lbl').textContent = $('loop-max-rep').value;
    $('loop-max-osc-lbl').textContent = $('loop-max-osc').value;
    $('plan-max-steps-lbl').textContent = $('plan-max-steps').value;

    const c = getConfig();
    const minPassArg = c.minPassKind === 'count' ? Math.round(c.minPassValue) : c.minPassValue.toFixed(2);
    const lines = [
      `# Run evals with your tweaked gate threshold`,
      `npm run eval -- --agent hermes --min-pass ${minPassArg}`,
      ``,
      `# Suggested .env / runtime overrides`,
      `AGENT_LOOP_GUARD=${c.loopEnabled ? 'on' : 'off'}`,
      `# loop-guard.js: maxRepeatedFailures=${c.maxRepeatedFailures}, maxOscillations=${c.maxOscillations}, requireFailureOnLatest=${c.requireFailureOnLatest}, contentHash=${c.useContentHash}`,
      `# eval-gate.js: FLAG_PENALTY={ high: ${c.penalties.high}, medium: ${c.penalties.medium}, low: ${c.penalties.low} }`,
    ];
    if (c.disabledFlags.length) lines.push(`# muted trajectory flags: ${c.disabledFlags.join(', ')}`);
    $('generated-config').textContent = lines.join('\n');
  }

  function applyPreset(preset) {
    state.activePreset = preset.id;
    const cfg = preset.config;
    $('min-pass-kind').value = cfg.minPassKind;
    $('min-pass-val').value = String(cfg.minPassValue);
    $('pen-high').value = String(cfg.penalties.high);
    $('pen-med').value = String(cfg.penalties.medium);
    $('pen-low').value = String(cfg.penalties.low);
    $('loop-enabled').checked = cfg.loopEnabled;
    $('loop-req-fail').checked = cfg.requireFailureOnLatest;
    $('loop-content-hash').checked = cfg.useContentHash;
    $('loop-max-rep').value = String(cfg.maxRepeatedFailures);
    $('loop-max-osc').value = String(cfg.maxOscillations);
    state.disabledFlags = new Set(cfg.disabledFlags || []);
    renderFlagToggles();
    renderPresets();
    updateLabels();
    runAll();
  }

  function renderPresets() {
    const box = $('presets');
    box.replaceChildren(...(state.overview.presets || []).map((p) => {
      const b = el('button', { type: 'button', className: `lab-btn preset${state.activePreset === p.id ? ' active' : ''}` },
        el('strong', { textContent: p.label }),
        el('span', { textContent: p.desc }));
      b.addEventListener('click', () => applyPreset(p));
      return b;
    }));
  }

  function renderFlagToggles() {
    const map = (state.overview && state.overview.defaults.flagSeverities) || {};
    $('flag-toggles').replaceChildren(...Object.entries(map).map(([flag, sev]) => {
      const off = state.disabledFlags.has(flag);
      const b = el('button', { type: 'button', className: `lab-flag-chip${off ? ' off' : ''}`, title: `Toggle ${flag} (${sev})` },
        el('span', { textContent: `${off ? '○' : '●'} ${flag}` }),
        el('span', { className: sev === 'high' ? 'tone-red' : sev === 'medium' ? 'tone-amber' : 'tone-blue', textContent: sev }));
      b.addEventListener('click', () => {
        if (state.disabledFlags.has(flag)) state.disabledFlags.delete(flag);
        else state.disabledFlags.add(flag);
        state.activePreset = '';
        renderFlagToggles();
        renderPresets();
        updateLabels();
        runGate();
        runTrajectory();
      });
      return b;
    }));
  }

  function renderFunnelSvg(funnel) {
    const colors = { blue: '#00b0ff', green: '#00e676', red: '#ff1744', amber: '#ffb300' };
    const labelRight = 185;
    const trackX = 198;
    const trackW = 160;
    const centerX = trackX + trackW / 2;
    const noteX = trackX + trackW + 14;
    const rowH = 42;
    const rowGap = 10;
    const height = 16 + funnel.length * (rowH + rowGap);

    const svg = svgEl('svg', { viewBox: `0 0 560 ${height}`, width: '100%', role: 'img', 'aria-label': 'Run Resolution Funnel' });
    funnel.forEach((st, idx) => {
      const y = 8 + idx * (rowH + rowGap);
      const w = Math.max(14, (st.pct / 100) * trackW);
      const color = colors[st.tone] || '#00b0ff';
      svg.append(
        svgEl('text', { x: labelRight, y: y + 17, 'text-anchor': 'end', fill: '#f0f2f5', 'font-size': 12, 'font-weight': 600 }, st.name),
        svgEl('text', { x: labelRight, y: y + 33, 'text-anchor': 'end', fill: '#8b9bb4', 'font-size': 11 }, `${st.count} tasks (${st.pct}%)`),
        svgEl('rect', { x: trackX, y, width: trackW, height: rowH, rx: 7, fill: '#ffffff', 'fill-opacity': 0.04 }),
        svgEl('rect', { x: centerX - w / 2, y, width: w, height: rowH, rx: 7, fill: color, 'fill-opacity': 0.28, stroke: color, 'stroke-width': 1.5 }),
        svgEl('text', { x: noteX, y: y + 25, fill: '#8b9bb4', 'font-size': 11 }, st.note)
      );
    });
    $('funnel-svg-wrap').replaceChildren(svg);
  }

  function renderScatterSvg(tasks) {
    const W = 520;
    const H = 216;
    const padL = 42;
    const padR = 16;
    const padT = 16;
    const padB = 34;
    const maxDur = Math.max(60, ...tasks.map((t) => t.durationS || 0));
    const xOf = (s) => padL + (Math.min(s, maxDur) / maxDur) * (W - padL - padR);
    const yOf = (score) => padT + ((100 - score) / 100) * (H - padT - padB);

    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': 'Duration vs Tweaked Score' });
    // Axes and threshold line (score 70)
    svg.append(
      svgEl('line', { x1: padL, y1: H - padB, x2: W - padR, y2: H - padB, stroke: 'rgba(255,255,255,0.2)' }),
      svgEl('line', { x1: padL, y1: padT, x2: padL, y2: H - padB, stroke: 'rgba(255,255,255,0.2)' }),
      svgEl('line', { x1: padL, y1: yOf(70), x2: W - padR, y2: yOf(70), stroke: '#ffb300', 'stroke-dasharray': '4 4', 'stroke-opacity': 0.7 }),
      svgEl('text', { x: padL - 6, y: yOf(70) + 4, 'text-anchor': 'end', fill: '#ffb300', 'font-size': 10 }, '70'),
      svgEl('text', { x: padL - 6, y: padT + 4, 'text-anchor': 'end', fill: '#8b9bb4', 'font-size': 10 }, '100'),
      svgEl('text', { x: padL - 6, y: H - padB + 4, 'text-anchor': 'end', fill: '#8b9bb4', 'font-size': 10 }, '0'),
      svgEl('text', { x: (padL + W - padR) / 2, y: H - 8, 'text-anchor': 'middle', fill: '#8b9bb4', 'font-size': 10 }, `Duration (0–${maxDur}s)`)
    );
    for (const t of tasks) {
      const cx = xOf(t.durationS || 0);
      const cy = yOf(t.tweaked.score);
      const fill = t.tweaked.verdict === 'PASSED' ? '#00e676' : t.passed ? '#ffb300' : '#ff1744';
      const dot = svgEl('circle', { cx, cy, r: t.verdictChanged ? 6.5 : 5, fill, 'fill-opacity': 0.85, stroke: t.verdictChanged ? '#00b0ff' : 'none', 'stroke-width': 2 });
      dot.append(svgEl('title', {}, `${t.challengeId}: ${t.tweaked.score}/100, ${t.durationS}s (${t.tweaked.verdict})`));
      svg.append(dot);
    }
    $('scatter-svg-wrap').replaceChildren(svg);
  }

  async function runGate() {
    try {
      const r = await api('/api/eval/lab/simulate-gate', getConfig());
      const s = r.summary;
      const kpi = (label, val, sub, cls = '') => el('div', { className: 'lab-kpi' },
        el('div', { className: 'lab-kpi-label', textContent: label }),
        el('div', { className: `lab-kpi-val ${cls}`, textContent: val }),
        el('div', { className: 'lab-kpi-sub', textContent: sub }));
      $('gate-kpis').replaceChildren(
        kpi('Overall Gate', s.tweaked.gateOk ? 'PASS' : 'FAIL', `Baseline: ${s.baseline.gateOk ? 'PASS' : 'FAIL'} (100% req)`, s.tweaked.gateOk ? 'tone-green' : 'tone-red'),
        kpi('Grader Passed', `${s.passedCount} / ${s.total}`, `Report date: ${r.date} (${r.agent})`, 'tone-blue'),
        kpi('Gate Approved (>=70)', `${s.tweaked.approved} / ${s.total}`, `Delta vs baseline: ${s.approvedDelta >= 0 ? '+' : ''}${s.approvedDelta}`, s.approvedDelta > 0 ? 'tone-green' : ''),
        kpi('Avg Eval Score', `${s.tweaked.avgScore}/100`, `Delta vs baseline: ${s.avgScoreDelta >= 0 ? '+' : ''}${s.avgScoreDelta} · ${s.changedCount} task(s) changed`, s.avgScoreDelta > 0 ? 'tone-green' : s.avgScoreDelta < 0 ? 'tone-amber' : '')
      );
      renderFunnelSvg(r.funnel);
      renderScatterSvg(r.tasks);
      $('gate-tbody').replaceChildren(...r.tasks.map((t) => {
        const delta = t.scoreDelta === 0 ? '—' : `${t.scoreDelta > 0 ? '+' : ''}${t.scoreDelta}`;
        return el('tr', { className: t.verdictChanged || t.scoreDelta !== 0 ? 'changed' : '' },
          el('td', { textContent: t.challengeId }),
          el('td', { className: t.passed ? 'tone-green' : 'tone-red', textContent: t.passed ? 'PASS' : 'FAIL' }),
          el('td', { textContent: `${t.turns}t · ${t.durationS}s` }),
          el('td', { textContent: t.flags.length ? t.flags.join(', ') : 'none' }),
          el('td', { textContent: `${t.baseline.score} (${t.baseline.verdict})` }),
          el('td', { className: t.tweaked.verdict === 'PASSED' ? 'tone-green' : 'tone-red', textContent: `${t.tweaked.score} (${t.tweaked.verdict})` }),
          el('td', { className: t.scoreDelta > 0 ? 'tone-green' : t.scoreDelta < 0 ? 'tone-amber' : '', textContent: `${delta}${t.verdictChanged ? ' ★' : ''}` }));
      }));
    } catch (err) {
      $('gate-kpis').replaceChildren(el('div', { className: 'lab-muted tone-red', textContent: err.message }));
    }
  }

  function renderTraceList(box, pill, result) {
    pill.textContent = result.ok ? `DONE (exit 0 · ${result.stepsExecuted}/${result.totalSteps})` : `ABORTED (exit 42 · step ${result.trippedAt})`;
    pill.className = `lab-pill ${result.ok ? 'tone-green' : 'tone-red'}`;
    box.replaceChildren(...result.trace.map((st) => {
      const cls = `lab-trace-item${st.trippedHere ? ' tripped' : ''}${st.abortedBefore ? ' aborted' : ''}`;
      return el('details', { className: cls, open: st.trippedHere },
        el('summary', {},
          el('span', { className: 'lab-trace-sig', textContent: `#${st.step} ${st.signature}` }),
          el('span', {
            className: st.trippedHere ? 'tone-red' : st.isError ? 'tone-amber' : 'tone-green',
            textContent: st.trippedHere ? `🛑 ${st.errorKind}` : st.abortedBefore ? 'skipped' : st.isError ? 'error' : 'ok',
          })),
        el('pre', { className: 'lab-trace-json', textContent: JSON.stringify(st, null, 2) }));
    }));
  }

  async function runLoop() {
    try {
      const r = await api('/api/eval/lab/simulate-loop', getConfig());
      $('scenario-desc').textContent = r.scenario.desc;
      renderTraceList($('loop-base-trace'), $('loop-base-pill'), r.baseline);
      renderTraceList($('loop-tweak-trace'), $('loop-tweak-pill'), r.tweaked);
    } catch (err) {
      $('scenario-desc').textContent = err.message;
    }
  }

  async function runTrajectory() {
    try {
      const c = getConfig();
      const r = await api('/api/eval/lab/simulate-trajectory', {
        logText: $('traj-log').value,
        extraVerifyPattern: $('traj-verify').value,
        penalties: c.penalties,
        disabledFlags: c.disabledFlags,
      });
      const flagList = (flags) => flags.length
        ? el('ul', {}, ...flags.map((f) => el('li', { textContent: `[${f.severity}] ${f.type}: ${f.detail}` })))
        : el('div', { className: 'tone-green', textContent: 'No flags raised.' });
      $('traj-output').replaceChildren(
        el('div', { textContent: `Steps: ${r.steps} · Edits: ${r.edits} · Checks: ${r.verifications}${r.extraVerifyMatched ? ' · custom VERIFY_RE matched ✓' : ''}` }),
        el('h3', { className: 'lab-subhead', textContent: `Baseline: ${r.baseline.score}/100 (${r.baseline.ok ? 'OK' : 'FLAGGED'})` }),
        flagList(r.baseline.flags),
        el('h3', { className: 'lab-subhead', textContent: `Tweaked: ${r.tweaked.score}/100 (${r.tweaked.ok ? 'OK' : 'FLAGGED'}) · delta ${r.scoreDelta >= 0 ? '+' : ''}${r.scoreDelta}` }),
        flagList(r.tweaked.flags));
    } catch (err) {
      $('traj-output').replaceChildren(el('div', { className: 'tone-red', textContent: err.message }));
    }
  }

  async function runPlan() {
    try {
      const r = await api('/api/eval/lab/simulate-plan', {
        planText: $('plan-text').value,
        maxSteps: Number($('plan-max-steps').value),
        mode: $('plan-mode').value,
      });
      if (!r.steps.length) {
        $('plan-output').replaceChildren(el('div', { className: 'lab-muted', textContent: 'No multi-step list detected (needs 2+ numbered or bullet items).' }));
        return;
      }
      $('plan-output').replaceChildren(
        el('div', { className: 'lab-muted', textContent: `Extracted ${r.count} subtask(s) (max ${r.maxSteps}). Previewing generated prompts for the first ${r.preview.length}:` }),
        ...r.steps.map((s) => {
          const prev = r.preview.find((p) => p.index === s.index);
          return el('div', { className: 'lab-step-card' },
            el('strong', { textContent: `${s.index}. ${s.title}` }),
            s.detail ? el('div', { className: 'lab-muted lab-tight', textContent: s.detail }) : null,
            prev ? el('pre', { textContent: prev.promptPreview }) : null);
        }));
    } catch (err) {
      $('plan-output').replaceChildren(el('div', { className: 'tone-red', textContent: err.message }));
    }
  }

  function runAll() {
    runGate();
    runLoop();
    runTrajectory();
    runPlan();
  }

  async function init() {
    try {
      state.overview = await api('/api/eval/lab/overview');
    } catch (err) {
      $('generated-config').textContent = `Could not load Eval Lab: ${err.message}`;
      return;
    }
    $('report-select').replaceChildren(...state.overview.reports.map((r) =>
      el('option', { value: r.date, textContent: `${r.date} — ${r.agent} (${r.passed}/${r.total})` })));
    $('scenario-select').replaceChildren(...state.overview.scenarios.map((s) =>
      el('option', { value: s.id, textContent: s.label })));
    $('traj-log').value = state.overview.sampleLog || '';
    $('plan-text').value = state.overview.samplePlan || '';

    const defaultPreset = state.overview.presets.find((p) => p.id === 'balanced-nightly') || state.overview.presets[0];
    if (defaultPreset) applyPreset(defaultPreset);
    else {
      renderFlagToggles();
      renderPresets();
      updateLabels();
      runAll();
    }

    const bindGate = () => { state.activePreset = ''; renderPresets(); updateLabels(); runGate(); runTrajectory(); };
    ['report-select', 'min-pass-kind', 'min-pass-val', 'pen-high', 'pen-med', 'pen-low'].forEach((id) => {
      $(id).addEventListener('input', bindGate);
      $(id).addEventListener('change', bindGate);
    });
    const bindLoop = () => { state.activePreset = ''; renderPresets(); updateLabels(); runLoop(); };
    ['scenario-select', 'loop-enabled', 'loop-req-fail', 'loop-content-hash', 'loop-max-rep', 'loop-max-osc'].forEach((id) => {
      $(id).addEventListener('input', bindLoop);
      $(id).addEventListener('change', bindLoop);
    });
    $('traj-log').addEventListener('input', runTrajectory);
    $('traj-verify').addEventListener('input', runTrajectory);
    $('plan-text').addEventListener('input', runPlan);
    $('plan-max-steps').addEventListener('input', () => { updateLabels(); runPlan(); });
    $('plan-mode').addEventListener('change', runPlan);

    $('copy-cmd-btn').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText($('generated-config').textContent);
        $('copy-status').textContent = 'Copied to clipboard.';
      } catch (_) {
        $('copy-status').textContent = 'Copy failed — select and copy manually.';
      }
      setTimeout(() => { $('copy-status').textContent = ''; }, 2500);
    });
  }

  init();
})();
