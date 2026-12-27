'use strict';
// orchestration/clickup-client.js - Minimal, zero-dependency ClickUp REST v2
// client over native fetch (mirrors orchestration/github-client.js).
//
// Auth: Personal API token (CLICKUP_API_TOKEN, "pk_...") or OAuth token.
// Errors name the call and HTTP status, never the token value.

const API = 'https://api.clickup.com/api/v2';
const TIMEOUT_MS = 15000;

/**
 * @param {{ token: string, fetchImpl?: typeof fetch, api?: string }} opts
 */
function createClickUpClient({ token, fetchImpl = fetch, api = API }) {
  if (!token) throw new Error('CLICKUP_API_TOKEN is not set');

  async function call(method, urlPath, body) {
    const res = await fetchImpl(api + urlPath, {
      method,
      headers: {
        Authorization: token,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch (_) {
      /* non-JSON error body */
    }
    if (!res.ok) {
      const msg = (json && (json.err || json.message || json.error)) || `HTTP ${res.status}`;
      const err = new Error(`ClickUp ${method} ${urlPath.split('?')[0]}: ${res.status} ${msg}`);
      err.status = res.status;
      throw err;
    }
    return json;
  }

  const enc = encodeURIComponent;
  const apiV3 = api.replace(/\/api\/v2\/?$/, '/api/v3');

  async function callV3(method, urlPath) {
    const res = await fetchImpl(apiV3 + urlPath, {
      method,
      headers: {
        Authorization: token,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch (_) {
      /* non-JSON error body */
    }
    if (!res.ok) {
      const msg = (json && (json.err || json.message || json.error)) || `HTTP ${res.status}`;
      const err = new Error(`ClickUp v3 ${method} ${urlPath.split('?')[0]}: ${res.status} ${msg}`);
      err.status = res.status;
      throw err;
    }
    return json;
  }

  return {
    async getUser() {
      const data = await call('GET', '/user');
      return data && data.user ? data.user : data;
    },

    async getList(listId) {
      return call('GET', `/list/${enc(listId)}`);
    },

    async listTasks(listId, { includeClosed = false, page = 0, subtasks = false } = {}) {
      const qs = new URLSearchParams({
        archived: 'false',
        include_closed: includeClosed ? 'true' : 'false',
        subtasks: subtasks ? 'true' : 'false',
        page: String(page),
      });
      const data = await call('GET', `/list/${enc(listId)}/task?${qs.toString()}`);
      return {
        tasks: Array.isArray(data && data.tasks) ? data.tasks : [],
        lastPage: Boolean(data && data.last_page),
      };
    },

    async listAllTasks(listId, opts = {}, maxPages = 5) {
      const all = [];
      for (let page = 0; page < maxPages; page++) {
        const { tasks, lastPage } = await this.listTasks(listId, { ...opts, page });
        all.push(...tasks);
        if (lastPage || tasks.length === 0) break;
      }
      return all;
    },

    async getTask(taskId) {
      return call('GET', `/task/${enc(taskId)}`);
    },

    async createTask(listId, { name, description, status, tags, priority } = {}) {
      const payload = { name };
      if (description !== undefined) payload.description = description;
      if (status) payload.status = status;
      if (Array.isArray(tags) && tags.length) payload.tags = tags;
      if (priority !== undefined) payload.priority = priority;
      return call('POST', `/list/${enc(listId)}/task`, payload);
    },

    async updateTask(taskId, patch = {}) {
      return call('PUT', `/task/${enc(taskId)}`, patch);
    },

    async addTag(taskId, tagName) {
      return call('POST', `/task/${enc(taskId)}/tag/${enc(tagName)}`);
    },

    async removeTag(taskId, tagName) {
      try {
        await call('DELETE', `/task/${enc(taskId)}/tag/${enc(tagName)}`);
      } catch (err) {
        if (err.status !== 404) throw err; // already absent: fine
      }
    },

    async getComments(taskId, limit = 20) {
      const data = await call('GET', `/task/${enc(taskId)}/comment`);
      const list = Array.isArray(data && data.comments) ? data.comments : [];
      return list.slice(0, Math.max(1, Math.min(100, Number(limit) || 20)));
    },

    async comment(taskId, commentText) {
      return call('POST', `/task/${enc(taskId)}/comment`, {
        comment_text: String(commentText || '').slice(0, 10000),
      });
    },

    async listDocs(workspaceId, { maxDocs = 50 } = {}) {
      const qs = new URLSearchParams({ deleted: 'false', archived: 'false' });
      const data = await callV3('GET', `/workspaces/${enc(workspaceId)}/docs?${qs.toString()}`);
      const docs = Array.isArray(data && data.docs) ? data.docs : [];
      return docs.slice(0, Math.max(1, Math.min(200, Number(maxDocs) || 50)));
    },

    async getDocPages(workspaceId, docId) {
      const data = await callV3(
        'GET',
        `/workspaces/${enc(workspaceId)}/docs/${enc(docId)}/pages`
      );
      return Array.isArray(data) ? data : [];
    },
  };
}

module.exports = { createClickUpClient };
