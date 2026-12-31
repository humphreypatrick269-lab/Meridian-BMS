import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PREFERENCES,
  getChartPalette,
  getPrefsStorageKey,
  resolveBackgroundStyle,
  resolveThemeMode,
  sanitizePreferences,
} from './theme.ts';

test('sanitizePreferences falls back safely for invalid values', () => {
  assert.deepEqual(sanitizePreferences(null), DEFAULT_PREFERENCES);
  assert.deepEqual(sanitizePreferences('bad'), DEFAULT_PREFERENCES);

  const sanitized = sanitizePreferences({
    theme: 'neon',
    accent: 'burgundy',
    density: 'compact',
    textScale: 'huge',
    sidebarMode: 'collapsed',
    sidebarCollapsed: 'yes',
    motion: 'reduced',
    background: 'deep_charcoal',
  });

  assert.equal(sanitized.theme, DEFAULT_PREFERENCES.theme);
  assert.equal(sanitized.accent, 'burgundy');
  assert.equal(sanitized.density, 'compact');
  assert.equal(sanitized.textScale, DEFAULT_PREFERENCES.textScale);
  assert.equal(sanitized.sidebarMode, 'collapsed');
  assert.equal(sanitized.sidebarCollapsed, DEFAULT_PREFERENCES.sidebarCollapsed);
  assert.equal(sanitized.motion, 'reduced');
  assert.equal(sanitized.background, 'deep_charcoal');
});

test('resolveThemeMode honors system preference and explicit modes', () => {
  assert.equal(resolveThemeMode('light', true), 'light');
  assert.equal(resolveThemeMode('dark', false), 'dark');
  assert.equal(resolveThemeMode('system', true), 'dark');
  assert.equal(resolveThemeMode('system', false), 'light');
});

test('resolveBackgroundStyle protects contrast across light and dark modes', () => {
  assert.equal(resolveBackgroundStyle('deep_charcoal', 'light'), 'warm_paper');
  assert.equal(resolveBackgroundStyle('graphite', 'light'), 'warm_paper');
  assert.equal(resolveBackgroundStyle('clean_white', 'light'), 'clean_white');

  assert.equal(resolveBackgroundStyle('warm_paper', 'dark'), 'graphite');
  assert.equal(resolveBackgroundStyle('soft_neutral', 'dark'), 'graphite');
  assert.equal(resolveBackgroundStyle('deep_charcoal', 'dark'), 'deep_charcoal');
});

test('getPrefsStorageKey isolates preferences per user account', () => {
  const guest = getPrefsStorageKey(null);
  const userA = getPrefsStorageKey('uid_alpha');
  const userB = getPrefsStorageKey('uid_beta');

  assert.notEqual(guest, userA);
  assert.notEqual(userA, userB);
  assert.ok(userA.endsWith(':uid_alpha'));
  assert.ok(guest.endsWith(':guest'));
});

test('getChartPalette reflects active theme and accent swatch', () => {
  const lightCopper = getChartPalette('light', 'copper');
  const darkBurgundy = getChartPalette('dark', 'burgundy');

  assert.equal(lightCopper.primary, '#A96940');
  assert.equal(lightCopper.tooltipBg, '#FFFFFF');
  assert.equal(darkBurgundy.primary, '#C98290');
  assert.equal(darkBurgundy.tooltipBg, '#282721');
  assert.notEqual(lightCopper.grid, darkBurgundy.grid);
});
