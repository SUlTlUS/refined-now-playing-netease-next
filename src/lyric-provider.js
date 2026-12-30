// Trigger lyrics-updated when lyrics change.
// Also expose window.currentLyrics for other modules.

import { parseLyric } from './liblyric/index.ts';
import { cyrb53, getSetting } from './utils.js';
import { appendRegisterCall, fetchLyricsBySongId, getNCMStore, getPlayingSongId } from './ncm-compat.js';
import { applyDuetMetadata, fetchAmllTtmlLyrics } from './amll-ttml.js';
import './local-lyrics.js';

const preProcessLyrics = (lyrics) => {
	if (!lyrics) return null;
	if (!lyrics.lrc) lyrics.lrc = {};

	const original = (lyrics?.lrc?.lyric ?? '').replace(/\u3000/g, ' ');
	const translation = lyrics?.ytlrc?.lyric ?? lyrics?.ttlrc?.lyric ?? lyrics?.tlyric?.lyric ?? '';
	const roma = lyrics?.yromalrc?.lyric ?? lyrics?.romalrc?.lyric ?? '';
	const dynamic = original.trim() && getSetting('prefer-line-lyrics', false) ? '' : lyrics?.yrc?.lyric ?? '';
	const approxLines = original.match(/\[(.*?)\]/g)?.length ?? 0;

	const parsed = parseLyric(
		original,
		translation,
		roma,
		dynamic
	);

	if (approxLines - parsed.length > approxLines * 0.7) {
		return applyDuetMetadata(parseLyric(
			original,
			translation,
			roma
		), lyrics);
	}

	return applyDuetMetadata(parsed, lyrics);
};

const processLyrics = (lyrics) => {
	for (const line of lyrics ?? []) {
		if (line.originalLyric === '') {
			line.isInterlude = true;
		}
	}
	return lyrics ?? [];
};

const resolveSongId = (songID = '') => {
	return String(songID ?? '').trim() || getPlayingSongId() || '0';
};

const buildLyricFingerprint = (rawLyrics, songID) => {
	const resolvedSongId = resolveSongId(songID);
	if (typeof rawLyrics === 'string') {
		return `${resolvedSongId}::local::${rawLyrics}`;
	}

	return [
		resolvedSongId,
		rawLyrics?.lrc?.lyric ?? '',
		rawLyrics?.yrc?.lyric ?? '',
		rawLyrics?.tlyric?.lyric ?? '',
		rawLyrics?.ytlrc?.lyric ?? '',
		rawLyrics?.ttlrc?.lyric ?? '',
		rawLyrics?.romalrc?.lyric ?? '',
		rawLyrics?.yromalrc?.lyric ?? '',
		rawLyrics?.source?.name ?? '',
		rawLyrics?.data ?? '',
	].join('::');
};

const isObject = (value) => typeof value === 'object' && value !== null;
const LYRIC_ACTION_PATTERN = /lyric|karaoke|lrc|qrc|yrc/i;
const PRIORITY_KEYS = ['payload', 'data', 'lyric', 'lyrics', 'result', 'value', 'resource', 'meta'];

const isRawLyricsPayload = (value) => {
	return isObject(value) && (
		value?.data === -400 ||
		typeof value?.lrc?.lyric === 'string' ||
		typeof value?.yrc?.lyric === 'string' ||
		typeof value?.tlyric?.lyric === 'string' ||
		typeof value?.ytlrc?.lyric === 'string' ||
		typeof value?.ttlrc?.lyric === 'string' ||
		typeof value?.romalrc?.lyric === 'string' ||
		typeof value?.yromalrc?.lyric === 'string'
	);
};

const findRawLyricsPayload = (value, depth = 0, seen = new WeakSet()) => {
	if (!isObject(value) || depth > 4) {
		return null;
	}

	if (isRawLyricsPayload(value)) {
		return value;
	}

	if (seen.has(value)) {
		return null;
	}
	seen.add(value);

	if (Array.isArray(value)) {
		for (const item of value) {
			const found = findRawLyricsPayload(item, depth + 1, seen);
			if (found) {
				return found;
			}
		}
		return null;
	}

	for (const key of PRIORITY_KEYS) {
		const found = findRawLyricsPayload(value[key], depth + 1, seen);
		if (found) {
			return found;
		}
	}

	if (depth >= 2) {
		return null;
	}

	for (const [key, nestedValue] of Object.entries(value)) {
		if (PRIORITY_KEYS.includes(key)) {
			continue;
		}
		if (depth === 1 && !LYRIC_ACTION_PATTERN.test(key)) {
			continue;
		}

		const found = findRawLyricsPayload(nestedValue, depth + 1, seen);
		if (found) {
			return found;
		}
	}

	return null;
};

