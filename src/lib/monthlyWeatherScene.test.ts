import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MONTHLY_WEATHER_SCENES,
  getCurrentMonthIndex,
  getMonthlyWeatherScene,
  normalizeMonthIndex,
  stepMonthIndex,
  type WeatherMood,
} from './monthlyWeatherScene';

test('defines all 12 unique calendar months in order', () => {
  assert.equal(MONTHLY_WEATHER_SCENES.length, 12);
  const expectedNames = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  assert.deepEqual(
    MONTHLY_WEATHER_SCENES.map((s) => s.monthName),
    expectedNames
  );
  assert.deepEqual(
    MONTHLY_WEATHER_SCENES.map((s) => s.monthIndex),
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
  );
});

test('covers sunrise, cloudy, and sunset moods across the year', () => {
  const moods = new Set<WeatherMood>(MONTHLY_WEATHER_SCENES.map((s) => s.mood));
  assert.equal(moods.has('sunrise'), true);
  assert.equal(moods.has('cloudy'), true);
  assert.equal(moods.has('sunset'), true);
});

test('normalizeMonthIndex and stepMonthIndex wrap cleanly across boundaries', () => {
  assert.equal(normalizeMonthIndex(0), 0);
  assert.equal(normalizeMonthIndex(11), 11);
  assert.equal(normalizeMonthIndex(12), 0);
  assert.equal(normalizeMonthIndex(14), 2);
  assert.equal(normalizeMonthIndex(-1), 11);
  assert.equal(normalizeMonthIndex(-13), 11);
  assert.equal(normalizeMonthIndex(Number.NaN), 0);

  assert.equal(stepMonthIndex(11, 1), 0);
  assert.equal(stepMonthIndex(0, -1), 11);
  assert.equal(stepMonthIndex(5, 2), 7);
});

test('getCurrentMonthIndex resolves month from provided Date', () => {
  assert.equal(getCurrentMonthIndex(new Date(2026, 0, 15)), 0);
  assert.equal(getCurrentMonthIndex(new Date(2026, 6, 20)), 6);
  assert.equal(getCurrentMonthIndex(new Date(2026, 11, 24)), 11);
});

test('every month exposes adaptive label contrast tokens and cloud layers', () => {
  for (const scene of MONTHLY_WEATHER_SCENES) {
    assert.ok(scene.headline.length > 0, `${scene.monthName} missing headline`);
    assert.ok(scene.clouds.length >= 3, `${scene.monthName} should have layered clouds`);
    if (scene.isDarkSky) {
      assert.equal(scene.labelTextClass, 'text-white', `${scene.monthName} dark sky needs white label`);
    } else {
      assert.equal(scene.labelTextClass, 'text-slate-900', `${scene.monthName} light sky needs dark label`);
    }
    if (scene.hasRain) {
      assert.equal(scene.mood, 'cloudy', `${scene.monthName} rain only expected on cloudy sky`);
    }
  }
  assert.equal(getMonthlyWeatherScene(11).monthName, 'December');
  assert.equal(getMonthlyWeatherScene(6).hasRain, true);
  assert.equal(getMonthlyWeatherScene(10).mood, 'sunset');
});
