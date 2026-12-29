import { fetchSongDetailBySongId, getNCMStore, getPlayingSong, getPlayingSongId } from './ncm-compat.js';
import { getSetting, isPlaceholderCoverUrl } from './utils.js';

export const EMPTY_IMAGE_URL = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
const DEFAULT_COVER_IMAGE_URL = 'orpheus://cache/?https://p1.music.126.net/UeTuwE7pvjBpypWLudqukA==/3132508627578625.jpg';

export const normalizeText = (value) => String(value ?? '').trim();
export const normalizeComparableText = (value) => normalizeText(value).toLowerCase().replace(/\s+/g, '');

export const resolveAlbumImageSize = (value = window.albumSize) => {
	const size = Number(value || 210);
	if (!Number.isFinite(size) || size <= 0) {
		return 210;
	}
	return size === 200 ? 210 : Math.round(size);
};

export const applyAlbumImageSize = (src, size = window.albumSize) => {
	const resolvedSize = resolveAlbumImageSize(size);
	let coverUrl = normalizeText(src);
	if (!coverUrl || coverUrl.startsWith('data:image/gif;')) {
		coverUrl = DEFAULT_COVER_IMAGE_URL;
	}

	if (/thumbnail=\d+y\d+/i.test(coverUrl)) {
		return coverUrl.replace(/thumbnail=\d+y\d+/ig, `thumbnail=${resolvedSize}y${resolvedSize}`);
	}
	if (/(^|[?&])param=\d+y\d+/i.test(coverUrl)) {
		return coverUrl.replace(/([?&])param=\d+y\d+/ig, `$1param=${resolvedSize}y${resolvedSize}`);
	}
	if (/music\.126\.net/i.test(coverUrl)) {
		return `${coverUrl}${coverUrl.includes('?') ? '&' : '?'}param=${resolvedSize}y${resolvedSize}`;
	}

	return coverUrl;
};

const getPlayingArtists = (playingSong) => {
	const artistCandidates = [
		playingSong?.resourceArtists,
		playingSong?.artists,
		playingSong?.curTrack?.artists,
		playingSong?.curTrack?.ar,
		playingSong?.data?.artists,
	];

	for (const candidates of artistCandidates) {
		if (!Array.isArray(candidates)) {
			continue;
		}

		const artists = candidates
			.map((artist) => ({
				id: normalizeText(artist?.id),
				name: normalizeText(artist?.name),
			}))
			.filter((artist) => artist.name);
		if (artists.length > 0) {
			return artists;
		}
	}

	return [];
};

const getFirstPlayingName = (candidates) => {
	for (const candidate of candidates) {
		if (Array.isArray(candidate)) {
			const name = candidate.map((value) => normalizeText(value)).filter(Boolean).join(' / ');
			if (name) {
				return name;
			}
			continue;
		}

		const name = normalizeText(candidate);
		if (name) {
			return name;
		}
	}

	return '';
};

const getPlayingAlias = (playingSong, songDetail = null, preloadedMeta = null) => {
	const alias = getFirstPlayingName([
		songDetail?.alia,
		songDetail?.alias,
		preloadedMeta?.alias,
		playingSong?.curTrack?.alia,
		playingSong?.curTrack?.alias,
		playingSong?.originFromTrack?.alia,
		playingSong?.originFromTrack?.alias,
		playingSong?.data?.alia,
		playingSong?.data?.alias,
		playingSong?.alia,
		playingSong?.alias,
	]);
	const translation = getFirstPlayingName([
		songDetail?.transNames,
		songDetail?.tns,
		preloadedMeta?.translation,
		playingSong?.curTrack?.transNames,
		playingSong?.curTrack?.tns,
		playingSong?.originFromTrack?.transNames,
		playingSong?.originFromTrack?.tns,
		playingSong?.data?.transNames,
		playingSong?.data?.tns,
		playingSong?.transNames,
		playingSong?.tns,
	]);
	const displayMode = getSetting('song-alias-display-mode', 'alias-first');

	if (displayMode === 'hide') {
		return '';
	}
	if (displayMode === 'translation-first') {
		return translation || alias;
	}
	if (displayMode === 'both') {
		return Array.from(new Set([alias, translation].filter(Boolean))).join(' · ');
	}
	return alias || translation;
};

