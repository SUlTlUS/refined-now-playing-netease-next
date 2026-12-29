const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const ts = require('typescript');

function load(file, globals = {}) {
	const source = readFileSync(resolve(__dirname, '../src', file), 'utf8');
	const output = ts.transpile(source, { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS });
	const exports = {};
	new Function('exports', ...Object.keys(globals), output)(exports, ...Object.values(globals));
	return exports;
}

const { parseLyric, parsePureLyric } = load('liblyric/index.ts');
const credit = JSON.stringify({ c: [{ tx: '编曲: ' }, { tx: '甲', li: 'avatar', or: 'orpheus://link' }] });

test('#22 artist links only accept positive IDs and navigate via NCM v3 history', () => {
	const pushed = [];
	const history = {
		location: { pathname: '/settings', search: '', hash: '' },
		push(entry) {
			pushed.push(entry);
			this.location = typeof entry === 'string'
				? { pathname: entry, search: '', hash: '' }
				: entry;
		},
	};
	const deepFiber = { memoizedProps: { value: { history } } };
	const root = {
		current: {
			memoizedProps: {},
			child: {
				memoizedProps: {},
				child: {
					memoizedProps: {},
					child: {
						memoizedProps: {},
						child: deepFiber,
					},
				},
			},
		},
	};
	const document = { getElementById: () => ({ _reactRootContainer: { _internalRoot: root } }) };
	const { getArtistHref, getNCMHistory, navigateToArtist } = load('ncm-compat.js', { document });
	assert.equal(getArtistHref({ id: 123 }), '#/m/artist/?id=123');
	for (const id of ['', null, '0', '12&other=1']) {
		assert.equal(getArtistHref({ id }), '');
		assert.equal(navigateToArtist({ id, name: 'Bad' }), false);
	}
	assert.equal(getNCMHistory(), history);
	assert.equal(navigateToArtist({ id: '47614811', name: '理芽' }), true);
	assert.deepEqual(pushed, [{
		pathname: '/userDetail/artist/47614811',
		search: '',
		state: { resource: { id: '47614811', name: '理芽' }, resourceType: 'artist' },
	}]);
	assert.equal(history.location.pathname, '/userDetail/artist/47614811');
});

test('#22 navigateToArtist returns false when history ignores push or is absent', () => {
	const ignoredHistory = {
		location: { pathname: '/' },
		push() {},
	};
	const docWithIgnored = {
		getElementById: () => ({
			_reactRootContainer: { _internalRoot: { current: { memoizedProps: { history: ignoredHistory } } } },
		}),
	};
	assert.equal(load('ncm-compat.js', { document: docWithIgnored }).navigateToArtist({ id: 42 }), false);
	const docWithoutRoot = { getElementById: () => null };
	assert.equal(load('ncm-compat.js', { document: docWithoutRoot }).navigateToArtist({ id: 42 }), false);
});

test('#21 timed, untimed and translated credits only include text', () => {
	assert.equal(parsePureLyric(credit).at(-1).lyric, '编曲: 甲');
	const lines = parseLyric('[00:01]' + credit + '\n[00:02]下一行', '[00:01]' + credit);
	assert.equal(lines[0].time, 1000);
	assert.equal(lines[0].originalLyric, '编曲: 甲');
	assert.equal(lines[0].translatedLyric, '编曲: 甲');
	assert.equal(parsePureLyric('[00:00]{ordinary text}')[0].lyric, '{ordinary text}');
});

test('#21 YRC preserves timestamps and word timing after a credit', () => {
	const meta = JSON.stringify({ ...JSON.parse(credit), t: 0 });
	const lines = parseLyric(meta + '\n[00:02]下一行', '', '', meta + '\n[2000,500](2000,500,0)下一行');
	assert.equal(lines[0].originalLyric, '编曲: 甲');
	assert.equal(lines[1].dynamicLyric[0].time, 2000);
	assert.equal(parseLyric('', '', '', '[0,500](0,500,0)' + credit)[0].originalLyric, '编曲: 甲');
});

test('#20 #12 stale storage cannot undo volume events and dragging wins', () => {
	let volume = 0.2, poll, notify, dragging = false;
	const received = [];
	const api = load('ncm-compat.js', {
		document: { getElementById: () => null },
		localStorage: { getItem: () => JSON.stringify({ volume }) },
		window: {
			addEventListener() {}, removeEventListener() {},
			setInterval(fn) { poll = fn; }, clearInterval() { poll = null; },
		},
		channel: { registerCall(name, fn) { notify = fn; } },
	});
	const unsubscribe = api.subscribeVolume(value => received.push(value), () => dragging);
	notify('', 0, 0, 0.75);
	poll();
	dragging = true;
	notify(0.1);
	dragging = false;
	volume = 65;
	poll();
	notify({ volume: 0 });
	assert.deepEqual(received, [0.75, 0.65, 0]);
	unsubscribe();
	notify(0.9);
	assert.equal(poll, null);
	assert.equal(received.length, 3);
});

