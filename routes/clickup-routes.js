'use strict';
// routes/clickup-routes.js - Loopback-safe ClickUp bridge routes (/api/clickup/*).
//
// Scoped strictly to the Team portal (:8787) so CLICKUP_API_TOKEN stays in one
// process and never leaks into OpenClaw secret routes or dispatched agents.

const MAX_COMMENT_CHARS = 4000;
const MAX_BODY_BYTES = 16 * 1024;

const ALLOWED_STATIC_TAGS = new Set([
  'agent:ready',
  'agent:hermes',
  'agent:claude',
  'agent:codex',
  'agent:auto',
  'agent:noop',
  'agent:confirmed',
  'agent:needs-confirm',
]);

function isAllowedWorkflowTag(tag) {
  if (typeof tag !== 'string') return false;
  const clean = tag.trim();
  if (ALLOWED_STATIC_TAGS.has(clean)) return true;
  return /^specialist:[a-z0-9][a-z0-9-]{1,60}$/.test(clean);
}

function summarizeComment(c) {
  if (!c || typeof c !== 'object') return null;
  const user = c.user && (c.user.username || c.user.initials) ? String(c.user.username || c.user.initials) : 'unknown';
  return {
    id: c.id ? String(c.id) : null,
    user,
    text: String(c.comment_text || '').slice(0, MAX_COMMENT_CHARS),
    date: c.date ? String(c.date) : null,
  };
}

