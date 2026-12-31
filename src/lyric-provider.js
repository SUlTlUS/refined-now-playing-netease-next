// Trigger lyrics-updated when lyrics change.
// Also expose window.currentLyrics for other modules.

import { parseLyric } from './liblyric/index.ts';
import { cyrb53, getSetting } from './utils.js';
import { appendRegisterCall, fetchLyricsBySongId, getNCMStore, getPlayingSongId } from './ncm-compat.js';
import { applyDuetMetadata, selectTtmlTranslationLyric } from './amll-ttml.js';
import './local-lyrics.js';

const applyAmllRawPayload = (baseLyrics, amllRaw) => {
	if (!amllRaw?.yrc?.lyric) return baseLyrics;
	const base = (baseLyrics && typeof baseLyrics === 'object') ? baseLyrics : {};
	const hasAmllTranslation = Boolean(amllRaw.tlyric?.lyric?.trim() || amllRaw.tlyricByLang);
	const hasAmllRomaji = Boolean(amllRaw.romalrc?.lyric?.trim());
	return {
		...base,
		yrc: amllRaw.yrc,
		...(amllRaw.lrc?.lyric?.trim() ? { lrc: amllRaw.lrc } : {}),
		...(hasAmllTranslation
			? {
				...(amllRaw.tlyric?.lyric?.trim() ? { tlyric: amllRaw.tlyric } : {}),
				...(amllRaw.tlyricByLang ? { tlyricByLang: amllRaw.tlyricByLang } : {}),
				ytlrc: undefined,
				ttlrc: undefined,
			}
			: {}),
		...(hasAmllRomaji
			? {
				romalrc: amllRaw.romalrc,
				yromalrc: undefined,
			}
			: {}),
		...(amllRaw.duetTimes ? { duetTimes: amllRaw.duetTimes } : {}),
		...(amllRaw.duetEntries ? { duetEntries: amllRaw.duetEntries } : {}),
		amllMetaComplete: true,
		rnpAmllParsed: true,
		source: amllRaw.source || { name: 'AMLL TTML DB' },
	};
};

// Only enable delayed output when this build follows the aligner's audio clock.
window.rnpSupportsAudibleClock = true;

