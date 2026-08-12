import assert from 'node:assert/strict';
import test from 'node:test';

import { GaugeCalculator } from './calculator';

test('routes documented field calculation commands', () => {
  assert.equal(GaugeCalculator.route('/offset 12 12').result?.value, 24);
  assert.equal(GaugeCalculator.route('/rolling 12 6 8').type, 'rolling_offset');
  assert.equal(GaugeCalculator.route('/takeout 6 90').result?.value, 7.5);
  assert.equal(GaugeCalculator.route('/convert 45 psi ft-head').result?.value, 103.95);
  assert.equal(GaugeCalculator.route('/torque 3/4 8').result?.value, 260);
  assert.equal(GaugeCalculator.route('/flange 6 300').result?.value, 270);
});

test('rejects incomplete commands instead of inserting example values', () => {
  assert.equal(GaugeCalculator.route('/offset').type, 'error');
  assert.equal(GaugeCalculator.route('/rolling').type, 'error');
  assert.equal(GaugeCalculator.route('/takeout').type, 'error');
  assert.equal(GaugeCalculator.route('/flange').type, 'error');
});
