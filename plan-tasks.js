'use strict';
// plan-tasks.js - break a finished Ask Helper plan into runnable subtasks.
//
// Plans returned by Ask Helper follow request-kinds.js:
//   1. What you will do (numbered steps)
//   2. What it affects
//   3. Anything you need to know first
//
// extractPlanSteps() handles all common shapes LLMs produce:
//   - A "## What I will do" / "### Steps" / "**Plan**" heading followed by numbered items
//   - A wrapper item "1. **What I will do:**" with nested steps/bullets inside it
//   - A top-level numbered list (1., 2., 3.) or checkbox list (- [ ] ...)
//
// Pure helper: zero dependencies, no I/O.

const MAX_STEPS = 12;
const MAX_TITLE = 160;
const MAX_DETAIL = 600;

const ACTION_SECTION_RE = /^(?:what\s+(?:i|we|you)\s+will\s+do|steps?(?:\s+to\s+take)?|plan|tasks?|implementation(?:\s+plan|\s+steps)?|changes?(?:\s+to\s+make)?|action\s+items?|subtasks?|approach)\b/i;
const STOP_SECTION_RE = /^(?:what\s+it\s+affects?|affected|files?\s+affected|impact|scope|risks?|questions?|anything\s+(?:i|we|you)\s+need\s+to\s+know|open\s+questions?|needs?\s+input|notes?|assumptions?|verification|how\s+to\s+check|out\s+of\s+scope)\b/i;

function cleanHeading(raw) {
  return String(raw || '')
    .replace(/^#{1,6}\s+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .replace(/^\*{1,2}|\*{1,2}$/g, '')
    .replace(/[:\s]+$/, '')
    .trim();
}

function splitTitleDetail(rawText) {
  const one = String(rawText || '').replace(/\s+/g, ' ').trim();
  // "**Short title**: longer description" or "**Short title** - longer description"
  const boldMatch = one.match(/^\*\*(.+?)\*\*\s*(?:[:—–-]\s*(.*))?$/);
  if (boldMatch) {
    const title = boldMatch[1].replace(/[:\s]+$/, '').trim().slice(0, MAX_TITLE);
    const detail = String(boldMatch[2] || '').trim().slice(0, MAX_DETAIL);
    return { title: title || one.slice(0, MAX_TITLE), detail };
  }
  const plain = one.replace(/\*\*(.+?)\*\*/g, '$1').trim();
  if (plain.length <= MAX_TITLE) return { title: plain, detail: '' };
  const cut = plain.slice(0, MAX_TITLE);
  const at = Math.max(cut.lastIndexOf(' '), MAX_TITLE - 25);
  return {
    title: `${cut.slice(0, at).trim()}…`,
    detail: plain.slice(0, MAX_DETAIL),
  };
}

function normalizeSteps(rawItems, max = MAX_STEPS) {
  const out = [];
  for (const item of rawItems) {
    if (out.length >= max) break;
    const head = String(item.head || '').trim();
    if (!head) continue;
    const { title, detail: headDetail } = splitTitleDetail(head);
    if (!title) continue;
    const extra = item.extra
      .map((l) => l.replace(/\*\*(.+?)\*\*/g, '$1').trim())
      .filter(Boolean)
      .join('\n');
    const detail = [headDetail, extra].filter(Boolean).join('\n').slice(0, MAX_DETAIL);
    const text = detail ? `${title}\n${detail}` : title;
    out.push({ index: out.length + 1, title, detail, text });
  }
  return out;
}

function parseListItems(lines, { allowBullets = false } = {}) {
  const items = [];
  let cur = null;
  let baseIndent = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const indent = (line.match(/^(\s*)/) || ['', ''])[1].replace(/\t/g, '  ').length;
    const numMatch = line.match(/^(\s*)\d+[.)]\s+(.+)$/);
    const checkMatch = line.match(/^(\s*)[-*+]\s+\[[ xX]\]\s+(.+)$/);
    const bulletMatch = allowBullets ? line.match(/^(\s*)[-*+]\s+(.+)$/) : null;
    const match = numMatch || checkMatch || bulletMatch;

    if (match && (baseIndent === null || indent <= baseIndent + 1)) {
      if (baseIndent === null) baseIndent = indent;
      if (cur) items.push(cur);
      cur = { head: match[2].trim(), extra: [] };
    } else if (cur && (indent > (baseIndent ?? 0) || match === null)) {
      if (indent > (baseIndent ?? 0) || !/^(?:---|\*\*\*)$/.test(trimmed)) {
        cur.extra.push(trimmed);
      }
    }
  }
  if (cur) items.push(cur);
  return items;
}

