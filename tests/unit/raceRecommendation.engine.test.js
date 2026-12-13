const assert = require('node:assert/strict');
const { test } = require('node:test');
const { buildRaceRecommendation } = require('../../src/services/health/raceRecommendation.engine');

// 2026-06-10 12:00 UTC+8 (Wednesday); current week Monday = 2026-06-08 00:00 UTC+8 (2026-06-07T16:00:00.000Z)
const FIXED_NOW = new Date('2026-06-10T04:00:00.000Z');

test('returns empty distanceBuckets when fewer than 3 valid runs exist in completed 8 weeks', () => {
  const result = buildRaceRecommendation(
    [
      { startedAt: '2026-06-01T00:00:00.000Z', distanceKm: 6, durationMin: 35 },
      { startedAt: '2026-06-03T00:00:00.000Z', distanceKm: 5, durationMin: 30 },
      // Current week (2026-06-09) must be excluded from completed weeks
      { startedAt: '2026-06-09T00:00:00.000Z', distanceKm: 25, durationMin: 140 },
      // Too short (<1 km) must be excluded
      { startedAt: '2026-05-28T00:00:00.000Z', distanceKm: 0.8, durationMin: 12 },
    ],
    { weeks: 8, now: FIXED_NOW },
  );

  assert.deepEqual(result.distanceBuckets, []);
  assert.deepEqual(result.basis, { weeks: 8, avgWeeklyKm: 1.4, longestRunKm: 6 });
  assert.match(result.message, /2 筆有效跑步紀錄/);
});

test('recommends K6_10 and K11_21 when avgWeeklyKm >= 18 and longestRunKm >= 10', () => {
  // 16 runs * 11 km = 176 km over 8 completed weeks -> avg 22.0 km/w, longest 12.3 km
  const runs = Array.from({ length: 15 }, (_, idx) => ({
    startedAt: new Date(Date.parse('2026-06-05T00:00:00.000Z') - idx * 3 * 86400000).toISOString(),
    distanceKm: 11,
    durationMin: 60,
  }));
  runs.push({ startedAt: '2026-06-06T00:00:00.000Z', distanceKm: 12.3, durationMin: 68 });

  const result = buildRaceRecommendation(runs, { weeks: 8, now: FIXED_NOW });

  assert.deepEqual(result.distanceBuckets, ['K6_10', 'K11_21']);
  assert.equal(result.basis.weeks, 8);
  assert.equal(result.basis.avgWeeklyKm, 22.2);
  assert.equal(result.basis.longestRunKm, 12.3);
  assert.match(result.message, /10K～半馬/);
});

test('requires both avgWeeklyKm and longestRunKm thresholds to advance tier', () => {
  // High weekly volume (40 km/w = 320 km total) via many 8 km runs, but longestRunKm is only 8 km (< 10 km)
  // Should match LE_5K + K6_10 (avg >= 8 && longest >= 5), NOT K11_21 or K22_42
  const runs = Array.from({ length: 40 }, (_, idx) => ({
    startedAt: new Date(Date.parse('2026-06-06T00:00:00.000Z') - idx * 86400000).toISOString(),
    distanceKm: 8,
    durationMin: 45,
  }));

  const result = buildRaceRecommendation(runs, { weeks: 8, now: FIXED_NOW });

  assert.deepEqual(result.distanceBuckets, ['LE_5K', 'K6_10']);
  assert.equal(result.basis.avgWeeklyKm, 40);
  assert.equal(result.basis.longestRunKm, 8);
});

test('recommends K22_42 and ULTRA for high-volume marathoners', () => {
  const runs = Array.from({ length: 24 }, (_, idx) => ({
    startedAt: new Date(Date.parse('2026-06-06T00:00:00.000Z') - idx * 2 * 86400000).toISOString(),
    distanceKm: idx === 0 ? 32 : 20,
    durationMin: 120,
  }));

  const result = buildRaceRecommendation(runs, { weeks: 8, now: FIXED_NOW });

  assert.deepEqual(result.distanceBuckets, ['K22_42', 'ULTRA']);
  assert.equal(result.basis.longestRunKm, 32);
  assert.match(result.message, /全馬～超馬/);
});

test('enforces exact Asia/Taipei Monday 00:00 boundary for completed weeks', () => {
  // Current week Monday 00:00 UTC+8 = 2026-06-07T16:00:00.000Z
  // 2026-06-07T15:59:59.999Z is Sunday 23:59:59.999 UTC+8 -> included
  // 2026-06-07T16:00:00.000Z is Monday 00:00:00.000 UTC+8 -> excluded
  const result = buildRaceRecommendation(
    [
      { startedAt: '2026-06-01T00:00:00.000Z', distanceKm: 5, durationMin: 30 },
      { startedAt: '2026-06-03T00:00:00.000Z', distanceKm: 5, durationMin: 30 },
      { startedAt: '2026-06-07T15:59:59.999Z', distanceKm: 6, durationMin: 35 },
      { startedAt: '2026-06-07T16:00:00.000Z', distanceKm: 30, durationMin: 160 },
    ],
    { weeks: 8, now: FIXED_NOW },
  );

  assert.deepEqual(result.distanceBuckets, ['LE_5K']);
  assert.equal(result.basis.longestRunKm, 6);
});