let currentRawLyricFingerprint = null;
let currentLyricUpdateToken = Symbol('rnp-lyrics-update');
let lyricFetchAbortController = null;
let lastFetchedSongId = '';
let lastRefreshedSongId = '';
let lastRawLyrics = null;
let refreshTimer = 0;
let pendingForceRefresh = false;

const emitProcessedLyrics = async (_rawLyrics, songID = '') => {
	if (!_rawLyrics || _rawLyrics?.data === -400) {
		return false;
	}

	let rawLyrics = _rawLyrics;
	if (typeof _rawLyrics === 'string') {
		rawLyrics = {
			lrc: {
				lyric: _rawLyrics,
			},
			source: {
				name: 'Local',
			},
		};
	}

	const resolvedSongId = resolveSongId(songID);
	const activeSongId = getPlayingSongId();
	if (activeSongId && activeSongId !== resolvedSongId) return false;
	const lyricFingerprint = buildLyricFingerprint(rawLyrics, resolvedSongId);
	if (lyricFingerprint === currentRawLyricFingerprint) {
		return false;
	}

	currentRawLyricFingerprint = lyricFingerprint;
	lastFetchedSongId = resolvedSongId;
	lastRawLyrics = rawLyrics;
	const updateToken = Symbol('rnp-lyrics-update');
	currentLyricUpdateToken = updateToken;

	const preprocessedLyrics = preProcessLyrics(rawLyrics);
	setTimeout(async () => {
		if (currentLyricUpdateToken !== updateToken) {
			return;
		}

		const processedLyrics = await processLyrics(preprocessedLyrics ?? []);
		if (currentLyricUpdateToken !== updateToken) {
			return;
		}

		const activeSongId = getPlayingSongId();
		if (activeSongId && activeSongId !== resolvedSongId) return;
		const lyrics = {
			songId: resolvedSongId,
			lyrics: processedLyrics,
			contributors: {},
		};

		if (processedLyrics[0]?.unsynced) {
			lyrics.unsynced = true;
		}

		if (rawLyrics?.lyricUser) {
			lyrics.contributors.original = {
				name: rawLyrics.lyricUser.nickname,
				userid: rawLyrics.lyricUser.userid,
			};
		}
		if (rawLyrics?.transUser) {
			lyrics.contributors.translation = {
				name: rawLyrics.transUser.nickname,
				userid: rawLyrics.transUser.userid,
			};
		}

		lyrics.contributors.roles = (rawLyrics?.roles ?? []).filter((role) => {
			return !(role.artistMetaList?.length === 1 && role.artistMetaList[0]?.artistId === 0);
		});

		for (let i = 0; i < lyrics.contributors.roles.length; i += 1) {
			const metaList = JSON.stringify(lyrics.contributors.roles[i].artistMetaList);
			for (let j = i + 1; j < lyrics.contributors.roles.length; j += 1) {
				if (JSON.stringify(lyrics.contributors.roles[j].artistMetaList) === metaList) {
					lyrics.contributors.roles[i].roleName += ` / ${lyrics.contributors.roles[j].roleName}`;
					lyrics.contributors.roles.splice(j, 1);
					j -= 1;
				}
			}
		}

		if (rawLyrics?.source) {
			lyrics.contributors.lyricSource = rawLyrics.source;
		}

		lyrics.hash = `${resolvedSongId}-${cyrb53(processedLyrics.map((line) => line.originalLyric).join('\\'))}`;
		window.currentLyrics = lyrics;
		document.dispatchEvent(new CustomEvent('lyrics-updated', { detail: window.currentLyrics }));
	}, 0);

	return true;
};

const originalOnProcessLyrics = window.onProcessLyrics ?? ((value) => value);
window.onProcessLyrics = (_rawLyrics, songID) => {
	emitProcessedLyrics(_rawLyrics, songID);
	return originalOnProcessLyrics(_rawLyrics, songID);
};

