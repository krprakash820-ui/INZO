import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INZO_BRAND_LETTERS,
  SPLASH_DISPLAY_DURATION_MS,
  SPLASH_FADE_DURATION_MS,
  shouldShowStartupSplash,
} from './splashConfig';

test('shouldShowStartupSplash enables splash on normal app open', () => {
  assert.equal(shouldShowStartupSplash(''), true);
  assert.equal(shouldShowStartupSplash('?city=Bengaluru'), true);
});

test('shouldShowStartupSplash respects autostart and nosplash query params', () => {
  assert.equal(shouldShowStartupSplash('?autostart=1'), false);
  assert.equal(shouldShowStartupSplash('?city=Kota&autostart=1'), false);
  assert.equal(shouldShowStartupSplash('?nosplash=1'), false);
});

test('INZO_BRAND_LETTERS defines 4 sequential multicolor brand characters and valid timings', () => {
  assert.equal(
    INZO_BRAND_LETTERS.map((item) => item.char).join(''),
    'INZO'
  );
  assert.ok(SPLASH_DISPLAY_DURATION_MS >= 1500 && SPLASH_DISPLAY_DURATION_MS <= 4500);
  assert.ok(SPLASH_FADE_DURATION_MS >= 200 && SPLASH_FADE_DURATION_MS <= 1000);
  for (let i = 1; i < INZO_BRAND_LETTERS.length; i += 1) {
    assert.ok(INZO_BRAND_LETTERS[i].delayMs > INZO_BRAND_LETTERS[i - 1].delayMs);
  }
});