function createClickUpRoutes({
  PORTAL,
  clickupClient,
  clickupSync,
  CLICKUP_CACHE_FILE,
  CLICKUP_LIST_IDS,
  CLICKUP_WORKSPACE_ID,
  memory,
  tenantActorOf,
  recordTaskTransitionAudit,
  readJsonBody,
  sendJson,
}) {
  return function handleClickUpRoutes(req, res) {
    if (!req.url || !req.url.startsWith('/api/clickup/')) return false;

    if (PORTAL !== 'team') {
      sendJson(res, 404, { ok: false, error: 'ClickUp integration is enabled on the team portal only' });
      return true;
    }

    const pathname = req.url.split('?')[0];

    if (pathname === '/api/clickup/status' && req.method === 'GET') {
      const cache = clickupSync.loadCache(CLICKUP_CACHE_FILE);
      sendJson(res, 200, {
        ok: true,
        enabled: Boolean(clickupClient),
        syncedAt: cache.syncedAt,
        count: (cache.tasks || []).length,
        listIds: CLICKUP_LIST_IDS,
        lists: cache.lists || [],
        errors: cache.errors || [],
      });
      return true;
    }

    if (pathname === '/api/clickup/sync' && req.method === 'POST') {
      if (!clickupClient) {
        sendJson(res, 503, { ok: false, error: 'CLICKUP_API_TOKEN is not configured' });
        return true;
      }
      clickupSync
        .syncClickUpCache({
          client: clickupClient,
          listIds: CLICKUP_LIST_IDS,
          cacheFile: CLICKUP_CACHE_FILE,
        })
        .then((result) => sendJson(res, result.ok ? 200 : 502, result))
        .catch((err) => sendJson(res, 502, { ok: false, error: err.message }));
      return true;
    }

    if (pathname === '/api/clickup/docs/sync' && req.method === 'POST') {
      if (!clickupClient) {
        sendJson(res, 503, { ok: false, error: 'CLICKUP_API_TOKEN is not configured' });
        return true;
      }
      if (!memory) {
        sendJson(res, 503, { ok: false, error: 'memory engine is not available' });
        return true;
      }
      clickupSync
        .syncClickUpDocsToMemory({
          client: clickupClient,
          workspaceId: CLICKUP_WORKSPACE_ID || clickupSync.DEFAULT_WORKSPACE_ID,
          memory,
        })
        .then((result) => sendJson(res, result.ok ? 200 : 502, result))
        .catch((err) => sendJson(res, err.status || 502, { ok: false, error: err.message }));
      return true;
    }

    const taskMatch = pathname.match(/^\/api\/clickup\/tasks\/([^/]+)(?:\/(comment|tag))?$/);
    if (taskMatch) {
      if (!clickupClient) {
        sendJson(res, 503, { ok: false, error: 'CLICKUP_API_TOKEN is not configured' });
        return true;
      }
      const rawId = decodeURIComponent(taskMatch[1] || '').trim();
      const action = taskMatch[2] || null;

      if (!clickupSync.isClickUpTaskId(rawId)) {
        sendJson(res, 400, { ok: false, error: 'task id must use the cu-<clickupId> format' });
        return true;
      }
      const cuId = clickupSync.stripClickUpPrefix(rawId);
      const actor = tenantActorOf ? tenantActorOf(req) : 'user:operator';

      // GET /api/clickup/tasks/cu-<id> - full description + recent comments
      if (!action && req.method === 'GET') {
        Promise.all([
          clickupClient.getTask(cuId),
          typeof clickupClient.getComments === 'function'
            ? clickupClient.getComments(cuId, 20).catch(() => [])
            : Promise.resolve([]),
        ])
          .then(([rawTask, rawComments]) => {
            const listId = rawTask && rawTask.list && rawTask.list.id ? String(rawTask.list.id) : '';
            const normalized = clickupSync.normalizeTask(rawTask, listId) || {
              id: rawId,
              clickupId: cuId,
              task: String((rawTask && rawTask.name) || cuId),
              description: String((rawTask && rawTask.description) || ''),
              tags: [],
            };
            const comments = (rawComments || []).map(summarizeComment).filter(Boolean);
            sendJson(res, 200, { ok: true, task: normalized, comments });
          })
          .catch((err) => sendJson(res, err.status || 502, { ok: false, error: err.message }));
        return true;
      }

      // POST /api/clickup/tasks/cu-<id>/comment - post a comment into ClickUp
      if (action === 'comment' && req.method === 'POST') {
        readJsonBody(req, MAX_BODY_BYTES)
          .then(async (body) => {
            const text = body && typeof body.text === 'string' ? body.text.trim() : '';
            if (!text) {
              return sendJson(res, 400, { ok: false, error: 'text is required' });
            }
            if (text.length > MAX_COMMENT_CHARS) {
              return sendJson(res, 400, {
                ok: false,
                error: `text must be at most ${MAX_COMMENT_CHARS} characters`,
              });
            }
            const result = await clickupClient.comment(cuId, text);
            if (recordTaskTransitionAudit) {
              recordTaskTransitionAudit(
                rawId,
                { title: `comment (${text.length} chars)` },
                'comment',
                actor
              );
            }
            return sendJson(res, 201, {
              ok: true,
              taskId: rawId,
              comment: { id: result && result.id ? String(result.id) : null, text },
            });
          })
          .catch((err) => sendJson(res, err.status || 502, { ok: false, error: err.message }));
        return true;
      }

      // POST /api/clickup/tasks/cu-<id>/tag - add/remove allowlisted workflow tags
      if (action === 'tag' && req.method === 'POST') {
        readJsonBody(req, MAX_BODY_BYTES)
          .then(async (body) => {
            const tag = body && typeof body.tag === 'string' ? body.tag.trim() : '';
            const op = body && body.action ? String(body.action).trim().toLowerCase() : 'add';
            if (op !== 'add' && op !== 'remove') {
              return sendJson(res, 400, { ok: false, error: 'action must be "add" or "remove"' });
            }
            if (!isAllowedWorkflowTag(tag)) {
              return sendJson(res, 400, {
                ok: false,
                error:
                  'tag is not in the workflow allowlist (agent:ready|hermes|claude|codex|auto|noop|confirmed|needs-confirm, specialist:<slug>)',
              });
            }
            if (op === 'add') await clickupClient.addTag(cuId, tag);
            else await clickupClient.removeTag(cuId, tag);

            const cache = clickupSync.loadCache(CLICKUP_CACHE_FILE);
            const existing = (cache.tasks || []).find((t) => t.clickupId === cuId);
            const nextTags = new Set(existing && Array.isArray(existing.tags) ? existing.tags : []);
            if (op === 'add') nextTags.add(tag);
            else nextTags.delete(tag);
            const tagsArr = Array.from(nextTags);
            if (existing) {
              clickupSync.patchCachedTask(CLICKUP_CACHE_FILE, cuId, { tags: tagsArr });
            }
            if (recordTaskTransitionAudit) {
              recordTaskTransitionAudit(
                rawId,
                { title: `tag:${op}:${tag}` },
                `tag_${op}`,
                actor
              );
            }
            return sendJson(res, 200, {
              ok: true,
              taskId: rawId,
              tag,
              action: op,
              tags: tagsArr,
            });
          })
          .catch((err) => sendJson(res, err.status || 502, { ok: false, error: err.message }));
        return true;
      }

      sendJson(res, 405, {
        ok: false,
        error: 'use GET /api/clickup/tasks/cu-<id>, POST .../comment, or POST .../tag',
      });
      return true;
    }

    sendJson(res, 404, { ok: false, error: 'unknown ClickUp route' });
    return true;
  };
}

module.exports = {
  createClickUpRoutes,
  isAllowedWorkflowTag,
  ALLOWED_STATIC_TAGS,
  MAX_COMMENT_CHARS,
};
