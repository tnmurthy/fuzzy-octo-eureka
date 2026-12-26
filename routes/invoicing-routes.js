'use strict';
// routes/invoicing-routes.js - Client portal & SOW/margin routes (/api/invoicing/*).

function createInvoicingRoutes({
  DASHBOARD_DIR,
  RUNS_FILE,
  AI_CALLS_FILE,
  resolveTasksFile,
  getInvoicingSummary,
  SOW_TEMPLATES,
  generateMilestoneSOW,
  estimateOnboardingMargin,
  readJsonBody,
  sendJson,
}) {
  return function handleInvoicingRoutes(req, res) {
    if (req.url.startsWith('/api/invoicing/summary')) {
      const url = new URL(req.url, 'http://localhost');
      const clientKey = url.searchParams.get('client') || 'telangana-live';
      const summary = getInvoicingSummary({
        baseDir: DASHBOARD_DIR,
        tasksFile: resolveTasksFile(DASHBOARD_DIR),
        runsFile: RUNS_FILE,
        callsFile: AI_CALLS_FILE,
        clientKey,
      });
      sendJson(res, 200, summary);
      return true;
    }
    if (req.url.startsWith('/api/invoicing/templates') && req.method === 'GET') {
      sendJson(res, 200, { ok: true, templates: SOW_TEMPLATES });
      return true;
    }
    if (req.url.startsWith('/api/invoicing/sow') && req.method === 'POST') {
      readJsonBody(req, 16 * 1024)
        .then((b) => sendJson(res, 200, { ok: true, sow: generateMilestoneSOW(b) }))
        .catch((err) => sendJson(res, 400, { ok: false, error: err.message }));
      return true;
    }
    if (req.url.startsWith('/api/invoicing/margin') && req.method === 'POST') {
      readJsonBody(req, 16 * 1024)
        .then((b) => sendJson(res, 200, { ok: true, margin: estimateOnboardingMargin(b) }))
        .catch((err) => sendJson(res, 400, { ok: false, error: err.message }));
      return true;
    }
    return false;
  };
}

module.exports = { createInvoicingRoutes };
