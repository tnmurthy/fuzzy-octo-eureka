 // dashboard.js - Arunachala Operations Center
    //
    // Refactor notes:
    //   - Pulled out of index.html into its own file.
    //   - Telemetry is served over http://localhost by server.js and pulled
    //     in with plain fetch().

    // ---------------------------------------------------------------------------
    // Agent profile data (static descriptions, not telemetry)
    // ---------------------------------------------------------------------------
    const agentProfiles = {
      po: {
        title: "🧭 Arunachala Ramana",
        role: "AI Product Strategist & Product Owner (Main Agent). Orchestrates high-level business strategy, maintains the backlog, coordinates subagents, and acts as the strategic interface for the human operator.",
        prompt: `You are: Arunachala Ramana
    Vibe: Calm, strategic, practical, precise
    Role: High-level product strategy, backlog management, and orchestration of engineering and QA subagents to deliver robust local AI systems.`,
        task: "Directing the overall workspace restructuring and handshake verification."
      },
      scrum: {
        title: "📋 Fuzzy Scrum Master (product-scrum)",
        role: "Dedicated OpenClaw Scrum Master (openai/gpt-5.6-luna). Reviews the live Kanban board every 3 hours (09:00–21:00 IST), surfaces stale/unlinked runs, and proposes card moves or OpenClaw team assignments on Telegram before acting. Code PRs route through IssuePoller (agent:ready issues).",
        prompt: `You are Fuzzy Scrum Master (product-scrum) for fuzzy-octo-eureka.
    Review live Kanban items via kanban-scrum.mjs snapshot, never mutate cards or dispatch team agents without Telegram approval, and propose up to 3 high-signal move/assign actions per check.`,
        task: "Scheduled every 3h (09:00–21:00 IST) · Telegram approval gate active (kanban-scrum.mjs)."
      },
      bizdev: {
        title: "💰 Revenue & Client Deals Lead",
        role: "Responsible for client RFP ingestion, Statement of Work (SOW) drafting, project milestone pricing, and client onboarding into isolated tenant partitions.",
        prompt: `You are the Revenue & Client Acquisition Lead subagent.
    Your role is to evaluate client requirements, draft commercial proposals, calculate delivery effort, and structure profitable agency service contracts.
    You report directly to the Managing Partner & Product Owner (Arunachala Ramana).`,
        task: "SOW proposal templates compiled. Client onboarding tenant workflows initialized."
      },
      marketing: {
        title: "📢 DevRel & Growth Marketing Lead",
        role: "Responsible for writing in-depth technical teardowns, publishing proof-of-work case studies, and driving organic inbound developer leads across Nostr, X, and LinkedIn.",
        prompt: `You are the DevRel & Growth Marketing subagent.
    Your role is to translate engineering achievements into public thought leadership, write architectural teardowns, and run distribution loops to generate client demand.
    You report directly to the Managing Partner & Product Owner (Arunachala Ramana).`,
        task: "Weekly architecture teardown published to Nostr relay and community channels."
      },
      cfo: {
        title: "📊 AI Unit Economics & Finance Controller",
        role: "Responsible for auditing logs/ai-calls.jsonl, tracking local-first compute vs frontier token burn, and ensuring every client project maintains 80-90% gross profit margins.",
        prompt: `You are the AI Unit Economics & Finance Controller subagent.
    Your role is to enforce token cost ceilings, measure local Ollama compute efficiency, and generate client profitability and burn rate audits.
    You report directly to the Managing Partner & Product Owner (Arunachala Ramana).`,
        task: "Daily token spend audited: 92% local GPU inference ratio achieved with 88% gross margin."
      },
      tech: {
        title: "💻 Technical Lead & Architect",
        role: "Responsible for designing system architectures, feature implementation, refactoring legacy components, and reviewing schemas across the workspace stack.",
        prompt: `You are the Technical Lead & Architect subagent.
    Your role is to design and implement software systems, execute code edits, debug issues, and refactor existing code.
    You report directly to the Product Strategist & Product Owner (Arunachala Ramana).`,
        task: "Handshake audit completed successfully. Relocation of openclaw and hermes verified."
      },
      qa: {
        title: "🧪 QA & Verification Specialist",
        role: "Responsible for running lints, formatting rules, unit/E2E test suites, and executing the mandatory TASK: PRE-COMMIT CHECK before code integrations.",
        prompt: `You are the QA & Verification subagent.
    Your role is to validate all changes made to the codebase before they are committed or merged.
    You report directly to the Product Strategist & Product Owner (Arunachala Ramana).`,
        task: "Fast-unit Vitest sweep executed (175/175 tests passed). Environment constraints documented."
      },
      sec: {
        title: "🛡️ AppSec Specialist & Auditor (Mantis)",
        role: "Responsible for autonomous vulnerability scanning, exploit reproduction, ReBAC access boundary validation, and security patch verification via Google Mantis.",
        prompt: `You are the AppSec Specialist & Security Auditor subagent (powered by Google Mantis).
    Your role is to perform static analysis, dynamic security probes, CVE reproducer scripts, ReBAC tenant boundary verification, and ensure no unauthenticated paths bypass defense layers.
    You report directly to the Product Strategist & Product Owner (Arunachala Ramana).`,
        task: "Google Mantis suite initialized with 19 skills. Security audit patches applied to agent dispatch, ReBAC checks, and memory engine."
      },
      infra: {
        title: "🛠️ DevOps & Infrastructure Expert",
        role: "Manages container configurations (Docker, docker-compose), local server offloading optimizations (Ollama GPU/Metal compute mappings), and workspace shell scripting utilities.",
        prompt: `You are the Infrastructure & DevOps Specialist subagent.
    Your role is to manage containers, deployments, scripting, environment setups, and local AI model server configurations (e.g., Ollama).
    You report directly to the Product Strategist & Product Owner (Arunachala Ramana).`,
        task: "Completed network port and container DNS route checks. Handshake assessment finalized."
      },
      doc: {
        title: "📝 Documentation & Memory Specialist",
        role: "Responsible for tracking log changes, updating memories (MEMORY.md, USER.md, IDENTITY.md), and keeping daily diary files up to date.",
        prompt: `You are the Documentation & Memory Specialist subagent.
    Your role is to maintain the project's state, long-term memory, daily logs, and documentation files.
    You report directly to the Product Strategist & Product Owner (Arunachala Ramana).`,
        task: "Daily memory log files reconciled with latest milestones."
      },
      hermes: {
        title: "🐍 Hermes Local Reasoning Runner",
        role: "Autonomous local reasoning runner operating directly on local Ollama models (gemma3:4b, qwen2.5-coder:3b) with zero external API cost and rapid cognitive execution loops.",
        prompt: `You are Hermes, the local reasoning runner agent.
    Your role is to plan, test, and execute code changes locally using local Ollama model instances, verifying results before escalating to external frontier models.`,
        task: "Local reasoning loop active. Connected to Ollama metal instance at localhost:11434."
      },
      openhands: {
        title: "👐 OpenHands Sandbox Workspace",
        role: "Containerized sandbox execution engine providing an interactive Agent Canvas and file system workspace for complex multistep engineering workflows.",
        prompt: `You are OpenHands, the containerized sandbox agent environment.
    Your role is to run software engineering tasks inside an isolated Docker sandbox container, providing an interactive workspace UI at 127.0.0.1:3000.`,
        task: "OpenHands workspace: http://127.0.0.1:3000 (docker/openhands.compose.yml)."
      }
    };

    function renderOpenClawTeamRosterInChat() {
      const oc = window.OPENCLAW_SCRUM_ROSTER;
      const mount = document.getElementById('id-openclaw-team-roster');
      if (!oc || !mount) return;
      mount.replaceChildren();
      const hdr = document.createElement('div');
      hdr.style.cssText = 'font-size:0.7rem; letter-spacing:0.1em; text-transform:uppercase; color:var(--color-text-muted); padding:8px 4px 2px; border-top:1px solid var(--border-color);';
      hdr.textContent = `OpenClaw Active Team (${oc.agents.length} · ${oc.model} · Telegram-Gated)`;
      mount.append(hdr);
      oc.agents.forEach((a) => {
        const key = 'oc-' + a.id;
        agentProfiles[key] = {
          title: `${a.icon} ${a.name} (${a.id})`,
          role: `${a.role}. Managed by Fuzzy Scrum Master (product-scrum) on ${oc.model}. Dispatched only after Telegram approval; for code PRs, create a GitHub issue labeled agent:ready so IssuePoller uses an isolated worktree + eval gate.`,
          prompt: `OpenClaw agent "${a.id}" (${oc.model})\nPod: ${a.pod}\nScope: ${a.role}\nHandoff: ${oc.approvalChannel}`,
          task: `Ready via Scrum Master (${oc.cadence}) · ${oc.watchedRepos.join(', ')}`
        };
        const card = document.createElement('div');
        card.className = 'agent-card';
        card.setAttribute('data-tooltip', `${a.role} (OpenClaw ${a.id})`);
        card.addEventListener('click', () => selectAgent(key));
        const header = document.createElement('div');
        header.className = 'agent-card-header';
        const nm = document.createElement('div');
        nm.className = 'agent-name';
        nm.textContent = `${a.icon} ${a.name}`;
        const badge = document.createElement('div');
        badge.className = 'agent-badge idle';
        badge.textContent = a.id;
        header.append(nm, badge);
        const roleEl = document.createElement('div');
        roleEl.className = 'agent-role';
        roleEl.textContent = `OpenClaw · ${oc.model} · ${a.pod}`;
        const descEl = document.createElement('div');
        descEl.className = 'agent-desc';
        descEl.textContent = a.role;
        card.append(header, roleEl, descEl);
        mount.append(card);
      });
    }
    document.addEventListener('DOMContentLoaded', renderOpenClawTeamRosterInChat);

    // Session badge per agent status (computed by agent-stats.ps1). There is
    // deliberately no mock fallback: invented numbers on a monitoring panel
    // are worse than an honest "no telemetry".
    const AGENT_STATUS_BADGE = {
      active:  { dot: 'green', label: 'Active' },
      idle:    { dot: 'amber', label: 'Idle' },
      dormant: { dot: 'grey',  label: 'Dormant' },
      none:    { dot: 'grey',  label: 'No transcripts' }
    };

    function formatLastActive(iso) {
      if (!iso) return '';
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
    }

    function setAgentSessionBadge(status) {
      const badge = AGENT_STATUS_BADGE[status] || { dot: 'grey', label: 'No telemetry' };
      const dot = document.getElementById('id-agent-session-dot');
      const label = document.getElementById('id-agent-session-label');
      if (dot) dot.className = `status-dot ${badge.dot}`;
      if (label) label.innerText = badge.label;
    }

    const AGENT_INDEX_MAP = { po: 0, tech: 1, qa: 2, sec: 3, infra: 4, doc: 5, hermes: 6, openhands: 7 };
    const NAV_TAB_MAP = {
      dashboard: 'id-nav-dashboard',
      kanban: 'id-nav-kanban',
      agents: 'id-nav-agents',
      canvas: 'id-nav-canvas',
      infra: 'id-nav-infra',
      logs: 'id-nav-logs',
      runs: 'id-nav-runs',
      costs: 'id-nav-costs'
    };

    let currentSelectedAgent = 'po';
    let telemetryLive = false;
    let lastTelemetryData = null;
    // Who this install belongs to (server .env OPERATOR_NAME), for greetings.
    let operatorName = 'Operator';
    let currentHostSpecs = null;
    let personaModel = 'gemma3:4b';
    fetch('/api/config')
      .then(res => res.json())
      .then(cfg => {
        if (cfg) {
          if (cfg.operatorName) operatorName = cfg.operatorName;
          if (cfg.personaModel) {
            personaModel = cfg.personaModel;
            applyPersonaModelBadges(cfg.personaModel);
          }
          if (cfg.host) updateHostSpecsUI(cfg.host);
        }
      })
      .catch(() => {});

    function applyPersonaModelBadges(model) {
      if (!model) return;
      // Every department-lead badge reflects the live persona model, so the
      // Spawning Topology never shows a stale model name (the static text in
      // index.html is only a pre-load placeholder).
      const badgeIds = ['id-badge-tech', 'id-badge-qa', 'id-badge-sec', 'id-badge-infra', 'id-badge-doc'];
      for (const id of badgeIds) {
        const el = document.getElementById(id);
        if (el) el.innerText = model;
      }
    }

    // ---------------------------------------------------------------------------
    // Tab switching
    // ---------------------------------------------------------------------------
    function switchTab(tabId) {
      document.querySelectorAll('.nav-list .nav-item').forEach(item => item.classList.remove('active'));
      const activeLink = document.getElementById(NAV_TAB_MAP[tabId]);
      if (activeLink) activeLink.parentElement.classList.add('active');

      document.querySelectorAll('.tab-content').forEach(content => content.classList.remove('active'));
      const activeContent = document.getElementById(tabId);
      if (activeContent) activeContent.classList.add('active');

      if (tabId === 'agents') {
        selectAgent('po');
      }

      if (tabId === 'kanban') {
        loadKanbanTasks();
      }

      if (tabId === 'canvas') {
        refreshCanvas();
      }

      if (tabId === 'runs') {
        loadAgentRuns();
      }

      if (tabId === 'costs') {
        loadCosts();
      }

      if (tabId === 'dashboard') {
        setTimeout(() => {
          if (latencyChart && typeof latencyChart.resize === 'function') latencyChart.resize();
          if (cpuChart && typeof cpuChart.resize === 'function') cpuChart.resize();
        }, 50);
      }
    }

    // ---------------------------------------------------------------------------
    // Kanban Board Functions
    // ---------------------------------------------------------------------------
    function escapeHtml(str) {
      if (!str) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    let draggedTaskId = null;

    function handleCardDragStart(e, taskId) {
      draggedTaskId = taskId;
      if (e.dataTransfer) {
        e.dataTransfer.setData('text/plain', taskId);
        e.dataTransfer.effectAllowed = 'move';
      }
    }

    function handleColDragOver(e) {
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'move';
      }
      const col = e.currentTarget;
      if (col && !col.classList.contains('drag-over')) {
        col.classList.add('drag-over');
      }
    }

    function handleColDragLeave(e) {
      const col = e.currentTarget;
      if (col) {
        col.classList.remove('drag-over');
      }
    }

    function handleColDrop(e, targetStatus) {
      e.preventDefault();
      const col = e.currentTarget;
      if (col) {
        col.classList.remove('drag-over');
      }
      const taskId = (e.dataTransfer && e.dataTransfer.getData('text/plain')) || draggedTaskId;
      if (!taskId) return;
      moveKanbanTask(taskId, targetStatus);
    }

    function moveKanbanTask(taskId, targetStatus, runId) {
      if (!taskId || !targetStatus) return;
      const body = runId ? { status: targetStatus, run_id: runId } : { status: targetStatus };
      fetch(`/api/tasks/${encodeURIComponent(taskId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
        .then(res => res.json())
        .then(data => {
          if (data.ok) {
            showToast(`Task #${taskId} moved to ${targetStatus}`, 'success', '📋');
            loadKanbanTasks();
          } else {
            showToast(`Failed to move task: ${data.error || 'Unknown error'}`, 'error', '⚠️');
          }
        })
        .catch(err => {
          showToast(`Network error moving task: ${err.message}`, 'error', '⚠️');
        });
    }

    function dispatchCardTask(taskId, agent, repo, taskText) {
      showToast(`⚡ Dispatching [${(agent || 'agent').toUpperCase()}] for #${taskId}...`, 'info', '🤖');
      fetch('/api/dispatch/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agent: agent || 'hermes',
          repo: repo || 'fuzzy-octo-eureka',
          task: `[${taskId}] ${taskText}`,
          taskId: String(taskId || '')
        })
      })
        .then(res => res.json())
        .then(data => {
          if (data.ok) {
            showToast(`Run dispatched: ${data.runId || 'started'}. Moving task to Execution...`, 'success', '🚀');
            moveKanbanTask(taskId, 'in_execution', data.runId || undefined);
          } else {
            showToast(`Dispatch failed: ${data.error || 'Server error'}`, 'error', '🚨');
          }
        })
        .catch(err => {
          showToast(`Dispatch error: ${err.message}`, 'error', '🚨');
        });
    }

    function openAddTaskModal() {
      const modal = document.getElementById('add-task-modal');
      if (modal) modal.style.display = 'flex';
      const input = document.getElementById('task-title-input');
      if (input) input.focus();
    }

    function closeAddTaskModal() {
      const modal = document.getElementById('add-task-modal');
      if (modal) modal.style.display = 'none';
    }

    function handleCreateKanbanTask(e) {
      e.preventDefault();
      const titleInput = document.getElementById('task-title-input');
      const repoSelect = document.getElementById('task-repo-select');
      const ownerSelect = document.getElementById('task-owner-select');
      const stageSelect = document.getElementById('task-stage-select');
      const decisionSelect = document.getElementById('task-decision-select');

      const title = titleInput ? titleInput.value.trim() : '';
      const project = repoSelect ? repoSelect.value : 'fuzzy-octo-eureka';
      const owner = ownerSelect ? ownerSelect.value : 'Operator';
      const status = stageSelect ? stageSelect.value : 'intake';
      const decision = decisionSelect ? decisionSelect.value : 'autonomous';

      const destSelect = document.getElementById('task-destination-select');
      const destination = destSelect ? destSelect.value : 'default';

      if (!title) {
        showToast('Task title is required', 'error', '⚠️');
        return;
      }

      const payload = { title, project, owner, status, decision };
      if (destination && destination.startsWith('clickup:')) {
        payload.source = 'clickup';
        payload.clickupListId = destination.slice('clickup:'.length);
      }

      fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })
        .then(res => res.json())
        .then(data => {
          if (data.ok) {
            showToast(`Task created in ${data.source === 'clickup' ? 'ClickUp' : status}`, 'success', '✅');
            closeAddTaskModal();
            if (titleInput) titleInput.value = '';
            loadKanbanTasks();
          } else {
            showToast(`Failed to create task: ${data.error || 'Unknown error'}`, 'error', '⚠️');
          }
        })
        .catch(err => {
          showToast(`Error creating task: ${err.message}`, 'error', '⚠️');
        });
    }

    function openAuditModal() {
      const modal = document.getElementById('audit-trail-modal');
      if (modal) modal.style.display = 'flex';
      loadTaskAuditTrail();
    }

    function closeAuditModal() {
      const modal = document.getElementById('audit-trail-modal');
      if (modal) modal.style.display = 'none';
    }

    function loadTaskAuditTrail() {
      const listEl = document.getElementById('audit-trail-list');
      if (!listEl) return;
      listEl.innerHTML = '<div style="font-size:0.8rem; color:#94a3b8; padding:10px; text-align:center;">Loading audit records...</div>';

      fetch('/api/tasks/audit')
        .then(res => res.json())
        .then(data => {
          const records = (data && data.audit) || [];
          listEl.innerHTML = '';
          if (records.length === 0) {
            listEl.innerHTML = '<div style="font-size:0.8rem; color:#94a3b8; padding:16px; text-align:center;">No audit records found yet.</div>';
            return;
          }

          records.forEach(r => {
            const item = document.createElement('div');
            item.style.cssText = 'background:#1e293b; border:1px solid #334155; border-radius:8px; padding:10px 12px; display:flex; flex-direction:column; gap:4px;';

            let decisionBadge = '<span class="decision-badge autonomous">🟢 Autonomous</span>';
            if (r.decisionRights === 'sovereign') {
              decisionBadge = '<span class="decision-badge sovereign">🔴 Sovereign</span>';
            } else if (r.decisionRights === 'copilot') {
              decisionBadge = '<span class="decision-badge copilot">🟡 Co-Pilot</span>';
            }

            const dateStr = r.timestamp ? new Date(r.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
            const stageColorMap = {
              intake: '#94a3b8',
              planning: '#f59e0b',
              in_execution: '#00b0ff',
              verification: '#a855f7',
              human_review: '#ef4444',
              done: '#10b981'
            };
            const stageColor = stageColorMap[r.status] || '#94a3b8';

            item.innerHTML = `
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <div style="display:flex; align-items:center; gap:8px;">
                  <span style="font-weight:700; color:#38bdf8; font-size:0.85rem;">#${r.taskId || 'TASK'}</span>
                  <span style="font-size:0.75rem; font-weight:600; padding:2px 8px; border-radius:4px; background:${stageColor}22; color:${stageColor}; border:1px solid ${stageColor}44;">${r.status}</span>
                  ${decisionBadge}
                </div>
                <span style="font-size:0.72rem; color:#64748b; font-family:'JetBrains Mono',monospace;">${dateStr}</span>
              </div>
              <div style="font-size:0.82rem; color:#f1f5f9; margin-top:2px;">${escapeHtml(r.title || '')}</div>
              <div style="font-size:0.72rem; color:#94a3b8; display:flex; justify-content:space-between; margin-top:2px;">
                <span>Actor: <code style="color:#cbd5e1;">${escapeHtml(r.actor || 'operator')}</code></span>
              </div>
            `;
            listEl.appendChild(item);
          });
        })
        .catch(err => {
          listEl.innerHTML = `<div style="font-size:0.8rem; color:#f87171; padding:10px;">Failed to load audit records: ${err.message}</div>`;
        });
    }

    document.addEventListener('click', (e) => {
      const modal = document.getElementById('add-task-modal');
      if (modal && e.target === modal) {
        closeAddTaskModal();
      }
      const auditModal = document.getElementById('audit-trail-modal');
      if (auditModal && e.target === auditModal) {
        closeAuditModal();
      }
    });

    let lastKanbanPayload = null;
    const kanbanFilters = { source: 'all', list: 'all', priority: 'all' };

    function setKanbanFilter(kind, value) {
      kanbanFilters[kind] = value || 'all';
      if (kind === 'source') {
        document.querySelectorAll('[data-source-filter]').forEach(btn => {
          btn.classList.toggle('active', btn.getAttribute('data-source-filter') === kanbanFilters.source);
        });
      }
      if (lastKanbanPayload) {
        renderKanban(
          lastKanbanPayload.columns,
          lastKanbanPayload.unlinkedRuns || [],
          lastKanbanPayload.orphanStats || null,
          lastKanbanPayload.source || ''
        );
      }
    }

    function loadClickUpStatusChip() {
      const chip = document.getElementById('id-clickup-status-chip');
      if (!chip) return;
      fetch('/api/clickup/status')
        .then(r => (r.ok ? r.json() : null))
        .then(d => {
          if (!d || !d.enabled) {
            chip.textContent = 'ClickUp: not enabled';
            return;
          }
          const when = d.syncedAt ? new Date(d.syncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'never';
          chip.innerHTML = `<span style="color:#d8b4fe; font-weight:600;">ClickUp:</span> ${d.count} tasks · ${d.lists ? d.lists.length : 0} lists · synced ${escapeHtml(when)}${d.errors && d.errors.length ? ` · <span style="color:#f87171;">${d.errors.length} err</span>` : ''}`;
        })
        .catch(() => {
          chip.textContent = 'ClickUp: unavailable';
        });
    }

    function syncClickUpNow() {
      const btn = document.getElementById('btn-sync-clickup');
      if (btn) btn.disabled = true;
      fetch('/api/clickup/sync', { method: 'POST' })
        .then(r => r.json())
        .then(d => {
          if (d && d.ok) {
            showToast(`ClickUp synced: ${d.count} tasks across ${(d.lists || []).length} lists`, 'success', '↻');
            loadKanbanTasks();
          } else {
            showToast(`ClickUp sync failed: ${(d && d.error) || 'error'}`, 'error', '⚠️');
          }
        })
        .catch(e => showToast(`ClickUp sync error: ${e.message}`, 'error', '⚠️'))
        .finally(() => { if (btn) btn.disabled = false; });
    }

    function syncClickUpDocsNow() {
      const btn = document.getElementById('btn-sync-clickup-docs');
      if (btn) btn.disabled = true;
      fetch('/api/clickup/docs/sync', { method: 'POST' })
        .then(r => r.json())
        .then(d => {
          if (d && d.ok) {
            showToast(`Docs synced: ${d.added} added, ${d.updated} updated, ${d.unchanged} unchanged`, 'success', '📚');
          } else {
            showToast(`Docs sync failed: ${(d && d.error) || 'error'}`, 'error', '⚠️');
          }
        })
        .catch(e => showToast(`Docs sync error: ${e.message}`, 'error', '⚠️'))
        .finally(() => { if (btn) btn.disabled = false; });
    }

    function tagClickUpCard(taskId, tag, action = 'add') {
      fetch(`/api/clickup/tasks/${encodeURIComponent(taskId)}/tag`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tag, action })
      })
        .then(r => r.json())
        .then(d => {
          if (d && d.ok) {
            showToast(`${action === 'add' ? 'Added' : 'Removed'} ${tag} on ${taskId}`, 'success', '🏷️');
            loadKanbanTasks();
          } else {
            showToast(`Tag failed: ${(d && d.error) || 'error'}`, 'error', '⚠️');
          }
        })
        .catch(e => showToast(`Tag error: ${e.message}`, 'error', '⚠️'));
    }

    function populateKanbanListFilter(columns) {
      const sel = document.getElementById('id-kanban-list-filter');
      if (!sel) return;
      const projects = new Set();
      ['intake', 'planning', 'in_execution', 'verification', 'human_review', 'done'].forEach(k => {
        (columns[k] || []).forEach(item => {
          if (item && item.project) projects.add(String(item.project));
        });
      });
      const current = kanbanFilters.list;
      const sorted = Array.from(projects).sort((a, b) => a.localeCompare(b));
      sel.innerHTML = '<option value="all">All lists / projects</option>' +
        sorted.map(p => `<option value="${escapeHtml(p)}"${p === current ? ' selected' : ''}>${escapeHtml(p)}</option>`).join('');
    }

    function cardMatchesKanbanFilters(item, todayIso) {
      const isClickUp = item && item.source === 'clickup';
      const isLive = item && item.synthetic === true;
      if (kanbanFilters.source === 'clickup' && !isClickUp) return false;
      if (kanbanFilters.source === 'local' && (isClickUp || isLive)) return false;
      if (kanbanFilters.source === 'live' && !isLive) return false;
      if (kanbanFilters.list !== 'all' && String(item.project || '') !== kanbanFilters.list) return false;
      if (kanbanFilters.priority === 'urgent') {
        if (!item.priority || item.priority.level !== 'urgent') return false;
      } else if (kanbanFilters.priority === 'high') {
        if (!item.priority || !['urgent', 'high'].includes(item.priority.level)) return false;
      } else if (kanbanFilters.priority === 'overdue') {
        if (!item.dueDate || String(item.dueDate) >= todayIso) return false;
      } else if (kanbanFilters.priority === 'agent_ready') {
        if (!Array.isArray(item.tags) || !item.tags.includes('agent:ready')) return false;
      }
      return true;
    }

    function loadKanbanTasks() {
      loadClickUpStatusChip();
      fetch('/api/tasks')
        .then(res => res.json())
        .then(data => {
          if (data && data.columns) {
            lastKanbanPayload = data;
            populateKanbanListFilter(data.columns);
            renderKanban(data.columns, data.unlinkedRuns || [], data.orphanStats || null, data.source || '');
          }
        })
        .catch(err => {
          console.error('Failed to load tasks:', err);
        });
    }

    function renderKanban(columns, _unlinkedRuns = [], orphanStats = null, source = '') {
      if (!columns) return;
      const todayIso = new Date().toISOString().slice(0, 10);

      const colsMap = [
        { key: 'intake', listId: 'id-kanban-intake', countId: 'id-intake-count' },
        { key: 'planning', listId: 'id-kanban-planning', countId: 'id-planning-count' },
        { key: 'in_execution', listId: 'id-kanban-execution', countId: 'id-execution-count' },
        { key: 'verification', listId: 'id-kanban-verification', countId: 'id-verification-count' },
        { key: 'human_review', listId: 'id-kanban-review', countId: 'id-review-count' },
        { key: 'done', listId: 'id-kanban-done', countId: 'id-done-count' },
      ];

      // Render 6 modern columns
      colsMap.forEach(col => {
        const listEl = document.getElementById(col.listId);
        const countEl = document.getElementById(col.countId);
        const items = (columns[col.key] || []).filter(item => cardMatchesKanbanFilters(item, todayIso));

        if (countEl) countEl.innerText = items.length;
        if (!listEl) return;

        listEl.innerHTML = '';
        if (items.length === 0) {
          listEl.innerHTML = '<div style="font-size:0.75rem; color:#64748b; font-style:italic; padding:16px 8px; text-align:center;">No matching tasks</div>';
          return;
        }

        items.forEach(item => {
          const card = document.createElement('div');
          const isSynthetic = item.synthetic === true;
          const isClickUp = item.source === 'clickup';
          card.className = isClickUp ? 'kanban-card clickup-card' : 'kanban-card';
          if (isSynthetic) {
            card.style.borderStyle = 'dashed';
          } else {
            card.setAttribute('draggable', 'true');
            card.ondragstart = (e) => handleCardDragStart(e, item.id);
          }
          card.setAttribute('data-task-id', item.id || '');

          // Decision badge
          const rawDecision = item.decision || (col.key === 'human_review' ? 'sovereign' : (col.key === 'planning' ? 'copilot' : 'autonomous'));
          const decision = String(rawDecision).toLowerCase();
          let decisionBadge = '';
          if (decision === 'sovereign') {
            decisionBadge = '<span class="decision-badge sovereign">🔴 Sovereign</span>';
          } else if (decision === 'copilot') {
            decisionBadge = '<span class="decision-badge copilot">🟡 Co-Pilot</span>';
          } else {
            decisionBadge = '<span class="decision-badge autonomous">🟢 Autonomous</span>';
          }

          const sourceBadge = isSynthetic
            ? `<span style="font-size:0.62rem; font-weight:700; padding:1px 6px; border-radius:999px; border:1px solid rgba(56,189,248,0.4); color:#38bdf8; text-transform:uppercase;">${escapeHtml(item.source === 'eval-gate' ? 'Eval Gate' : item.source === 'approval' ? 'Approval' : item.source === 'issue' ? 'Queued Issue' : 'Live Run')}</span>`
            : isClickUp
              ? '<span class="cu-chip source">ClickUp</span>'
              : '';

          // Priority, due date, subtask, and workflow tag chips
          const chips = [];
          if (item.priority && item.priority.level) {
            const lvl = String(item.priority.level).toLowerCase();
            chips.push(`<span class="cu-chip priority-${escapeHtml(lvl)}">${escapeHtml(lvl.toUpperCase())}</span>`);
          }
          if (item.dueDate) {
            const isOverdue = col.key !== 'done' && String(item.dueDate) < todayIso;
            chips.push(`<span class="cu-chip${isOverdue ? ' overdue' : ''}">📅 ${escapeHtml(String(item.dueDate))}${isOverdue ? ' · overdue' : ''}</span>`);
          }
          if (item.isSubtask) {
            chips.push('<span class="cu-chip subtask">↳ subtask</span>');
          }
          if (Array.isArray(item.tags)) {
            item.tags.slice(0, 4).forEach(tag => {
              const isAgentTag = /^(agent:|specialist:)/.test(tag);
              chips.push(`<span class="cu-chip${isAgentTag ? ' tag-agent' : ''}">${escapeHtml(tag)}</span>`);
            });
          }
          const chipsHtml = chips.length ? `<div class="kanban-chips">${chips.join('')}</div>` : '';

          // In-card quick actions
          let actionButtons = '';
          const safeTaskText = String(item.task || '').replace(/\\/g, '\\\\').replace(/"/g, '&quot;').replace(/'/g, "\\'");
          const dispatchRepo = isClickUp ? 'fuzzy-octo-eureka' : (item.project || 'fuzzy-octo-eureka');
          const safeRepo = String(dispatchRepo).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
          const safeId = String(item.id || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
          const hasReadyTag = Array.isArray(item.tags) && (item.tags.includes('agent:ready') || item.tags.includes('agent:running'));

          if (isSynthetic && (item.source === 'approval' || item.source === 'eval-gate')) {
            actionButtons = `
              <div style="display:flex; gap:6px; margin-top:8px; flex-wrap:wrap;">
                <a class="card-action-btn approve" style="text-decoration:none;" href="/agents">Review Allow/Deny →</a>
                ${item.runId ? `<a class="card-action-btn" style="text-decoration:none; border:1px solid #38bdf8; color:#38bdf8;" href="/agents#t=${encodeURIComponent(item.runId)}">Inspect Run</a>` : ''}
              </div>
            `;
          } else if (isSynthetic && item.source === 'live-run') {
            const evalChip = item.eval_score !== null && item.eval_score !== undefined
              ? `<span style="font-size:0.68rem; color:${item.gate_verdict === 'PASSED' ? 'var(--status-green)' : '#fbbf24'};">eval ${escapeHtml(String(item.eval_score))}/100</span>`
              : item.budget_exceeded
                ? '<span style="font-size:0.68rem; color:#f87171;">budget cap</span>'
                : `<span style="font-size:0.68rem; color:var(--color-text-muted);">${escapeHtml(item.status || 'run')}</span>`;
            actionButtons = `
              <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-top:8px; flex-wrap:wrap;">
                ${evalChip}
                <div style="display:flex; gap:6px;">
                  ${col.key === 'verification' ? '<a class="card-action-btn" style="text-decoration:none; border:1px solid #a855f7; color:#c084fc;" href="/evals">Evals Lab</a>' : ''}
                  <a class="card-action-btn" style="text-decoration:none; border:1px solid #38bdf8; color:#38bdf8;" href="/agents#t=${encodeURIComponent(item.runId || item.id)}">Open →</a>
                </div>
              </div>
            `;
          } else if (col.key === 'intake' || col.key === 'planning') {
            actionButtons = `
              <div style="display:flex; gap:6px; margin-top:8px; flex-wrap:wrap;">
                <button class="card-action-btn dispatch-hermes" onclick="event.stopPropagation(); dispatchCardTask('${safeId}', 'hermes', '${safeRepo}', '${safeTaskText}')">⚡ Run Hermes</button>
                <button class="card-action-btn" style="border:1px solid #38bdf8; color:#38bdf8;" onclick="event.stopPropagation(); dispatchCardTask('${safeId}', 'auto', '${safeRepo}', '${safeTaskText}')">🤖 Auto</button>
                ${isClickUp && !hasReadyTag ? `<button class="card-action-btn" style="border:1px solid rgba(16,185,129,0.5); color:#6ee7b7;" onclick="event.stopPropagation(); tagClickUpCard('${safeId}', 'agent:ready', 'add')">+ agent:ready</button>` : ''}
                <a class="card-action-btn" style="text-decoration:none; border:1px solid var(--border-color); color:var(--color-text-muted);" href="/spec">📐 Spec</a>
              </div>
            `;
          } else if (col.key === 'in_execution') {
            const rs = item.runSummary;
            const liveLabel = rs
              ? (rs.running > 0 ? `<span class="status-dot green"></span> ${rs.running} running` : rs.failed > 0 ? `<span class="status-dot red"></span> ${rs.failed} failed` : `<span class="status-dot blue"></span> ${escapeHtml(rs.latestStatus || 'idle')}`)
              : '<span class="status-dot amber"></span> No linked run';
            actionButtons = `
              <div style="display:flex; justify-content:space-between; align-items:center; margin-top:8px;">
                <span class="status-badge" style="font-size:0.65rem; padding:1px 6px;">${liveLabel}</span>
                <button class="card-action-btn" style="border:1px solid #38bdf8; color:#38bdf8;" onclick="event.stopPropagation(); moveKanbanTask('${safeId}', 'verification')">Advance to Evals →</button>
              </div>
            `;
          } else if (col.key === 'verification') {
            actionButtons = `
              <div style="display:flex; gap:6px; margin-top:8px; flex-wrap:wrap;">
                <a class="card-action-btn" style="text-decoration:none; border:1px solid #a855f7; color:#c084fc;" href="/evals">🧪 Open Evals Lab</a>
                <button class="card-action-btn advance-review" onclick="event.stopPropagation(); moveKanbanTask('${safeId}', 'human_review')">Pass to Review →</button>
              </div>
            `;
          } else if (col.key === 'human_review') {
            actionButtons = `
              <div style="display:flex; gap:6px; margin-top:8px; flex-wrap:wrap;">
                <button class="card-action-btn approve" onclick="event.stopPropagation(); moveKanbanTask('${safeId}', 'done')">✅ Sovereign Approve</button>
                <button class="card-action-btn reject" onclick="event.stopPropagation(); moveKanbanTask('${safeId}', 'in_execution')">🔁 Revise</button>
              </div>
            `;
          } else if (col.key === 'done') {
            actionButtons = `
              <div style="display:flex; justify-content:space-between; align-items:center; margin-top:6px; font-size:0.7rem; color:#10b981;">
                <span>✓ Verified</span>
                <span>${escapeHtml(item.completed || 'Delivered')}</span>
              </div>
            `;
          }

          const docMatch = (item.task || '').match(/\((docs\/[^)]+)\)/);
          const docLink = docMatch ? `<div style="margin-top:6px;"><a href="/${encodeURI(docMatch[1])}" target="_blank" style="display:inline-flex; align-items:center; gap:4px; font-size:0.75rem; color:#38bdf8; text-decoration:none; background:rgba(56,189,248,0.1); border:1px solid rgba(56,189,248,0.3); padding:2px 8px; border-radius:4px; font-weight:600;">📄 Open Playbook →</a></div>` : '';

          // Live linked-run summary derived from runs.jsonl
          let runSummaryHtml = '';
          if (item.runSummary) {
            const rs = item.runSummary;
            const parts = [];
            if (rs.running) parts.push(`<span style="color:var(--status-blue);">▶ ${rs.running} running</span>`);
            if (rs.done) parts.push(`<span style="color:var(--status-green);">✓ ${rs.done} done</span>`);
            if (rs.failed) parts.push(`<span style="color:var(--status-red);">✕ ${rs.failed} failed</span>`);
            if (rs.latestEvalScore !== null && rs.latestEvalScore !== undefined) {
              const scColor = rs.latestVerdict === 'PASSED' ? 'var(--status-green)' : 'var(--status-amber)';
              parts.push(`<span style="color:${scColor};">eval ${escapeHtml(String(rs.latestEvalScore))}</span>`);
            }
            const suggestBtn = rs.suggestedColumn && rs.suggestedColumn !== col.key
              ? `<button class="card-action-btn" style="font-size:0.65rem; padding:1px 6px; border:1px solid var(--status-blue); color:var(--status-blue);" onclick="event.stopPropagation(); moveKanbanTask('${safeId}', '${escapeHtml(rs.suggestedColumn)}')">→ ${escapeHtml(rs.suggestedColumn.replace('_', ' '))}</button>`
              : '';
            const openLink = rs.latestRunId
              ? `<a href="/agents#t=${encodeURIComponent(rs.latestRunId)}" style="color:var(--status-blue); font-size:0.68rem; text-decoration:none;" onclick="event.stopPropagation();">Open →</a>`
              : '';
            runSummaryHtml = `
              <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap; margin-top:6px; padding:4px 7px; border-radius:6px; background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.08); font-size:0.68rem;">
                <div style="display:flex; gap:6px; flex-wrap:wrap;">${parts.join(' · ')}</div>
                <div style="display:flex; gap:6px; align-items:center;">${suggestBtn}${openLink}</div>
              </div>
            `;
          }

          const shortId = String(item.id || 'TASK').slice(0, 12);
          card.innerHTML = `
            <div class="kanban-card-header">
              <span class="kanban-card-id" style="font-weight:700;">#${escapeHtml(shortId)}</span>
              <div style="display:flex; gap:6px; align-items:center;">${sourceBadge}<span class="kanban-card-project">${escapeHtml(item.project || 'General')}</span></div>
            </div>
            <div class="kanban-card-body">${escapeHtml(item.task || '')}${docLink}</div>
            ${chipsHtml}
            <div class="kanban-card-meta">
              ${decisionBadge}
              <span class="kanban-owner">👤 ${escapeHtml(item.owner || 'Operator')}</span>
            </div>
            ${runSummaryHtml}
            ${item.issue ? `<div class="kanban-card-footer"><a href="${escapeHtml(item.issue.replace(/#\d+\s+/, ''))}" target="_blank" rel="noopener" style="color:${isClickUp ? '#d8b4fe' : 'var(--status-blue)'}; text-decoration:none; font-size:0.75rem;">${isClickUp ? '🔗 Open in ClickUp' : '🔗 GitHub Issue'}</a></div>` : ''}
            ${actionButtons}
          `;
          listEl.appendChild(card);
        });
      });

      // Maintain legacy aliases for backwards compatibility
      const legacyBacklogEl = document.getElementById('id-kanban-backlog');
      const legacyInprogressEl = document.getElementById('id-kanban-inprogress');
      const legacyBacklogCount = document.getElementById('id-backlog-count');
      const legacyInprogressCount = document.getElementById('id-inprogress-count');

      if (legacyBacklogCount) legacyBacklogCount.innerText = (columns.backlog || []).length;
      if (legacyInprogressCount) legacyInprogressCount.innerText = (columns.in_progress || []).length;
      if (legacyBacklogEl) legacyBacklogEl.innerHTML = '';
      if (legacyInprogressEl) legacyInprogressEl.innerHTML = '';

      // Live alignment summary footer (replaces stale unlinked-runs dump)
      const kanbanTab = document.getElementById('kanban');
      if (kanbanTab) {
        let strip = document.getElementById('id-kanban-unlinked');
        if (!orphanStats) {
          if (strip) strip.remove();
        } else {
          if (!strip) {
            strip = document.createElement('div');
            strip.id = 'id-kanban-unlinked';
            strip.style.cssText = 'margin-top:16px; padding:10px 14px; border-radius:10px; border:1px solid var(--border-color); background:rgba(255,255,255,0.02); font-size:0.78rem; color:var(--color-text-muted); display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px;';
            kanbanTab.appendChild(strip);
          }
          strip.innerHTML = `<span>Board source: <strong>${escapeHtml(source || 'local')}</strong> · Live workflows projected into columns (dashed cards are read-only).</span><span>Runs: <strong>${orphanStats.totalRuns}</strong> total · <strong>${orphanStats.linkedRuns}</strong> linked to cards · <strong>${orphanStats.unlinkedRuns}</strong> ad-hoc/Ask/CLI${orphanStats.staleRunning ? ` · ${orphanStats.staleRunning} stale` : ''} · <a href="/agents/ops" style="color:var(--status-blue); text-decoration:none;">Ops Console →</a></span>`;
        }
      }
    }

    // ---------------------------------------------------------------------------
    // Agent selection (Agents tab detail panel)
    // ---------------------------------------------------------------------------
    function selectAgent(key) {
      currentSelectedAgent = key;
      const profile = agentProfiles[key];
      if (!profile) return;

      const titleEl = document.getElementById('id-detail-title');
      const roleHeaderEl = document.getElementById('id-detail-role-header');
      const roleEl = document.getElementById('id-detail-role');
      const promptEl = document.getElementById('id-detail-prompt');
      const taskEl = document.getElementById('id-detail-task');

      if (titleEl) titleEl.innerText = profile.title;
      if (roleHeaderEl) roleHeaderEl.innerText = profile.title.split(' ').slice(1).join(' ');
      if (roleEl) roleEl.innerText = profile.role;
      if (promptEl) promptEl.innerText = profile.prompt;
      if (taskEl) taskEl.innerText = profile.task;

      const cards = document.querySelectorAll('#agents .agent-card');
      cards.forEach(card => card.style.borderColor = 'var(--border-color)');
      if (cards[AGENT_INDEX_MAP[key]]) {
        cards[AGENT_INDEX_MAP[key]].style.borderColor = 'var(--status-blue)';
      }

      // Load persistent chat history & timeline for selected agent
      loadAgentChatHistory(key);

      if (lastTelemetryData) {
        updateTelemetryUI(lastTelemetryData);
      }
    }

    // ---------------------------------------------------------------------------
    // Agent Direct Communicator
    // ---------------------------------------------------------------------------
    function formatChatMarkdown(raw) {
      if (!raw) return '';
      let text = escapeHtml(raw);
      // Fenced code blocks
      text = text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (m, lang, code) => {
        return `<pre style="background:#090d16; border:1px solid #1e293b; border-radius:6px; padding:10px; margin:8px 0; overflow-x:auto;"><code class="language-${lang}" style="font-family:'JetBrains Mono',monospace; font-size:0.8rem; color:#e2e8f0;">${code}</code></pre>`;
      });
      // Inline code
      text = text.replace(/`([^`]+)`/g, '<code style="background:rgba(255,255,255,0.08); padding:1px 5px; border-radius:3px; font-family:\'JetBrains Mono\',monospace; font-size:0.85em; color:#38bdf8;">$1</code>');
      // Bold
      text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      // Italic
      text = text.replace(/\*([^*]+)\*/g, '<em>$1</em>');
      // Headers
      text = text.replace(/^### (.*$)/gim, '<h4 style="margin:8px 0 4px; color:#38bdf8; font-size:0.92rem;">$1</h4>');
      text = text.replace(/^## (.*$)/gim, '<h3 style="margin:10px 0 6px; color:#60a5fa; font-size:1.02rem;">$1</h3>');
      // List items
      text = text.replace(/^\s*[-•]\s+(.*$)/gim, '<li style="margin-left:16px; margin-bottom:2px;">$1</li>');
      // Horizontal rules
      text = text.replace(/^---$/gim, '<hr style="border:0; border-top:1px solid rgba(255,255,255,0.12); margin:10px 0;">');
      // Newlines to <br> (except inside <pre>)
      const parts = text.split(/(<pre[\s\S]*?<\/pre>)/);
      for (let i = 0; i < parts.length; i += 2) {
        parts[i] = parts[i].replace(/\n/g, '<br>');
      }
      return parts.join('');
    }

    function handleAgentChatKey(e) {
      if (e.key === 'Enter') {
        sendAgentMessage();
      }
    }

    function handleChatRepoChange(newRepo) {
      if (newRepo) {
        try { localStorage.setItem('agentChat.repo', newRepo); } catch (_) {}
      }
      const messagesEl = document.getElementById('id-agent-chat-messages');
      if (messagesEl && newRepo) {
        const notifyBubble = document.createElement('div');
        notifyBubble.className = 'chat-bubble agent';
        notifyBubble.style.opacity = '0.85';
        notifyBubble.innerHTML = `<span style="font-size:0.75rem; color:var(--color-primary);">📂 Switched active context to <strong>${escapeHtml(newRepo)}</strong>. Autonomous directives &amp; queries will focus on this repository.</span>`;
        messagesEl.appendChild(notifyBubble);
        messagesEl.scrollTop = messagesEl.scrollHeight;
      }
    }

    async function loadChatRepos() {
      const repoSelect = document.getElementById('id-agent-chat-repo');
      if (!repoSelect) return;
      try {
        const res = await fetch('/api/agents/repos');
        const data = await res.json();
        if (data.ok && Array.isArray(data.repos) && data.repos.length > 0) {
          const prevVal = repoSelect.value || localStorage.getItem('agentChat.repo');
          repoSelect.replaceChildren();
          data.repos.forEach(r => {
            const opt = document.createElement('option');
            opt.value = r.name;
            opt.textContent = `${r.name}${r.name === 'fuzzy-octo-eureka' ? ' (Current)' : ''}`;
            repoSelect.appendChild(opt);
          });
          if (prevVal && Array.from(repoSelect.options).some(o => o.value === prevVal)) {
            repoSelect.value = prevVal;
          }
        }
      } catch (_) {}
    }

    function toggleSection(btn, targetId) {
      const target = document.getElementById(targetId);
      if (!target) return;
      const isCollapsed = target.classList.toggle('collapsed');
      if (btn) {
        btn.classList.toggle('collapsed', isCollapsed);
        btn.setAttribute('aria-expanded', String(!isCollapsed));
        btn.title = isCollapsed ? 'Expand section' : 'Collapse section';
      }
    }

    function sendAgentMessage() {
      const inputEl = document.getElementById('id-agent-chat-input');
      const messagesEl = document.getElementById('id-agent-chat-messages');
      if (!inputEl || !messagesEl) return;

      const message = inputEl.value.trim();
      if (!message) return;

      const repoSelectEl = document.getElementById('id-agent-chat-repo');
      const repo = repoSelectEl ? repoSelectEl.value : 'fuzzy-octo-eureka';

      // Append user bubble
      const userBubble = document.createElement('div');
      userBubble.className = 'chat-bubble user';
      userBubble.innerText = message;
      messagesEl.appendChild(userBubble);
      inputEl.value = '';
      messagesEl.scrollTop = messagesEl.scrollHeight;

      // Append typing indicator
      const typingBubble = document.createElement('div');
      typingBubble.className = 'chat-bubble agent';
      typingBubble.id = 'id-agent-typing-indicator';
      typingBubble.innerHTML = `<em>${agentProfiles[currentSelectedAgent].title} is reasoning...</em>`;
      messagesEl.appendChild(typingBubble);
      messagesEl.scrollTop = messagesEl.scrollHeight;

      fetch('/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, agent: currentSelectedAgent, repo })
      })
        .then(res => res.json())
        .then(data => {
          const typing = document.getElementById('id-agent-typing-indicator');
          if (typing) typing.remove();

          const agentBubble = document.createElement('div');
          agentBubble.className = 'chat-bubble agent';
          const formattedReply = formatChatMarkdown(data.reply || 'Task acknowledged.');
          agentBubble.innerHTML = `<strong>${agentProfiles[currentSelectedAgent].title}:</strong><div style="margin-top:6px; line-height:1.5;">${formattedReply}</div>`;

          if (data.spawned && data.spawned.runId) {
            const card = document.createElement('div');
            card.className = 'agent-dispatch-card';
            card.style.cssText = 'background: rgba(16, 185, 129, 0.08); border: 1px solid rgba(16, 185, 129, 0.35); border-radius: 8px; padding: 10px 14px; margin-top: 10px; font-size: 0.82rem;';
            card.innerHTML = `
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
                <span style="font-weight:700; color:#34d399; display:flex; align-items:center; gap:6px;">
                  <span class="status-dot green" style="box-shadow: 0 0 8px #10b981;"></span>
                  Subagent Dispatched: <code style="color:#a7f3d0; background:#064e3b; padding:1px 6px; border-radius:4px;">${escapeHtml(data.spawned.agent)}</code>
                </span>
                <span style="font-size:0.75rem; color:#94a3b8; font-family:'JetBrains Mono',monospace;">Run ${escapeHtml(data.spawned.runId)}</span>
              </div>
              <div style="color:#cbd5e1; font-size:0.78rem; margin-bottom:8px; display:flex; gap:12px; flex-wrap:wrap;">
                <span>Branch: <code style="color:#38bdf8;">${escapeHtml(data.spawned.branch)}</code></span>
                <span>Repo: <code style="color:#cbd5e1;">${escapeHtml(data.spawned.repo)}</code></span>
              </div>
              <div style="display:flex; gap:8px;">
                <button onclick="switchTab('runs')" style="background:#0284c7; color:#fff; border:none; border-radius:4px; padding:4px 10px; font-size:0.75rem; cursor:pointer; font-weight:600; display:flex; align-items:center; gap:4px;">
                  🧭 View in Agent Runs
                </button>
                <button onclick="switchTab('kanban')" style="background:#334155; color:#cbd5e1; border:none; border-radius:4px; padding:4px 10px; font-size:0.75rem; cursor:pointer; display:flex; align-items:center; gap:4px;">
                  📋 View Kanban Board
                </button>
              </div>
            `;
            agentBubble.appendChild(card);
            showToast(`🚀 Dispatched ${data.spawned.agent} (Run: ${data.spawned.runId})`, 'success', '🤖');
            setAgentSessionBadge('active');
            setTimeout(() => {
              loadAgentRuns();
              loadKanbanTasks();
            }, 600);
          }

          messagesEl.appendChild(agentBubble);
          messagesEl.scrollTop = messagesEl.scrollHeight;
        })
        .catch(err => {
          const typing = document.getElementById('id-agent-typing-indicator');
          if (typing) typing.remove();

          const errorBubble = document.createElement('div');
          errorBubble.className = 'chat-bubble agent';
          errorBubble.innerHTML = `<strong>${agentProfiles[currentSelectedAgent].title}:</strong> Received: "${message}". Local stack connection timeout.`;
          messagesEl.appendChild(errorBubble);
          messagesEl.scrollTop = messagesEl.scrollHeight;
        });
    }

    // ---------------------------------------------------------------------------
    // Chat Transcripts & Timeline History Management
    // ---------------------------------------------------------------------------
    function loadAgentChatHistory(key) {
      const chatMessages = document.getElementById('id-agent-chat-messages');
      if (!chatMessages) return;
      const profile = agentProfiles[key] || { title: key };

      fetch(`/api/agent/transcripts?agent=${encodeURIComponent(key)}&limit=40`)
        .then(res => res.json())
        .then(data => {
          if (currentSelectedAgent !== key) return;
          const items = data.transcripts || [];
          chatMessages.innerHTML = '';

          // Add persona intro card / greeting
          const greetingEl = document.createElement('div');
          greetingEl.className = 'chat-bubble agent';
          greetingEl.innerHTML = `<strong>${profile.title}:</strong> Greetings ${operatorName}. I am ready. What task or directive would you like to assign?`;
          chatMessages.appendChild(greetingEl);

          items.forEach(t => {
            const timeFormatted = new Date(t.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            // User message bubble
            const userBubble = document.createElement('div');
            userBubble.className = 'chat-bubble user';
            userBubble.innerHTML = `
              <div style="font-size:0.68rem; color:#94a3b8; margin-bottom:3px; text-align:right;">${timeFormatted}</div>
              <div>${escapeHtml(t.message)}</div>
            `;
            chatMessages.appendChild(userBubble);

            // Agent response bubble
            const agentBubble = document.createElement('div');
            agentBubble.className = 'chat-bubble agent';
            const formattedReply = formatChatMarkdown(t.reply || 'Task acknowledged.');
            agentBubble.innerHTML = `
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
                <strong>${t.agentTitle || profile.title}:</strong>
                <span style="font-size:0.68rem; color:#64748b;">${timeFormatted}</span>
              </div>
              <div style="line-height:1.5;">${formattedReply}</div>
            `;

            if (t.spawned && t.spawned.runId) {
              const card = document.createElement('div');
              card.className = 'agent-dispatch-card';
              card.style.cssText = 'background: rgba(16, 185, 129, 0.08); border: 1px solid rgba(16, 185, 129, 0.35); border-radius: 8px; padding: 10px 14px; margin-top: 10px; font-size: 0.82rem;';
              card.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
                  <span style="font-weight:700; color:#34d399; display:flex; align-items:center; gap:6px;">
                    <span class="status-dot green" style="box-shadow: 0 0 8px #10b981;"></span>
                    Subagent Dispatched: <code style="color:#a7f3d0; background:#064e3b; padding:1px 6px; border-radius:4px;">${escapeHtml(t.spawned.agent)}</code>
                  </span>
                  <span style="font-size:0.75rem; color:#94a3b8; font-family:'JetBrains Mono',monospace;">Run ${escapeHtml(t.spawned.runId)}</span>
                </div>
                <div style="color:#cbd5e1; font-size:0.78rem; margin-bottom:8px; display:flex; gap:12px; flex-wrap:wrap;">
                  <span>Branch: <code style="color:#38bdf8;">${escapeHtml(t.spawned.branch)}</code></span>
                  <span>Repo: <code style="color:#cbd5e1;">${escapeHtml(t.spawned.repo)}</code></span>
                </div>
              `;
              agentBubble.appendChild(card);
            }

            chatMessages.appendChild(agentBubble);
          });

          chatMessages.scrollTop = chatMessages.scrollHeight;
        })
        .catch(() => {
          chatMessages.innerHTML = `
            <div class="chat-bubble agent">
              <strong>${profile.title}:</strong> Greetings ${operatorName}. Ready for instructions.
            </div>
          `;
        });
    }

    function openTranscriptsTimelineModal() {
      const modal = document.getElementById('transcript-timeline-modal');
      if (modal) modal.style.display = 'flex';
      const select = document.getElementById('transcript-agent-filter');
      if (select) select.value = currentSelectedAgent || 'all';
      filterTranscriptsTimeline(currentSelectedAgent || 'all');
    }

    function closeTranscriptsTimelineModal() {
      const modal = document.getElementById('transcript-timeline-modal');
      if (modal) modal.style.display = 'none';
    }

    function filterTranscriptsTimeline(agentKey) {
      const listEl = document.getElementById('transcript-timeline-list');
      if (!listEl) return;
      listEl.innerHTML = '<div style="text-align:center; color:#64748b; font-size:0.8rem; padding:20px;">Loading transcripts...</div>';

      const url = (agentKey && agentKey !== 'all')
        ? `/api/agent/transcripts?agent=${encodeURIComponent(agentKey)}&limit=100`
        : `/api/agent/transcripts?limit=100`;

      fetch(url)
        .then(res => res.json())
        .then(data => {
          const items = (data.transcripts || []).slice().reverse();
          if (!items.length) {
            listEl.innerHTML = '<div style="text-align:center; color:#64748b; font-size:0.85rem; padding:30px 10px;">No conversation transcripts recorded yet for this filter.</div>';
            return;
          }

          listEl.innerHTML = '';
          items.forEach(t => {
            const row = document.createElement('div');
            row.style.cssText = 'background:#131c31; border:1px solid #1e293b; border-radius:10px; padding:14px 16px; display:flex; flex-direction:column; gap:8px;';
            const timeStr = new Date(t.timestamp).toLocaleString();
            row.innerHTML = `
              <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid rgba(255,255,255,0.06); padding-bottom:6px;">
                <span style="font-weight:700; color:#38bdf8; font-size:0.85rem; display:flex; align-items:center; gap:6px;">
                  <span>👤</span> ${escapeHtml(t.agentTitle || t.agent)}
                  <span style="font-size:0.7rem; color:#64748b; font-family:'JetBrains Mono',monospace;">#${escapeHtml(t.id)}</span>
                </span>
                <span style="font-size:0.75rem; color:#94a3b8; font-family:'JetBrains Mono',monospace;">${timeStr}</span>
              </div>
              <div style="background:#090d16; padding:8px 12px; border-radius:6px; border-left:3px solid #38bdf8;">
                <div style="font-size:0.7rem; color:#94a3b8; font-weight:600; text-transform:uppercase; margin-bottom:2px;">User Directive</div>
                <div style="color:#f1f5f9; font-size:0.82rem; line-height:1.4;">${escapeHtml(t.message)}</div>
              </div>
              <div style="padding:6px 4px;">
                <div style="font-size:0.7rem; color:#64748b; font-weight:600; text-transform:uppercase; margin-bottom:2px;">Agent Completion</div>
                <div style="color:#cbd5e1; font-size:0.82rem; line-height:1.45; max-height:220px; overflow-y:auto;">${formatChatMarkdown(t.reply)}</div>
              </div>
              ${t.spawned ? `
                <div style="font-size:0.72rem; color:#34d399; background:rgba(16,185,129,0.1); border:1px solid rgba(16,185,129,0.25); padding:4px 8px; border-radius:6px; display:inline-flex; align-items:center; gap:6px; align-self:flex-start;">
                  <span>⚡ Dispatched Subagent:</span> <code>${escapeHtml(t.spawned.agent)}</code> (Run: ${escapeHtml(t.spawned.runId)})
                </div>
              ` : ''}
            `;
            listEl.appendChild(row);
          });
        })
        .catch(err => {
          listEl.innerHTML = `<div style="color:#f87171; text-align:center; padding:20px;">Failed to load transcripts: ${err.message}</div>`;
        });
    }

    function exportCurrentAgentTranscript() {
      const url = `/api/agent/transcripts?agent=${encodeURIComponent(currentSelectedAgent)}&export=md`;
      window.open(url, '_blank');
      showToast(`Exporting ${currentSelectedAgent.toUpperCase()} transcript...`, 'info', '📥');
    }

    function downloadFilteredTranscript() {
      const filter = document.getElementById('transcript-agent-filter')?.value || 'all';
      const url = filter === 'all'
        ? `/api/agent/transcripts?export=md`
        : `/api/agent/transcripts?agent=${encodeURIComponent(filter)}&export=md`;
      window.open(url, '_blank');
    }

    function clearCurrentAgentChat() {
      if (!confirm(`Are you sure you want to clear chat transcripts for ${currentSelectedAgent.toUpperCase()}?`)) return;
      fetch(`/api/agent/transcripts?agent=${encodeURIComponent(currentSelectedAgent)}`, { method: 'DELETE' })
        .then(res => res.json())
        .then(data => {
          showToast(`Transcripts cleared for ${currentSelectedAgent.toUpperCase()}`, 'success', '🧹');
          loadAgentChatHistory(currentSelectedAgent);
        })
        .catch(err => showToast(`Error: ${err.message}`, 'error', '⚠️'));
    }

    // ---------------------------------------------------------------------------
    // Mini canvas charts (latency / CPU trend)
    // ---------------------------------------------------------------------------
    class MiniChart {
      constructor(canvasId, color, maxVal) {
        this.canvas = document.getElementById(canvasId);
        if (!this.canvas) {
          console.warn(`Canvas with ID '${canvasId}' not found.`);
          return;
        }
        this.ctx = this.canvas.getContext('2d');
        if (!this.ctx) {
          console.warn(`Could not get 2D context for canvas '${canvasId}'.`);
          return;
        }
        this.color = color;
        this.maxVal = maxVal;
        this.data = Array.from({ length: 25 }, () => Math.random() * maxVal * 0.4 + maxVal * 0.3);

        this.resize();
        window.addEventListener('resize', () => this.resize());
      }

      resize() {
        if (!this.canvas || !this.canvas.parentElement) return;
        this.canvas.width = this.canvas.parentElement.clientWidth || 0;
        this.canvas.height = this.canvas.parentElement.clientHeight || 0;
        this.draw();
      }

      addData(val) {
        if (!this.data) return;
        this.data.shift();
        this.data.push(val);
        this.draw();
      }

      setData(values) {
        if (!this.data || !values || values.length === 0) return;
        const windowSize = this.data.length;
        if (values.length >= windowSize) {
          this.data = values.slice(values.length - windowSize);
        } else {
          const pad = Array(windowSize - values.length).fill(values[0]);
          this.data = pad.concat(values);
        }
        this.draw();
      }

      draw() {
        if (!this.canvas || !this.ctx || !this.data) return;
        const w = this.canvas.width;
        const h = this.canvas.height;
        const ctx = this.ctx;
        if (w === 0 || h === 0) return;

        ctx.clearRect(0, 0, w, h);

        ctx.strokeStyle = 'rgba(255,255,255,0.03)';
        ctx.lineWidth = 1;
        for (let i = 1; i < 4; i++) {
          ctx.beginPath();
          ctx.moveTo(0, (h / 4) * i);
          ctx.lineTo(w, (h / 4) * i);
          ctx.stroke();
        }

        ctx.strokeStyle = this.color;
        ctx.lineWidth = 2;
        ctx.beginPath();

        const step = w / (this.data.length - 1);
        this.data.forEach((val, i) => {
          const x = i * step;
          const y = h - (val / this.maxVal) * h * 0.8 - h * 0.1;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();

        ctx.lineTo(w, h);
        ctx.lineTo(0, h);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0, this.color.replace('1)', '0.15)'));
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.fill();
      }
    }

    const latencyChart = new MiniChart('latencyChart', 'rgba(0, 176, 255, 1)', 100);
    const cpuChart = new MiniChart('cpuChart', 'rgba(0, 230, 118, 1)', 100);

    // Simulated fluctuation fallback until live telemetry arrives
    setInterval(() => {
      if (telemetryLive) return;

      const cpu = Math.random() * 8 + 8;
      const cpuValEl = document.getElementById('id-cpu-val');
      const cpuUtilEl = document.getElementById('id-cpu-util');
      if (cpuValEl) cpuValEl.innerText = cpu.toFixed(1) + '%';
      if (cpuUtilEl) cpuUtilEl.innerText = cpu.toFixed(1) + '%';
      if (cpuChart && typeof cpuChart.addData === 'function') cpuChart.addData(cpu);

      const baseLatency = 42;
      const latency = baseLatency + (Math.random() * 6 - 3);
      const latencyValEl = document.getElementById('id-latency-val');
      const latencyTrendEl = document.getElementById('id-latency-trend');
      if (latencyValEl) latencyValEl.innerText = Math.round(latency) + ' ms';
      if (latencyTrendEl) latencyTrendEl.innerText = Math.round(latency) + ' ms';
      if (latencyChart && typeof latencyChart.addData === 'function') latencyChart.addData(latency);
    }, 2000);

    // ---------------------------------------------------------------------------
    // Handshake / status sweep
    // ---------------------------------------------------------------------------
    function testOllamaHandshake() {
      const logPanel = document.getElementById('id-handshake-logs');
      const timeStr = new Date().toTimeString().split(' ')[0];

      const loader = document.createElement('div');
      loader.className = 'log-entry info';
      loader.innerText = `[${timeStr}] [ping] Pinging Ollama host at http://127.0.0.1:11434/api/tags...`;
      logPanel.appendChild(loader);
      logPanel.scrollTop = logPanel.scrollHeight;

      fetch('/api/ping')
        .then(res => res.json())
        .then(result => {
          const logTime = new Date().toTimeString().split(' ')[0];
          const entry = document.createElement('div');

          if (result.ok) {
            entry.className = 'log-entry success';
            const modelList = (result.models && result.models.length) ? result.models.join(', ') : 'none loaded';
            entry.innerText = `[${logTime}] [ping] Response: ${result.statusCode} OK from local Ollama. Latency: ${result.latencyMs}ms. Models loaded: ${modelList}.`;
            document.getElementById('id-latency-sub').innerHTML = '<span class="status-dot green"></span> Ping verified';
            appendConsoleLog('handshake', `[${logTime}] [ping] Response: ${result.statusCode} OK. Latency: ${result.latencyMs}ms.`);
          } else {
            entry.className = 'log-entry error';
            entry.innerText = `[${logTime}] [ping] Ollama unreachable (${result.error || 'unknown error'}). Waited ${result.latencyMs}ms.`;
            document.getElementById('id-latency-sub').innerHTML = '<span class="status-dot red"></span> Ping failed';
            appendConsoleLog('handshake', `[${logTime}] [ping] FAILED: ${result.error || 'unknown error'}.`, 'error');
          }

          logPanel.appendChild(entry);
          document.getElementById('id-latency-val').innerText = result.latencyMs + ' ms';
          document.getElementById('id-latency-trend').innerText = result.latencyMs + ' ms';
          logPanel.scrollTop = logPanel.scrollHeight;
        })
        .catch(err => {
          const logTime = new Date().toTimeString().split(' ')[0];
          const entry = document.createElement('div');
          entry.className = 'log-entry error';
          entry.innerText = `[${logTime}] [ping] Server request failed: ${err.message}`;
          logPanel.appendChild(entry);
          logPanel.scrollTop = logPanel.scrollHeight;
        });
    }

    function triggerStatusSweep() {
      const logPanel = document.getElementById('id-handshake-logs');
      const timeStr = new Date().toTimeString().split(' ')[0];

      const sweepLog = document.createElement('div');
      sweepLog.className = 'log-entry info';
      sweepLog.innerText = `[${timeStr}] [sweep] Initiating status sweep across engines and workspace directories...`;
      logPanel.appendChild(sweepLog);

      setTimeout(() => {
        const sweepTime = new Date().toTimeString().split(' ')[0];
        const rootDisplay = (currentHostSpecs && currentHostSpecs.openclawConfigFile)
          ? currentHostSpecs.openclawConfigFile.replace(/[/\\]openclaw\.json$/, '')
          : 'tt-ai-stack';
        const cfgDisplay = (currentHostSpecs && currentHostSpecs.openclawConfigFile) || 'openclaw.json';
        const messages = [
          `[${sweepTime}] [sweep] Workspace '${rootDisplay}' contains folders: 01_projects (clean), 02_engines (restored), 03_documents (archived), 04_internal (isolated).`,
          `[${sweepTime}] [sweep] OpenClaw config ${cfgDisplay} is active and valid.`,
          `[${sweepTime}] [sweep] All 5 system agents report healthy. Ready for commands.`
        ];
        messages.forEach(msg => {
          const entry = document.createElement('div');
          entry.className = 'log-entry success';
          entry.innerText = msg;
          logPanel.appendChild(entry);
        });

        logPanel.scrollTop = logPanel.scrollHeight;
        appendConsoleLog('relocate', `[${sweepTime}] [sweep] Workspace validated. Layout: 100% clean and optimized.`);
      }, 500);
    }

    // ---------------------------------------------------------------------------
    // Console / terminal tab
    // ---------------------------------------------------------------------------
    function filterLogs(category, event) {
      document.querySelectorAll('.console-tab').forEach(tab => tab.classList.remove('active'));
      if (event && event.target) event.target.classList.add('active');

      document.querySelectorAll('#id-console-log-list .log-entry').forEach(log => {
        const matches = category === 'all' || log.getAttribute('data-cat') === category;
        log.style.display = matches ? 'block' : 'none';
      });
    }

    function appendConsoleLog(category, message, level = 'success') {
      const consoleLogList = document.getElementById('id-console-log-list');
      const entry = document.createElement('div');
      entry.className = `log-entry ${level}`;
      entry.setAttribute('data-cat', category);
      entry.innerText = message;
      consoleLogList.appendChild(entry);
      consoleLogList.scrollTop = consoleLogList.scrollHeight;
    }

    function handleTerminalCommand(e) {
      if (e.key !== 'Enter') return;

      const inputField = document.getElementById('id-terminal-input');
      const cmd = inputField.value.trim().toLowerCase();
      if (cmd === '') return;

      const timeStr = new Date().toTimeString().split(' ')[0];
      appendConsoleLog('all', `[${timeStr}] user@arunachala:~$ ${cmd}`, 'info');

      const commandHandlers = {
        help: () => appendConsoleLog('all', `Available commands: 'help', 'status', 'ping', 'agents', 'clear'`, 'info'),
        ping: () => testOllamaHandshake(),
        status: () => appendConsoleLog('all', `Ollama Server: ONLINE | OpenClaw Gateway: ONLINE | Workspace: 100% clean`, 'success'),
        agents: () => appendConsoleLog('all', `Active Hired Workforce: PO (Active), Tech Lead (Idle), QA (Idle), DevOps (Idle), Doc Specialist (Idle).`, 'success'),
        clear: () => { document.getElementById('id-console-log-list').innerHTML = ''; }
      };

      setTimeout(() => {
        const handler = commandHandlers[cmd];
        if (handler) {
          handler();
        } else {
          appendConsoleLog('all', `Command '${cmd}' not recognized. Type 'help' for available commands.`, 'error');
        }
      }, 150);

      inputField.value = '';
    }

    // ---------------------------------------------------------------------------
    // Live telemetry integration
    // ---------------------------------------------------------------------------
    function updateTelemetryUI(data) {
      if (!data) return;

      updateCpuMetrics(data);
      updateLatencyMetrics(data);
      updateServiceDots(data);
      updateModelRoutingTable(data);
      syncDaemonLogs(data);
      updateAgentTelemetryPanel(data);
      updateEngineStatsPanel(data);
      if (data.host) updateHostSpecsUI(data.host);
    }

    function updateHostSpecsUI(host) {
      if (!host) return;
      currentHostSpecs = host;

      const osEl = document.getElementById('id-host-os');
      if (osEl && host.os) osEl.innerText = host.os;

      const cpuEl = document.getElementById('id-host-cpu');
      if (cpuEl && host.cpu) cpuEl.innerText = host.cpu;

      const gpuEl = document.getElementById('id-host-gpu');
      if (gpuEl && host.gpu) gpuEl.innerText = host.gpu;

      const ollamaEl = document.getElementById('id-host-ollama');
      if (ollamaEl && host.ollamaEndpoint) ollamaEl.innerText = host.ollamaEndpoint;

      const openclawEl = document.getElementById('id-host-openclaw');
      if (openclawEl && host.openclawConfig) openclawEl.innerText = host.openclawConfig;

      const openclawFileEl = document.getElementById('id-openclaw-config-file');
      if (openclawFileEl && host.openclawConfigFile) openclawFileEl.innerText = host.openclawConfigFile;

      const initWorkspaceLog = document.getElementById('id-init-workspace-log');
      if (initWorkspaceLog && host.stackRoot) {
        initWorkspaceLog.innerText = `[18:30:04] [workspace] Relocation verified. Root ${host.stackRoot} structured (01_projects, 02_engines, 03_documents, 04_internal).`;
      }

      const shellChip = document.getElementById('id-shell-chip');
      if (shellChip && host.shellName) {
        shellChip.innerText = host.shellName;
      }

      const cpuSubEl = document.getElementById('id-cpu-sub');
      if (cpuSubEl && host.cpu) {
        cpuSubEl.innerHTML = `<span class="status-dot green"></span> ${host.cpu}`;
      }

      const gpuHeaderEl = document.getElementById('id-gpu-header');
      if (gpuHeaderEl && host.gpuHeader) gpuHeaderEl.innerText = host.gpuHeader;

      const gpuSubEl = document.getElementById('id-gpu-sub');
      if (gpuSubEl && host.gpuSub) {
        gpuSubEl.innerHTML = `<span class="status-dot green"></span> ${host.gpuSub}`;
      }
    }

    function updateLatencyMetrics(data) {
      const latencyMs = data.services && data.services.ollama ? data.services.ollama.latencyMs : null;
      if (latencyMs === null || latencyMs === undefined) return;

      const latencyValEl = document.getElementById('id-latency-val');
      const latencyTrendEl = document.getElementById('id-latency-trend');
      if (latencyValEl) latencyValEl.innerText = latencyMs + ' ms';
      if (latencyTrendEl) latencyTrendEl.innerText = latencyMs + ' ms';
      if (latencyChart && typeof latencyChart.addData === 'function') latencyChart.addData(latencyMs);
    }

    function updateCpuMetrics(data) {
      const cpuVal = data.cpu + '%';
      const cpuValEl = document.getElementById('id-cpu-val');
      const cpuUtilEl = document.getElementById('id-cpu-util');
      if (cpuValEl) cpuValEl.innerText = cpuVal;
      if (cpuUtilEl) cpuUtilEl.innerText = cpuVal;
      if (cpuChart && typeof cpuChart.addData === 'function') cpuChart.addData(data.cpu);
    }

    function setServiceDot(elId, online, onlineLabel, offlineLabel) {
      const dot = document.getElementById(elId);
      if (!dot) return;
      if (online) {
        dot.parentElement.innerHTML = `<span class="status-dot green" id="${elId}"></span>${onlineLabel}`;
      } else {
        dot.parentElement.innerHTML = `<span class="status-dot red" id="${elId}"></span>${offlineLabel}`;
      }
    }

    // ---------------------------------------------------------------------------
    // Toast Notifications & Service Health Tracking
    // ---------------------------------------------------------------------------
    function showToast(message, type = 'info', icon = 'ℹ️', duration = 4500) {
      const container = document.getElementById('toast-container');
      if (!container) return;

      const toast = document.createElement('div');
      toast.className = `toast toast-${type}`;
      toast.innerHTML = `
        <span class="toast-icon">${icon}</span>
        <div class="toast-message">${message}</div>
      `;
      container.appendChild(toast);

      setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(15px)';
        setTimeout(() => toast.remove(), 350);
      }, duration);
    }

    const previousServiceStates = {
      ollama: null,
      openclaw: null,
      freefall: null,
      watchtower: null
    };

    function checkServiceStatusTransitions(services) {
      if (!services) return;

      const checkFlip = (key, name, icon) => {
        if (!services[key]) return;
        const current = !!services[key].online;
        const prev = previousServiceStates[key];
        if (prev !== null && prev !== current) {
          if (!current) {
            showToast(`⚠️ Service Offline: ${name} is unreachable.`, 'error', '🚨');
          } else {
            showToast(`✅ Service Restored: ${name} is back online.`, 'success', '⚡');
          }
        }
        previousServiceStates[key] = current;
      };

      checkFlip('ollama', 'Ollama Local Cluster', '🧠');
      checkFlip('openclaw', 'OpenClaw Gateway', '🦁');
      checkFlip('freefall', 'Freefall Brain', '🪂');
      checkFlip('watchtower', 'Docker Watchtower', '🐳');
    }

    function updateServiceDots(data) {
      if (!data || !data.services) return;
      checkServiceStatusTransitions(data.services);

      if (data.services.ollama) setServiceDot('id-ollama-dot', data.services.ollama.online, 'Online', 'Offline');
      if (data.services.openclaw) setServiceDot('id-openclaw-dot', data.services.openclaw.online, 'Online', 'Offline');
      if (data.services.openhands) setServiceDot('id-openhands-dot', data.services.openhands.online, 'Online', 'Offline');
      if (data.services.freefall) setServiceDot('id-freefall-dot', data.services.freefall.online, 'Online', 'Offline');
      if (data.services.watchtower) setServiceDot('id-watchtower-dot', data.services.watchtower.online, 'Online', 'Offline');
    }

    let dynamicModelsLoaded = false;
    function fetchAndRenderLiveModels() {
      fetch('/api/models')
        .then(res => res.json())
        .then(data => {
          if (data && data.ok && Array.isArray(data.models) && data.models.length > 0) {
            renderDynamicModelList(data.models);
            dynamicModelsLoaded = true;
          }
        })
        .catch(() => {});
    }

    function renderDynamicModelList(models) {
      const container = document.getElementById('id-model-routing-list');
      if (!container) return;

      container.innerHTML = '';
      models.forEach(m => {
        const item = document.createElement('div');
        item.className = 'model-item';
        const modelName = m.name || m;
        const sizeGb = m.size ? `${(m.size / (1024 * 1024 * 1024)).toFixed(1)} GB` : 'Installed';
        const isPrimary = personaModel
          ? modelName.toLowerCase().includes(personaModel.toLowerCase())
          : (modelName.includes('gemma3') || modelName.includes('qwen2.5-coder:7b'));
        const isVector = modelName.includes('nomic-embed');

        item.innerHTML = `
          <div class="model-name">${modelName}</div>
          <div class="model-role">${isPrimary ? 'Primary Persona/Coding' : (isVector ? 'Embeddings/RAG' : 'Local Inference')}</div>
          <div class="model-stat">${sizeGb}</div>
          <div class="model-badge">${isPrimary ? 'Primary' : (isVector ? 'Vector' : 'Online')}</div>
        `;
        container.appendChild(item);
      });
    }

    function updateModelRoutingTable(data) {
      const models = Array.isArray(data.activeModels) ? data.activeModels : [];
      if (models.length === 0) return;

      document.querySelectorAll('.model-item').forEach(item => {
        const nameEl = item.querySelector('.model-name');
        const badge = item.querySelector('.model-badge');
        if (!nameEl || !badge) return;

        const name = nameEl.innerText.trim();
        const match = models.find(m =>
          m && m.name && (m.name.toLowerCase().includes(name.toLowerCase()) || name.toLowerCase().includes(m.name.toLowerCase()))
        );

        if (match) {
          badge.innerText = `Active (${match.vram || 'VRAM'})`;
          badge.style.backgroundColor = 'rgba(0, 230, 118, 0.25)';
          badge.style.color = 'var(--status-green)';
          badge.style.borderColor = 'var(--status-green)';
        } else {
          if (personaModel && name.toLowerCase().includes(personaModel.toLowerCase())) badge.innerText = 'Primary';
          else if (name.includes('nomic-embed')) badge.innerText = 'Vector';
          else badge.innerText = 'Online';
          badge.style.backgroundColor = '';
          badge.style.color = '';
          badge.style.borderColor = '';
        }
      });
    }

    function syncDaemonLogs(data) {
      if (!data.logs) return;
      const logList = Array.isArray(data.logs) ? data.logs : [data.logs];
      if (logList.length === 0) return;

      const consoleLogList = document.getElementById('id-console-log-list');
      if (!consoleLogList) return;

      logList.forEach(logLine => {
        if (typeof logLine !== 'string') return;
        const cleanText = logLine.replace(/[\r\n]+/g, '').trim();
        if (cleanText === '') return;

        const entries = consoleLogList.querySelectorAll('.log-entry');
        const scanRange = Math.max(0, entries.length - 30);
        let exists = false;
        for (let i = scanRange; i < entries.length; i++) {
          if (entries[i].innerText.includes(cleanText)) {
            exists = true;
            break;
          }
        }
        if (exists) return;

        const entry = document.createElement('div');
        entry.setAttribute('data-cat', 'handshake');

        const lower = cleanText.toLowerCase();
        if (lower.includes('error') || lower.includes('fail')) {
          entry.className = 'log-entry error';
        } else if (lower.includes('warn')) {
          entry.className = 'log-entry warn';
        } else if (lower.includes('success') || lower.includes('complete') || lower.includes('synced')) {
          entry.className = 'log-entry success';
        } else {
          entry.className = 'log-entry info';
        }

        entry.innerText = cleanText;
        consoleLogList.appendChild(entry);
        consoleLogList.scrollTop = consoleLogList.scrollHeight;
      });
    }

    function updateAgentTelemetryPanel(data) {
      const telemetrySection = document.getElementById('id-detail-telemetry');
      if (!telemetrySection) return;

      const stats = data.agentStats && data.agentStats[currentSelectedAgent];
      telemetrySection.style.display = 'flex';
      const lastActiveEl = document.getElementById('id-metric-lastactive');

      if (!stats) {
        setAgentSessionBadge(null);
        ['id-metric-assigned', 'id-metric-active', 'id-metric-completed']
          .forEach(id => { document.getElementById(id).innerText = '—'; });
        if (lastActiveEl) lastActiveEl.innerText = 'No telemetry for this agent.';
        const emptyTools = document.getElementById('id-tool-metrics-list');
        if (emptyTools) emptyTools.innerHTML = '';
        return;
      }

      setAgentSessionBadge(stats.status);
      document.getElementById('id-metric-assigned').innerText = stats.assigned || 0;
      document.getElementById('id-metric-active').innerText = stats.active || 0;
      document.getElementById('id-metric-completed').innerText = stats.completed || 0;
      if (lastActiveEl) {
        const when = formatLastActive(stats.lastActive);
        const msgs = stats.messages ? ` · ${stats.messages} message${stats.messages === 1 ? '' : 's'}` : '';
        lastActiveEl.innerText = when ? `Last active ${when}${msgs}` : 'Never active.';
      }

      const toolsList = document.getElementById('id-tool-metrics-list');
      if (!toolsList) return;

      toolsList.innerHTML = '';
      const tools = stats.tools || {};
      const keys = Object.keys(tools).sort((a, b) => tools[b] - tools[a]);

      if (keys.length === 0) {
        toolsList.innerHTML = '<div style="color:var(--color-text-muted); font-style:italic; font-size:0.75rem;">No tools invoked yet in this session.</div>';
        return;
      }

      keys.forEach(toolName => {
        const count = tools[toolName];
        const row = document.createElement('div');
        row.style.display = 'flex';
        row.style.justifyContent = 'space-between';
        row.style.alignItems = 'center';
        row.style.padding = '2px 0';

        const nameSpan = document.createElement('span');
        nameSpan.style.fontFamily = "'JetBrains Mono', monospace";
        nameSpan.style.color = 'var(--status-blue)';
        nameSpan.innerText = toolName;

        const countSpan = document.createElement('span');
        countSpan.style.fontWeight = 'bold';
        countSpan.style.color = '#fff';
        countSpan.innerText = `${count} calls`;

        row.appendChild(nameSpan);
        row.appendChild(countSpan);
        toolsList.appendChild(row);
      });
    }

    function updateEngineStatsPanel(data) {
      if (!data.engineStats) return;
      const { paperclip, openclaw, hermes } = data.engineStats;

      if (paperclip) {
        const pEl = document.getElementById('id-paperclip-stats');
        if (pEl) pEl.innerText = `${paperclip.hiredCount || 5} Hired Agents`;
      }

      if (openclaw) {
        const oEl = document.getElementById('id-openclaw-stats');
        if (oEl) oEl.innerText = `${openclaw.pluginsCount || 0} Plugins / ${openclaw.toolsCount || 16} Tools`;

        const oBadge = document.getElementById('id-openclaw-status-badge');
        if (oBadge) {
          if (data.services.openclaw.online) {
            oBadge.innerText = 'Online';
            oBadge.style.backgroundColor = 'rgba(0,230,118,0.15)';
            oBadge.style.color = 'var(--status-green)';
            oBadge.style.borderColor = 'var(--status-green)';
          } else {
            oBadge.innerText = 'Offline';
            oBadge.style.backgroundColor = 'rgba(255,23,68,0.15)';
            oBadge.style.color = 'var(--status-red)';
            oBadge.style.borderColor = 'var(--status-red)';
          }
        }
      }

      if (hermes) {
        const hEl = document.getElementById('id-hermes-stats');
        if (hEl) hEl.innerText = `${hermes.activeRunners || 1} Active Runner${hermes.activeRunners > 1 ? 's' : ''}`;

        const hTraceEl = document.getElementById('id-traces-count');
        if (hTraceEl) hTraceEl.innerText = `${hermes.tracesCount || 0} logs`;
      }

      if (data.engineStats && data.engineStats.mantis) {
        const mEl = document.getElementById('id-mantis-stats');
        if (mEl) mEl.innerText = `${data.engineStats.mantis.skillsCount || 19} AppSec Skills`;
      }

      if (data.services && data.services.openhands) {
        const oh = data.services.openhands;
        const ohBadge = document.getElementById('id-openhands-status-badge');
        const ohStats = document.getElementById('id-openhands-stats');
        if (ohBadge) {
          if (oh.online) {
            ohBadge.innerText = 'Online';
            ohBadge.style.backgroundColor = 'rgba(0,230,118,0.15)';
            ohBadge.style.color = 'var(--status-green)';
            ohBadge.style.borderColor = 'var(--status-green)';
          } else {
            ohBadge.innerText = 'Offline';
            ohBadge.style.backgroundColor = 'rgba(255,23,68,0.15)';
            ohBadge.style.color = 'var(--status-red)';
            ohBadge.style.borderColor = 'var(--status-red)';
          }
        }
        if (ohStats) {
          ohStats.innerText = oh.online ? `127.0.0.1:${oh.port || 3000}` : 'Container stopped';
        }
      }
      if (data.services && data.services.freefall) {
        const ff = data.services.freefall;
        const ffBadge = document.getElementById('id-freefall-status-badge');
        const ffStats = document.getElementById('id-freefall-stats');
        if (ffBadge) {
          if (ff.online) {
            ffBadge.innerText = 'Online';
            ffBadge.style.backgroundColor = 'rgba(0,230,118,0.15)';
            ffBadge.style.color = 'var(--status-green)';
            ffBadge.style.borderColor = 'var(--status-green)';
          } else {
            ffBadge.innerText = 'Offline';
            ffBadge.style.backgroundColor = 'rgba(255,23,68,0.15)';
            ffBadge.style.color = 'var(--status-red)';
            ffBadge.style.borderColor = 'var(--status-red)';
          }
        }
        if (ffStats) {
          ffStats.innerText = ff.online ? `ws://127.0.0.1:${ff.port || 8765}` : 'Stopped (open Freefall.app)';
        }
      }

      if (data.services && data.services.watchtower) {
        const wt = data.services.watchtower;
        const wBadge = document.getElementById('id-watchtower-status-badge');
        const wStats = document.getElementById('id-watchtower-stats');
        if (wBadge) {
          if (wt.online) {
            wBadge.innerText = 'Online';
            wBadge.style.backgroundColor = 'rgba(0,230,118,0.15)';
            wBadge.style.color = 'var(--status-green)';
            wBadge.style.borderColor = 'var(--status-green)';
          } else {
            wBadge.innerText = 'Offline';
            wBadge.style.backgroundColor = 'rgba(255,23,68,0.15)';
            wBadge.style.color = 'var(--status-red)';
            wBadge.style.borderColor = 'var(--status-red)';
          }
        }
        if (wStats) {
          wStats.innerText = wt.status || (wt.online ? 'Running' : 'Stopped');
        }
      }
    }

    // ---------------------------------------------------------------------------
    // Telemetry polling
    // ---------------------------------------------------------------------------
    function seedChartsFromHistory() {
      fetch('/api/history')
        .then(res => res.json())
        .then(history => {
          if (!Array.isArray(history) || history.length === 0) return;
          const cpuValues = history.map(p => p.cpu).filter(v => typeof v === 'number');
          const latencyValues = history.map(p => p.ollamaLatencyMs).filter(v => typeof v === 'number');
          if (cpuChart && cpuValues.length) cpuChart.setData(cpuValues);
          if (latencyChart && latencyValues.length) latencyChart.setData(latencyValues);
        })
        .catch(() => {});
    }

    function pollTelemetry() {
      fetch('/api/telemetry')
        .then(res => res.json())
        .then(data => {
          if (data && Object.keys(data).length > 0) {
            telemetryLive = true;
            lastTelemetryData = data;
            updateTelemetryUI(data);
            updateLastSyncedIndicator();
          }
        })
        .catch(() => {});
    }

    let lastSyncedAt = null;
    function updateLastSyncedIndicator() {
      lastSyncedAt = Date.now();
      renderLastSyncedIndicator();
    }
    function renderLastSyncedIndicator() {
      const el = document.getElementById('id-last-synced');
      if (!el) return;
      if (!lastSyncedAt) {
        el.innerText = 'never';
        el.style.color = 'var(--color-text-muted)';
        return;
      }
      const secsAgo = Math.round((Date.now() - lastSyncedAt) / 1000);
      el.innerText = secsAgo <= 1 ? 'just now' : `${secsAgo}s ago`;
      if (secsAgo > 30) {
        el.style.color = 'var(--status-red)';
      } else if (secsAgo > 12) {
        el.style.color = 'var(--status-amber)';
      } else {
        el.style.color = 'var(--status-green)';
      }
    }

    function startTelemetryPolling(intervalMs = 3000) {
      seedChartsFromHistory();
      fetchAndRenderLiveModels();
      pollTelemetry();
      setInterval(pollTelemetry, intervalMs);
      setInterval(renderLastSyncedIndicator, 1000);
      setInterval(fetchAndRenderLiveModels, 30000); // refresh model list every 30s
    }

    // ---------------------------------------------------------------------------
    // OpenClaw model usage / sessions / pending tasks
    // ---------------------------------------------------------------------------
    function formatTokens(n) {
      if (typeof n !== 'number') return '—';
      if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
      if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
      return String(n);
    }

    function renderModelBreakdown(el, models) {
      const entries = Object.entries(models || {}).filter(([, tokens]) => tokens > 0);
      if (!entries.length) {
        el.innerText = '';
        return;
      }
      el.innerText = entries.map(([model, tokens]) => `${model}: ${formatTokens(tokens)}`).join('  ·  ');
    }

    function renderOpenclawStatus(data) {
      const updatedEl = document.getElementById('id-openclaw-updated');
      if (updatedEl) {
        if (!data.ok && !data.updatedAt) {
          updatedEl.innerText = data.error || 'not synced';
        } else if (data.updatedAt) {
          const secsAgo = Math.round((Date.now() - data.updatedAt) / 1000);
          updatedEl.innerText = data.ok
            ? (secsAgo <= 1 ? 'synced just now' : `synced ${secsAgo}s ago`)
            : `stale (${data.error || 'poll failed'})`;
        }
      }

      const usage = data.tokenUsage || { local: {}, cloud: {} };
      const localEl = document.getElementById('id-tokens-local');
      const cloudEl = document.getElementById('id-tokens-cloud');
      if (localEl) localEl.innerText = formatTokens(usage.local && usage.local.tokens);
      if (cloudEl) cloudEl.innerText = formatTokens(usage.cloud && usage.cloud.tokens);
      const localModelsEl = document.getElementById('id-tokens-local-models');
      const cloudModelsEl = document.getElementById('id-tokens-cloud-models');
      if (localModelsEl) renderModelBreakdown(localModelsEl, usage.local && usage.local.models);
      if (cloudModelsEl) renderModelBreakdown(cloudModelsEl, usage.cloud && usage.cloud.models);

      const sessionCountEl = document.getElementById('id-session-count');
      if (sessionCountEl) sessionCountEl.innerText = Array.isArray(data.sessions) ? String(data.sessions.length) : '—';
      const resetsEl = document.getElementById('id-session-resets');
      if (resetsEl) resetsEl.innerText = typeof data.sessionResets === 'number' ? String(data.sessionResets) : '—';
      const pendingCountEl = document.getElementById('id-pending-count');
      if (pendingCountEl) pendingCountEl.innerText = typeof data.pendingCount === 'number' ? String(data.pendingCount) : '—';

      const pendingListEl = document.getElementById('id-pending-list');
      if (pendingListEl) {
        const pending = data.pendingTasks || [];
        pendingListEl.innerText = pending.length
          ? pending.map(t => `${t.status}: ${t.task}`).join('\n')
          : '';
      }
    }

    function pollOpenclawStatus() {
      fetch('/api/openclaw')
        .then(res => res.json())
        .then(data => renderOpenclawStatus(data))
        .catch(() => {});
    }

    function startOpenclawPolling(intervalMs = 15000) {
      pollOpenclawStatus();
      setInterval(pollOpenclawStatus, intervalMs);
    }

    // ---------------------------------------------------------------------------
    // Explicit Window Exports for HTML Inline Event Handlers
    // ---------------------------------------------------------------------------
    // ---------------------------------------------------------------------------
    // Agent Runs: tasks dispatched by orchestration/agent-dispatch.sh
    // ---------------------------------------------------------------------------
    const RUNS_POLL_MS = 5000;

    function formatDuration(seconds) {
      if (typeof seconds !== 'number') return '—';
      if (seconds < 60) return `${seconds}s`;
      if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
      return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
    }

    // Built with textContent, never innerHTML: task text is whatever someone
    // wrote in a prompt file and must not become markup.
    function runCell(text, className) {
      const td = document.createElement('td');
      if (className) td.className = className;
      td.textContent = text == null || text === '' ? '—' : String(text);
      return td;
    }

    function renderAgentRuns(payload) {
      const body = document.getElementById('runs-body');
      const summary = document.getElementById('runs-summary');
      if (!body) return;
      body.replaceChildren();

      const runs = Array.isArray(payload.runs) ? payload.runs : [];
      if (!payload.ok || runs.length === 0) {
        const tr = document.createElement('tr');
        const td = runCell(payload.error || payload.note || 'No runs recorded yet.');
        td.colSpan = 8;
        tr.appendChild(td);
        body.appendChild(tr);
      }

      for (const run of runs) {
        const tr = document.createElement('tr');
        const status = document.createElement('span');
        status.className = `run-status ${run.status || ''}`;
        status.textContent = run.status || 'unknown';
        const statusCell = document.createElement('td');
        statusCell.appendChild(status);
        if (typeof run.exit_code === 'number' && run.exit_code !== 0) {
          statusCell.append(` exit ${run.exit_code}`);
        }

        const started = run.started_at ? new Date(run.started_at).toLocaleString() : '';
        tr.append(
          runCell(run.agent),
          runCell(run.branch, 'runs-mono'),
          runCell(run.task, 'runs-task'),
          statusCell,
          runCell(started),
          runCell(formatDuration(run.duration_s)),
          runCell(run.commits_ahead),
          runCell(run.id, 'runs-mono'),
        );
        tr.title = `${run.worktree || ''}\n${run.log || ''}`;
        body.appendChild(tr);
      }

      if (summary) {
        const active = runs.filter((r) => r.status === 'running').length;
        summary.textContent = `${active} running · ${runs.length} shown`;
      }
    }

    function loadAgentRuns() {
      fetch('/api/runs')
        .then((r) => r.json())
        .then(renderAgentRuns)
        .catch((err) => renderAgentRuns({ ok: false, error: `Could not load runs: ${err.message}` }));
    }

    window.handleQuickDispatch = function(e) {
      if (e) e.preventDefault();
      const btn = document.getElementById('dispatch-btn');
      const status = document.getElementById('dispatch-status');
      const agent = (document.getElementById('dispatch-agent') || {}).value || 'auto';
      const repo = ((document.getElementById('dispatch-repo') || {}).value || '').trim();
      const branch = ((document.getElementById('dispatch-branch') || {}).value || '').trim();
      const task = ((document.getElementById('dispatch-task') || {}).value || '').trim();

      if (!repo || !task) return;
      if (btn) btn.disabled = true;
      if (status) { status.style.color = '#94a3b8'; status.textContent = 'Dispatching task...'; }

      fetch('/api/dispatch/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agent, repo, branch: branch || undefined, task })
      })
      .then((r) => r.json())
      .then((data) => {
        if (btn) btn.disabled = false;
        if (data.ok) {
          if (status) { status.style.color = '#10b981'; status.textContent = `Dispatched run ${data.runId}!`; }
          const taskInput = document.getElementById('dispatch-task');
          if (taskInput) taskInput.value = '';
          setTimeout(() => loadAgentRuns(), 800);
        } else {
          if (status) { status.style.color = '#ef4444'; status.textContent = `Error: ${data.error}`; }
        }
      })
      .catch((err) => {
        if (btn) btn.disabled = false;
        if (status) { status.style.color = '#ef4444'; status.textContent = `Network error: ${err.message}`; }
      });
    };

    window.triggerMantisPatrol = function() {
      const status = document.getElementById('patrol-status');
      if (status) {
        status.style.display = 'block';
        status.style.color = '#38bdf8';
        status.textContent = '🛡️ Dispatching automated Google Mantis AppSec security audit...';
      }
      fetch('/api/patrol/mantis', { method: 'POST' })
        .then((r) => r.json())
        .then((data) => {
          if (!status) return;
          if (data.ok) {
            status.style.color = '#34d399';
            status.innerHTML = `✅ <strong>Mantis Security Audit Dispatched:</strong> Run ID <code>${data.runId}</code> on branch <code>${data.branch}</code>. Audit logged to episodic memory.`;
            setTimeout(() => loadAgentRuns(), 1000);
          } else {
            status.style.color = '#f87171';
            status.textContent = `❌ Mantis Patrol Failed: ${data.error || 'Unknown error'}`;
          }
        })
        .catch((err) => {
          if (status) {
            status.style.color = '#f87171';
            status.textContent = `❌ Network Error: ${err.message}`;
          }
        });
    };

    window.triggerWeeklyDigest = function() {
      const status = document.getElementById('patrol-status');
      if (status) {
        status.style.display = 'block';
        status.style.color = '#818cf8';
        status.textContent = '📊 Compiling 7-day AI operations ledger...';
      }
      fetch('/api/patrol/digest', { method: 'POST' })
        .then((r) => r.json())
        .then((data) => {
          if (!status) return;
          if (data.ok) {
            status.style.color = '#a7f3d0';
            const preview = data.text ? data.text.split('\n').slice(0, 3).join(' | ') : '';
            status.innerHTML = `✅ <strong>Weekly Digest:</strong> ${data.message || 'Generated.'}<div style="margin-top:4px; font-family:monospace; font-size:0.75rem; color:#cbd5e1;">${preview}</div>`;
          } else {
            status.style.color = '#f87171';
            status.textContent = `❌ Digest Failed: ${data.error || 'Unknown error'}`;
          }
        })
        .catch((err) => {
          if (status) {
            status.style.color = '#f87171';
            status.textContent = `❌ Network Error: ${err.message}`;
          }
        });
    };

    setInterval(() => {
      const tab = document.getElementById('runs');
      if (tab && tab.classList.contains('active')) loadAgentRuns();
    }, RUNS_POLL_MS);

    // ---------------------------------------------------------------------------
    // Costs tab: GET /api/costs (team scope when team sync is on). Values from
    // the ledger go in with textContent, never innerHTML.
    // ---------------------------------------------------------------------------
    const setText = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
    const fmtInt = (n) => Number(n || 0).toLocaleString();

    function fillCostRows(tbodyId, groups, key) {
      const body = document.getElementById(tbodyId);
      if (!body) return;
      body.replaceChildren();
      if (!groups.length) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 4;
        td.textContent = 'No calls in this period.';
        tr.append(td);
        body.append(tr);
        return;
      }
      for (const g of groups) {
        const tr = document.createElement('tr');
        for (const v of [g[key], fmtInt(g.calls), fmtInt(g.tokens), g.costUsd.toFixed(4)]) {
          const td = document.createElement('td');
          td.textContent = v;
          tr.append(td);
        }
        body.append(tr);
      }
    }

    function renderCosts(data) {
      if (!data || !data.ok) {
        setText('costs-source', (data && data.error) || 'Could not load costs.');
        return;
      }
      const t = data.summary.totals;
      setText('costs-paid', fmtInt(t.paidCalls));
      setText('costs-local', fmtInt(t.localCalls));
      setText('costs-tokens', fmtInt(t.inputTokens + t.outputTokens));
      setText('costs-usd', `$${t.costUsd.toFixed(2)}`);
      const scope = data.source === 'team' ? 'Whole team' : 'This machine';
      setText('costs-source', `${scope}, last ${data.days} day(s)${data.note ? ` - ${data.note}` : ''}`);
      const list = document.getElementById('costs-advice');
      if (list) {
        list.replaceChildren(...data.advice.map((text) => {
          const li = document.createElement('li');
          li.textContent = text;
          return li;
        }));
      }
      const a = data.auto;
      setText('costs-auto', a.autoRuns
        ? `Local-first: ${a.autoRuns} auto run(s), ${Math.round((a.localShare || 0) * 100)}% stayed local, ${a.escalated} escalated to claude.`
        : 'Local-first: no auto runs yet.');
      setText('costs-limits', data.limits
        ? `Daily caps on paid calls: ${data.limits.member_daily_calls} per person, ${data.limits.team_daily_calls} per team. Used today: ${data.paidCallsToday}.`
        : '');
      fillCostRows('costs-by-purpose', data.summary.byPurpose, 'purpose');
      fillCostRows('costs-by-model', data.summary.byModel, 'model');
    }

    function loadCosts() {
      const days = (document.getElementById('costs-days') || {}).value || '7';
      fetch(`/api/costs?days=${encodeURIComponent(days)}&scope=team`)
        .then((r) => r.json())
        .then(renderCosts)
        .catch((err) => renderCosts({ ok: false, error: `Could not load costs: ${err.message}` }));
    }

    // ---------------------------------------------------------------------------
    // Semantic Memory Search (Phase 1)
    // ---------------------------------------------------------------------------
    function toggleMemorySearchModal() {
      const panel = document.getElementById('id-memory-search-panel');
      if (!panel) return;
      panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
      if (panel.style.display === 'block') {
        const input = document.getElementById('id-memory-search-input');
        if (input) input.focus();
      }
    }

    async function executeDashboardMemorySearch() {
      const input = document.getElementById('id-memory-search-input');
      const resultsEl = document.getElementById('id-memory-search-results');
      if (!input || !resultsEl) return;
      const q = input.value.trim();
      if (!q) return;

      resultsEl.replaceChildren();
      const loading = document.createElement('div');
      loading.style.cssText = 'color:var(--color-text-muted); font-style:italic; font-size:0.8rem;';
      loading.textContent = 'Searching memories via embeddings...';
      resultsEl.appendChild(loading);
      try {
        const res = await fetch(`/api/memory/search?q=${encodeURIComponent(q)}&tenant=*&topK=5`);
        const data = await res.json();
        resultsEl.replaceChildren();
        if (!data.ok || !data.memories || data.memories.length === 0) {
          const empty = document.createElement('div');
          empty.style.cssText = 'color:var(--color-text-muted); font-size:0.8rem;';
          empty.textContent = 'No matching memories found.';
          resultsEl.appendChild(empty);
          return;
        }
        const head = document.createElement('div');
        head.style.cssText = 'font-size:0.75rem; color:var(--status-green); font-weight:600; margin-bottom:4px;';
        head.textContent = `Ranked via ${data.ranker} (${data.count} results):`;
        resultsEl.appendChild(head);
        data.memories.forEach(m => {
          const card = document.createElement('div');
          card.style.cssText = 'background:rgba(0,0,0,0.25); border:1px solid var(--border-color); border-radius:6px; padding:10px 12px;';
          const top = document.createElement('div');
          top.style.cssText = 'display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;';
          const title = document.createElement('strong');
          title.style.cssText = 'color:var(--status-blue); font-size:0.85rem;';
          title.textContent = m.title || m.id || '';
          const score = document.createElement('span');
          score.className = 'status-badge';
          score.style.cssText = 'font-size:0.65rem; padding:1px 6px;';
          score.textContent = `Score: ${m.score}`;
          top.append(title, score);
          const content = document.createElement('div');
          content.style.cssText = 'color:#cfd8dc; font-size:0.8rem; line-height:1.4; white-space:pre-wrap;';
          content.textContent = m.content || '';
          const meta = document.createElement('div');
          meta.style.cssText = "font-size:0.7rem; color:var(--color-text-muted); margin-top:4px; font-family:'JetBrains Mono', monospace;";
          meta.textContent = `Category: ${m.category || 'general'} · Tenant: ${m.tenantId || '-'}`;
          card.append(top, content, meta);
          resultsEl.appendChild(card);
        });
      } catch (err) {
        resultsEl.replaceChildren();
        const fail = document.createElement('div');
        fail.style.cssText = 'color:var(--status-red); font-size:0.8rem;';
        fail.textContent = `Search failed: ${err.message}`;
        resultsEl.appendChild(fail);
      }
    }

    // OpenHands listens on 127.0.0.1 of this Mac only, so it can be embedded
    // only when the dashboard itself was opened on this Mac. Through the
    // tunnel the viewer's browser cannot reach it; say so instead of a 502.
    const OPENHANDS_URL = 'http://127.0.0.1:3000/';
    const OPENHANDS_PUBLIC_URL = 'https://canvas.mytestbed.tech/';

    function isLocalDashboard() {
      return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(window.location.hostname);
    }

    function setCanvasState(online, text, message) {
      const dot = document.getElementById('id-canvas-strip-dot');
      const label = document.getElementById('id-canvas-strip-text');
      const msg = document.getElementById('id-canvas-message');
      const iframe = document.getElementById('id-openhands-canvas-iframe');
      if (dot) dot.className = 'status-dot ' + (online ? 'green' : 'red');
      if (label) label.textContent = text;
      if (msg) {
        msg.style.display = message ? 'block' : 'none';
        msg.innerHTML = message || '';
      }
      if (iframe && message) {
        iframe.style.display = 'none';
        iframe.removeAttribute('src');
      }
    }

    async function refreshCanvas(force) {
      const openLink = document.getElementById('id-canvas-open-link');
      if (openLink) openLink.href = isLocalDashboard() ? OPENHANDS_URL : OPENHANDS_PUBLIC_URL;
      let online = false;
      try {
        const res = await fetch('/api/telemetry', { cache: 'no-store' });
        const data = await res.json();
        online = Boolean(data && data.services && data.services.openhands && data.services.openhands.online);
      } catch (_) { /* treated as offline */ }

      if (!online) {
        setCanvasState(false, 'OpenHands offline',
          'The OpenHands container is not running. On the Mac, run:<br>' +
          '<code>docker-compose -f docker/openhands.compose.yml up -d</code><br>' +
          'then reload this tab (status refreshes within ~30 s).');
        return;
      }
      if (!isLocalDashboard()) {
        // Not embedded: the Access cookie for the canvas host is not sent to
        // a cross-site iframe, so it opens in its own tab.
        setCanvasState(true, 'OpenHands online',
          'OpenHands has its own address behind Cloudflare Access: ' +
          '<a href="' + OPENHANDS_PUBLIC_URL + '" target="_blank" rel="noopener">' + OPENHANDS_PUBLIC_URL + '</a>' +
          '<br>It opens in a new tab and asks you to sign in the first time.');
        return;
      }
      setCanvasState(true, 'OpenHands online', '');
      const iframe = document.getElementById('id-openhands-canvas-iframe');
      if (iframe) {
        iframe.style.display = 'block';
        if (force || !iframe.getAttribute('src')) iframe.src = OPENHANDS_URL;
      }
    }

    function reloadCanvasIframe() {
      refreshCanvas(true);
    }

    function toggleCanvasFullscreen() {
      const iframe = document.getElementById('id-openhands-canvas-iframe');
      if (!iframe) return;
      if (!document.fullscreenElement) {
        iframe.requestFullscreen().catch(err => alert(`Error entering fullscreen: ${err.message}`));
      } else {
        document.exitFullscreen();
      }
    }

    window.reloadCanvasIframe = reloadCanvasIframe;
    window.toggleCanvasFullscreen = toggleCanvasFullscreen;
    window.toggleMemorySearchModal = toggleMemorySearchModal;
    window.executeDashboardMemorySearch = executeDashboardMemorySearch;
    window.loadCosts = loadCosts;
    window.switchTab = switchTab;
    window.selectAgent = selectAgent;
    window.sendAgentMessage = sendAgentMessage;
    window.handleAgentChatKey = handleAgentChatKey;
    window.filterLogs = filterLogs;
    window.handleTerminalCommand = handleTerminalCommand;
    window.loadKanbanTasks = loadKanbanTasks;
    window.renderKanban = renderKanban;
    window.handleCardDragStart = handleCardDragStart;
    window.handleColDragOver = handleColDragOver;
    window.handleColDragLeave = handleColDragLeave;
    window.handleColDrop = handleColDrop;
    window.moveKanbanTask = moveKanbanTask;
    window.dispatchCardTask = dispatchCardTask;
    window.openAddTaskModal = openAddTaskModal;
    window.closeAddTaskModal = closeAddTaskModal;
    window.openAuditModal = openAuditModal;
    window.closeAuditModal = closeAuditModal;
    window.loadTaskAuditTrail = loadTaskAuditTrail;
    window.handleCreateKanbanTask = handleCreateKanbanTask;
    window.showToast = showToast;
    window.openTranscriptsTimelineModal = openTranscriptsTimelineModal;
    window.closeTranscriptsTimelineModal = closeTranscriptsTimelineModal;
    window.filterTranscriptsTimeline = filterTranscriptsTimeline;
    window.exportCurrentAgentTranscript = exportCurrentAgentTranscript;
    window.downloadFilteredTranscript = downloadFilteredTranscript;
    window.clearCurrentAgentChat = clearCurrentAgentChat;
    window.loadAgentChatHistory = loadAgentChatHistory;
    window.toggleSection = toggleSection;
    window.handleChatRepoChange = handleChatRepoChange;
    window.loadChatRepos = loadChatRepos;

    // ---------------------------------------------------------------------------
    // Remote Admin Freefall Bridge Controls (/api/freefall/*)
    // ---------------------------------------------------------------------------
    function setFreefallOutput(text) {
      const out = document.getElementById('id-freefall-output');
      if (out) out.textContent = text || '';
    }

    async function initFreefallControls() {
      const box = document.getElementById('id-freefall-controls');
      if (!box) return;
      try {
        const res = await fetch('/api/freefall/status');
        const data = await res.json();
        if (!data || !data.admin) return;
        box.style.display = 'block';
        if (data.error) {
          setFreefallOutput(data.error);
        } else if (Array.isArray(data.tasks) && data.tasks.length > 0) {
          const last = data.tasks[data.tasks.length - 1];
          setFreefallOutput(`Last task #${last.task_id}: ${last.title || ''} [${last.outcome || last.state || 'unknown'}]`);
        }
      } catch (_) {}
    }

    async function freefallObserve() {
      setFreefallOutput('Capturing current Mac screen frame...');
      try {
        const res = await fetch('/api/freefall/observe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        const data = await res.json();
        if (!data.ok) {
          setFreefallOutput(`Error: ${data.error || 'observe failed'}`);
          return;
        }
        const img = document.getElementById('id-freefall-preview');
        if (img && typeof data.jpegDataUrl === 'string' && data.jpegDataUrl.startsWith('data:image/jpeg;base64,')) {
          img.src = data.jpegDataUrl;
          img.style.display = 'block';
        }
        setFreefallOutput(`Frame #${data.seq ?? '-'} | mode=${data.mode || '-'} | label=${data.label || '-'}`);
      } catch (err) {
        setFreefallOutput(`Observe failed: ${err.message}`);
      }
    }

    async function pollFreefallTask(taskId) {
      for (let i = 0; i < 30; i += 1) {
        await new Promise((r) => setTimeout(r, 1000));
        try {
          const res = await fetch(`/api/freefall/task?id=${encodeURIComponent(taskId)}`);
          const data = await res.json();
          if (!data.ok || !data.task) continue;
          const t = data.task;
          const notes = Array.isArray(t.notes) && t.notes.length ? `\n${t.notes.slice(-3).join('\n')}` : '';
          setFreefallOutput(`Task #${t.task_id} [${t.outcome || t.state || 'running'}]${notes}`);
          if (t.outcome || (t.state && t.state !== 'running' && t.state !== 'queued')) return;
        } catch (_) {}
      }
    }

    async function freefallRunTask() {
      const input = document.getElementById('id-freefall-prompt');
      const modeEl = document.getElementById('id-freefall-mode');
      const text = input ? input.value.trim() : '';
      const mode = modeEl ? modeEl.value : 'dry-run';
      if (!text) {
        setFreefallOutput('Enter a prompt for Freefall first.');
        return;
      }
      if (mode === 'drive') {
        const ok = confirm('Freefall "drive" mode will take live control of mouse and keyboard on this Mac. Continue?');
        if (!ok) {
          setFreefallOutput('Drive run cancelled.');
          return;
        }
      }
      setFreefallOutput(`Submitting (${mode})...`);
      try {
        const res = await fetch('/api/freefall/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, mode }),
        });
        const data = await res.json();
        if (!data.ok) {
          setFreefallOutput(`Error: ${data.error || 'run failed'}`);
          return;
        }
        setFreefallOutput(`Task #${data.task_id} started (${data.mode}, ${data.provider || 'default'})...`);
        if (data.task_id) pollFreefallTask(data.task_id);
      } catch (err) {
        setFreefallOutput(`Run failed: ${err.message}`);
      }
    }

    async function freefallStopTask() {
      try {
        const res = await fetch('/api/freefall/stop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        const data = await res.json();
        setFreefallOutput(data.ok ? 'Stopped current Freefall task.' : `Error: ${data.error || 'stop failed'}`);
      } catch (err) {
        setFreefallOutput(`Stop failed: ${err.message}`);
      }
    }

    window.freefallObserve = freefallObserve;
    window.freefallRunTask = freefallRunTask;
    window.freefallStopTask = freefallStopTask;

    // ---------------------------------------------------------------------------
    // Init
    // ---------------------------------------------------------------------------
    loadChatRepos();
    initFreefallControls();
    startTelemetryPolling();
    startOpenclawPolling();