const MAX_SONG_DETAIL_CACHE = 64;
const SONG_DETAIL_RETRY_COOLDOWN_MS = 30000;
const songDetailCache = new Map();
const preloadedTrackMetaCache = new Map();
const pendingSongDetailPromises = new Map();
const failedSongDetailAt = new Map();
let playingSongDetailAbortController = null;

const setLruCache = (cache, key, value, maxSize) => {
	if (!key || !value) {
		return;
	}
	if (cache.has(key)) {
		cache.delete(key);
	}
	cache.set(key, value);
	while (cache.size > maxSize) {
		const oldestKey = cache.keys().next().value;
		if (!oldestKey) {
			break;
		}
		cache.delete(oldestKey);
	}
};

const setSongDetailCache = (songId, songDetail) => {
	setLruCache(songDetailCache, songId, songDetail, MAX_SONG_DETAIL_CACHE);
};

const getPreloadedTrackMeta = (songId) => {
	const normalizedSongId = normalizeText(songId);
	if (!normalizedSongId || !preloadedTrackMetaCache.has(normalizedSongId)) {
		return null;
	}
	const meta = preloadedTrackMetaCache.get(normalizedSongId);
	preloadedTrackMetaCache.delete(normalizedSongId);
	preloadedTrackMetaCache.set(normalizedSongId, meta);
	return meta;
};

const extractPlaylistItemMeta = (item) => {
	const title = getFirstPlayingName([
		item?.resourceName,
		item?.name,
		item?.track?.name,
		item?.song?.name,
		item?.data?.name,
	]);
	const alias = getFirstPlayingName([
		item?.alia,
		item?.alias,
		item?.track?.alia,
		item?.track?.alias,
		item?.song?.alia,
		item?.song?.alias,
		item?.data?.alia,
		item?.data?.alias,
	]);
	const translation = getFirstPlayingName([
		item?.transNames,
		item?.tns,
		item?.track?.transNames,
		item?.track?.tns,
		item?.song?.transNames,
		item?.song?.tns,
		item?.data?.transNames,
		item?.data?.tns,
	]);
	return { title, alias, translation };
};

const isSongDetailInCooldown = (songId) => {
	const failedAt = failedSongDetailAt.get(songId);
	return Boolean(failedAt && Date.now() - failedAt < SONG_DETAIL_RETRY_COOLDOWN_MS);
};

export const getCachedPlayingSongDetail = (songId) => {
	const normalizedSongId = normalizeText(songId);
	if (!normalizedSongId || !songDetailCache.has(normalizedSongId)) {
		return null;
	}
	const detail = songDetailCache.get(normalizedSongId);
	songDetailCache.delete(normalizedSongId);
	songDetailCache.set(normalizedSongId, detail);
	return detail;
};

export const requestPlayingSongDetail = (songId) => {
	const normalizedSongId = normalizeText(songId);
	if (!/^\d+$/.test(normalizedSongId)) {
		return null;
	}
	if (songDetailCache.has(normalizedSongId)) {
		return null;
	}
	if (pendingSongDetailPromises.has(normalizedSongId)) {
		return pendingSongDetailPromises.get(normalizedSongId);
	}
	if (isSongDetailInCooldown(normalizedSongId)) {
		return null;
	}

	playingSongDetailAbortController?.abort();
	const abortController = new AbortController();
	playingSongDetailAbortController = abortController;

	const promise = fetchSongDetailBySongId(normalizedSongId, { signal: abortController.signal })
		.then((songDetail) => {
			if (abortController.signal.aborted) {
				return null;
			}
			if (!songDetail) {
				return null;
			}
			setSongDetailCache(normalizedSongId, songDetail);
			failedSongDetailAt.delete(normalizedSongId);
			return songDetail;
		})
		.catch((error) => {
			if (!abortController.signal.aborted) {
				failedSongDetailAt.set(normalizedSongId, Date.now());
				console.debug(`Failed to fetch song detail for ${normalizedSongId}`, error);
			}
			return null;
		})
		.finally(() => {
			if (pendingSongDetailPromises.get(normalizedSongId) === promise) {
				pendingSongDetailPromises.delete(normalizedSongId);
			}
			if (playingSongDetailAbortController === abortController) {
				playingSongDetailAbortController = null;
			}
		});

	pendingSongDetailPromises.set(normalizedSongId, promise);
	return promise;
};

