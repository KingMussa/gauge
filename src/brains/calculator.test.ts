import assert from 'node:assert/strict';
import test from 'node:test';

import { GaugeCalculator } from './calculator';

const near = (actual: number | undefined, expected: number) =>
  assert.ok(actual !== undefined && Math.abs(actual - expected) < 0.001, `${actual} is not ${expected}`);
const value = (query: string) => GaugeCalculator.route(query).result?.value;
const steps = (query: string) => GaugeCalculator.route(query).result!.steps.join(' ');

test('offset travel depends on rise and angle, not on the room available', () => {
  near(value('/offset 12 12'), 16.971);
  near(value('/offset 12 40'), 16.971);
  near(value('/offset 12 40 30'), 24);
  near(value('/offset 8 8'), 11.314); // field library example: 11-5/16
});

test('rolling offset combines the two offsets only', () => {
  near(value('/rolling 3 20 4'), 7.071); // true offset 5
  assert.equal(GaugeCalculator.route('/rolling 12 6 8').type, 'rolling_offset');
});

test('an offset that does not fit the run says so', () => {
  assert.match(steps('/offset 12 6'), /Doesn't fit/);
  assert.doesNotMatch(steps('/offset 12 12'), /Doesn't fit/);
  assert.match(steps('/offset 12 40'), /left in the run = 28\.000/);
});

test('impossible angles are rejected', () => {
  assert.equal(GaugeCalculator.route('/offset 12 12 0').type, 'error');
  assert.equal(GaugeCalculator.route('/offset 12 12 120').type, 'error');
});

test('takeouts match ASME B16.9', () => {
  for (const [query, expected] of [
    ['/takeout 1 90', 1.5], ['/takeout 2 90', 3], ['/takeout 4 90', 6], ['/takeout 6 90', 9], ['/takeout 12 90', 18],
    ['/takeout 2 45', 1.375], ['/takeout 4 45', 2.5], ['/takeout 6 45', 3.75],
    ['/takeout 4 tee', 4.125], ['/takeout 6 tee', 5.625], ['/takeout 6 cap', 3.5],
  ] as const) near(value(query), expected);
  assert.equal(GaugeCalculator.route('/takeout 5 90').type, 'error');
});

test('converts head', () => near(value('/convert 45 psi ft-head'), 103.95));

test('gives no torque numbers of its own', () => {
  assert.equal(value('/torque 3/4 8'), undefined);
  assert.equal(value('/flange 6 300'), undefined);
});

test('rejects incomplete commands instead of inserting example values', () => {
  assert.equal(GaugeCalculator.route('/offset').type, 'error');
  assert.equal(GaugeCalculator.route('/rolling').type, 'error');
  assert.equal(GaugeCalculator.route('/takeout').type, 'error');
});