test('volume reads and live-syncs from NCM 3.1.46 Redux playing.playingVolume', () => {
	const playing = { playingVolume: 0.35 };
	const listeners = new Set();
	const store = {
		getState: () => ({ playing }),
		subscribe(fn) {
			listeners.add(fn);
			return () => listeners.delete(fn);
		},
	};
	const root = { current: { memoizedProps: { store } } };
	const doc = { getElementById: () => ({ _reactRootContainer: { _internalRoot: root } }) };
	const received = [];
	let dragging = false;
	const api = load('ncm-compat.js', {
		document: doc,
		window: { addEventListener() {}, removeEventListener() {}, setInterval() { return 1; }, clearInterval() {} },
		channel: { registerCall() {} },
	});
	assert.equal(api.getCurrentVolumeFromPlayer(), 0.35);
	assert.equal(api.getInitialVolume(), 0.35);
	const unsubscribe = api.subscribeVolume(value => received.push(value), () => dragging);
	playing.playingVolume = 0.8;
	listeners.forEach(fn => fn());
	dragging = true;
	playing.playingVolume = 0.1;
	listeners.forEach(fn => fn());
	dragging = false;
	playing.playingVolume = 0;
	listeners.forEach(fn => fn());
	assert.deepEqual(received, [0.8, 0]);
	unsubscribe();
	playing.playingVolume = 0.5;
	listeners.forEach(fn => fn());
	assert.deepEqual(received, [0.8, 0]);
});

test('#19 quality updates from current playback, matching NCM 3.1.46 tiers', () => {
	const playing = {};
	const store = { getState: () => ({ playing }), subscribe() {} };
	const root = { current: { memoizedProps: { store } } };
	const document = { getElementById: () => ({ _reactRootContainer: { _internalRoot: root } }) };
	const api = load('ncm-compat.js', { document });
	for (const [raw, expected] of [
		[64, 'normal'],
		[128, 'normal'],
		[192, 'normal'],
		['64acc', 'normal'],
		['standard', 'normal'],
		['higher', 'normal'],
		[320000, 'high'],
		['exhigh', 'high'],
		[999, 'lossless'],
		['lossless', 'lossless'],
		['loseless', 'lossless'],
		[1999, 'hires'],
		['hires', 'hires'],
		[2999, 'dolbyatmos'],
		['dolby', 'dolbyatmos'],
		[3999, 'jyeffect'],
		['jyeffect', 'jyeffect'],
		[4999, 'jymaster'],
		['jymaster', 'jymaster'],
		[5999, 'sky'],
		['sky', 'sky'],
		[6999, 'vivid'],
		['vivid', 'vivid'],
		[9999, null],
		[null, null],
		['unknown', null],
	]) {
		playing.resourcePlayingQuality = raw;
		assert.equal(api.getCurrentAudioQuality(), expected);
	}
	playing.resourcePlayingEnvSound = 'sky';
	assert.equal(api.getCurrentAudioQuality(), 'sky');
	playing.resourcePlayingEnvSound = 'dolby';
	assert.equal(api.getCurrentAudioQuality(), 'dolbyatmos');
	playing.resourcePlayingEnvSound = '';
	playing.resourceType = 'track';
	playing.curPlaying = { track: { privilege: { cloudSong: 1 } } };
	assert.equal(api.getCurrentAudioQuality(), 'cloud');
	playing.trackFileType = 'local';
	assert.equal(api.getCurrentAudioQuality(), 'local');
});

test('#13 minimizeWindow and maximizeWindow dispatch NCM v3 window actions', () => {
	const dispatched = [];
	const app = { isMaxWindow: false };
	const store = {
		getState: () => ({ app }),
		subscribe() {},
		dispatch(action) { dispatched.push(action); },
	};
	const root = { current: { memoizedProps: { store } } };
	const docWithStore = { getElementById: () => ({ _reactRootContainer: { _internalRoot: root } }) };
	const api = load('ncm-compat.js', { document: docWithStore });
	assert.equal(api.minimizeWindow(), true);
	assert.equal(api.maximizeWindow(), true);
	app.isMaxWindow = true;
	assert.equal(api.isWindowMaximized(), true);
	assert.equal(api.maximizeWindow(), true);
	assert.deepEqual(dispatched, [
		{ type: 'app/minimizeWindow' },
		{ type: 'app/maximizeWindow' },
		{ type: 'app/restoreWindow' },
	]);
	const noStoreApi = load('ncm-compat.js', { document: { getElementById: () => null } });
	assert.equal(noStoreApi.minimizeWindow(), false);
	assert.equal(noStoreApi.maximizeWindow(), false);
});