/** Extract the lines belonging to an explicit "What I will do / Steps / Plan" section. */
function sliceActionSection(lines) {
  let start = -1;
  let wrapperMode = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) continue;
    const isMdHeading = /^#{1,6}\s+/.test(trimmed);
    const isBoldLine = /^\*\*[^*]+\*\*:?\s*$/.test(trimmed);
    const isNumberedWrapper = /^\d+[.)]\s+\*{0,2}[A-Za-z][^*\n]*\*{0,2}:?\s*$/.test(trimmed);

    if (isMdHeading || isBoldLine || isNumberedWrapper) {
      const label = cleanHeading(trimmed);
      if (ACTION_SECTION_RE.test(label)) {
        start = i + 1;
        wrapperMode = isNumberedWrapper;
        break;
      }
    }
  }
  if (start < 0) return null;

  const collected = [];
  for (let i = start; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      collected.push(line);
      continue;
    }
    const isMdHeading = /^#{1,6}\s+/.test(trimmed);
    const isBoldStop = /^\*\*[^*]+\*\*:?\s*$/.test(trimmed) && STOP_SECTION_RE.test(cleanHeading(trimmed));
    const isWrapperStop = wrapperMode && /^\d+[.)]\s+/.test(line) && STOP_SECTION_RE.test(cleanHeading(trimmed));
    const isAnyStopHeading = isMdHeading && (STOP_SECTION_RE.test(cleanHeading(trimmed)) || !ACTION_SECTION_RE.test(cleanHeading(trimmed)));
    if (isAnyStopHeading || isBoldStop || isWrapperStop) break;
    collected.push(line);
  }
  return { lines: collected, wrapperMode };
}

/**
 * Parse a plan's Markdown reply into runnable subtasks.
 * @param {string} text
 * @param {{ max?: number }} [opts]
 * @returns {Array<{ index: number, title: string, detail: string, text: string }>}
 */
function extractPlanSteps(text, { max = MAX_STEPS } = {}) {
  const raw = String(text || '');
  if (!raw.trim()) return [];
  const lines = raw.split(/\r?\n/);

  // 1. Prefer an explicit "What I will do / Steps / Plan" section.
  const section = sliceActionSection(lines);
  if (section) {
    const nestedItems = parseListItems(section.lines, { allowBullets: true });
    if (nestedItems.length >= 2) return normalizeSteps(nestedItems, max);
  }

  // 2. Otherwise read the first top-level numbered or checkbox list before any stop heading.
  const body = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if ((/^#{1,6}\s+/.test(trimmed) || /^\*\*[^*]+\*\*:?\s*$/.test(trimmed)) && STOP_SECTION_RE.test(cleanHeading(trimmed))) {
      break;
    }
    body.push(line);
  }

  const numbered = parseListItems(body, { allowBullets: false });
  if (numbered.length >= 2) {
    const cleaned = numbered.filter((it) => !STOP_SECTION_RE.test(cleanHeading(it.head)));
    if (cleaned.length >= 2) return normalizeSteps(cleaned, max);
  }

  // 3. Fallback: top-level bullet list if it has 2+ actionable items.
  const bullets = parseListItems(body, { allowBullets: true });
  if (bullets.length >= 2) {
    const cleaned = bullets.filter((it) => !STOP_SECTION_RE.test(cleanHeading(it.head)));
    if (cleaned.length >= 2) return normalizeSteps(cleaned, max);
  }

  return [];
}

/**
 * Build the prompt for a single subtask from a decomposed plan.
 * Keeps the step title in the first 160 chars so run logs name it clearly.
 */
function buildSubtaskPrompt({ step, position, total, request, planText, parallel = false }) {
  const head = `Subtask ${position}/${total}: ${step.title}`;
  const scope = parallel
    ? 'You are running this subtask in parallel on its own branch. Focus ONLY on this subtask and keep edits scoped tightly to it.'
    : position === 1
      ? 'Carry out ONLY this first subtask of the approved plan on this branch. Later subtasks will run after you finish, so leave unrelated steps alone and commit your work.'
      : 'Carry out ONLY this subtask on this branch. Earlier subtasks have already been committed; check git status/log briefly if needed, keep changes minimal, and commit your work.';
  const detail = step.detail ? `\n\nSubtask details:\n${step.detail}` : '';
  const orig = request ? `\n\nOriginal request: ${String(request).trim().slice(0, 1500)}` : '';
  const ref = planText ? `\n\nFull plan (for context only — do ONLY subtask ${position}/${total}):\n${String(planText).trim().slice(0, 3000)}` : '';
  return `${head}\n\n${scope}${detail}${orig}${ref}`;
}

module.exports = { extractPlanSteps, buildSubtaskPrompt, MAX_STEPS };
