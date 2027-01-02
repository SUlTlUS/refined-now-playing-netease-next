import test from 'node:test';
import assert from 'node:assert/strict';
import { createNcmSystemThemeController } from '../src/ncm-system-theme.js';

function createFakeSettings(initial = {}) {
	const store = new Map(Object.entries(initial));
	return {
		store,
		getSetting(key, fallback = '') {
			if (!store.has(key)) return fallback;
			const v = store.get(key);
			if (v === 'true') return true;
			if (v === 'false') return false;
			return v;
		},
		setSetting(key, value) {
			store.set(key, String(value));
		},
	};
}

function createFakeMql(initialDark = false) {
	const listeners = new Set();
	return {
		matches: initialDark,
		addEventListener(type, fn) {
			if (type === 'change') listeners.add(fn);
		},
		removeEventListener(type, fn) {
			if (type === 'change') listeners.delete(fn);
		},
		emit(nextDark) {
			this.matches = nextDark;
			for (const fn of [...listeners]) fn({ matches: nextDark });
		},
	};
}

test('createNcmSystemThemeController does not switch theme when disabled by default', () => {
	const settings = createFakeSettings();
	const mql = createFakeMql(true);
	const switched = [];
	const ctx = {
		theme: 'light',
		toggleTheme(next) {
			switched.push(next);
			this.theme = next;
		},
	};

	const ctrl = createNcmSystemThemeController({
		getSetting: settings.getSetting,
		setSetting: settings.setSetting,
		getThemeContext: () => ctx,
		matchMedia: () => mql,
	});

	const cfg = ctrl.init();
	assert.deepEqual(cfg, {
		enabled: false,
		lightTheme: 'light',
		darkTheme: 'dark',
		systemDark: true,
	});
	assert.deepEqual(switched, []);
	mql.emit(false);
	assert.deepEqual(switched, []);
	ctrl.dispose();
});

test('createNcmSystemThemeController switches NCM theme on init and system scheme changes', () => {
	const settings = createFakeSettings({
		'ncm-auto-theme-enabled': 'true',
		'ncm-auto-theme-light': 'red',
		'ncm-auto-theme-dark': 'dark',
	});
	const mql = createFakeMql(false);
	const switched = [];
	const ctx = {
		theme: 'light',
		toggleTheme(next) {
			switched.push(next);
			this.theme = next;
		},
	};

	const ctrl = createNcmSystemThemeController({
		getSetting: settings.getSetting,
		setSetting: settings.setSetting,
		getThemeContext: () => ctx,
		matchMedia: () => mql,
	});

	const updates = [];
	const unsub = ctrl.subscribe((snap) => updates.push(snap));

	ctrl.init();
	assert.equal(ctx.theme, 'red');
	assert.deepEqual(switched, ['red']);

	mql.emit(true);
	assert.equal(ctx.theme, 'dark');
	assert.deepEqual(switched, ['red', 'dark']);

	mql.emit(false);
	assert.equal(ctx.theme, 'red');
	assert.deepEqual(switched, ['red', 'dark', 'red']);
	assert.ok(updates.length >= 3);

	unsub();
	ctrl.dispose();
});

test('updateConfig persists settings, switches immediately, and avoids redundant toggles', () => {
	const settings = createFakeSettings();
	const mql = createFakeMql(false);
	const switched = [];
	const ctx = {
		theme: 'light',
		toggleTheme(next) {
			switched.push(next);
			this.theme = next;
		},
	};

	const ctrl = createNcmSystemThemeController({
		getSetting: settings.getSetting,
		setSetting: settings.setSetting,
		getThemeContext: () => ctx,
		matchMedia: () => mql,
	});

	ctrl.init();

	ctrl.updateConfig({ enabled: true });
	assert.deepEqual(switched, []);
	assert.equal(settings.store.get('ncm-auto-theme-enabled'), 'true');
	assert.equal(settings.store.get('ncm-auto-theme-light'), 'light');
	assert.equal(settings.store.get('ncm-auto-theme-dark'), 'dark');

	ctrl.updateConfig({ lightTheme: 'red' });
	assert.equal(ctx.theme, 'red');
	assert.equal(settings.store.get('ncm-auto-theme-light'), 'red');
	assert.deepEqual(switched, ['red']);

	assert.equal(ctrl.applyNow(), true);
	assert.deepEqual(switched, ['red']);

	ctrl.dispose();
});