const getPlayingAlbumInfo = (playingSong) => {
	const albumCandidates = [
		{
			id: playingSong?.resourceAlbum?.id,
			name: playingSong?.resourceAlbum?.name,
		},
		{
			id: playingSong?.resourceAlbumId,
			name: playingSong?.resourceAlbumName,
		},
		{
			id: playingSong?.curTrack?.album?.id,
			name: playingSong?.curTrack?.album?.name,
		},
		{
			id: playingSong?.curTrack?.al?.id,
			name: playingSong?.curTrack?.al?.name,
		},
		{
			id: playingSong?.data?.album?.id,
			name: playingSong?.data?.album?.name,
		},
	];

	for (const album of albumCandidates) {
		const albumName = normalizeText(album?.name);
		if (albumName) {
			return {
				id: normalizeText(album?.id),
				name: albumName,
			};
		}
	}

	return {
		id: '',
		name: '',
	};
};

const getPlayingCoverUrl = (playingSong) => {
	const coverCandidates = [
		playingSong?.resourceCoverUrl,
		playingSong?.curTrack?.album?.picUrl,
		playingSong?.curTrack?.al?.picUrl,
		playingSong?.curTrack?.coverUrl,
		playingSong?.data?.album?.picUrl,
	];

	for (const candidate of coverCandidates) {
		const coverUrl = normalizeText(candidate);
		if (coverUrl) {
			return applyAlbumImageSize(coverUrl);
		}
	}

	return applyAlbumImageSize(EMPTY_IMAGE_URL);
};

export const getCurrentPlayingInfo = () => {
	const playingSong = getPlayingSong() ?? {};
	const artists = getPlayingArtists(playingSong);
	const album = getPlayingAlbumInfo(playingSong);
	const songId = getPlayingSongId();
	const songDetail = getCachedPlayingSongDetail(songId);
	const preloadedMeta = getPreloadedTrackMeta(songId);
	const title = normalizeText(
		playingSong?.resourceName
		?? playingSong?.name
		?? playingSong?.curTrack?.name
		?? playingSong?.data?.name
		?? songDetail?.name
		?? preloadedMeta?.title
	) || 'Unknown Song';

	return {
		songId,
		title,
		artists,
		artistText: artists.map((artist) => artist.name).join(' / ') || 'Unknown Artist',
		alias: getPlayingAlias(playingSong, songDetail, preloadedMeta),
		album,
		coverUrl: getPlayingCoverUrl(playingSong),
	};
};

const getPlaylistItemId = (item) => {
	if (typeof item === 'string' || typeof item === 'number') {
		return normalizeText(item);
	}
	return normalizeText(
		item?.resourceId
		?? item?.id
		?? item?.track?.id
		?? item?.originFromTrack?.id
		?? item?.song?.id
		?? item?.data?.id
	);
};

