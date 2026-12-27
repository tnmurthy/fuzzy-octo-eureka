'use strict';
// orchestration/clickup-sync.js - Pure mapping + atomic cache helpers for
// two-way sync between ClickUp lists (Drisyon_BOV) and the 6-stage Kanban
// pipeline in ArunachalaDashboard.

const path = require('path');
const { readJson, writeJsonAtomic } = require('../lib/json-store');

// Default lists selected for ArunachalaDashboard (:8787):
// Workspace "Ramana" (90161410386) -> Team Space (90165921929) +
// Drisyon_BOV (01 Product Engineering, 01 Nipuna, 06 Customer Projects, 02 Academy Delivery).
const DEFAULT_LISTS = [
  { id: '901617573356', name: 'Engineering Projects', folder: '01 Product Engineering' },
  {
    id: '1301230000002597',
    name: 'Ghar3D Studio (cautious-ghar)',
    folder: '01 Product Engineering',
  },
  { id: '901617630463', name: 'AI Agents in FinTech', folder: '01 Nipuna' },
  {
    id: '901617658283',
    name: 'BBAT - Indian Railways Kiosk & Portal',
    folder: '06 Customer Projects',
  },
  { id: '901617573370', name: 'Curriculum Tracks', folder: '02 Academy Delivery' },
  { id: '901617573380', name: 'Cohorts', folder: '02 Academy Delivery' },
  {
    id: '1301230000004575',
    name: 'Cyber Cohort 01 – GTM (Nov 2026)',
    folder: '02 Academy Delivery',
  },
  { id: '901612712071', name: 'Post-Incorporation Setup', folder: 'Team Space' },
  { id: '901612712072', name: 'Company Name Registration', folder: 'Team Space' },
  { id: '901612712075', name: 'Get Started with ClickUp', folder: 'Team Space' },
];

const DEFAULT_WORKSPACE_ID = '90161410386';
const DEFAULT_LIST_ID = DEFAULT_LISTS[0].id;
const DEFAULT_CACHE_FILE = path.join(__dirname, '..', 'logs', 'clickup-tasks.json');
const CLICKUP_ID_PREFIX = 'cu-';

const PRIORITY_RANK = { urgent: 1, high: 2, normal: 3, low: 4 };
const PRIORITY_NAMES = { 1: 'urgent', 2: 'high', 3: 'normal', 4: 'low' };

const PIPELINE_COLS = ['intake', 'planning', 'in_execution', 'verification', 'human_review', 'done'];

const CLICKUP_TO_PIPELINE = {
  backlog: 'intake',
  'to do': 'intake',
  open: 'intake',
  scoping: 'planning',
  'in design': 'planning',
  'ready for development': 'planning',
  planned: 'planning',
  'in development': 'in_execution',
  'in progress': 'in_execution',
  testing: 'verification',
  'in review': 'human_review',
  shipped: 'done',
  complete: 'done',
  closed: 'done',
};

const PIPELINE_TO_CLICKUP = {
  intake: 'backlog',
  backlog: 'backlog',
  planning: 'scoping',
  in_execution: 'in development',
  in_progress: 'in development',
  verification: 'testing',
  human_review: 'in review',
  done: 'shipped',
};

function parseListIds(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return DEFAULT_LISTS.map((l) => l.id);
  const ids = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^[a-zA-Z0-9_-]{3,64}$/.test(s));
  return ids.length ? ids : DEFAULT_LISTS.map((l) => l.id);
}

function isClickUpTaskId(id) {
  return typeof id === 'string' && /^cu-[a-zA-Z0-9]{3,40}$/.test(id.trim());
}

function stripClickUpPrefix(id) {
  const s = String(id || '').trim();
  return s.startsWith(CLICKUP_ID_PREFIX) ? s.slice(CLICKUP_ID_PREFIX.length) : s;
}

function clickUpStatusToPipeline(status) {
  const key = String(status || '')
    .trim()
    .toLowerCase();
  if (key === 'cancelled' || key === 'canceled') return null; // hidden from active board
  return CLICKUP_TO_PIPELINE[key] || 'intake';
}

function pipelineToClickUpStatus(status) {
  const key = String(status || '')
    .trim()
    .toLowerCase();
  return PIPELINE_TO_CLICKUP[key] || 'backlog';
}

function listMetaOf(listId) {
  return DEFAULT_LISTS.find((l) => l.id === String(listId)) || null;
}

