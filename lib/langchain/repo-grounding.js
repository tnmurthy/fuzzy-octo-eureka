'use strict';
// lib/langchain/repo-grounding.js - lightweight local repository file-tree
// scanner and keyword ranker for grounding LangChain prompts (specs, reviews,
// tool-calling ops Q&A) in real repository paths instead of hallucinated names.

const fs = require('fs');
const path = require('path');

const IGNORE_DIRS = new Set([
  'node_modules',
  '.git',
  'logs',
  'dist',
  'build',
  'coverage',
  '.next',
  '.cache',
  '__pycache__',
  'secrets',
]);

const CODE_EXT = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.json',
  '.html',
  '.css',
  '.md',
  '.sh',
  '.py',
  '.sql',
  '.yml',
  '.yaml',
]);

const STOP = new Set(
  'a an and the to of in on for with from by at is are be this that it as or into our your my we you i add make fix update new use using'.split(
    ' '
  )
);

function tokenize(text) {
  return [
    ...new Set(
      (
        String(text || '')
          .toLowerCase()
          .match(/[a-z0-9][a-z0-9_.-]{1,}/g) || []
      ).filter((w) => !STOP.has(w))
    ),
  ];
}

/**
 * Walk a repository directory and return relative POSIX file paths.
 * @param {string} rootDir
 * @param {{ maxFiles?: number, maxDepth?: number }} [opts]
 * @returns {string[]}
 */
function listRepoFiles(rootDir, { maxFiles = 500, maxDepth = 4 } = {}) {
  if (!rootDir || typeof rootDir !== 'string') return [];
  let absRoot;
  try {
    absRoot = path.resolve(rootDir);
    if (!fs.statSync(absRoot).isDirectory()) return [];
  } catch (_) {
    return [];
  }

  const out = [];
  const queue = [{ dir: absRoot, depth: 0 }];

  while (queue.length && out.length < maxFiles) {
    const { dir, depth } = queue.shift();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (_) {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    const subdirs = [];
    for (const ent of entries) {
      if (out.length >= maxFiles) break;
      if (ent.name.startsWith('.')) continue;
      if (ent.isDirectory()) {
        if (depth < maxDepth && !IGNORE_DIRS.has(ent.name)) {
          subdirs.push({ dir: path.join(dir, ent.name), depth: depth + 1 });
        }
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (!CODE_EXT.has(ext)) continue;
        const rel = path.relative(absRoot, path.join(dir, ent.name)).split(path.sep).join('/');
        out.push(rel);
      }
    }
    for (const s of subdirs) queue.push(s);
  }

  return out;
}

/**
 * Rank repository files by lexical relevance to a query string.
 * @param {string[]} files
 * @param {string} query
 * @param {number} [limit=25]
 * @returns {string[]}
 */
function findRelevantFiles(files, query, limit = 25) {
  const list = Array.isArray(files) ? files.filter((f) => typeof f === 'string' && f) : [];
  if (!list.length) return [];
  const tokens = tokenize(query);
  if (!tokens.length) return list.slice(0, limit);

  const scored = list.map((file) => {
    const lower = file.toLowerCase();
    const base = path.posix.basename(lower);
    let score = 0;
    for (const t of tokens) {
      if (base === t || base.startsWith(`${t}.`)) score += 5;
      else if (base.includes(t)) score += 3;
      else if (lower.includes(t)) score += 1;
    }
    if (base === 'package.json' || base === 'readme.md' || base === 'server.js') score += 0.5;
    return { file, score };
  });

  const hits = scored
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file))
    .map((x) => x.file);

  const merged = [...hits];
  for (const f of list) {
    if (merged.length >= limit) break;
    if (!merged.includes(f)) merged.push(f);
  }
  return merged.slice(0, limit);
}

/**
 * Format a grounded file list for inclusion in a LangChain prompt.
 * @param {string[]} files
 * @param {{ query?: string, limit?: number }} [opts]
 */
function formatRepoFileList(files, { query = '', limit = 30 } = {}) {
  const picked = findRelevantFiles(files, query, limit);
  if (!picked.length) return '';
  return `Known repository files (use these real paths when relevant):\n${picked.map((f) => `- ${f}`).join('\n')}`;
}

/**
 * Partition model-suggested file paths into existing vs proposed-new paths.
 * @param {string[]} suggested
 * @param {string[]} realFiles
 */
function groundFilePaths(suggested, realFiles) {
  const realSet = new Set((realFiles || []).map((f) => String(f).replace(/^\.?\//, '')));
  const existing = [];
  const proposed = [];
  for (const item of Array.isArray(suggested) ? suggested : []) {
    const norm = String(item || '')
      .trim()
      .replace(/^\.?\//, '');
    if (!norm) continue;
    if (realSet.has(norm)) existing.push(norm);
    else proposed.push(norm);
  }
  return { existing, proposed };
}

module.exports = {
  IGNORE_DIRS,
  CODE_EXT,
  listRepoFiles,
  findRelevantFiles,
  formatRepoFileList,
  groundFilePaths,
};