window.rnpDispatchHook = (action) => {
	if (!action || typeof action !== 'object') {
		return action;
	}

	const actionType = `${action?.type ?? ''}${action?.name ?? ''}`;
	if (!isRawLyricsPayload(action) && !LYRIC_ACTION_PATTERN.test(actionType)) {
		return action;
	}

	const rawLyrics = findRawLyricsPayload(action);
	if (rawLyrics) {
		emitProcessedLyrics(rawLyrics, rawLyrics.songId ?? action.payload?.songId ?? action.songId);
	}

	return action;
};

const refreshLyricsFromCurrentSong = async (songID = getPlayingSongId(), { force = false } = {}) => {
	const resolvedSongId = resolveSongId(songID);
	if (!resolvedSongId || resolvedSongId === '0') {
		return;
	}
	if (!force && lastRefreshedSongId === resolvedSongId) {
		return;
	}

	lyricFetchAbortController?.abort();
	const abortController = new AbortController();
	lyricFetchAbortController = abortController;

	try {
		const rawLyrics = typeof window.rnpLocalLyricsBridge?.fetchLyrics === 'function'
			? await window.rnpLocalLyricsBridge.fetchLyrics(
				resolvedSongId,
				{ signal: abortController.signal },
				fetchLyricsBySongId
			)
			: await fetchLyricsBySongId(resolvedSongId, { signal: abortController.signal });
		if (abortController.signal.aborted || !rawLyrics || getPlayingSongId() !== resolvedSongId) {
			return;
		}

		emitProcessedLyrics(rawLyrics, resolvedSongId);
		lastRefreshedSongId = resolvedSongId;

		let hasYrc = Boolean(rawLyrics?.yrc?.lyric?.trim());
		const shouldTryAmll = (
			getSetting('enable-amll-ttml-db', true)
			&& !getSetting('prefer-line-lyrics', false)
			&& /^[1-9]\d*$/.test(resolvedSongId)
			&& rawLyrics?.source?.name !== 'Local'
			&& !hasYrc
		);
		if (shouldTryAmll) {
			const ttmlPayload = await fetchAmllTtmlLyrics(resolvedSongId, { signal: abortController.signal });
			if (ttmlPayload && !abortController.signal.aborted && getPlayingSongId() === resolvedSongId) {
				hasYrc = Boolean(ttmlPayload?.yrc?.lyric?.trim()) || hasYrc;
				const merged = {
					...rawLyrics,
					yrc: ttmlPayload.yrc,
					lrc: rawLyrics?.lrc?.lyric?.trim() ? rawLyrics.lrc : ttmlPayload.lrc,
					...(ttmlPayload.tlyric && !rawLyrics?.tlyric?.lyric?.trim() && !rawLyrics?.ytlrc?.lyric?.trim() ? { tlyric: ttmlPayload.tlyric } : {}),
					...(ttmlPayload.romalrc && !rawLyrics?.romalrc?.lyric?.trim() && !rawLyrics?.yromalrc?.lyric?.trim() ? { romalrc: ttmlPayload.romalrc } : {}),
					...(ttmlPayload.duetTimes ? { duetTimes: ttmlPayload.duetTimes } : {}),
					source: ttmlPayload.source,
				};
				emitProcessedLyrics(merged, resolvedSongId);
			}
		}

		const aligner = window.rnpLyricAlignerBridge;
		if (
			typeof aligner?.alignLyrics === 'function'
			&& !getSetting('prefer-line-lyrics', false)
			&& !hasYrc
			&& Boolean(rawLyrics?.lrc?.lyric?.trim())
		) {
			const baseLines = preProcessLyrics(rawLyrics);
			if (Array.isArray(baseLines) && baseLines.length > 0) {
				await aligner.alignLyrics({
					songId: resolvedSongId,
					lines: baseLines,
					rawLyrics,
					signal: abortController.signal,
					onUpdate: (payload) => {
						if (!payload?.yrc?.lyric || abortController.signal.aborted || getPlayingSongId() !== resolvedSongId) {
							return;
						}
						emitProcessedLyrics({
							...rawLyrics,
							yrc: payload.yrc,
							...(payload.duetTimes ? { duetTimes: payload.duetTimes } : {}),
							...(payload.source ? { source: payload.source } : {}),
						}, resolvedSongId);
					},
				});
			}
		}
	} catch (error) {
		if (!abortController.signal.aborted) {
			console.debug(`Failed to fetch lyrics for ${resolvedSongId}`, error);
		}
	}
};