const preProcessLyrics = (lyrics) => {
	if (!lyrics) return null;
	if (!lyrics.lrc) lyrics.lrc = {};

	const original = (lyrics?.lrc?.lyric ?? '').replace(/\u3000/g, ' ');
	const preferredTtmlTranslation = lyrics?.tlyricByLang
		? (selectTtmlTranslationLyric?.(lyrics.tlyricByLang, getSetting('lyric-translation-lang', 'zh-Hans')) ?? '')
		: '';
	const translation = lyrics?.ytlrc?.lyric ?? lyrics?.ttlrc?.lyric ?? (preferredTtmlTranslation || lyrics?.tlyric?.lyric || '');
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
		rawLyrics?.tlyricByLang ? getSetting('lyric-translation-lang', 'zh-Hans') : '',
		rawLyrics?.duetEntries?.length ?? 0,
		rawLyrics?.duetTimes?.length ?? 0,
		rawLyrics?.amllMetaComplete ? '1' : '0',
		rawLyrics?.rnpAmllParsed ? '1' : '0',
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
	if (rawLyrics && typeof rawLyrics === 'object' && rawLyrics?.amllRaw?.yrc?.lyric) {
		rawLyrics = applyAmllRawPayload(rawLyrics, rawLyrics.amllRaw);
	}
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
		// A new timing pass for the displayed song must not reset the scroll target.
		const previous = window.currentLyrics;
		const lyrics = {
			songId: resolvedSongId,
			amend: resolvedSongId !== '0' && previous?.songId === resolvedSongId
				&& Boolean(previous.lyrics?.length && processedLyrics.length),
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
		} else if (processedLyrics.length > 0 && resolvedSongId !== '0') {
			lyrics.contributors.lyricSource = { name: '网易云音乐' };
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
		const targetId = resolveSongId(rawLyrics.songId ?? action.payload?.songId ?? action.songId);
		const alreadyResolvedRichSource = lastFetchedSongId === targetId
			&& Boolean(lastRawLyrics?.rnpAmllParsed || lastRawLyrics?.source?.externalAligner);
		const incomingIsRichSource = Boolean(rawLyrics?.rnpAmllParsed || rawLyrics?.source?.externalAligner);
		if (alreadyResolvedRichSource && !incomingIsRichSource) {
			return action;
		}
		emitProcessedLyrics(rawLyrics, targetId);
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
		let rawLyrics = typeof window.rnpLocalLyricsBridge?.fetchLyrics === 'function'
			? await window.rnpLocalLyricsBridge.fetchLyrics(
				resolvedSongId,
				{ signal: abortController.signal },
				fetchLyricsBySongId
			)
			: await fetchLyricsBySongId(resolvedSongId, { signal: abortController.signal });
		if (abortController.signal.aborted || !rawLyrics || getPlayingSongId() !== resolvedSongId) {
			return;
		}
		if (rawLyrics?.amllRaw?.yrc?.lyric) {
			rawLyrics = applyAmllRawPayload(rawLyrics, rawLyrics.amllRaw);
		}

		const aligner = window.rnpLyricAlignerBridge;
		const isApiInterceptedYrc = Boolean(rawLyrics?.source?.apiIntercepted);
		const isPreInjectedAmll = rawLyrics?.source?.name === 'AMLL TTML DB' && Boolean(rawLyrics?.yrc?.lyric?.trim());
		const hasOfficialYrc = Boolean(rawLyrics?.yrc?.lyric?.trim()) && !isApiInterceptedYrc && !isPreInjectedAmll;
		const preferLine = getSetting('prefer-line-lyrics', false);
		const canUseAligner = (
			typeof aligner?.alignLyrics === 'function'
			&& !preferLine
			&& Boolean(rawLyrics?.lrc?.lyric?.trim())
		);

		if (preferLine || !canUseAligner) {
			emitProcessedLyrics(rawLyrics, resolvedSongId);
			lastRefreshedSongId = resolvedSongId;
			if (hasOfficialYrc) {
				aligner?.notifyExternalWordLyrics?.(resolvedSongId, 'official');
			} else if (isPreInjectedAmll) {
				aligner?.notifyExternalWordLyrics?.(resolvedSongId, 'AMLL TTML DB');
			}
			return;
		}

		if (isPreInjectedAmll) {
			emitProcessedLyrics(rawLyrics, resolvedSongId);
			lastRefreshedSongId = resolvedSongId;
			aligner?.notifyExternalWordLyrics?.(resolvedSongId, 'AMLL TTML DB');
			return;
		}

		const laOrder = typeof aligner.getPriorityOrder === 'function'
			? aligner.getPriorityOrder()
			: ['official', 'amll', 'kugou', 'qq', 'aligner'];
		if (hasOfficialYrc && laOrder[0] === 'official' && !aligner.isAutoBestEnabled?.()) {
			emitProcessedLyrics(rawLyrics, resolvedSongId);
			lastRefreshedSongId = resolvedSongId;
			aligner?.notifyExternalWordLyrics?.(resolvedSongId, 'official');
			return;
		}

		// Emit base lyrics immediately before delegating source selection/alignment to LyricAligner.
		emitProcessedLyrics(hasOfficialYrc ? rawLyrics : { ...rawLyrics, yrc: undefined, source: undefined }, resolvedSongId);
		lastRefreshedSongId = resolvedSongId;

		const alignInputLyrics = isApiInterceptedYrc ? { ...rawLyrics, yrc: undefined } : rawLyrics;
		const baseLines = preProcessLyrics(alignInputLyrics);
		if (Array.isArray(baseLines) && baseLines.length > 0) {
			await aligner.alignLyrics({
				songId: resolvedSongId,
				lines: baseLines,
				rawLyrics: alignInputLyrics,
				signal: abortController.signal,
				onUpdate: (payload) => {
					if (!payload?.yrc?.lyric || abortController.signal.aborted || getPlayingSongId() !== resolvedSongId) {
						return;
					}
					if (payload.amllRaw?.yrc?.lyric) {
						emitProcessedLyrics(applyAmllRawPayload(rawLyrics, payload.amllRaw), resolvedSongId);
						return;
					}
					emitProcessedLyrics({
						...rawLyrics,
						yrc: payload.yrc,
						...(payload.lrc?.lyric?.trim() ? { lrc: payload.lrc } : {}),
						...(payload.tlyric?.lyric?.trim() ? { tlyric: payload.tlyric } : {}),
						...(payload.tlyricByLang ? { tlyricByLang: payload.tlyricByLang } : {}),
						...(payload.romalrc?.lyric?.trim() ? { romalrc: payload.romalrc } : {}),
						...(payload.duetTimes ? { duetTimes: payload.duetTimes } : {}),
						...(payload.duetEntries ? { duetEntries: payload.duetEntries } : {}),
						...(payload.source ? { source: payload.source } : {}),
					}, resolvedSongId);
				},
			});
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
		const hasExternalAligner = typeof window.rnpLyricAlignerBridge?.alignLyrics === 'function';
		const hasPriorityControl = typeof window.rnpLyricAlignerBridge?.getPriorityOrder === 'function';
		const isFromExternalAligner = Boolean(lastRawLyrics?.source?.externalAligner);
		if (
			(hasExternalAligner && !lastRawLyrics?.yrc?.lyric?.trim())
			|| isFromExternalAligner
			|| hasPriorityControl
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
	if (!window.rnpLyricAlignerBridge?.isDelaying?.(track)) scheduleLyricsRefresh(0, true);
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