function normalizePriority(rawPriority) {
  if (!rawPriority) return null;
  if (typeof rawPriority === 'object') {
    const id = Number(rawPriority.id);
    const label = rawPriority.priority ? String(rawPriority.priority).toLowerCase() : PRIORITY_NAMES[id];
    if (label && PRIORITY_RANK[label]) {
      return { id: id || PRIORITY_RANK[label], level: label };
    }
    return null;
  }
  const n = Number(rawPriority);
  if (PRIORITY_NAMES[n]) return { id: n, level: PRIORITY_NAMES[n] };
  const s = String(rawPriority).trim().toLowerCase();
  return PRIORITY_RANK[s] ? { id: PRIORITY_RANK[s], level: s } : null;
}

function normalizeDueDate(rawDueDate) {
  if (rawDueDate === null || rawDueDate === undefined || rawDueDate === '') return null;
  const ms = Number(rawDueDate);
  const d = Number.isFinite(ms) ? new Date(ms) : new Date(rawDueDate);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function compareCardsByPriorityAndDue(a, b) {
  const pa = a && a.priority && PRIORITY_RANK[a.priority.level] ? PRIORITY_RANK[a.priority.level] : 99;
  const pb = b && b.priority && PRIORITY_RANK[b.priority.level] ? PRIORITY_RANK[b.priority.level] : 99;
  if (pa !== pb) return pa - pb;
  const da = a && a.dueDate ? String(a.dueDate) : '9999-12-31';
  const db = b && b.dueDate ? String(b.dueDate) : '9999-12-31';
  if (da !== db) return da.localeCompare(db);
  return String((a && a.id) || '').localeCompare(String((b && b.id) || ''));
}

function normalizeTask(raw, listId, fallbackListName) {
  if (!raw || !raw.id) return null;
  const rawStatus =
    typeof raw.status === 'string' ? raw.status : raw.status && raw.status.status ? raw.status.status : '';
  const pipelineStatus = clickUpStatusToPipeline(rawStatus);
  if (!pipelineStatus) return null;

  const meta = listMetaOf(listId || (raw.list && raw.list.id));
  const resolvedListId = String(listId || (raw.list && raw.list.id) || '');
  const listName =
    (raw.list && raw.list.name) || (meta && meta.name) || fallbackListName || `List ${resolvedListId}`;
  const assignees = Array.isArray(raw.assignees) ? raw.assignees : [];
  const owner =
    assignees[0] && (assignees[0].username || assignees[0].initials)
      ? String(assignees[0].username || assignees[0].initials)
      : 'ClickUp';
  const tags = Array.isArray(raw.tags)
    ? raw.tags.map((t) => (typeof t === 'string' ? t : t && t.name)).filter(Boolean)
    : [];
  const creatorId =
    raw.creator && raw.creator.id !== undefined && raw.creator.id !== null
      ? String(raw.creator.id)
      : null;
  const parentId = raw.parent ? `${CLICKUP_ID_PREFIX}${raw.parent}` : null;

  return {
    id: `${CLICKUP_ID_PREFIX}${raw.id}`,
    clickupId: String(raw.id),
    clickupListId: resolvedListId,
    clickupStatus: String(rawStatus || '').toLowerCase(),
    status: pipelineStatus,
    task: String(raw.name || raw.id).slice(0, 300),
    description: typeof raw.description === 'string' ? raw.description : '',
    project: String(listName).slice(0, 80),
    folder: (raw.folder && raw.folder.name) || (meta && meta.folder) || '',
    owner,
    tags,
    priority: normalizePriority(raw.priority),
    dueDate: normalizeDueDate(raw.due_date),
    parentId,
    isSubtask: Boolean(parentId),
    creatorId,
    link: typeof raw.url === 'string' ? raw.url : `https://app.clickup.com/t/${raw.id}`,
    decision: pipelineStatus === 'human_review' ? 'sovereign' : 'copilot',
    source: 'clickup',
    dateUpdated: raw.date_updated ? String(raw.date_updated) : '',
  };
}

function emptyColumns() {
  return {
    intake: [],
    planning: [],
    in_execution: [],
    verification: [],
    human_review: [],
    done: [],
    backlog: [],
    in_progress: [],
  };
}

function toKanbanColumns(tasks = []) {
  const columns = emptyColumns();
  for (const t of tasks || []) {
    if (!t || !t.id) continue;
    const col = PIPELINE_COLS.includes(t.status) ? t.status : 'intake';
    const card = {
      id: t.id,
      clickupId: t.clickupId,
      clickupListId: t.clickupListId,
      clickupStatus: t.clickupStatus,
      task: t.task,
      project: t.project || 'ClickUp',
      owner: t.owner || 'ClickUp',
      issue: t.link || '',
      link: t.link || '',
      tags: Array.isArray(t.tags) ? t.tags : [],
      ...(t.priority ? { priority: t.priority } : {}),
      ...(t.dueDate ? { dueDate: t.dueDate } : {}),
      ...(t.parentId ? { parentId: t.parentId, isSubtask: true } : {}),
      decision: col === 'human_review' ? 'sovereign' : t.decision || 'copilot',
      source: 'clickup',
      ...(col === 'done'
        ? {
            completed: t.dateUpdated
              ? new Date(Number(t.dateUpdated) || t.dateUpdated).toISOString().slice(0, 10)
              : 'Shipped',
          }
        : {}),
    };
    columns[col].push(card);
    if (col === 'intake') columns.backlog.push(card);
    if (col === 'in_execution') columns.in_progress.push(card);
  }
  for (const key of Object.keys(columns)) {
    columns[key].sort(compareCardsByPriorityAndDue);
  }
  return columns;
}

function mergeColumns(baseColumns = {}, clickUpColumns = {}) {
  const out = emptyColumns();
  const keys = new Set([...Object.keys(out), ...Object.keys(baseColumns || {})]);
  for (const key of keys) {
    const seen = new Set();
    const list = [];
    for (const item of [...(baseColumns[key] || []), ...(clickUpColumns[key] || [])]) {
      const id = item && item.id != null ? String(item.id).trim() : '';
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      list.push(item);
    }
    out[key] = list;
  }
  return out;
}

function loadCache(cacheFile = DEFAULT_CACHE_FILE) {
  const data = readJson(cacheFile, null);
  if (!data || !Array.isArray(data.tasks)) {
    return { syncedAt: null, lists: [], tasks: [], errors: [] };
  }
  return data;
}

function saveCache(cacheFile, data) {
  writeJsonAtomic(cacheFile, data);
}

function patchCachedTask(cacheFile, taskId, patch = {}) {
  const targetId = stripClickUpPrefix(taskId);
  const cache = loadCache(cacheFile);
  let updated = null;
  const tasks = cache.tasks.map((t) => {
    if (t.clickupId === targetId || t.id === `${CLICKUP_ID_PREFIX}${targetId}`) {
      updated = { ...t, ...patch, dateUpdated: String(Date.now()) };
      return updated;
    }
    return t;
  });
  if (!updated) return null;
  saveCache(cacheFile, { ...cache, tasks });
  return updated;
}

function upsertCachedTask(cacheFile, task) {
  if (!task || !task.clickupId) return null;
  const cache = loadCache(cacheFile);
  const idx = cache.tasks.findIndex((t) => t.clickupId === task.clickupId);
  const tasks = [...cache.tasks];
  if (idx >= 0) tasks[idx] = task;
  else tasks.push(task);
  saveCache(cacheFile, { ...cache, tasks });
  return task;
}

async function syncClickUpCache({
  client,
  listIds = parseListIds(process.env.CLICKUP_LIST_IDS),
  cacheFile = DEFAULT_CACHE_FILE,
  includeClosed = true,
  includeSubtasks = process.env.CLICKUP_INCLUDE_SUBTASKS !== 'false',
  now = Date.now,
} = {}) {
  const tasks = [];
  const errors = [];
  const lists = [];

  for (const listId of listIds) {
    const meta = listMetaOf(listId);
    try {
      const rawTasks = await client.listAllTasks(listId, {
        includeClosed,
        subtasks: includeSubtasks,
      });
      let listName = meta ? meta.name : `List ${listId}`;
      let kept = 0;
      for (const raw of rawTasks) {
        if (raw && raw.list && raw.list.name) listName = raw.list.name;
        const norm = normalizeTask(raw, listId, listName);
        if (norm) {
          tasks.push(norm);
          kept++;
        }
      }
      lists.push({ id: listId, name: listName, count: kept });
    } catch (err) {
      errors.push({ listId, error: err.message });
    }
  }

  const snapshot = {
    syncedAt: new Date(now()).toISOString(),
    lists,
    tasks,
    errors,
  };
  saveCache(cacheFile, snapshot);
  return {
    ok: errors.length === 0 || tasks.length > 0,
    syncedAt: snapshot.syncedAt,
    lists,
    count: tasks.length,
    errors,
  };
}

function flattenDocPages(pages = [], out = []) {
  for (const p of pages || []) {
    if (!p || typeof p !== 'object') continue;
    const text = typeof p.content === 'string' ? p.content.trim() : '';
    if (text) {
      out.push({
        id: p.id ? String(p.id) : '',
        name: String(p.name || 'Untitled page').trim(),
        content: text,
      });
    }
    if (Array.isArray(p.pages) && p.pages.length) {
      flattenDocPages(p.pages, out);
    }
  }
  return out;
}

/**
 * Sync ClickUp Docs (v3) into local memory-engine.js with idempotent dedupe
 * keyed by `metadata.sourceRef = "clickup-doc:<docId>"`. Skips empty or
 * unchanged docs; updates existing entries in place rather than duplicating.
 */
async function syncClickUpDocsToMemory({
  client,
  workspaceId = process.env.CLICKUP_WORKSPACE_ID || DEFAULT_WORKSPACE_ID,
  memory,
  maxDocs = 25,
  maxContentChars = 4000,
  tenantId = 'tenant:drisyon_core',
} = {}) {
  if (!client || typeof client.listDocs !== 'function') {
    throw new Error('ClickUp client does not support Docs v3');
  }
  if (!memory || !Array.isArray(memory.episodicMemory)) {
    throw new Error('memory engine instance is required');
  }

  const docs = await client.listDocs(workspaceId, { maxDocs });
  let added = 0;
  let updated = 0;
  let unchanged = 0;
  let skipped = 0;
  const errors = [];
  let dirty = false;

  for (const doc of docs) {
    if (!doc || !doc.id) continue;
    try {
      const pages = await client.getDocPages(workspaceId, doc.id);
      const flat = flattenDocPages(pages);
      if (!flat.length) {
        skipped++;
        continue;
      }
      const combined = flat
        .map((p) => `## ${p.name}\n${p.content}`)
        .join('\n\n')
        .slice(0, maxContentChars);
      const sourceRef = `clickup-doc:${doc.id}`;
      const title = `ClickUp Doc: ${String(doc.name || doc.id).slice(0, 120)}`;
      const existing = memory.episodicMemory.find(
        (m) => m && m.metadata && m.metadata.sourceRef === sourceRef
      );
      if (existing) {
        if (existing.content === combined && existing.title === title) {
          unchanged++;
          continue;
        }
        existing.title = title;
        existing.content = combined;
        existing.metadata = {
          ...(existing.metadata || {}),
          sourceRef,
          clickupDocId: String(doc.id),
          workspaceId: String(workspaceId),
          pageCount: flat.length,
          syncedAt: new Date().toISOString(),
        };
        if (typeof memory._computeVector === 'function') {
          existing.vector = memory._computeVector(
            `${combined} ${title} ${(existing.tags || []).join(' ')}`
          );
        }
        dirty = true;
        updated++;
      } else {
        memory.storeMemory({
          tenantId,
          projectId: 'clickup-docs',
          category: 'clickup_doc',
          title,
          content: combined,
          tags: ['clickup', 'doc'],
          metadata: {
            sourceRef,
            clickupDocId: String(doc.id),
            workspaceId: String(workspaceId),
            pageCount: flat.length,
            syncedAt: new Date().toISOString(),
          },
        });
        added++;
      }
    } catch (err) {
      errors.push({ docId: String(doc.id), error: err.message });
    }
  }

  if (dirty && typeof memory.saveToDisk === 'function') {
    memory.saveToDisk();
  }

  return {
    ok: errors.length === 0 || added + updated + unchanged > 0,
    workspaceId: String(workspaceId),
    scanned: docs.length,
    added,
    updated,
    unchanged,
    skipped,
    errors,
  };
}

module.exports = {
  DEFAULT_LISTS,
  DEFAULT_WORKSPACE_ID,
  DEFAULT_LIST_ID,
  DEFAULT_CACHE_FILE,
  CLICKUP_ID_PREFIX,
  CLICKUP_TO_PIPELINE,
  PIPELINE_TO_CLICKUP,
  PRIORITY_RANK,
  parseListIds,
  isClickUpTaskId,
  stripClickUpPrefix,
  clickUpStatusToPipeline,
  pipelineToClickUpStatus,
  listMetaOf,
  normalizePriority,
  normalizeDueDate,
  compareCardsByPriorityAndDue,
  normalizeTask,
  toKanbanColumns,
  mergeColumns,
  loadCache,
  saveCache,
  patchCachedTask,
  upsertCachedTask,
  syncClickUpCache,
  flattenDocPages,
  syncClickUpDocsToMemory,
};
