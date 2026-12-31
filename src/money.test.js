'use strict';

const assert = require('assert');
const money = require('./money');

function testAddGst() {
  // Test GST calculation at different rates
  assert.strictEqual(money.addGst(500, 5), 525, '5% GST on ₹5.00 should be ₹5.25');
  
  assert.strictEqual(money.addGst(500, 12), 560, '12% GST on ₹5.00 should be ₹5.60');
  
  // Test with smaller amount
  assert.strictEqual(money.addGst(100, 25), 125, '25% GST on ₹1.00 should be ₹1.25');
  
  // Test with larger amount
  assert.strictEqual(money.addGst(5000, 18), 5900, '18% GST on ₹50.00 should be ₹59.00');

  // Test error handling - negative rate
  try {
    money.addGst(100, -1);
    assert.fail('Should have thrown for negative rate');
  } catch (e) {
    if (e.constructor.name !== 'TypeError') throw e;
  }

  // Test error handling - non-numeric rate
  try {
    money.addGst(100, 'abc');
    assert.fail('Should have thrown for string rate');
  } catch (e) {
    if (e.constructor.name !== 'TypeError') throw e;
  }

  // Test error handling - infinite rate
  try {
    money.addGst(100, Infinity);
    assert.fail('Should have thrown for infinite rate');
  } catch (e) {
    if (e.constructor.name !== 'TypeError') throw e;
  }

  return true;
}

testAddGst();
console.log('money.test.js verification complete.');