test('progress sync dispatches playing/setPlayingPosition and reads footer DOM', () => {
	const dispatched = [];
	const playing = { freeTrialInfo: { start: 10 } };
	const store = {
		getState: () => ({ playing }),
		subscribe() {},
		dispatch(action) { dispatched.push(action); },
	};
	const root = { current: { memoizedProps: { store } } };
	let footer = {
		querySelector: (sel) => {
			if (sel.includes('StyledSliderContainer')) {
				return { getAttribute: () => '--track-precent:25%;' };
			}
			return null;
		},
		querySelectorAll: () => [],
	};
	const document = {
		getElementById: () => ({ _reactRootContainer: { _internalRoot: root } }),
		querySelector: (sel) => (sel === 'footer' ? footer : null),
	};
	const api = load('ncm-compat.js', { document });
	assert.equal(api.seekPlayingPosition(60), true);
	assert.deepEqual(dispatched, [{ type: 'playing/setPlayingPosition', payload: { duration: 50 } }]);
	playing.freeTrialInfo = null;
	assert.equal(api.seekPlayingPosition(42), true);
	assert.deepEqual(dispatched.at(-1), { type: 'playing/setPlayingPosition', payload: { duration: 42 } });
	assert.equal(api.getCurrentProgressFromDom(200), 50);
	footer = {
		querySelector: () => null,
		querySelectorAll: () => [{ children: [], textContent: '00:57 / 03:36' }],
	};
	assert.equal(api.getCurrentProgressFromDom(216), 57);
});

test('subscribeSeek intercepts audioplayer.seek calls and unsubscribes cleanly', () => {
	const received = [];
	const channel = { call() {} };
	const window = { legacyNativeCmder: { _envAdapter: { callAdapter() {} } } };
	const api = load('ncm-compat.js', { channel, window });
	const unsubscribe = api.subscribeSeek((seconds, songId) => received.push([seconds, songId]));
	channel.call('audioplayer.seek', () => {}, ['503853911', '503853911|seek|abc', 72.5]);
	window.legacyNativeCmder._envAdapter.callAdapter('audioplayer.seek', () => {}, ['503853911', 'cmd', 95]);
	channel.call('audioplayer.setVolume', () => {}, ['', '', 0.5]);
	unsubscribe();
	channel.call('audioplayer.seek', () => {}, ['503853911', 'cmd', 120]);
	assert.deepEqual(received, [[72.5, '503853911'], [95, '503853911']]);
});

test('#3 both progress consumers share one channel.registerCall slot without clobbering websdk', () => {
	let legacyCalled = false;
	const registered = new Map();
	const channel = {
		registerCall: (eventName, fn) => registered.set(eventName, fn),
	};
	const bridge = {
		appendRegisterCall: () => { legacyCalled = true; },
		removeRegisterCall: () => { legacyCalled = true; },
	};
	const api = load('ncm-compat.js', { channel, window: { legacyNativeCmder: bridge } });
	const events = [];
	const args = ['PlayProgress', 'audioplayer'];
	const a = api.appendRegisterCall(...args, () => events.push('a'));
	const b = api.appendRegisterCall(...args, () => events.push('b'));
	assert.equal(legacyCalled, false);
	assert.equal(registered.size, 1);
	registered.get('audioplayer.onPlayProgress')();
	assert.deepEqual(events, ['a', 'b']);
	api.removeRegisterCall(...args, a);
	registered.get('audioplayer.onPlayProgress')();
	assert.deepEqual(events, ['a', 'b', 'b']);
	api.removeRegisterCall(...args, b);
	registered.get('audioplayer.onPlayProgress')();
	assert.deepEqual(events, ['a', 'b', 'b']);
});

test('#11 isRnpLyricPageOpen returns false when document is hidden', () => {
	const classes = new Set(['rnp-lyric-page-open']);
	const document = {
		hidden: false,
		body: { classList: { contains: (name) => classes.has(name) } },
	};
	const React = { useEffect() {}, useState: (init) => [init, () => {}] };
	const { isRnpLyricPageOpen } = load('rnp-page-state.js', { document, React });
	assert.equal(isRnpLyricPageOpen(), true);
	document.hidden = true;
	assert.equal(isRnpLyricPageOpen(), false);
	document.hidden = false;
	classes.delete('rnp-lyric-page-open');
	assert.equal(isRnpLyricPageOpen(), false);
});

