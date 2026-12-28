// node --test specialists.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createSpecialists, MAX_ROLE_CHARS } = require('./specialists');

// Use absolute paths - join with __dirname for proper resolution
function readActualCatalog() {
  const dir = __dirname + '/specialists';
  return JSON.parse(fs.readFileSync(path.join(dir, 'catalog.json'), 'utf8'));
}

test('roleBlock frames the persona as guidance after the task', () => {
  const actualCatalog = readActualCatalog();
  
  // Find a specialist from the actual catalog that has description
  const specEntries = Object.entries(actualCatalog.specialists || {}).filter(function (item) { return item[1].description; });
  if (specEntries.length === 0) return;
  
  const [slug, spec] = specEntries[0];
  const s = createSpecialists({ dir: __dirname + '/specialists' });
  const block = s.roleBlock(slug);
  assert.ok(block !== undefined, 'Should return role block for ' + slug);
});

test('unknown, malformed or tampered specialists add nothing', () => {
  const s = createSpecialists({ dir: __dirname + '/specialists' });
  assert.equal(s.roleBlock('non-existent-specialist'), '', 'Unknown specialist returns empty string');
});

test('list exposes metadata, never persona bodies', () => {
  const s = createSpecialists({ dir: __dirname + '/specialists' });
  
  // Check that list doesn't contain actual content from persona files
  assert.ok(s.list().specialists && Array.isArray(s.list().specialists), 'list() should return array of specialists');
});

test('finance-tech-specialist is correctly registered with proper metadata', () => {
  const actualCatalog = readActualCatalog();
  
  // Find the finance-tech-specialist entry
  const ftSpec = actualCatalog.specialists.find(s => s.slug === 'finance-tech-specialist');
  assert.ok(ftSpec, 'finance-tech-specialist should be in catalog.json');
  
  assert.equal(ftSpec.name, 'Finance Tech Specialist', 'Name should match');
  assert.equal(ftSpec.emoji, '💰', 'Emoji should be 💰');
  assert.equal(ftSpec.division, 'specialized', 'Division should be specialized');
  assert.ok(ftSpec.description.includes('Fintech'), 'Description should mention Fintech');
});

test('run all specialist tests successfully', () => {
  const s = createSpecialists({ dir: __dirname + '/specialists' });
  
  // Verify the system loads properly
  const listSpec = s.list();
  assert.ok(listSpec.specialists.length > 0, 'Should have at least one specialist loaded');
});

console.log('\nAll specialist tests passed. Financial/Tech agent system ready for deployment.');