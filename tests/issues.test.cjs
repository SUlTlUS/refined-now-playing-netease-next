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
	const dispatched = [];
	const channelCalls = [];
	const store = {
		getState: () => ({ playing }),
		dispatch(action) {
			dispatched.push(action);
			if (action?.type === 'playing/onVolumeUpdate') {
				playing.playingVolume = action.payload.playingVolume;
				listeners.forEach(fn => fn());
			}
		},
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
		channel: { registerCall() {}, call(name, cb, args) { channelCalls.push([name, args]); } },
	});
	assert.equal(api.getCurrentVolumeFromPlayer(), 0.35);
	assert.equal(api.getInitialVolume(), 0.35);
	assert.equal(api.setPlayerVolume(0), true);
	assert.deepEqual(dispatched, [{ type: 'playing/onVolumeUpdate', payload: { playingVolume: 0 } }]);
	assert.deepEqual(channelCalls, [['audioplayer.setVolume', ['', '', 0]]]);
	assert.equal(api.getCurrentVolumeFromPlayer(), 0);
	playing.playingVolume = 0.35;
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

test('#3 channel.registerCall multiplexer preserves Taskbar-Lyrics, late plugins, pre-existing nej stubs, and websdk isolation', () => {
	const originalCalls = [];
	const registeredNej = new Map();
	const registeredWebsdk = new Map();
	const channel = {
		registerCall: (eventName, fn) => {
			originalCalls.push([eventName, fn?._from ?? 'nej']);
			if (fn?._from === 'websdk') {
				registeredWebsdk.set(eventName, fn);
			} else {
				registeredNej.set(eventName, fn);
			}
		},
	};
	const events = [];
	const preExistingLoad = () => events.push('pre-load');
	const window = {
		legacyNativeCmder: {
			_envAdapter: {
				registerCallStubs: {
					'audioplayer.onLoad': { nej: preExistingLoad },
				},
			},
		},
	};
	const api = load('ncm-compat.js', { channel, window });

	// 1. Taskbar-Lyrics registers after ncm-compat.js loads, then RNPN registers
	const taskbarFn = (id, pos) => events.push(`taskbar:${id}:${pos}`);
	const rnpFn = (id, pos) => events.push(`rnp:${id}:${pos}`);
	channel.registerCall('audioplayer.onPlayProgress', taskbarFn);
	api.appendRegisterCall('PlayProgress', 'audioplayer', rnpFn);
	assert.equal(originalCalls.filter(([name, from]) => name === 'audioplayer.onPlayProgress' && from === 'nej').length, 1);
	registeredNej.get('audioplayer.onPlayProgress')('101', 12.5);
	assert.deepEqual(events, ['taskbar:101:12.5', 'rnp:101:12.5']);

	// 2. Late plugin registers after RNPN
	const laterFn = (id, pos) => events.push(`later:${id}:${pos}`);
	channel.registerCall('audioplayer.onPlayProgress', laterFn);
	events.length = 0;
	registeredNej.get('audioplayer.onPlayProgress')('101', 13.0);
	assert.deepEqual(events, ['taskbar:101:13', 'rnp:101:13', 'later:101:13']);

	// 3. Removing RNPN listener leaves other plugins receiving events
	api.removeRegisterCall('PlayProgress', 'audioplayer', rnpFn);
	events.length = 0;
	registeredNej.get('audioplayer.onPlayProgress')('101', 13.5);
	assert.deepEqual(events, ['taskbar:101:13.5', 'later:101:13.5']);

	// 4. websdk slot bypasses multiplexer
	const websdkFn = () => events.push('websdk');
	websdkFn._from = 'websdk';
	channel.registerCall('audioplayer.onPlayProgress', websdkFn);
	assert.equal(registeredWebsdk.get('audioplayer.onPlayProgress'), websdkFn);
	events.length = 0;
	registeredWebsdk.get('audioplayer.onPlayProgress')();
	assert.deepEqual(events, ['websdk']);

	// 5. Pre-existing nej stub before RNPN registers is preserved and invoked first
	const rnpLoadFn = () => events.push('rnp-load');
	api.appendRegisterCall('Load', 'audioplayer', rnpLoadFn);
	events.length = 0;
	registeredNej.get('audioplayer.onLoad')();
	assert.deepEqual(events, ['pre-load', 'rnp-load']);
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
		'./amll-ttml.js': { applyDuetMetadata: (lines) => lines },
		'./lyric-source-order.js': load('lyric-source-order.js'),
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
	assert.equal(window.currentLyrics.amend, false);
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

test('AMLL TTML parseTtmlTime handles hh:mm:ss.mmm, mm:ss.mmm, ss.mmm and ss.mmms', () => {
	const api = load('amll-ttml.js');
	assert.equal(api.parseTtmlTime('00:29.231'), 29231);
	assert.equal(api.parseTtmlTime('01:02:03.450'), 3723450);
	assert.equal(api.parseTtmlTime('12.5'), 12500);
	assert.equal(api.parseTtmlTime('3.25s'), 3250);
	assert.equal(api.parseTtmlTime(''), null);
	assert.equal(api.parseTtmlTime('bad'), null);
});

test('AMLL TTML parseTtmlToYrcPayload converts word spans, spaces, roles, entities and skips x-bg', () => {
	const api = load('amll-ttml.js');
	const ttml = `<tt><body><div>
		<p begin="00:01.000" end="00:04.000">
			<span begin="00:01.000" end="00:01.500">故</span><span begin="00:01.500" end="00:02.000">事(a&amp;b)</span>
			<span ttm:role="x-bg"><span begin="00:02.000" end="00:02.500">和声</span></span>
			<span ttm:role="x-translation">Story &lt;1&gt;</span>
			<span ttm:role="x-roman">gu shi</span>
		</p>
		<p begin="00:05.000" end="00:07.000">
			<span begin="00:05.000" end="00:05.500">Hello</span> <span begin="00:05.500" end="00:06.200">world</span>
		</p>
	</div></body></tt>`;
	const payload = api.parseTtmlToYrcPayload(ttml);
	assert.equal(payload.source.name, 'AMLL TTML DB');
	assert.equal(
		payload.yrc.lyric,
		'[1000,3000](1000,500,0)故(1500,500,0)事（a&b)\n[5000,2000](5000,500,0)Hello (5500,700,0)world'
	);
	assert.equal(payload.lrc.lyric, '[00:01.000]故事(a&b)\n[00:05.000]Hello world');
	assert.equal(payload.tlyric.lyric, '[00:01.000]Story <1>');
	assert.equal(payload.romalrc.lyric, '[00:01.000]gu shi');
	// Line-only TTML without word timing returns null
	assert.equal(api.parseTtmlToYrcPayload('<tt><body><p begin="00:01.000" end="00:02.000">Plain line</p></body></tt>'), null);
});

test('AMLL TTML separates multi-language x-translation spans and selects preferred language', () => {
	const api = load('amll-ttml.js');
	const ttml = `<tt><body><div>
		<p begin="00:48.000" end="00:52.000">
			<span begin="00:48.000" end="00:52.000">Grant me more than eternity</span>
			<span ttm:role="x-translation" xml:lang="zh-Hans">赐予我超越永恒的真谛</span>
			<span ttm:role="x-translation" xml:lang="zh-Hant">賜予我超越永恆的真諦</span>
			<span ttm:role="x-translation" xml:lang="ja">永遠以上のものを私に与えよ</span>
			<span ttm:role="x-translation" xml:lang="ko">영원 그 이상의 것을 내게 내려주소서</span>
			<span ttm:role="x-translation" xml:lang="fr">Accorde-moi plus que l&#39;éternité</span>
			<span ttm:role="x-translation" xml:lang="es">Concédeme más que la eternidad</span>
			<span ttm:role="x-translation" xml:lang="de">Gewähre mir mehr als nur die Ewigkeit</span>
			<span ttm:role="x-translation" xml:lang="pt">Conceda-me mais do que a eternidade</span>
			<span ttm:role="x-translation" xml:lang="ru">Даруй мне нечто большее чем вечность</span>
			<span ttm:role="x-translation" xml:lang="it">Concedimi più dell&#39;eternità</span>
		</p>
	</div></body></tt>`;
	const payload = api.parseTtmlToYrcPayload(ttml);
	assert.equal(payload.tlyric.lyric, '[00:48.000]赐予我超越永恒的真谛');
	assert.equal(Object.keys(payload.tlyricByLang).length, 10);
	assert.equal(api.selectTtmlTranslationLyric(payload.tlyricByLang, 'zh-Hans'), '[00:48.000]赐予我超越永恒的真谛');
	assert.equal(api.selectTtmlTranslationLyric(payload.tlyricByLang, 'zh-Hant'), '[00:48.000]賜予我超越永恆的真諦');
	assert.equal(api.selectTtmlTranslationLyric(payload.tlyricByLang, 'ja'), '[00:48.000]永遠以上のものを私に与えよ');
	assert.equal(api.selectTtmlTranslationLyric(payload.tlyricByLang, 'ko'), '[00:48.000]영원 그 이상의 것을 내게 내려주소서');
	// Missing preferred language falls back to zh-Hans
	assert.equal(api.selectTtmlTranslationLyric(payload.tlyricByLang, 'en'), '[00:48.000]赐予我超越永恒的真谛');
	// Fallback from zh-Hans to zh-Hant when zh-Hans is absent
	assert.equal(
		api.selectTtmlTranslationLyric({ 'zh-Hant': '[00:01.000]繁體', ja: '[00:01.000]日本語' }, 'zh-Hans'),
		'[00:01.000]繁體'
	);
});

test('AMLL TTML fetchAmllTtmlLyrics caches hits, short-circuits 404, and falls back across mirrors', async () => {
	const api = load('amll-ttml.js');
	const sampleXml = '<tt><body><p begin="00:01.000" end="00:02.000"><span begin="00:01.000" end="00:02.000">Hi</span></p></body></tt>';

	// 1. Network error on mirror 1 -> fallback to mirror 2 -> cached on second call
	const calls1 = [];
	const fetchFallback = async (url) => {
		calls1.push(url);
		if (calls1.length === 1) throw new Error('network error');
		return { ok: true, status: 200, text: async () => sampleXml };
	};
	const first = await api.fetchAmllTtmlLyrics('186016', {
		fetchImpl: fetchFallback,
		mirrors: ['https://m1/{id}.ttml', 'https://m2/{id}.ttml'],
	});
	const second = await api.fetchAmllTtmlLyrics('186016', {
		fetchImpl: fetchFallback,
		mirrors: ['https://m1/{id}.ttml', 'https://m2/{id}.ttml'],
	});
	assert.equal(first.yrc.lyric, '[1000,1000](1000,1000,0)Hi');
	assert.deepEqual(second, first);
	assert.deepEqual(calls1, ['https://m1/186016.ttml', 'https://m2/186016.ttml']);

	// 2. HTTP 404 short-circuits immediately and caches null
	const calls2 = [];
	const fetch404 = async (url) => {
		calls2.push(url);
		return { ok: false, status: 404, text: async () => '' };
	};
	const miss1 = await api.fetchAmllTtmlLyrics('999999', {
		fetchImpl: fetch404,
		mirrors: ['https://m1/{id}.ttml', 'https://m2/{id}.ttml'],
	});
	const miss2 = await api.fetchAmllTtmlLyrics('999999', {
		fetchImpl: fetch404,
		mirrors: ['https://m1/{id}.ttml', 'https://m2/{id}.ttml'],
	});
	assert.equal(miss1, null);
	assert.equal(miss2, null);
	assert.deepEqual(calls2, ['https://m1/999999.ttml']);
});

test('getAdjacentPlayingCoverUrls returns [+1, -1, +2, -2] formatted covers with wrap-around and dedup', () => {
	const list = [
		{ id: '10', al: { picUrl: 'https://p1.music.126.net/a/10.jpg' } },
		{ id: '20', album: { picUrl: 'https://p1.music.126.net/b/20.jpg' } },
		{ id: '30', coverUrl: 'https://p1.music.126.net/c/30.jpg' },
		{ id: '40', track: { al: { picUrl: 'https://p1.music.126.net/b/20.jpg' } } }, // duplicate of 20
		{ id: '50', picUrl: 'https://p1.music.126.net/e/50.jpg' },
	];
	const mockStore = {
		getState: () => ({
			playingList: {
				list,
				currentIndex: 0,
			},
		}),
	};
	const stubs = {
		'./ncm-compat.js': {
			fetchSongDetailBySongId: async () => null,
			getNCMStore: () => mockStore,
			getPlayingSong: () => ({}),
			getPlayingSongId: () => '10',
		},
		'./utils.js': {
			getSetting: (_k, d) => d,
			isPlaceholderCoverUrl: (src) => !src || src.startsWith('data:image/gif;'),
		},
	};
	const api = load('song-info.js', {
		require: (id) => stubs[id],
		window: { albumSize: 210 },
	});
	// currentIndex = 0 -> offsets +1 (1 -> 20), -1 (4 -> 50), +2 (2 -> 30), -2 (3 -> dup of 20, skipped)
	assert.deepEqual(api.getAdjacentPlayingCoverUrls(2), [
		'https://p1.music.126.net/b/20.jpg?param=210y210',
		'https://p1.music.126.net/e/50.jpg?param=210y210',
		'https://p1.music.126.net/c/30.jpg?param=210y210',
	]);

	// Stale currentIndex falls back to findIndex by songId ('20' -> index 1)
	mockStore.getState = () => ({
		playingList: {
			list,
			currentIndex: 0,
		},
	});
	stubs['./ncm-compat.js'].getPlayingSongId = () => '20';
	// index 1 -> +1 (2 -> 30), -1 (0 -> 10), +2 (3 -> dup 20), -2 (4 -> 50)
	assert.deepEqual(api.getAdjacentPlayingCoverUrls(2), [
		'https://p1.music.126.net/c/30.jpg?param=210y210',
		'https://p1.music.126.net/a/10.jpg?param=210y210',
		'https://p1.music.126.net/b/20.jpg?param=210y210',
		'https://p1.music.126.net/e/50.jpg?param=210y210',
	]);
});

test('preloadAdjacentSongDetails pre-caches [+1, -1, +2, -2] titles, aliases, and song details', async () => {
	const list = [
		{ id: '100', name: 'Song 0', alia: ['Alias 0'] },
		{ id: '101', name: 'Song 1', alia: ['Alias 1'], tns: ['Trans 1'] },
		{ id: '102', name: 'Song 2' },
		{ id: '103', name: 'Song 3' },
		{ id: '104', name: 'Song 4', tns: ['Trans 4'] },
	];
	const fetchedIds = [];
	let currentSong = { resourceId: '100' };
	const mockStore = {
		getState: () => ({
			playingList: {
				list,
				currentIndex: 0,
			},
		}),
	};
	const stubs = {
		'./ncm-compat.js': {
			fetchSongDetailBySongId: async (id) => {
				fetchedIds.push(id);
				return { id, name: `Detail ${id}`, alia: [`Detail Alias ${id}`] };
			},
			getNCMStore: () => mockStore,
			getPlayingSong: () => currentSong,
			getPlayingSongId: () => currentSong.resourceId,
		},
		'./utils.js': {
			getSetting: (_k, d) => d,
			isPlaceholderCoverUrl: (src) => !src || src.startsWith('data:image/gif;'),
		},
	};
	const api = load('song-info.js', {
		require: (id) => stubs[id],
		window: { albumSize: 210 },
	});

	const titles = api.preloadAdjacentSongDetails(2);
	assert.deepEqual(titles, ['Song 1', 'Song 4', 'Song 2', 'Song 3']);
	assert.deepEqual(fetchedIds, ['101', '104', '102', '103']);

	// Wait for background detail promises to settle.
	await new Promise((resolve) => setTimeout(resolve, 10));

	// Switching to '101' immediately returns pre-cached title & alias from detail/meta cache.
	currentSong = { resourceId: '101' };
	const info1 = api.getCurrentPlayingInfo();
	assert.equal(info1.title, 'Detail 101');
	assert.equal(info1.alias, 'Detail Alias 101');

	// Switching to '104' immediately returns pre-cached translation fallback if detail hasn't overridden.
	assert.equal(api.getCachedPlayingSongDetail('104').name, 'Detail 104');
});

test('preloadAdjacentSongDetails resolves primitive ID queues, trackMap, and invokes onSongDetailLoaded', async () => {
	const trackMap = {
		200: { id: '200', name: 'Track 200', al: { picUrl: 'https://p1.music.126.net/200.jpg' } },
		201: { id: '201', name: 'Track 201', alia: ['Alias 201'], al: { picUrl: 'https://p1.music.126.net/201.jpg' } },
		202: { id: '202', name: 'Track 202' },
	};
	const loadedDetails = [];
	const mockStore = {
		getState: () => ({
			playingList: {
				trackQueue: ['200', '201', '202'],
				trackMap,
				currentIndex: 0,
			},
		}),
	};
	const stubs = {
		'./ncm-compat.js': {
			fetchSongDetailBySongId: async (id) => ({
				id,
				name: `Fetched ${id}`,
				al: { picUrl: `https://p1.music.126.net/fetched-${id}.jpg` },
			}),
			getNCMStore: () => mockStore,
			getPlayingSong: () => ({ resourceId: '200' }),
			getPlayingSongId: () => '200',
		},
		'./utils.js': {
			getSetting: (_k, d) => d,
			isPlaceholderCoverUrl: (src) => !src || src.startsWith('data:image/gif;'),
		},
	};
	const api = load('song-info.js', {
		require: (id) => stubs[id],
		window: { albumSize: 210 },
	});

	const titles = api.preloadAdjacentSongDetails(1, {
		onSongDetailLoaded: (detail) => loadedDetails.push(detail.name),
	});
	assert.deepEqual(titles, ['Track 201', 'Track 202']);
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert.deepEqual(loadedDetails, ['Fetched 201', 'Fetched 202']);
	assert.deepEqual(api.getAdjacentPlayingCoverUrls(1), [
		'https://p1.music.126.net/201.jpg?param=210y210',
		'https://p1.music.126.net/fetched-202.jpg?param=210y210',
	]);
	// Re-running preload includes cached detail names as well.
	assert.deepEqual(api.preloadAdjacentSongDetails(1), [
		'Track 201',
		'Fetched 201',
		'Track 202',
		'Fetched 202',
	]);

	// Primitive ID queue without trackMap still wraps IDs and triggers detail preload.
	const bareLoaded = [];
	mockStore.getState = () => ({
		playingList: {
			list: [300, 301],
			currentIndex: 0,
		},
	});
	stubs['./ncm-compat.js'].getPlayingSongId = () => '300';
	const bareTitles = api.preloadAdjacentSongDetails(1, {
		onSongDetailLoaded: (detail) => bareLoaded.push(detail.id),
	});
	assert.deepEqual(bareTitles, []);
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert.deepEqual(bareLoaded, ['301']);
});

test('sampleAlbumPalette and createCoverTransition match ColorGlass AlbumPalette behavior', () => {
	const api = load('glow-background.js', {
		React: {},
		require: () => ({}),
	});

	// All transparent => null
	assert.equal(api.sampleAlbumPalette(new Uint8ClampedArray([255, 0, 0, 0, 0, 255, 0, 0])), null);

	// Single color => 3 lightness-only shades (base, +32% white, +25% black)
	const single = api.sampleAlbumPalette(new Uint8ClampedArray([
		100, 100, 200, 255,
		100, 100, 200, 255,
	]));
	assert.equal(single.colors.length, 3);
	assert.deepEqual(single.stop(0), [100 / 255, 100 / 255, 200 / 255]);
	assert.deepEqual(single.stop(1), [
		Math.floor((100 * 68 + 255 * 32) / 100) / 255,
		Math.floor((100 * 68 + 255 * 32) / 100) / 255,
		Math.floor((200 * 68 + 255 * 32) / 100) / 255,
	]);
	assert.deepEqual(single.stop(2), [75 / 255, 75 / 255, 150 / 255]);
	assert.deepEqual(single.stop(3), single.stop(0));

	// Two well-separated colors => dominant first, secondary second
	const pixels = [];
	for (let i = 0; i < 6; i += 1) pixels.push(240, 20, 40, 255);
	for (let i = 0; i < 3; i += 1) pixels.push(20, 180, 240, 255);
	const dual = api.sampleAlbumPalette(new Uint8ClampedArray(pixels));
	assert.equal(dual.colors.length, 2);
	assert.ok(dual.stop(0)[0] > 0.8 && dual.stop(0)[2] < 0.3);
	assert.ok(dual.stop(1)[2] > 0.8 && dual.stop(1)[0] < 0.3);

	// CoverTransition smoothstep interpolates over 800ms
	const tr = api.createCoverTransition();
	const s0 = tr.update(single, 1000, false);
	assert.deepEqual(s0[0], single.stop(0));
	const sStart = tr.update(dual, 1000, true);
	assert.deepEqual(sStart[0], single.stop(0));
	const sMid = tr.update(dual, 1400, true);
	// At t=0.5, smoothstep = 0.5 -> midpoint between single.stop(0) and dual.stop(0)
	assert.ok(Math.abs(sMid[0][0] - (single.stop(0)[0] + dual.stop(0)[0]) / 2) < 1e-6);
	const sEnd = tr.update(dual, 1800, true);
	assert.deepEqual(sEnd[0], dual.stop(0));
});

test('voice/podcast long durations, DOM clocks, and fallback IDs resolve accurately', () => {
	let clockText = '34:12 / 105:20';
	let rangeMax = null;
	const footer = {
		querySelector: (sel) => {
			if (sel === 'input[type="range"]' && rangeMax !== null) {
				return { getAttribute: (name) => (name === 'max' ? String(rangeMax) : null) };
			}
			return null;
		},
		querySelectorAll: () => (clockText ? [{ children: [], textContent: clockText }] : []),
	};
	let playingState = {};
	const store = { getState: () => ({ playing: playingState }), subscribe() {} };
	const root = { current: { memoizedProps: { store } } };
	const document = {
		getElementById: () => ({ _reactRootContainer: { _internalRoot: root } }),
		querySelector: (sel) => (sel === 'footer' ? footer : null),
	};
	const api = load('ncm-compat.js', { document });

	// 105:20 clock parses both elapsed and total duration without truncating 3-digit minutes.
	assert.equal(api.getCurrentProgressFromDom(0), 34 * 60 + 12);
	assert.equal(api.getCurrentDurationFromDom(), 105 * 60 + 20);

	// hh:mm:ss clock format
	clockText = '1:15:30 / 2:00:05';
	assert.equal(api.getCurrentProgressFromDom(0), 3600 + 15 * 60 + 30);
	assert.equal(api.getCurrentDurationFromDom(), 2 * 3600 + 5);

	// input[type="range"] max takes priority over clock text
	rangeMax = 2400;
	assert.equal(api.getCurrentDurationFromDom(), 2400);

	// Duration in seconds > 1000s (16:40) is NOT erroneously divided by 1000
	assert.equal(api.resolveDurationSeconds({ duration: 1800 }, 0), 1800);
	// Voice / program / mainSong durations in milliseconds convert cleanly to seconds
	assert.equal(api.resolveDurationSeconds({ curPlaying: { voice: { duration: 2100000 } } }, 0), 2100);
	assert.equal(api.resolveDurationSeconds({ curPlaying: { program: { duration: 3600000 } } }, 0), 3600);
	assert.equal(api.resolveDurationSeconds({ curPlaying: { mainSong: { duration: 1234000 } } }, 0), 1234);
	// Disambiguates ms vs seconds against DOM total duration
	assert.equal(api.resolveDurationSeconds({ duration: 2100000 }, 2100), 2100);
	assert.equal(api.resolveDurationSeconds({ duration: 2100 }, 2100), 2100);
	// Falls back to DOM duration when store has none
	assert.equal(api.resolveDurationSeconds({}, 1920), 1920);

	// Voice / program ID fallbacks
	playingState = { resourceId: 'voice-res-1' };
	assert.equal(api.getPlayingSongId(), 'voice-res-1');
	playingState = { curPlaying: { voice: { id: 'voice-99' } } };
	assert.equal(api.getPlayingSongId(), 'voice-99');
	playingState = { curPlaying: { program: { id: 'prog-77' } } };
	assert.equal(api.getPlayingSongId(), 'prog-77');
});

test('AMLL TTML parseTtmlToYrcPayload extracts duetTimes for secondary ttm:agent', () => {
	const api = load('amll-ttml.js');
	const ttml = `<tt><head><metadata>
		<ttm:agent type="person" xml:id="v1"/>
		<ttm:agent type="person" xml:id="v2"/>
		<ttm:agent type="group" xml:id="v1000"/>
	</metadata></head><body><div>
		<p begin="00:01.000" end="00:02.000" ttm:agent="v1"><span begin="00:01.000" end="00:02.000">Lead</span></p>
		<p begin="00:03.000" end="00:04.000" ttm:agent="v2"><span begin="00:03.000" end="00:04.000">Duet</span></p>
		<p begin="00:05.000" end="00:06.000" ttm:agent="v1000"><span begin="00:05.000" end="00:06.000">Both</span></p>
	</div></body></tt>`;
	const payload = api.parseTtmlToYrcPayload(ttml);
	assert.deepEqual(payload.duetTimes, [3000]);
});

test('applyDuetMetadata applies duetTimes and detects LRC speaker prefixes cleanly', () => {
	const api = load('amll-ttml.js');

	// Priority 1: AMLL duetTimes within +-20ms
	const ttmlLines = [
		{ time: 1000, originalLyric: 'Lead' },
		{ time: 3015, originalLyric: 'Duet' },
		{ time: 5000, originalLyric: 'Both' },
	];
	api.applyDuetMetadata(ttmlLines, { duetTimes: [3000] });
	assert.equal(ttmlLines[0].isDuet, undefined);
	assert.equal(ttmlLines[1].isDuet, true);
	assert.equal(ttmlLines[2].isDuet, undefined);

	// Priority 2: LRC speaker prefixes with carry-forward, chorus reset, and credit exclusion
	const lrcLines = [
		{ time: 0, originalLyric: '作词：张三' },
		{ time: 1000, originalLyric: '作曲：李四' },
		{ time: 2000, originalLyric: '男：第一句' },
		{ time: 3000, originalLyric: '延续男声' },
		{ time: 4000, originalLyric: '女：第二句' },
		{ time: 5000, originalLyric: '延续女声' },
		{ time: 6000, originalLyric: '合：一起唱' },
		{ time: 7000, originalLyric: '延续合唱' },
		{ time: 8000, originalLyric: '（女）再次女声' },
	];
	api.applyDuetMetadata(lrcLines, {});
	assert.equal(lrcLines[0].isDuet, undefined);
	assert.equal(lrcLines[1].isDuet, undefined);
	assert.equal(lrcLines[2].isDuet, undefined);
	assert.equal(lrcLines[3].isDuet, undefined);
	assert.equal(lrcLines[4].isDuet, true);
	assert.equal(lrcLines[5].isDuet, true);
	assert.equal(lrcLines[6].isDuet, undefined);
	assert.equal(lrcLines[7].isDuet, undefined);
	assert.equal(lrcLines[8].isDuet, true);

	// Single speaker should not trigger duet mode
	const soloLines = [
		{ time: 1000, originalLyric: '作词：张三' },
		{ time: 2000, originalLyric: '男：独唱' },
	];
	api.applyDuetMetadata(soloLines, {});
	assert.equal(soloLines.some((l) => l.isDuet), false);
});

test('AMLL TTML same-timestamp duet lines attribute isDuet only to secondary agent after parseLyric', () => {
	const api = load('amll-ttml.js');
	const ttml = `<tt><head><metadata>
		<ttm:agent type="person" xml:id="v1"/>
		<ttm:agent type="person" xml:id="v2"/>
	</metadata></head><body><div>
		<p begin="41.286" end="46.941" ttm:agent="v1"><span begin="41.286" end="41.647">这</span><span begin="41.647" end="41.895">一</span><span begin="41.895" end="42.596">霎</span> <span begin="42.661" end="43.176">云</span><span begin="43.176" end="43.860">兴</span><span begin="43.860" end="44.650">霞</span><span begin="44.650" end="45.161">蔚</span><span begin="45.161" end="45.827">此</span><span begin="45.852" end="46.671">长</span><span begin="46.671" end="46.941">安</span></p>
		<p begin="47.267" end="51.676" ttm:agent="v2"><span begin="47.267" end="47.451">绛</span><span begin="47.451" end="47.622">唇</span><span begin="47.674" end="48.075">点</span> <span begin="49.554" end="49.746">拂</span><span begin="49.763" end="49.924">红</span><span begin="49.924" end="50.396">纱</span><span begin="50.396" end="50.706">向</span><span begin="50.706" end="50.985">御</span><span begin="50.985" end="51.263">殿</span><span begin="51.263" end="51.676">前</span></p>
		<p begin="47.267" end="51.676" ttm:agent="v1"><span begin="48.286" end="48.661">柳</span><span begin="48.661" end="48.822">眉</span><span begin="48.822" end="48.996">凝</span><span begin="48.996" end="49.388">烟</span></p>
	</div></body></tt>`;
	const payload = api.parseTtmlToYrcPayload(ttml);
	assert.deepEqual(payload.duetTimes, [47267]);
	assert.deepEqual(payload.duetEntries, [
		{ time: 47267, text: '绛唇点拂红纱向御殿前' },
	]);

	const parsed = parseLyric(payload.lrc.lyric, '', '', payload.yrc.lyric);
	const lyricLines = parsed.filter((l) => l.originalLyric !== '');
	assert.equal(lyricLines.length, 3);
	api.applyDuetMetadata(parsed, payload);
	const v2Line = lyricLines.find((l) => l.originalLyric.includes('绛唇点'));
	const v1OverlapLine = lyricLines.find((l) => l.originalLyric.includes('柳眉凝烟'));
	const leadLine = lyricLines.find((l) => l.originalLyric.includes('这一霎'));
	assert.ok(v2Line);
	assert.ok(v1OverlapLine);
	assert.ok(leadLine);
	assert.equal(leadLine.isDuet, undefined);
	assert.equal(v2Line.isDuet, true);
	assert.equal(v1OverlapLine.isDuet, undefined);
});

test('getActiveLyricLineIndexes highlights simultaneous and overlapping duet lines cleanly', () => {
	const { getActiveLyricLineIndexes, getContiguousActiveSpan } = load('lyric-active.js');

	// Same-timestamp duet lines (L6 & L7) stay active together through the brief gap after 51676
	const sameStart = [
		{ time: 41286, duration: 5655, originalLyric: '这一霎 云兴霞蔚此长安' },
		{ time: 47267, duration: 4409, originalLyric: '绛唇点 拂红纱向御殿前', isDuet: true },
		{ time: 47267, duration: 4409, originalLyric: '柳眉凝烟' },
	];
	assert.deepEqual(getActiveLyricLineIndexes(sameStart, 2, 47500), [1, 2]);
	assert.deepEqual(getActiveLyricLineIndexes(sameStart, 2, 51000), [1, 2]);
	assert.deepEqual(getActiveLyricLineIndexes(sameStart, 2, 51700), [1, 2]);

	// Staggered overlapping duet lines still deactivate when their own end passes
	const staggered = [
		{ time: 10000, duration: 5000, originalLyric: 'A' },
		{ time: 12000, duration: 4000, originalLyric: 'B', isDuet: true },
	];
	assert.deepEqual(getActiveLyricLineIndexes(staggered, 0, 11000), [0]);
	assert.deepEqual(getActiveLyricLineIndexes(staggered, 1, 13000), [0, 1]);
	assert.deepEqual(getActiveLyricLineIndexes(staggered, 1, 15100), [1]);

	// Contiguous active span centers duet blocks when not scrolling
	assert.deepEqual(getContiguousActiveSpan(new Set([1, 2]), 2, false), { firstActive: 1, lastActive: 2 });
	assert.deepEqual(getContiguousActiveSpan(new Set([1, 2]), 2, true), { firstActive: 2, lastActive: 2 });
	assert.deepEqual(getContiguousActiveSpan(new Set([0, 2]), 2, false), { firstActive: 2, lastActive: 2 });

	// Normal sequential lines and tiny <300ms accidental overlaps only activate currentLine
	const tinyOverlap = [
		{ time: 10000, duration: 2200, originalLyric: 'Line 1' },
		{ time: 12000, duration: 2000, originalLyric: 'Line 2' },
	];
	assert.deepEqual(getActiveLyricLineIndexes(tinyOverlap, 1, 12100), [1]);
	assert.deepEqual(getActiveLyricLineIndexes(tinyOverlap, 0, 10500), [0]);
	assert.deepEqual(getActiveLyricLineIndexes([], 0, 0), []);
});

test('window.rnpLyricAlignerBridge is invoked when lyrics lack YRC and updates currentLyrics', async () => {
	const window = new EventTarget();
	const document = new EventTarget();
	const timers = new Set();
	const schedule = (fn) => { timers.add(fn); return fn; };
	window.setTimeout = schedule;
	const flush = async () => {
		for (let i = 0; i < 6 && timers.size; i += 1) {
			const batch = Array.from(timers);
			timers.clear();
			for (const fn of batch) await fn();
		}
	};

	const bridgeCalls = [];
	let publish;
	window.rnpLyricAlignerBridge = {
		version: '0.1.0',
		async alignLyrics({ songId, lines, onUpdate }) {
			bridgeCalls.push({ songId, lineCount: lines.length });
			publish = lyric => onUpdate({
				yrc: { lyric },
				source: { name: 'HubertFA', externalAligner: true },
			});
		},
	};

	const api = {
		getPlayingSongId: () => 'local-1',
		getNCMStore: () => ({ getState: () => ({ playing: {} }), subscribe: () => () => {} }),
		appendRegisterCall() {},
		fetchLyricsBySongId: async () => ({ lrc: { lyric: '[00:01.00]你好' }, source: { name: 'Local' } }),
	};
	const modules = {
		'./amll-ttml.js': { applyDuetMetadata: (lines) => lines, fetchAmllTtmlLyrics: async () => null },
		'./lyric-source-order.js': load('lyric-source-order.js'),
		'./liblyric/index.ts': { parseLyric },
		'./local-lyrics.js': {},
		'./ncm-compat.js': api,
		'./utils.js': { getSetting: (_k, d) => d, cyrb53: (t) => t },
	};
	load('lyric-provider.js', {
		window,
		document,
		require: (name) => modules[name],
		setTimeout: schedule,
		clearTimeout: (fn) => timers.delete(fn),
		setInterval: () => 1,
		clearInterval: () => {},
		CustomEvent: class extends Event { constructor(name, init) { super(name); this.detail = init.detail; } },
	});

	await flush();
	assert.deepEqual(bridgeCalls, [{ songId: 'local-1', lineCount: 1 }]);
	assert.equal(window.currentLyrics.amend, false);
	publish('[1000,600](1000,300,0)你(1300,300,0)好');
	await flush();
	assert.equal(window.currentLyrics.amend, true);
	publish('[1100,600](1100,300,0)你(1400,300,0)好');
	await flush();
	assert.equal(window.currentLyrics.amend, true);
	assert.equal(window.currentLyrics.lyrics[0].dynamicLyric[0].time, 1100);
	assert.equal(window.currentLyrics.contributors.lyricSource.name, 'HubertFA');
	assert.equal(window.currentLyrics.lyrics[0].dynamicLyric.length, 2);
});

test('window.rnpLyricAlignerBridge still runs after synchronous onProcessLyrics followed by Load', async () => {
	const window = new EventTarget();
	const document = new EventTarget();
	const timers = new Set();
	const schedule = (fn) => { timers.add(fn); return fn; };
	window.setTimeout = schedule;
	const flush = async () => {
		for (let i = 0; i < 8 && timers.size; i += 1) {
			const batch = Array.from(timers);
			timers.clear();
			for (const fn of batch) await fn();
		}
	};

	const listeners = new Map();
	const bridgeCalls = [];
	window.rnpLyricAlignerBridge = {
		version: '0.1.0',
		async alignLyrics({ songId, lines, onUpdate }) {
			bridgeCalls.push({ songId, lineCount: lines.length });
			onUpdate({
				yrc: { lyric: '[1000,600](1000,300,0)你(1300,300,0)好' },
				source: { name: 'HubertFA', externalAligner: true },
			});
		},
	};

	const api = {
		getPlayingSongId: () => 'local-2',
		getNCMStore: () => null,
		appendRegisterCall(name, _target, handler) {
			listeners.set(name, handler);
		},
		fetchLyricsBySongId: async () => ({ lrc: { lyric: '[00:01.00]你好' }, source: { name: 'Local' } }),
	};
	const modules = {
		'./amll-ttml.js': { applyDuetMetadata: (lines) => lines, fetchAmllTtmlLyrics: async () => null },
		'./lyric-source-order.js': load('lyric-source-order.js'),
		'./liblyric/index.ts': { parseLyric },
		'./local-lyrics.js': {},
		'./ncm-compat.js': api,
		'./utils.js': { getSetting: (_k, d) => d, cyrb53: (t) => t },
	};
	load('lyric-provider.js', {
		window,
		document,
		require: (name) => modules[name],
		setTimeout: schedule,
		clearTimeout: (fn) => timers.delete(fn),
		setInterval: () => 1,
		clearInterval: () => {},
		CustomEvent: class extends Event { constructor(name, init) { super(name); this.detail = init.detail; } },
	});

	window.onProcessLyrics({ lrc: { lyric: '[00:01.00]你好' }, source: { name: 'Local' } }, 'local-2');
	listeners.get('Load')();
	await flush();

	assert.deepEqual(bridgeCalls, [{ songId: 'local-2', lineCount: 1 }]);
	assert.equal(window.currentLyrics.contributors.lyricSource.name, 'HubertFA');
	assert.equal(window.currentLyrics.lyrics[0].dynamicLyric.length, 2);
});

test('parseLyricSourceOrder and serializeLyricSourceOrder normalize all inputs', () => {
	const api = load('lyric-source-order.js');
	assert.deepEqual(api.parseLyricSourceOrder(''), ['official', 'amll', 'aligner']);
	assert.deepEqual(api.parseLyricSourceOrder('["amll","official","aligner"]'), ['amll', 'official', 'aligner']);
	assert.deepEqual(api.parseLyricSourceOrder('["amll","ncm","aligner"]'), ['amll', 'official', 'aligner']);
	assert.deepEqual(api.parseLyricSourceOrder('aligner,amll'), ['aligner', 'amll', 'official']);
	assert.deepEqual(api.parseLyricSourceOrder(['amll', 'bad', 'amll']), ['amll', 'official', 'aligner']);
	assert.deepEqual(api.parseLyricSourceOrder('{invalid-json'), ['official', 'amll', 'aligner']);
	assert.equal(api.serializeLyricSourceOrder(['amll', 'aligner']), '["amll","aligner","official"]');
	assert.deepEqual(api.getVisibleLyricSourceOrder(['amll', 'aligner', 'official'], false), ['amll', 'official']);
	assert.deepEqual(api.getVisibleLyricSourceOrder(['amll', 'aligner', 'official'], true), ['amll', 'aligner', 'official']);
	assert.equal(api.LYRIC_SOURCE_ITEMS.find((item) => item.id === 'aligner')?.label, 'LyricAligner');
});

test('lyric-provider delegates lyric source priority to LyricAligner bridge', async () => {
	const runCase = async (bridgeOrder) => {
		const window = new EventTarget();
		const document = new EventTarget();
		const timers = new Set();
		const schedule = (fn) => { timers.add(fn); return fn; };
		window.setTimeout = schedule;
		const flush = async () => {
			for (let i = 0; i < 8 && timers.size; i += 1) {
				const batch = Array.from(timers);
				timers.clear();
				for (const fn of batch) await fn();
			}
		};

		let alignCalls = 0;
		const amllApi = load('amll-ttml.js');
		window.rnpLyricAlignerBridge = {
			getPriorityOrder: () => bridgeOrder,
			notifyExternalWordLyrics() {},
			async alignLyrics({ onUpdate }) {
				alignCalls += 1;
				onUpdate({
					lrc: { lyric: '[00:01.00]AMLL Line' },
					yrc: { lyric: '[1000,500](1000,500,0)AMLL Line' },
					amllRaw: {
						lrc: { lyric: '[00:01.00]AMLL Line' },
						yrc: { lyric: '[1000,500](1000,500,0)AMLL Line' },
						tlyric: { lyric: '[00:01.00]AMLL 译文' },
						tlyricByLang: { 'zh-Hans': '[00:01.00]AMLL 译文' },
						amllMetaComplete: true,
						source: { name: 'AMLL TTML DB' },
					},
					source: { name: 'AMLL TTML DB' },
				});
			},
		};
		const api = {
			getPlayingSongId: () => '12345',
			getNCMStore: () => ({ getState: () => ({ playing: {} }), subscribe: () => () => {} }),
			appendRegisterCall() {},
			fetchLyricsBySongId: async () => ({
				lrc: { lyric: '[00:01.00]NCM Line' },
				yrc: { lyric: '[1000,500](1000,500,0)NCM' },
				tlyric: { lyric: '[00:01.00]NCM 译文' },
				source: { name: 'NetEase' },
			}),
		};
		const modules = {
			'./amll-ttml.js': {
				applyDuetMetadata: (lines) => lines,
				selectTtmlTranslationLyric: amllApi.selectTtmlTranslationLyric,
			},
			'./liblyric/index.ts': { parseLyric },
			'./local-lyrics.js': {},
			'./ncm-compat.js': api,
			'./utils.js': { getSetting: (_k, d) => d, cyrb53: (t) => t },
		};
		load('lyric-provider.js', {
			window,
			document,
			require: (name) => modules[name],
			setTimeout: schedule,
			clearTimeout: (fn) => timers.delete(fn),
			setInterval: () => 1,
			clearInterval: () => {},
			CustomEvent: class extends Event { constructor(name, init) { super(name); this.detail = init.detail; } },
		});
		await flush();
		return { alignCalls, currentLyrics: window.currentLyrics };
	};

	// Default order: official YRC wins immediately without invoking alignLyrics
	const officialFirst = await runCase(['official', 'amll', 'aligner']);
	assert.equal(officialFirst.alignCalls, 0);
	assert.equal(officialFirst.currentLyrics.contributors.lyricSource.name, 'NetEase');

	// AMLL first: delegates to LA bridge, which returns amllRaw overriding official YRC and translation
	const amllFirst = await runCase(['amll', 'official', 'aligner']);
	assert.equal(amllFirst.alignCalls, 1);
	assert.equal(amllFirst.currentLyrics.contributors.lyricSource.name, 'AMLL TTML DB');
	assert.equal(amllFirst.currentLyrics.lyrics[0].dynamicLyric.map((w) => w.word).join(''), 'AMLL Line');
	assert.equal(amllFirst.currentLyrics.lyrics[0].translatedLyric, 'AMLL 译文');
});

test('RNPNN prefers custom aligner bridge API over apiIntercepted YRC and shows bridge source label', async () => {
	const window = new EventTarget();
	const document = new EventTarget();
	const timers = new Set();
	const schedule = (fn) => { timers.add(fn); return fn; };
	window.setTimeout = schedule;
	const flush = async () => {
		for (let i = 0; i < 8 && timers.size; i += 1) {
			const batch = Array.from(timers);
			timers.clear();
			for (const fn of batch) await fn();
		}
	};

	const listeners = new Map();
	const bridgeCalls = [];
	window.rnpLyricAlignerBridge = {
		version: '0.3.0',
		async alignLyrics({ songId, lines, onUpdate }) {
			bridgeCalls.push({ songId, lineCount: lines.length, hasDynamic: Boolean(lines[0]?.dynamicLyric?.length) });
			onUpdate({
				yrc: { lyric: '[1000,600](1000,300,0)你(1300,300,0)好' },
				source: { name: 'LyricAligner(模型)', externalAligner: true },
			});
		},
	};

	const interceptedLyrics = {
		lrc: { lyric: '[00:01.00]你好' },
		yrc: { lyric: '[1000,600](1000,200,0)你(1200,400,0)好' },
		source: { name: 'LyricAligner(音素)', externalAligner: true, predicted: true, apiIntercepted: true },
	};
	const api = {
		getPlayingSongId: () => '12345',
		getNCMStore: () => null,
		appendRegisterCall(name, _target, handler) {
			listeners.set(name, handler);
		},
		fetchLyricsBySongId: async () => interceptedLyrics,
	};
	const modules = {
		'./amll-ttml.js': { applyDuetMetadata: (lines) => lines, fetchAmllTtmlLyrics: async () => null },
		'./lyric-source-order.js': load('lyric-source-order.js'),
		'./liblyric/index.ts': { parseLyric },
		'./local-lyrics.js': {},
		'./ncm-compat.js': api,
		'./utils.js': { getSetting: (_k, d) => d, cyrb53: (t) => t },
	};
	load('lyric-provider.js', {
		window,
		document,
		require: (name) => modules[name],
		setTimeout: schedule,
		clearTimeout: (fn) => timers.delete(fn),
		setInterval: () => 1,
		clearInterval: () => {},
		CustomEvent: class extends Event { constructor(name, init) { super(name); this.detail = init.detail; } },
	});

	listeners.get('Load')();
	await flush();

	assert.deepEqual(bridgeCalls, [{ songId: '12345', lineCount: 1, hasDynamic: false }]);
	assert.equal(window.currentLyrics.contributors.lyricSource.name, 'LyricAligner(模型)');
	assert.equal(window.currentLyrics.lyrics[0].dynamicLyric[0].duration, 300);
});

test('pre-injected AMLL TTML DB notifies aligner to skip and never calls alignLyrics', async () => {
	const window = new EventTarget();
	const document = new EventTarget();
	const timers = new Set();
	const schedule = (fn) => { timers.add(fn); return fn; };
	window.setTimeout = schedule;
	const flush = async () => {
		for (let i = 0; i < 8 && timers.size; i += 1) {
			const batch = Array.from(timers);
			timers.clear();
			for (const fn of batch) await fn();
		}
	};

	const listeners = new Map();
	let alignCalls = 0;
	const notified = [];
	window.rnpLyricAlignerBridge = {
		version: '0.3.0',
		async alignLyrics() { alignCalls += 1; },
		notifyExternalWordLyrics(songId, sourceName) { notified.push({ songId, sourceName }); },
	};

	const api = {
		getPlayingSongId: () => '54321',
		getNCMStore: () => null,
		appendRegisterCall(name, _target, handler) {
			listeners.set(name, handler);
		},
		fetchLyricsBySongId: async () => ({
			lrc: { lyric: '[00:01.00]你好' },
			yrc: { lyric: '[1000,600](1000,200,0)你(1200,400,0)好' },
			amllRaw: {
				lrc: { lyric: '[00:01.00]你好' },
				yrc: { lyric: '[1000,600](1000,250,0)你(1250,350,0)好' },
				amllMetaComplete: true,
				source: { name: 'AMLL TTML DB' },
			},
			source: { name: 'AMLL TTML DB' },
		}),
	};
	const modules = {
		'./amll-ttml.js': {
			applyDuetMetadata: (lines) => lines,
		},
		'./liblyric/index.ts': { parseLyric },
		'./local-lyrics.js': {},
		'./ncm-compat.js': api,
		'./utils.js': { getSetting: (_k, d) => d, cyrb53: (t) => t },
	};
	load('lyric-provider.js', {
		window,
		document,
		require: (name) => modules[name],
		setTimeout: schedule,
		clearTimeout: (fn) => timers.delete(fn),
		setInterval: () => 1,
		clearInterval: () => {},
		CustomEvent: class extends Event { constructor(name, init) { super(name); this.detail = init.detail; } },
	});

	listeners.get('Load')();
	await flush();

	assert.equal(alignCalls, 0, 'must never invoke alignLyrics when AMLL TTML DB provides YRC');
	assert.deepEqual(notified, [{ songId: '54321', sourceName: 'AMLL TTML DB' }]);
	assert.equal(window.currentLyrics.contributors.lyricSource.name, 'AMLL TTML DB');
	assert.equal(window.currentLyrics.lyrics[0].dynamicLyric[0].duration, 250);
});

test('RNPNN honors user-configured priority order from LyricAligner bridge', async () => {
	const runWithOrder = async (order) => {
		const window = new EventTarget();
		const document = new EventTarget();
		const timers = new Set();
		const schedule = (fn) => { timers.add(fn); return fn; };
		window.setTimeout = schedule;
		const flush = async () => {
			for (let i = 0; i < 8 && timers.size; i += 1) {
				const batch = Array.from(timers);
				timers.clear();
				for (const fn of batch) await fn();
			}
		};
		const listeners = new Map();
		let alignCalls = 0;
		window.rnpLyricAlignerBridge = {
			version: '0.3.0',
			getPriorityOrder: () => order,
			notifyExternalWordLyrics() {},
			async alignLyrics({ onUpdate }) {
				alignCalls += 1;
				if (order[0] === 'amll') {
					onUpdate({
						yrc: { lyric: '[1000,600](1000,220,0)你(1220,380,0)好' },
						lrc: { lyric: '[00:01.00]你好' },
						source: { name: 'AMLL TTML DB' },
					});
				} else {
					onUpdate({
						yrc: { lyric: '[1000,600](1000,150,0)你(1150,450,0)好' },
						source: { name: 'LyricAligner(模型)', externalAligner: true },
					});
				}
			},
		};
		const api = {
			getPlayingSongId: () => '77777',
			getNCMStore: () => null,
			appendRegisterCall(name, _target, handler) { listeners.set(name, handler); },
			fetchLyricsBySongId: async () => ({
				lrc: { lyric: '[00:01.00]你好' },
				yrc: { lyric: '[1000,600](1000,300,0)你(1300,300,0)好' },
			}),
		};
		const modules = {
			'./amll-ttml.js': { applyDuetMetadata: (lines) => lines },
			'./liblyric/index.ts': { parseLyric },
			'./local-lyrics.js': {},
			'./ncm-compat.js': api,
			'./utils.js': { getSetting: (_k, d) => d, cyrb53: (t) => t },
		};
		load('lyric-provider.js', {
			window,
			document,
			require: (name) => modules[name],
			setTimeout: schedule,
			clearTimeout: (fn) => timers.delete(fn),
			setInterval: () => 1,
			clearInterval: () => {},
			CustomEvent: class extends Event { constructor(name, init) { super(name); this.detail = init.detail; } },
		});
		listeners.get('Load')();
		await flush();
		return { alignCalls, current: window.currentLyrics };
	};

	const rOfficial = await runWithOrder(['official', 'amll', 'aligner']);
	assert.equal(rOfficial.alignCalls, 0);
	assert.equal(rOfficial.current.lyrics[0].dynamicLyric[0].duration, 300);

	const rAmll = await runWithOrder(['amll', 'official', 'aligner']);
	assert.equal(rAmll.alignCalls, 1);
	assert.equal(rAmll.current.contributors.lyricSource.name, 'AMLL TTML DB');
	assert.equal(rAmll.current.lyrics[0].dynamicLyric[0].duration, 220);

	const rAligner = await runWithOrder(['aligner', 'official', 'amll']);
	assert.equal(rAligner.alignCalls, 1);
	assert.equal(rAligner.current.contributors.lyricSource.name, 'LyricAligner(模型)');
	assert.equal(rAligner.current.lyrics[0].dynamicLyric[0].duration, 150);
});

test('pre-injected AMLL lyrics reuse amllRaw and amllMetaComplete directly with zero extra fetches', async () => {
	const runCase = async (preInjected) => {
		const window = new EventTarget();
		const document = new EventTarget();
		const timers = new Set();
		const schedule = (fn) => { timers.add(fn); return fn; };
		window.setTimeout = schedule;
		const flush = async () => {
			for (let i = 0; i < 8 && timers.size; i += 1) {
				const batch = Array.from(timers);
				timers.clear();
				for (const fn of batch) await fn();
			}
		};

		const listeners = new Map();
		let alignCalls = 0;
		const notified = [];
		window.rnpLyricAlignerBridge = {
			version: '0.3.0',
			async alignLyrics() { alignCalls += 1; },
			notifyExternalWordLyrics(songId, sourceName) { notified.push({ songId, sourceName }); },
		};

		const amllApi = load('amll-ttml.js');
		const api = {
			getPlayingSongId: () => '3348915450',
			getNCMStore: () => null,
			appendRegisterCall(name, _target, handler) { listeners.set(name, handler); },
			fetchLyricsBySongId: async () => preInjected,
		};
		const modules = {
			'./amll-ttml.js': {
				applyDuetMetadata: amllApi.applyDuetMetadata,
				selectTtmlTranslationLyric: amllApi.selectTtmlTranslationLyric,
			},
			'./liblyric/index.ts': { parseLyric },
			'./local-lyrics.js': {},
			'./ncm-compat.js': api,
			'./utils.js': { getSetting: (_k, d) => d, cyrb53: (t) => t },
		};
		load('lyric-provider.js', {
			window,
			document,
			require: (name) => modules[name],
			setTimeout: schedule,
			clearTimeout: (fn) => timers.delete(fn),
			setInterval: () => 1,
			clearInterval: () => {},
			CustomEvent: class extends Event { constructor(name, init) { super(name); this.detail = init.detail; } },
		});

		listeners.get('Load')();
		await flush();
		return { alignCalls, notified, current: window.currentLyrics };
	};

	// Dual-version pre-injected AMLL (downgraded standard fields + amllRaw) upgrades to full duet & multi-lang translation
	const dual = await runCase({
		lrc: { lyric: '[00:01.00]LeadDuet' },
		yrc: { lyric: '[1000,1000](1000,500,0)Lead(1500,500,0)Duet' },
		tlyric: { lyric: '[00:01.00]繁體 / 日本語' },
		amllRaw: {
			lrc: { lyric: '[00:01.00]Lead\n[00:03.00]Duet' },
			yrc: { lyric: '[1000,500](1000,500,0)Lead\n[3000,500](3000,500,0)Duet' },
			tlyric: { lyric: '[00:01.00]简体' },
			tlyricByLang: { 'zh-Hans': '[00:01.00]简体', ja: '[00:01.00]日本語' },
			duetTimes: [3000],
			duetEntries: [{ time: 3000, text: 'Duet' }],
			amllMetaComplete: true,
			source: { name: 'AMLL TTML DB' },
		},
		source: { name: 'AMLL TTML DB' },
	});
	assert.equal(dual.alignCalls, 0);
	assert.ok(dual.notified.length >= 1);
	const dualLines = dual.current.lyrics.filter((l) => l.originalLyric !== '');
	assert.equal(dualLines[0].isDuet, undefined);
	assert.equal(dualLines[1].isDuet, true);
	assert.equal(dualLines[0].translatedLyric, '简体');

	// Complete pre-injected AMLL (amllMetaComplete: true) is reused directly with zero extra fetches
	const complete = await runCase({
		lrc: { lyric: '[00:01.00]Lead\n[00:03.00]Duet' },
		yrc: { lyric: '[1000,500](1000,500,0)Lead\n[3000,500](3000,500,0)Duet' },
		tlyric: { lyric: '[00:01.00]简体' },
		tlyricByLang: { 'zh-Hans': '[00:01.00]简体', ja: '[00:01.00]日本語' },
		duetTimes: [3000],
		duetEntries: [{ time: 3000, text: 'Duet' }],
		amllMetaComplete: true,
		source: { name: 'AMLL TTML DB' },
	});
	assert.equal(complete.alignCalls, 0);
	const compLines = complete.current.lyrics.filter((l) => l.originalLyric !== '');
	assert.equal(compLines[0].isDuet, undefined);
	assert.equal(compLines[1].isDuet, true);
	assert.equal(compLines[0].translatedLyric, '简体');
});

test('late Redux dispatch does not overwrite resolved AMLL source and official lyrics default lyricSource', async () => {
	const window = new EventTarget();
	const document = new EventTarget();
	const timers = new Set();
	const schedule = (fn) => { timers.add(fn); return fn; };
	window.setTimeout = schedule;
	const flush = async () => {
		for (let i = 0; i < 8 && timers.size; i += 1) {
			const batch = Array.from(timers);
			timers.clear();
			for (const fn of batch) await fn();
		}
	};

	const listeners = new Map();
	let songId = '88888';
	let fetchResult = {
		lrc: { lyric: '[00:01.00]LeadDuet' },
		yrc: { lyric: '[1000,1000](1000,500,0)Lead(1500,500,0)Duet' },
		amllRaw: {
			lrc: { lyric: '[00:01.00]Lead\n[00:03.00]Duet' },
			yrc: { lyric: '[1000,500](1000,500,0)Lead\n[3000,500](3000,500,0)Duet' },
			tlyric: { lyric: '[00:01.00]主唱\n[00:03.00]对唱' },
			tlyricByLang: {
				'zh-Hans': '[00:01.00]主唱\n[00:03.00]对唱',
				ja: '[00:01.00]リード\n[00:03.00]デュエット',
			},
			duetTimes: [3000],
			duetEntries: [{ time: 3000, text: 'Duet' }],
			amllMetaComplete: true,
			source: { name: 'AMLL TTML DB' },
		},
		source: { name: 'AMLL TTML DB' },
	};
	const amllApi = load('amll-ttml.js');
	const api = {
		getPlayingSongId: () => songId,
		getNCMStore: () => null,
		appendRegisterCall(name, _target, handler) { listeners.set(name, handler); },
		fetchLyricsBySongId: async () => fetchResult,
	};
	const modules = {
		'./amll-ttml.js': {
			applyDuetMetadata: amllApi.applyDuetMetadata,
			selectTtmlTranslationLyric: amllApi.selectTtmlTranslationLyric,
		},
		'./liblyric/index.ts': { parseLyric },
		'./local-lyrics.js': {},
		'./ncm-compat.js': api,
		'./utils.js': { getSetting: (_k, d) => d, cyrb53: (t) => t },
	};
	load('lyric-provider.js', {
		window,
		document,
		require: (name) => modules[name],
		setTimeout: schedule,
		clearTimeout: (fn) => timers.delete(fn),
		setInterval: () => 1,
		clearInterval: () => {},
		CustomEvent: class extends Event { constructor(name, init) { super(name); this.detail = init.detail; } },
	});

	listeners.get('Load')();
	await flush();
	assert.equal(window.currentLyrics.contributors.lyricSource.name, 'AMLL TTML DB');
	const initialAmllLines = window.currentLyrics.lyrics.filter((l) => l.originalLyric !== '');
	assert.equal(initialAmllLines.length, 2, 'must upgrade intercepted API payload using amllRaw');
	assert.equal(initialAmllLines[1].isDuet, true);
	assert.equal(initialAmllLines[0].translatedLyric, '主唱');

	// Late bare NetEase Redux lyric action must not clobber AMLL source or duet metadata
	window.rnpDispatchHook({
		type: 'lyric/update',
		songId: '88888',
		payload: { lrc: { lyric: '[00:01.00]Lead\n[00:03.00]Duet' } },
	});
	await flush();
	assert.equal(window.currentLyrics.contributors.lyricSource.name, 'AMLL TTML DB');
	const amllLines = window.currentLyrics.lyrics.filter((l) => l.originalLyric !== '');
	assert.equal(amllLines[1].isDuet, true);

	// Direct bare official lyrics without source still populate default '网易云音乐'
	songId = '99999';
	window.rnpDispatchHook({
		type: 'lyric/update',
		songId: '99999',
		payload: { lrc: { lyric: '[00:01.00]Official' } },
	});
	await flush();
	assert.equal(window.currentLyrics.contributors.lyricSource.name, '网易云音乐');

	// alignLyrics onUpdate carrying amllRaw also upgrades to duet + tlyricByLang
	songId = '77777';
	fetchResult = {
		lrc: { lyric: '[00:01.00]Lead' },
		source: undefined,
	};
	window.rnpLyricAlignerBridge = {
		getPriorityOrder: () => ['official', 'amll', 'kugou', 'qq', 'aligner'],
		alignLyrics: async ({ onUpdate }) => {
			onUpdate({
				lrc: { lyric: '[00:01.00]LeadDuet' },
				yrc: { lyric: '[1000,1000](1000,500,0)Lead(1500,500,0)Duet' },
				amllRaw: {
					lrc: { lyric: '[00:01.00]Lead\n[00:03.00]Duet' },
					yrc: { lyric: '[1000,500](1000,500,0)Lead\n[3000,500](3000,500,0)Duet' },
					tlyric: { lyric: '[00:01.00]主唱\n[00:03.00]对唱' },
					tlyricByLang: { 'zh-Hans': '[00:01.00]主唱\n[00:03.00]对唱' },
					duetTimes: [3000],
					duetEntries: [{ time: 3000, text: 'Duet' }],
					amllMetaComplete: true,
					source: { name: 'AMLL TTML DB' },
				},
				source: { name: 'AMLL TTML DB' },
			});
		},
	};
	listeners.get('Load')();
	await flush();
	assert.equal(window.currentLyrics.contributors.lyricSource.name, 'AMLL TTML DB');
	const callbackLines = window.currentLyrics.lyrics.filter((l) => l.originalLyric !== '');
	assert.equal(callbackLines.length, 2, 'alignLyrics onUpdate must upgrade via amllRaw');
	assert.equal(callbackLines[1].isDuet, true);
	assert.equal(callbackLines[1].translatedLyric, '对唱');
});

test('groupKaraokeWords keeps contiguous Latin syllables together without grouping CJK or separate words', () => {
	const nodeFs = require('node:fs');
	const nodePath = require('node:path');
	const nodeVm = require('node:vm');
	const src = nodeFs.readFileSync(nodePath.join(__dirname, '..', 'src', 'karaoke-word-groups.js'), 'utf8')
		.replace('export const groupKaraokeWords', 'const groupKaraokeWords');
	const sandbox = {};
	nodeVm.runInNewContext(`${src}\nresult = groupKaraokeWords;`, sandbox);
	const groupKaraokeWords = sandbox.result;

	const line = [
		{ word: 'beau', isCJK: false, endsWithSpace: false },
		{ word: 'ti', isCJK: false, endsWithSpace: false },
		{ word: 'ful ', isCJK: false, endsWithSpace: true },
		{ word: 'to', isCJK: false, endsWithSpace: false },
		{ word: 'mor', isCJK: false, endsWithSpace: false },
		{ word: 'row', isCJK: false, endsWithSpace: false },
		{ word: '你', isCJK: true, endsWithSpace: false },
		{ word: '好', isCJK: true, endsWithSpace: false },
	];
	const groups = groupKaraokeWords(line);
	assert.deepEqual(
		JSON.parse(JSON.stringify(groups.map((g) => g.map((x) => [x.index, x.word.word])))),
		[
			[[0, 'beau'], [1, 'ti'], [2, 'ful ']],
			[[3, 'to'], [4, 'mor'], [5, 'row']],
			[[6, '你']],
			[[7, '好']],
		],
	);
});