const getPlaylistItemCoverUrl = (item) => {
	const candidates = [
		item?.coverUrl,
		item?.picUrl,
		item?.album?.picUrl,
		item?.al?.picUrl,
		item?.resourceCoverUrl,
		item?.track?.album?.picUrl,
		item?.track?.al?.picUrl,
		item?.track?.coverUrl,
		item?.data?.album?.picUrl,
		item?.data?.al?.picUrl,
		item?.song?.album?.picUrl,
	];
	for (const candidate of candidates) {
		const url = normalizeText(candidate);
		if (url) {
			return url;
		}
	}
	const songId = getPlaylistItemId(item);
	if (songId) {
		const detail = songDetailCache.get(songId);
		const detailCover = normalizeText(detail?.al?.picUrl ?? detail?.album?.picUrl);
		if (detailCover) {
			return detailCover;
		}
	}
	return '';
};

const isPrimitiveId = (value) => (
	(typeof value === 'string' && value.trim().length > 0)
	|| (typeof value === 'number' && Number.isFinite(value))
);

const getSiblingTrackLookupMaps = (container, state) => {
	const mapKeys = ['trackMap', 'songMap', 'tracksById', 'entities', 'byId', 'map'];
	const maps = [];
	const sources = [container, state?.playingList, state?.playing, state?.playlist];
	for (const source of sources) {
		if (!source || typeof source !== 'object') {
			continue;
		}
		for (const key of mapKeys) {
			const candidate = source[key];
			if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
				maps.push(candidate);
			}
		}
	}
	return maps;
};

const resolvePlaylistEntries = (rawList, container, state) => {
	if (!Array.isArray(rawList) || rawList.length === 0) {
		return [];
	}
	const firstValid = rawList.find((item) => item !== null && item !== undefined);
	if (typeof firstValid === 'object') {
		return rawList;
	}
	if (!isPrimitiveId(firstValid)) {
		return [];
	}
	const lookupMaps = getSiblingTrackLookupMaps(container, state);
	return rawList.map((entry) => {
		if (entry && typeof entry === 'object') {
			return entry;
		}
		const id = normalizeText(entry);
		if (!id) {
			return { id: '' };
		}
		for (const map of lookupMaps) {
			const resolved = map[id] ?? map[entry];
			if (resolved && typeof resolved === 'object') {
				return resolved;
			}
		}
		return { id };
	});
};

const isRandomPlayMode = (playingList, state) => {
	const mode = normalizeText(
		playingList?.playMode
		?? state?.playing?.playMode
	).toLowerCase();
	return mode.includes('random') || mode.includes('shuffle') || mode === '2';
};

const getPlayingListArray = (playingList, state = null) => {
	const containers = [playingList, state?.playing?.playingList].filter(
		(candidate) => candidate && typeof candidate === 'object'
	);
	const randomKeys = ['randomList', 'randomQueue', 'shuffleList'];
	const baseKeys = ['trackQueue', 'list', 'playingList', 'tracks', 'queue', 'items', 'data', 'originList', 'randomList', 'shuffleList'];
	const orderedKeys = isRandomPlayMode(playingList, state)
		? [...randomKeys, ...baseKeys]
		: baseKeys;

	for (const container of containers) {
		for (const key of orderedKeys) {
			const value = container[key];
			const resolved = resolvePlaylistEntries(value, container, state);
			if (resolved.length > 0) {
				return resolved;
			}
		}
		for (const value of Object.values(container)) {
			const resolved = resolvePlaylistEntries(value, container, state);
			if (resolved.length > 0) {
				return resolved;
			}
		}
	}
	return [];
};

const getAdjacentPlaylistItems = (radius = 2) => {
	const resolvedRadius = Math.max(0, Math.floor(Number(radius) || 0));
	if (resolvedRadius === 0) {
		return [];
	}
	const state = getNCMStore()?.getState?.();
	const playingList = state?.playingList;
	const list = getPlayingListArray(playingList, state);
	if (list.length <= 1) {
		return [];
	}

	const currentSongId = normalizeText(getPlayingSongId());
	const rawIndex = Number(
		playingList?.currentIndex
		?? playingList?.playingIndex
		?? playingList?.curIndex
		?? playingList?.index
	);
	let currentIndex = -1;
	if (Number.isInteger(rawIndex) && rawIndex >= 0 && rawIndex < list.length) {
		const itemId = getPlaylistItemId(list[rawIndex]);
		if (!currentSongId || itemId === currentSongId) {
			currentIndex = rawIndex;
		}
	}
	if (currentIndex < 0 && currentSongId) {
		currentIndex = list.findIndex((item) => getPlaylistItemId(item) === currentSongId);
	}
	if (currentIndex < 0) {
		return [];
	}

	const offsets = [];
	for (let step = 1; step <= resolvedRadius; step += 1) {
		offsets.push(step, -step);
	}

	const items = [];
	for (const offset of offsets) {
		const idx = ((currentIndex + offset) % list.length + list.length) % list.length;
		if (idx === currentIndex) {
			continue;
		}
		items.push(list[idx]);
	}
	return items;
};