test('#5 #10 switching tracks rejects late lyrics and allows the line version', async () => {
	const window = new EventTarget();
	const document = new EventTarget();
	const timers = new Set();
	const schedule = fn => { timers.add(fn); return fn; };
	window.setTimeout = schedule;
	const flush = async () => {
		while (timers.size) {
			const [fn] = timers;
			timers.delete(fn);
			await fn();
		}
	};
	let song = '1', onTrack, preferLine = false;
	const api = {
		getPlayingSongId: () => song,
		getNCMStore: () => ({ subscribe(fn) { onTrack = fn; return () => { onTrack = null; }; } }),
		appendRegisterCall() {},
		fetchLyricsBySongId: async () => null,
	};
	const modules = {
		'./liblyric/index.ts': { parseLyric },
		'./local-lyrics.js': {},
		'./ncm-compat.js': api,
		'./utils.js': { getSetting: () => preferLine, cyrb53: text => text },
	};
	load('lyric-provider.js', {
		window, document, require: name => modules[name], setTimeout: schedule,
		clearTimeout: fn => timers.delete(fn),
		CustomEvent: class extends Event { constructor(name, init) { super(name); this.detail = init.detail; } },
	});
	window.dispatchEvent(new Event('rnp-lyric-page-opened'));
	window.onProcessLyrics('[00:01]上一首', song);
	await flush();
	assert.equal(window.currentLyrics.songId, '1');
	song = '2';
	onTrack();
	assert.equal(window.currentLyrics.lyrics.length, 0);
	window.onProcessLyrics({ lrc: { lyric: '[00:01]逐行' }, yrc: { lyric: '[1000,500](1000,500,0)逐字' } }, song);
	window.onProcessLyrics('[00:01]上一首', '1');
	await flush();
	assert.equal(window.currentLyrics.lyrics[0].originalLyric, '逐字');
	preferLine = true;
	document.dispatchEvent(new Event('rnp-lyric-format-changed'));
	await flush();
	assert.equal(window.currentLyrics.lyrics[0].originalLyric, '逐行');
	window.dispatchEvent(new Event('rnp-lyric-page-closed'));
	assert.equal(onTrack, null);
});

test('computeFlipDeltas deduplicates parent/child moves and marks newly visible elements as enter', () => {
	const { computeFlipDeltas } = load('layout-transition.js');
	const parent = { name: 'content' };
	const childSame = { name: 'title' };
	const childShift = { name: 'alias' };
	const hidden = { name: 'controls' };
	const newlyShown = { name: 'miniInfo' };

	const deltas = computeFlipDeltas([
		{
			el: parent,
			parentEl: null,
			first: { left: 100, top: 400, width: 300, height: 150 },
			last: { left: 100, top: 500, width: 300, height: 100 },
		},
		{
			el: childSame,
			parentEl: parent,
			first: { left: 100, top: 400, width: 300, height: 40 },
			last: { left: 100, top: 500, width: 300, height: 40 },
		},
		{
			el: childShift,
			parentEl: parent,
			first: { left: 100, top: 440, width: 300, height: 24 },
			last: { left: 100, top: 560, width: 300, height: 24 },
		},
		{
			el: hidden,
			parentEl: parent,
			first: { left: 100, top: 500, width: 300, height: 50 },
			last: { left: 0, top: 0, width: 0, height: 0 },
		},
		{
			el: newlyShown,
			parentEl: null,
			first: { left: 0, top: 0, width: 0, height: 0 },
			last: { left: 20, top: 20, width: 200, height: 48 },
		},
	]);

	assert.equal(deltas.length, 4);
	assert.deepEqual(deltas[0], { el: parent, kind: 'move', dx: 0, dy: -100 });
	assert.deepEqual(deltas[1], { el: childShift, kind: 'move', dx: 0, dy: -20 });
	assert.deepEqual(deltas[2], {
		el: hidden,
		kind: 'exit',
		dx: 0,
		dy: 0,
		rect: { left: 100, top: 500, width: 300, height: 50 },
	});
	assert.deepEqual(deltas[3], { el: newlyShown, kind: 'enter', dx: 0, dy: 0 });
});

test('isLightCoverPixels classifies bright and dark covers while ignoring transparent pixels', () => {
	const { isLightCoverPixels } = load('accent-color.js', {
		document: { createElement: () => ({ width: 0, height: 0, getContext: () => null }) },
		require: () => ({}),
		window: {},
	});
	// 2 opaque bright pixels + 2 fully transparent black pixels => light (true)
	assert.equal(isLightCoverPixels(new Uint8ClampedArray([
		240, 235, 250, 255,
		220, 230, 240, 255,
		0, 0, 0, 0,
		0, 0, 0, 0,
	])), true);
	// 2 opaque dark pixels => dark (false)
	assert.equal(isLightCoverPixels(new Uint8ClampedArray([
		25, 30, 45, 255,
		40, 42, 60, 255,
	])), false);
	// All transparent => defaults to false (dark)
	assert.equal(isLightCoverPixels(new Uint8ClampedArray([
		255, 255, 255, 0,
	])), false);
});
