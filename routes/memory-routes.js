'use strict';
// routes/memory-routes.js - Drisyon 4-tier memory & topology API (/api/memory/*).

function createMemoryRoutes({
  memory,
  rebac,
  teamStore,
  searchMemory,
  getReqUserNode,
  isAdmin,
  readJsonBody,
  sendJson,
}) {
  return function handleMemoryRoutes(req, res) {
    if (req.url.startsWith('/api/memory/clusters') && req.method === 'GET') {
      const parsedUrl = new URL(req.url, 'http://localhost:8787');
      const tenant = parsedUrl.searchParams.get('tenant') || null;
      const clusters = memory.getClusters(tenant);
      sendJson(res, 200, { ok: true, count: clusters.length, clusters });
      return true;
    }
    if (req.url.startsWith('/api/memory/cluster-search') && req.method === 'POST') {
      readJsonBody(req, 16 * 1024)
        .then((b) => {
          const query = String(b.query || '').trim();
          const tenantId = b.tenantId || 'tenant:drisyon_core';
          const topK = Number(b.topK) || 5;
          const resSearch = memory.clusterSearch(query, { tenantId, topK });
          return sendJson(res, 200, { ok: true, ...resSearch });
        })
        .catch((err) => sendJson(res, 400, { ok: false, error: err.message }));
      return true;
    }
    if (req.url.startsWith('/api/memory/invariants')) {
      sendJson(res, 200, { ok: true, invariants: memory.proceduralInvariants });
      return true;
    }
    if (req.url.startsWith('/api/memory/search')) {
      const actor = getReqUserNode(req);
      const authVerdict = rebac.canAccess(actor, 'memory:read', 'resource:memory_engine');
      if (!authVerdict.authorized) {
        sendJson(res, 403, {
          ok: false,
          error: 'ReBAC authorization denied: memory:read required',
          path: authVerdict.path,
        });
        return true;
      }
      const parsedUrl = new URL(req.url, 'http://localhost:8787');
      const query = parsedUrl.searchParams.get('q') || '';
      const requestedTenant = parsedUrl.searchParams.get('tenant') || 'tenant:drisyon_core';
      if (requestedTenant === '*' && !isAdmin(req)) {
        sendJson(res, 403, {
          ok: false,
          error: 'Cross-tenant memory search (tenant=*) requires admin access',
        });
        return true;
      }
      const options = {
        tenantId: requestedTenant,
        projectId: parsedUrl.searchParams.get('project') || null,
        category: parsedUrl.searchParams.get('category') || null,
        topK: Number(parsedUrl.searchParams.get('topK')) || 10,
      };
      const wantTeam = teamStore && parsedUrl.searchParams.get('scope') === 'team';
      const source = wantTeam
        ? teamStore
            .teamMemories()
            .then((entries) => ({ source: 'team', entries }))
            .catch((err) => ({
              source: 'local',
              entries: memory.episodicMemory,
              note: `team memory unavailable: ${err.message}`,
            }))
        : Promise.resolve({ source: 'local', entries: memory.episodicMemory });
      source
        .then(({ source: from, entries, note }) =>
          searchMemory(entries, query, options).then((out) =>
            sendJson(res, 200, {
              ok: true,
              source: from,
              ranker: out.ranker,
              count: out.results.length,
              memories: out.results,
              ...(note || out.note ? { note: [note, out.note].filter(Boolean).join('; ') } : {}),
            })
          )
        )
        .catch((err) => sendJson(res, 500, { ok: false, error: err.message }));
      return true;
    }
    if (req.url.startsWith('/api/memory/store') && req.method === 'POST') {
      const actor = getReqUserNode(req);
      const authVerdict = rebac.canAccess(actor, 'memory:store', 'resource:memory_engine');
      if (!authVerdict.authorized) {
        sendJson(res, 403, {
          ok: false,
          error: 'ReBAC authorization denied: memory:store required',
          path: authVerdict.path,
        });
        return true;
      }
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', async () => {
        try {
          const payload = JSON.parse(body || '{}');
          if (payload.scope === 'hub') {
            payload.projectId = 'global';
            payload.tenantId = 'global';
            payload.tags = Array.from(new Set([...(payload.tags || []), 'hub', 'topology:hub']));
            payload.metadata = { ...(payload.metadata || {}), scope: 'hub', topology: 'hub' };
          } else {
            payload.tags = Array.from(
              new Set([...(payload.tags || []), 'spoke', 'topology:spoke'])
            );
            payload.metadata = { ...(payload.metadata || {}), scope: 'spoke', topology: 'spoke' };
          }
          const stored = memory.storeMemory(payload);
          sendJson(res, 200, { ok: true, memory: stored });
        } catch (e) {
          sendJson(res, 400, { ok: false, error: e.message });
        }
      });
      return true;
    }
    if (req.url.startsWith('/api/memory/promote') && req.method === 'POST') {
      const actor = getReqUserNode(req);
      const authVerdict = rebac.canAccess(actor, 'memory:store', 'resource:memory_engine');
      if (!authVerdict.authorized) {
        sendJson(res, 403, {
          ok: false,
          error: 'ReBAC authorization denied: memory:store required',
          path: authVerdict.path,
        });
        return true;
      }
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', async () => {
        try {
          const payload = JSON.parse(body || '{}');
          const memoryId = payload.id;
          const entry = memory.episodicMemory.find((m) => m.id === memoryId);
          if (!entry) {
            return sendJson(res, 404, { ok: false, error: 'Memory entry not found' });
          }
          const cleanTitle = (entry.title || 'Knowledge').replace(/^\[Hub\]\s*/i, '');
          const promoted = memory.storeMemory({
            tenantId: 'global',
            projectId: 'global',
            category: entry.category || 'context',
            title: `[Hub] ${cleanTitle}`,
            content: entry.content,
            tags: Array.from(
              new Set([
                ...(entry.tags || []).filter((t) => t !== 'spoke' && t !== 'topology:spoke'),
                'hub',
                'topology:hub',
                'promoted_to_hub',
              ])
            ),
            metadata: {
              ...(entry.metadata || {}),
              promotedFromId: entry.id,
              promotedBy: actor,
              promotedAt: new Date().toISOString(),
              scope: 'hub',
              topology: 'hub',
            },
          });
          sendJson(res, 200, {
            ok: true,
            message: 'Spoke memory promoted to Main Central Hub',
            memory: promoted,
          });
        } catch (e) {
          sendJson(res, 400, { ok: false, error: e.message });
        }
      });
      return true;
    }
    return false;
  };
}

module.exports = { createMemoryRoutes };