export const getAdjacentPlayingCoverUrls = (radius = 2) => {
	const items = getAdjacentPlaylistItems(radius);
	const seen = new Set();
	const urls = [];
	for (const item of items) {
		const rawCover = getPlaylistItemCoverUrl(item);
		if (!rawCover) {
			continue;
		}
		const formatted = applyAlbumImageSize(rawCover);
		if (!formatted || isPlaceholderCoverUrl(formatted) || seen.has(formatted)) {
			continue;
		}
		seen.add(formatted);
		urls.push(formatted);
	}
	return urls;
};

export const getAdjacentPlayingTitles = (radius = 2) => {
	const items = getAdjacentPlaylistItems(radius);
	const seen = new Set();
	const titles = [];
	for (const item of items) {
		const songId = getPlaylistItemId(item);
		const detailTitle = songId ? normalizeText(songDetailCache.get(songId)?.name) : '';
		const metaTitle = extractPlaylistItemMeta(item).title;
		const title = metaTitle || detailTitle;
		if (!title || seen.has(title)) {
			continue;
		}
		seen.add(title);
		titles.push(title);
	}
	return titles;
};

export const preloadAdjacentSongDetails = (radius = 2, options = {}) => {
	const onSongDetailLoaded = typeof options?.onSongDetailLoaded === 'function'
		? options.onSongDetailLoaded
		: null;
	const items = getAdjacentPlaylistItems(radius);
	const seenIds = new Set();
	const titles = [];
	const seenTitles = new Set();
	for (const item of items) {
		const songId = getPlaylistItemId(item);
		const meta = extractPlaylistItemMeta(item);
		if (songId && (meta.title || meta.alias || meta.translation)) {
			setLruCache(preloadedTrackMetaCache, songId, meta, MAX_SONG_DETAIL_CACHE);
		}
		const cachedDetailTitle = songId && songDetailCache.has(songId)
			? normalizeText(songDetailCache.get(songId)?.name)
			: '';
		for (const candidateTitle of [meta.title, cachedDetailTitle]) {
			if (candidateTitle && !seenTitles.has(candidateTitle)) {
				seenTitles.add(candidateTitle);
				titles.push(candidateTitle);
			}
		}
		if (!/^\d+$/.test(songId) || seenIds.has(songId)) {
			continue;
		}
		seenIds.add(songId);
		if (songDetailCache.has(songId) || pendingSongDetailPromises.has(songId) || isSongDetailInCooldown(songId)) {
			continue;
		}
		const promise = fetchSongDetailBySongId(songId)
			.then((songDetail) => {
				if (!songDetail) {
					return null;
				}
				setSongDetailCache(songId, songDetail);
				failedSongDetailAt.delete(songId);
				if (onSongDetailLoaded) {
					onSongDetailLoaded(songDetail);
				}
				return songDetail;
			})
			.catch((error) => {
				failedSongDetailAt.set(songId, Date.now());
				console.debug(`Failed to preload song detail for ${songId}`, error);
				return null;
			})
			.finally(() => {
				if (pendingSongDetailPromises.get(songId) === promise) {
					pendingSongDetailPromises.delete(songId);
				}
			});
		pendingSongDetailPromises.set(songId, promise);
	}
	return titles;
};
