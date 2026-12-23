'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { extractPlanSteps, buildSubtaskPrompt } = require('./plan-tasks');

test('extracts numbered steps from an explicit "What I will do" section and stops at "What it affects"', () => {
  const plan = `
## 1. What I will do
1. **Validate email input**: Reject empty or malformed email strings in signup.js.
2. **Show inline error**: Display a friendly message in signup.html.
3. Add unit tests covering empty, invalid, and valid emails.

## 2. What it affects
1. signup.js
2. signup.html
3. signup.test.js

## 3. Anything you need to know first
1. Should plus-addressed emails be allowed?
`;
  const steps = extractPlanSteps(plan);
  assert.equal(steps.length, 3);
  assert.deepEqual(
    steps.map((s) => s.title),
    ['Validate email input', 'Show inline error', 'Add unit tests covering empty, invalid, and valid emails.']
  );
  assert.equal(steps[0].detail, 'Reject empty or malformed email strings in signup.js.');
  assert.equal(steps[0].index, 1);
  assert.equal(steps[2].index, 3);
});

test('extracts nested bullets under a numbered "1. What I will do:" wrapper', () => {
  const plan = `
1. **What I will do:**
   - Add pagination limit validation to api.js
   - Update UI controls in list.js
   - Add tests for page=0 and page=-1
2. **What it affects:**
   - api.js and list.js
3. **Anything you need to know first:**
   - None.
`;
  const steps = extractPlanSteps(plan);
  assert.equal(steps.length, 3);
  assert.equal(steps[0].title, 'Add pagination limit validation to api.js');
  assert.equal(steps[1].title, 'Update UI controls in list.js');
  assert.equal(steps[2].title, 'Add tests for page=0 and page=-1');
});

test('extracts plain top-level numbered lists and checkbox lists, ignores single-item or empty text', () => {
  assert.deepEqual(extractPlanSteps(''), []);
  assert.deepEqual(extractPlanSteps('Just a paragraph with no steps.'), []);
  assert.deepEqual(extractPlanSteps('1. Only one item'), []);

  const checkboxes = `
- [ ] First task
- [ ] Second task
  with extra detail
`;
  const steps = extractPlanSteps(checkboxes);
  assert.equal(steps.length, 2);
  assert.equal(steps[1].title, 'Second task');
  assert.equal(steps[1].detail, 'with extra detail');
});

test('caps extracted steps at max and stops before Risk/Question headings', () => {
  const many = Array.from({ length: 15 }, (_, i) => `${i + 1}. Step number ${i + 1}`).join('\n');
  assert.equal(extractPlanSteps(many).length, 12);
  assert.equal(extractPlanSteps(many, { max: 4 }).length, 4);

  const withRisks = `
1. Update config loader
2. Add validation test

**Risks**
1. Old configs may need defaults
`;
  assert.deepEqual(
    extractPlanSteps(withRisks).map((s) => s.title),
    ['Update config loader', 'Add validation test']
  );
});

test('buildSubtaskPrompt puts subtask title first and scopes execution', () => {
  const p = buildSubtaskPrompt({
    step: { index: 2, title: 'Add unit tests', detail: 'Cover edge cases.' },
    position: 2,
    total: 3,
    request: 'Fix signup form',
    planText: '1. Fix\n2. Test\n3. Docs',
    parallel: false,
  });
  assert.match(p, /^Subtask 2\/3: Add unit tests/);
  assert.match(p, /ONLY this subtask/);
  assert.match(p, /Cover edge cases\./);
  assert.match(p, /Original request: Fix signup form/);

  const parallel = buildSubtaskPrompt({
    step: { index: 1, title: 'Update API', detail: '' },
    position: 1,
    total: 2,
    parallel: true,
  });
  assert.match(parallel, /in parallel on its own branch/);
});
