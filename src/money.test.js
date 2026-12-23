'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { assertPaise, formatINR, addGst } = require('./money.js');

test('assertPaise rejects negative values', () => {
  try {
    assertPaise(-1);
    test.fail('Should reject negative values');
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
  }
});

test('assertPaise rejects non-integer values', () => {
  try {
    assertPaise(50.5);
    test.fail('Should reject non-integer values');
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
  }
});

test('formatINR formats paise correctly', () => {
  assert.equal(formatINR(100), '₹1.00');
  assert.equal(formatINR(2500), '₹25.00');
  assert.equal(formatINR(15000), '₹150.00');
});

test('addGst adds GST correctly', () => {
  // 500 paise + 18% = 500 + (500 * 18 / 100) = 500 + 90 = 590
  assert.equal(addGst(500, 18), 590);
  
  // 1000 paise + 25% = 1000 + (1000 * 25 / 100) = 1000 + 250 = 1250
  assert.equal(addGst(1000, 25), 1250);
  
  // 1000 paise + 12% = 1000 + (1000 * 12 / 100) = 1000 + 120 = 1120
  assert.equal(addGst(1000, 12), 1120);
});

test('addGst rejects invalid rate', () => {
  try {
    addGst(100, -5);
    test.fail('Should reject negative rates');
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
  }
});

test('addGst with non-number rate rejects', () => {
  try {
    addGst(100, '18');
    test.fail('Should reject string rates');
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
  }
});
