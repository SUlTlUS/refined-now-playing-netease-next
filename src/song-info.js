import { fetchSongDetailBySongId, getPlayingSong, getPlayingSongId } from './ncm-compat.js';
import { getSetting } from './utils.js';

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

const getPlayingAlias = (playingSong, songDetail = null) => {
	const alias = getFirstPlayingName([
		songDetail?.alia,
		songDetail?.alias,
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

	if (displayMode === 'translation-first') {
		return translation || alias;
	}
	if (displayMode === 'both') {
		return Array.from(new Set([alias, translation].filter(Boolean))).join('\n');
	}
	return alias || translation;
};

let cachedPlayingSongDetailId = '';
let cachedPlayingSongDetail = null;
let pendingPlayingSongDetailId = '';
let playingSongDetailAbortController = null;
let failedPlayingSongDetailId = '';
let failedPlayingSongDetailAt = 0;

export const getCachedPlayingSongDetail = (songId) => (
	normalizeText(songId) === cachedPlayingSongDetailId ? cachedPlayingSongDetail : null
);

export const requestPlayingSongDetail = (songId) => {
	const normalizedSongId = normalizeText(songId);
	if (!/^\d+$/.test(normalizedSongId)) {
		return null;
	}
	if (cachedPlayingSongDetailId === normalizedSongId || pendingPlayingSongDetailId === normalizedSongId) {
		return null;
	}
	if (failedPlayingSongDetailId === normalizedSongId && Date.now() - failedPlayingSongDetailAt < 30000) {
		return null;
	}

	playingSongDetailAbortController?.abort();
	const abortController = new AbortController();
	playingSongDetailAbortController = abortController;
	pendingPlayingSongDetailId = normalizedSongId;

	return fetchSongDetailBySongId(normalizedSongId, { signal: abortController.signal })
		.then((songDetail) => {
			if (abortController.signal.aborted) {
				return null;
			}
			pendingPlayingSongDetailId = '';
			if (!songDetail) {
				return null;
			}
			cachedPlayingSongDetailId = normalizedSongId;
			cachedPlayingSongDetail = songDetail;
			failedPlayingSongDetailId = '';
			failedPlayingSongDetailAt = 0;
			return songDetail;
		})
		.catch((error) => {
			if (!abortController.signal.aborted) {
				pendingPlayingSongDetailId = '';
				failedPlayingSongDetailId = normalizedSongId;
				failedPlayingSongDetailAt = Date.now();
				console.debug(`Failed to fetch song detail for ${normalizedSongId}`, error);
			}
			return null;
		});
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
	const title = normalizeText(
		playingSong?.resourceName
		?? playingSong?.name
		?? playingSong?.curTrack?.name
		?? playingSong?.data?.name
	) || 'Unknown Song';

	return {
		songId,
		title,
		artists,
		artistText: artists.map((artist) => artist.name).join(' / ') || 'Unknown Artist',
		alias: getPlayingAlias(playingSong, songDetail),
		album,
		coverUrl: getPlayingCoverUrl(playingSong),
	};
};