const clearPreviousLyrics = (songId) => {
	if (!songId || !lastFetchedSongId || lastFetchedSongId === songId) return;
	currentLyricUpdateToken = null;
	currentRawLyricFingerprint = null;
	lastRawLyrics = null;
	lastFetchedSongId = '';
	lastRefreshedSongId = '';
	window.currentLyrics = { songId, lyrics: [], contributors: {}, hash: songId + '-pending' };
	document.dispatchEvent(new CustomEvent('lyrics-updated', { detail: window.currentLyrics }));
};

const scheduleLyricsRefresh = (delay = 120, force = false) => {
	pendingForceRefresh = pendingForceRefresh || force;
	clearTimeout(refreshTimer);
	refreshTimer = window.setTimeout(() => {
		const shouldForce = pendingForceRefresh;
		pendingForceRefresh = false;
		const songId = getPlayingSongId();
		clearPreviousLyrics(songId);
		refreshLyricsFromCurrentSong(songId, { force: shouldForce });
	}, delay);
};

document.addEventListener?.('rnp-lyric-format-changed', () => {
	if (lastRawLyrics && lastFetchedSongId === getPlayingSongId()) {
		const amllEnabled = getSetting('enable-amll-ttml-db', true);
		const isFromAmll = lastRawLyrics?.source?.name === 'AMLL TTML DB';
		const hasExternalAligner = typeof window.rnpLyricAlignerBridge?.alignLyrics === 'function';
		const isFromExternalAligner = Boolean(lastRawLyrics?.source?.externalAligner);
		if (
			(amllEnabled && !lastRawLyrics?.yrc?.lyric?.trim())
			|| (!amllEnabled && isFromAmll)
			|| (hasExternalAligner && !lastRawLyrics?.yrc?.lyric?.trim())
			|| isFromExternalAligner
		) {
			refreshLyricsFromCurrentSong(lastFetchedSongId, { force: true });
			return;
		}
		currentRawLyricFingerprint = null;
		emitProcessedLyrics(lastRawLyrics, lastFetchedSongId);
	}
});

appendRegisterCall('Load', 'audioplayer', () => {
	lyricFetchAbortController?.abort();
	scheduleLyricsRefresh();
});
let unsubscribeTrack;
window.addEventListener('rnp-lyric-page-opened', () => {
	unsubscribeTrack?.();
	let track = getPlayingSongId();
	unsubscribeTrack = getNCMStore()?.subscribe(() => {
		const next = getPlayingSongId();
		if (!next || next === track) return;
		track = next;
		clearPreviousLyrics(next);
		lyricFetchAbortController?.abort();
		scheduleLyricsRefresh();
	});
	scheduleLyricsRefresh(0, true);
});
window.addEventListener('rnp-lyric-page-closed', () => {
	unsubscribeTrack?.();
	unsubscribeTrack = null;
});

// The React store and restored playback can become ready after this module loads.
// Native audio Load events alone do not cover startup or every playlist switch.
const attachLyricsStore = () => {
	const store = getNCMStore();
	if (!store) return false;
	let previousIdentity = '';
	const update = () => {
		const state = store.getState?.();
		const playing = state?.playing;
		const identity = JSON.stringify([
			getPlayingSongId(), playing?.trackFileType, playing?.onlineResourceId,
			playing?.curPlaying?.localTrack?.filename,
			playing?.curPlaying?.track?.songType ?? playing?.curTrack?.songType,
			playing?.resourceIsCloudSong, state?.host?.uid,
		]);
		if (identity === previousIdentity) return;
		previousIdentity = identity;
		lyricFetchAbortController?.abort();
		scheduleLyricsRefresh(120, true);
	};
	store.subscribe(update);
	update();
	return true;
};

if (!attachLyricsStore()) {
	let attempts = 0;
	const timer = setInterval(() => {
		if (attachLyricsStore() || ++attempts >= 40) clearInterval(timer);
	}, 500);
}
