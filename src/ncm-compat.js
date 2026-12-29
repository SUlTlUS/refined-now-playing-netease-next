const ROOT_STORE_CANDIDATES = [
	() => document.getElementById('root')?._reactRootContainer?._internalRoot?.current?.child?.child?.memoizedProps?.store,
	() => document.getElementById('root')?._reactRootContainer?._internalRoot?.current?.child?.memoizedProps?.store,
	() => document.getElementById('root')?._reactRootContainer?._internalRoot?.current?.memoizedProps?.store,
	() => document.getElementById('root')?._reactRootContainer?._internalRoot?.current?.memoizedState?.element?.props?.store,
];

const AMLL_PLAYER_BUTTON_SELECTOR = '#btn_pc_minibar_play';
const V3_PLAY_BUTTON_SELECTOR = 'footer > * > * > .middle > *:nth-child(1) > button:nth-child(3)';
const V3_FAVORITE_BUTTON_SELECTOR = 'footer .left button:nth-child(1)';
const V3_PLAY_MODE_BUTTON_SELECTOR = 'footer > * > * > .middle > *:nth-child(1) > button:nth-child(1)';
const PAUSE_TEXT_PATTERN = /pause|\u6682\u505c/;
const TRANSPORT_LABEL_PATTERNS = {
	previous: /previous|prev|rewind|back|last|\u4e0a\u4e00\u9996|\u4e0a\u4e00\u66f2|\u4e0a\u9996|\u4e0a\u66f2/,
	next: /next|forward|\u4e0b\u4e00\u9996|\u4e0b\u4e00\u66f2|\u4e0b\u9996|\u4e0b\u66f2/,
	play: /play|pause|\u64ad\u653e|\u6682\u505c/,
};
const PLAY_MODE_LABEL_PATTERN = /play.?mode|playback.?mode|shuffle|random|order|repeat|loop|singleloop|single|cycle|\u64ad\u653e\u6a21\u5f0f|\u5fc3\u52a8\u6a21\u5f0f|\u968f\u673a|\u987a\u5e8f|\u5faa\u73af|\u5355\u66f2|\u5217\u8868\u5faa\u73af/;
const PLAY_MODE_EXCLUDE_PATTERN = /playlist|queue|\u64ad\u653e\u5217\u8868|\u64ad\u653e\u961f\u5217|\u6b4c\u66f2\u5217\u8868|\u6b4c\u5355/;
const PLAYLIST_LABEL_PATTERN = /playlist|queue|\u64ad\u653e\u5217\u8868|\u64ad\u653e\u961f\u5217/;
export const PLAY_MODES = {
	ORDER: 'type-order',
	REPEAT: 'type-repeat',
	AI: 'type-ai',
	ONE: 'type-one',
	RANDOM: 'type-random',
};
export const AUDIO_QUALITY_TYPES = {
	NORMAL: 'normal',
	HIGH: 'high',
	LOSSLESS: 'lossless',
	HIRES: 'hires',
	DOLBY_ATMOS: 'dolbyatmos',
	JYEFFECT: 'jyeffect',
	JYMASTER: 'jymaster',
	SKY: 'sky',
	VIVID: 'vivid',
	CLOUD: 'cloud',
	LOCAL: 'local',
};

const normalizeString = (value) => String(value ?? '').trim();
const normalizeClassName = (value) => {
	if (typeof value === 'string') {
		return value;
	}
	if (typeof value?.baseVal === 'string') {
		return value.baseVal;
	}
	return normalizeString(value);
};

export const getNCMStore = () => {
	for (const getStore of ROOT_STORE_CANDIDATES) {
		try {
			const store = getStore();
			if (store?.getState && store?.subscribe) {
				return store;
			}
		} catch (error) {
			console.debug('Failed to resolve NCM store candidate', error);
		}
	}
	return null;
};

export const dispatchNCMAction = (action) => {
	const store = getNCMStore();
	if (typeof store?.dispatch !== 'function') {
		return false;
	}

	try {
		store.dispatch(action);
		return true;
	} catch (error) {
		console.warn('Failed to dispatch NCM action', action, error);
		return false;
	}
};

export const jumpToAdjacentTrack = (flag) => dispatchNCMAction({
	type: 'playingList/jump2Track',
	payload: {
		flag,
		type: 'call',
		triggerScene: 'miniBar',
	},
});

export const minimizeWindow = () => dispatchNCMAction({
	type: 'app/minimizeWindow',
});

export const isWindowMaximized = () => Boolean(getNCMStore()?.getState?.()?.app?.isMaxWindow);

export const maximizeWindow = () => dispatchNCMAction({
	type: isWindowMaximized() ? 'app/restoreWindow' : 'app/maximizeWindow',
});

const seekListeners = new Set();
let hasWrappedSeekChannel = false;
let hasWrappedSeekAdapter = false;

const notifySeekListeners = (name, args) => {
	if (name !== 'audioplayer.seek' || !Array.isArray(args)) {
		return;
	}
	const seconds = Number(args[2]);
	if (!Number.isFinite(seconds) || seconds < 0) {
		return;
	}
	const songId = normalizeString(args[0]);
	for (const listener of seekListeners) {
		try {
			listener(seconds, songId);
		} catch (error) {
			console.warn('Failed to handle audioplayer.seek listener', error);
		}
	}
};

const ensureSeekInterceptors = () => {
	if (!hasWrappedSeekChannel && typeof channel !== 'undefined' && typeof channel?.call === 'function') {
		hasWrappedSeekChannel = true;
		const originalCall = channel.call;
		channel.call = function (name, callback, args, ...rest) {
			notifySeekListeners(name, args);
			return originalCall.call(this, name, callback, args, ...rest);
		};
	}

	const adapter = window.legacyNativeCmder?._envAdapter;
	if (!hasWrappedSeekAdapter && typeof adapter?.callAdapter === 'function') {
		hasWrappedSeekAdapter = true;
		const originalCallAdapter = adapter.callAdapter;
		adapter.callAdapter = function (name, callback, args, ...rest) {
			notifySeekListeners(name, args);
			return originalCallAdapter.call(this, name, callback, args, ...rest);
		};
	}
};

export const subscribeSeek = (listener) => {
	if (typeof listener !== 'function') {
		return () => {};
	}
	ensureSeekInterceptors();
	seekListeners.add(listener);
	return () => {
		seekListeners.delete(listener);
	};
};

export const seekPlayingPosition = (seconds) => {
	const numericSeconds = Number(seconds);
	if (!Number.isFinite(numericSeconds)) {
		return false;
	}
	const trialStart = Number(getPlayingSong()?.freeTrialInfo?.start) || 0;
	return dispatchNCMAction({
		type: 'playing/setPlayingPosition',
		payload: {
			duration: Math.max(0, numericSeconds - trialStart),
		},
	});
};

const parseClockSeconds = (text) => {
	const match = normalizeString(text).match(/^(\d{1,3}):(\d{2})(?::(\d{2}))?$/);
	if (!match) {
		return null;
	}
	if (match[3] !== undefined) {
		return (Number(match[1]) * 3600) + (Number(match[2]) * 60) + Number(match[3]);
	}
	return (Number(match[1]) * 60) + Number(match[2]);
};

export const getCurrentDurationFromDom = () => {
	const footer = document.querySelector('footer');
	if (!footer) {
		return null;
	}

	const rangeInput = footer.querySelector('input[type="range"]');
	if (rangeInput) {
		const raw = rangeInput.getAttribute?.('max') ?? rangeInput.max ?? rangeInput.getAttribute?.('aria-valuemax');
		const value = Number(raw);
		if (raw !== '' && raw !== null && raw !== undefined && Number.isFinite(value) && value > 0) {
			return value;
		}
	}

	const nodes = Array.from(footer.querySelectorAll('*'));
	for (const node of nodes) {
		if (node.children?.length) {
			continue;
		}
		const text = normalizeString(node.textContent);
		const pairMatch = text.match(/^\d{1,3}:\d{2}(?::\d{2})?\s*\/\s*(\d{1,3}:\d{2}(?::\d{2})?)$/);
		if (pairMatch) {
			const parsed = parseClockSeconds(pairMatch[1]);
			if (parsed !== null && parsed > 0) {
				return parsed;
			}
		}
	}

	return null;
};

const toDurationSeconds = (rawValue, defaultUnit = 'ms', domDuration = 0) => {
	const raw = Number(rawValue);
	if (!Number.isFinite(raw) || raw <= 0) {
		return 0;
	}
	if (domDuration > 0) {
		const asSecondsDiff = Math.abs(raw - domDuration);
		const asMsDiff = Math.abs((raw / 1000) - domDuration);
		const tolerance = Math.max(5, domDuration * 0.15);
		if (asMsDiff <= tolerance && asMsDiff < asSecondsDiff) {
			return raw / 1000;
		}
		if (asSecondsDiff <= tolerance && asSecondsDiff <= asMsDiff) {
			return raw;
		}
		if (raw > domDuration * 50) {
			return raw / 1000;
		}
		return raw;
	}
	if (defaultUnit === 'ms') {
		return raw >= 1000 ? raw / 1000 : raw;
	}
	return raw > 86400 ? raw / 1000 : raw;
};

export const resolveDurationSeconds = (playingSong, domDuration = 0) => {
	const validDomDuration = Number.isFinite(Number(domDuration)) && Number(domDuration) > 0
		? Number(domDuration)
		: 0;
	if (!playingSong || typeof playingSong !== 'object') {
		return validDomDuration;
	}

	const msCandidates = [
		playingSong?.curPlaying?.voice?.duration,
		playingSong?.curPlaying?.program?.duration,
		playingSong?.curPlaying?.mainSong?.duration,
		playingSong?.curPlaying?.track?.duration,
		playingSong?.curPlaying?.track?.dt,
		playingSong?.curTrack?.duration,
		playingSong?.curTrack?.dt,
		playingSong?.originFromTrack?.duration,
		playingSong?.originFromTrack?.dt,
		playingSong?.dt,
		playingSong?.resourceDuration,
		playingSong?.data?.duration,
		playingSong?.data?.dt,
	];

	for (const candidate of msCandidates) {
		const resolved = toDurationSeconds(candidate, 'ms', validDomDuration);
		if (resolved > 0) {
			return resolved;
		}
	}

	const secondsCandidate = toDurationSeconds(playingSong?.duration, 's', validDomDuration);
	if (secondsCandidate > 0) {
		return secondsCandidate;
	}

	return validDomDuration;
};

export const getCurrentProgressFromDom = (duration = 0) => {
	const footer = document.querySelector('footer');
	if (!footer) {
		return null;
	}

	const rangeInput = footer.querySelector('input[type="range"]');
	if (rangeInput) {
		const raw = rangeInput.value ?? rangeInput.getAttribute?.('aria-valuenow');
		const value = Number(raw);
		if (raw !== '' && raw !== null && raw !== undefined && Number.isFinite(value) && value >= 0) {
			return value;
		}
	}

	const normalizedDuration = Number(duration) > 0 ? Number(duration) : 0;
	if (normalizedDuration > 0) {
		const slider = footer.querySelector('[class*="StyledSliderContainer"], [class*="slider-default"], [role="slider"]');
		const style = slider?.getAttribute?.('style') || '';
		const percentMatch = style.match(/--track-(?:precent|percent)\s*:\s*([0-9.]+)\s*%/i);
		if (percentMatch) {
			const percent = Number(percentMatch[1]);
			if (Number.isFinite(percent) && percent >= 0 && percent <= 100) {
				return (percent / 100) * normalizedDuration;
			}
		}
	}

	const nodes = Array.from(footer.querySelectorAll('*'));
	for (const node of nodes) {
		if (node.children?.length) {
			continue;
		}
		const text = normalizeString(node.textContent);
		const pairMatch = text.match(/^(\d{1,3}:\d{2}(?::\d{2})?)\s*\/\s*\d{1,3}:\d{2}(?::\d{2})?$/);
		if (pairMatch) {
			return parseClockSeconds(pairMatch[1]);
		}
	}

	return null;
};

export const getPlayingState = () => {
	const state = getNCMStore()?.getState?.();
	return state?.playing ?? null;
};

export const getPlayingSong = () => {
	const playingState = getPlayingState();
	if (playingState) {
		return playingState;
	}

	return null;
};

const normalizeVolumeValue = (value) => {
	if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
	const numericValue = Number(value);
	if (!Number.isFinite(numericValue)) {
		return null;
	}
	if (numericValue >= 0 && numericValue <= 1) {
		return numericValue;
	}
	if (numericValue > 1 && numericValue <= 100) {
		return numericValue / 100;
	}
	return null;
};

const getCurrentVolumeFromStore = () => {
	const playing = getNCMStore()?.getState()?.playing;
	return normalizeVolumeValue(playing?.playingVolume);
};

export const setPlayerVolume = (volume) => {
	const numeric = Number(volume);
	if (!Number.isFinite(numeric)) {
		return false;
	}
	const normalizedVolume = Math.max(0, Math.min(1, numeric));
	let dispatched = false;
	const store = getNCMStore();
	if (typeof store?.dispatch === 'function') {
		try {
			store.dispatch({ type: 'playing/onVolumeUpdate', payload: { playingVolume: normalizedVolume } });
			dispatched = true;
		} catch (error) {
			console.debug('Failed to dispatch playing/onVolumeUpdate', error);
		}
	}
	if (typeof legacyNativeCmder !== 'undefined' && typeof legacyNativeCmder?._envAdapter?.callAdapter === 'function') {
		legacyNativeCmder._envAdapter.callAdapter('audioplayer.setVolume', () => {}, ['', '', normalizedVolume]);
		return true;
	}
	if (typeof channel !== 'undefined' && typeof channel?.call === 'function') {
		channel.call('audioplayer.setVolume', () => {}, ['', '', normalizedVolume]);
		return true;
	}
	return dispatched;
};

export const getCurrentVolumeFromPlayer = () => {
	const storeVolume = getCurrentVolumeFromStore();
	if (storeVolume !== null) {
		return storeVolume;
	}

	try {
		const playerSettings = JSON.parse(localStorage.getItem('NM_SETTING_PLAYER') || '{}');
		const volume = [
			playerSettings?.volume,
			playerSettings?.vol,
			playerSettings?.volumeValue,
		].map(normalizeVolumeValue).find((candidate) => candidate !== null);
		if (volume !== undefined) {
			return volume;
		}
	} catch (error) {
		console.debug('Failed to read NM_SETTING_PLAYER.volume', error);
	}

	return null;
};

export const getInitialVolume = () => {
	const volume = getCurrentVolumeFromPlayer();
	if (volume !== null) {
		return volume;
	}

	return 0.5;
};

const getVolumeFromEventArgs = (...args) => {
	for (const arg of [...args].reverse()) {
		const directVolume = normalizeVolumeValue(arg);
		if (directVolume !== null) {
			return directVolume;
		}

		if (arg && typeof arg === 'object') {
			const nestedVolume = [
				arg.volume,
				arg.vol,
				arg.value,
				arg.currentVolume,
			].map(normalizeVolumeValue).find((candidate) => candidate !== null);
			if (nestedVolume !== undefined) {
				return nestedVolume;
			}
		}
	}

	return null;
};

export const subscribeVolume = (setVolume, isDragging) => {
	// Native setVolume may leave NM_SETTING_PLAYER unchanged until a later write.
	let lastStoredVolume = getCurrentVolumeFromPlayer();
	let lastStoreVolume = getCurrentVolumeFromStore();
	const syncVolumeState = () => {
		const currentVolume = getCurrentVolumeFromPlayer();
		if (currentVolume === lastStoredVolume) return;
		lastStoredVolume = currentVolume;
		if (currentVolume !== null && !isDragging()) {
			setVolume(currentVolume);
		}
	};
	const syncStoreVolumeState = () => {
		const currentStoreVolume = getCurrentVolumeFromStore();
		if (currentStoreVolume === lastStoreVolume) return;
		lastStoreVolume = currentStoreVolume;
		lastStoredVolume = currentStoreVolume;
		if (currentStoreVolume !== null && !isDragging()) {
			setVolume(currentStoreVolume);
		}
	};
	const onVolumeChange = (...args) => {
		const nextVolume = getVolumeFromEventArgs(...args) ?? getCurrentVolumeFromPlayer();
		if (nextVolume !== null && !isDragging()) {
			setVolume(nextVolume);
		}
	};

	const unsubscribeStore = getNCMStore()?.subscribe?.(syncStoreVolumeState);
	appendRegisterCall('Volume', 'audioplayer', onVolumeChange);
	window.addEventListener('storage', syncVolumeState);
	const volumeSyncTimer = unsubscribeStore ? null : window.setInterval(syncVolumeState, 700);

	return () => {
		unsubscribeStore?.();
		removeRegisterCall('Volume', 'audioplayer', onVolumeChange);
		window.removeEventListener('storage', syncVolumeState);
		if (volumeSyncTimer !== null) {
			window.clearInterval(volumeSyncTimer);
		}
	};
};

export const isValidArtistId = (id) => /^[1-9]\d*$/.test(normalizeString(id));

export const getArtistHref = (artist) => (
	isValidArtistId(artist?.id) ? `#/m/artist/?id=${normalizeString(artist.id)}` : ''
);

export const getNCMHistory = () => {
	const root = document.getElementById('root');
	const fiber = root?._reactRootContainer?._internalRoot?.current;
	if (!fiber) {
		return null;
	}

	const stack = [fiber];
	const visited = new Set();
	let steps = 0;
	while (stack.length > 0 && steps++ < 5000) {
		const current = stack.pop();
		if (!current || visited.has(current)) {
			continue;
		}
		visited.add(current);

		const props = current.memoizedProps;
		const history = typeof props?.history?.push === 'function'
			? props.history
			: props?.value?.history;
		if (typeof history?.push === 'function') {
			return history;
		}

		if (current.child) {
			stack.push(current.child);
		}
		if (current.sibling) {
			stack.push(current.sibling);
		}
	}

	return null;
};

export const navigateToArtist = (artist) => {
	const artistId = normalizeString(artist?.id);
	if (!isValidArtistId(artistId)) {
		return false;
	}

	const history = getNCMHistory();
	if (!history) {
		return false;
	}

	const pathname = `/userDetail/artist/${artistId}`;
	const artistName = normalizeString(artist?.name);
	try {
		history.push({
			pathname,
			search: '',
			state: {
				resource: {
					id: artistId,
					...(artistName ? { name: artistName } : {}),
				},
				resourceType: 'artist',
			},
		});
		if (history.location && typeof history.location.pathname === 'string') {
			return history.location.pathname === pathname;
		}
		return true;
	} catch (error) {
		console.warn('Failed to navigate to artist via NCM history', error);
		return false;
	}
};

export const getCurrentAudioQuality = () => {
	const playingSong = getPlayingSong();
	const quality = normalizeString(playingSong?.resourcePlayingQuality).toLowerCase();
	const envSound = normalizeString(playingSong?.resourcePlayingEnvSound).toLowerCase();
	const trackFileType = normalizeString(playingSong?.trackFileType).toLowerCase();
	const resourceType = normalizeString(playingSong?.resourceType).toLowerCase();
	const isCloudSong = (resourceType === '' || resourceType === 'track') && Boolean(
		playingSong?.curPlaying?.track?.privilege?.cloudSong
		|| playingSong?.curTrack?.privilege?.cloudSong
		|| playingSong?.resourcePrivilege?.cloudSong
	);

	if (trackFileType === 'local') {
		return AUDIO_QUALITY_TYPES.LOCAL;
	}
	if (isCloudSong) {
		return AUDIO_QUALITY_TYPES.CLOUD;
	}
	if (envSound === 'dolby') {
		return AUDIO_QUALITY_TYPES.DOLBY_ATMOS;
	}
	if (envSound === 'sky') {
		return AUDIO_QUALITY_TYPES.SKY;
	}
	switch (quality) {
		case '64acc':
		case 'standard':
		case 'higher': return AUDIO_QUALITY_TYPES.NORMAL;
		case 'exhigh': return AUDIO_QUALITY_TYPES.HIGH;
		case 'lossless':
		case 'loseless': return AUDIO_QUALITY_TYPES.LOSSLESS;
		case 'hires': return AUDIO_QUALITY_TYPES.HIRES;
		case 'dolby': return AUDIO_QUALITY_TYPES.DOLBY_ATMOS;
		case 'jyeffect': return AUDIO_QUALITY_TYPES.JYEFFECT;
		case 'jymaster': return AUDIO_QUALITY_TYPES.JYMASTER;
		case 'sky': return AUDIO_QUALITY_TYPES.SKY;
		case 'vivid': return AUDIO_QUALITY_TYPES.VIVID;
	}
	const value = Number(quality);
	if (!Number.isFinite(value) || value <= 0) return null;
	// Quality codes are in kbps/tier codes, while some player payloads report bps.
	const bitrate = value >= 10000 ? value / 1000 : value;
	if (bitrate <= 192) return AUDIO_QUALITY_TYPES.NORMAL;
	if (bitrate <= 320) return AUDIO_QUALITY_TYPES.HIGH;
	if (bitrate <= 999) return AUDIO_QUALITY_TYPES.LOSSLESS;
	if (bitrate <= 1999) return AUDIO_QUALITY_TYPES.HIRES;
	if (bitrate <= 2999) return AUDIO_QUALITY_TYPES.DOLBY_ATMOS;
	if (bitrate <= 3999) return AUDIO_QUALITY_TYPES.JYEFFECT;
	if (bitrate <= 4999) return AUDIO_QUALITY_TYPES.JYMASTER;
	if (bitrate <= 5999) return AUDIO_QUALITY_TYPES.SKY;
	if (bitrate <= 6999) return AUDIO_QUALITY_TYPES.VIVID;
	return null;
};

export const getPlayingSongId = () => {
	const playingSong = getPlayingSong();
	const candidates = [
		playingSong?.resourceTrackId,
		playingSong?.originFromTrack?.lrcid,
		playingSong?.originFromTrack?.track?.tid,
		playingSong?.curTrack?.id,
		playingSong?.id,
		playingSong?.data?.id,
		playingSong?.resourceId,
		playingSong?.curPlaying?.voice?.id,
		playingSong?.curPlaying?.program?.id,
	];

	for (const candidate of candidates) {
		const normalized = normalizeString(candidate);
		if (normalized) {
			return normalized;
		}
	}

	return '';
};

export const getLyricApiUrl = (songId, { cloud = false, userId = '' } = {}) => {
	const normalizedSongId = normalizeString(songId);
	if (!normalizedSongId) {
		return '';
	}

	const domain = window?.APP_CONF?.domain ?? 'https://music.163.com';
	if (cloud) {
		const params = new URLSearchParams({ songId: normalizedSongId, userId: normalizeString(userId), lv: '-1', kv: '-1' });
		return `${domain}/api/cloud/lyric/get?${params}`;
	}
	return `${domain}/api/song/lyric/v1?tv=0&lv=0&rv=0&kv=0&yv=0&ytv=0&yrv=0&cp=false&id=${normalizedSongId}`;
};

export const fetchLyricsBySongId = async (songId, { signal } = {}) => {
	const playing = getPlayingState();
	const currentSongRequested = normalizeString(songId) === getPlayingSongId() || normalizeString(songId) === normalizeString(playing?.onlineResourceId);
	const cloud = currentSongRequested && (
		Number(playing?.curPlaying?.track?.songType ?? playing?.curTrack?.songType) === 1 || playing?.resourceIsCloudSong === true
	);
	const lyricApiUrl = getLyricApiUrl(songId, { cloud, userId: getNCMStore()?.getState()?.host?.uid });
	if (!lyricApiUrl) {
		return null;
	}

	const response = await fetch(lyricApiUrl, { signal });
	if (!response.ok) {
		throw new Error(`Failed to fetch lyrics: ${response.status} ${response.statusText}`);
	}

	const lyrics = await response.json();
	if (!cloud) {
		return lyrics;
	}
	// Cloud uploads return plain LRC strings, unlike the regular lyric API.
	const normalized = { ...lyrics, source: { name: '网易云音乐网盘' } };
	for (const key of ['lrc', 'yrc', 'tlyric', 'ytlrc', 'ttlrc', 'romalrc', 'yromalrc']) {
		if (typeof normalized[key] === 'string') {
			normalized[key] = { lyric: normalized[key] };
		}
	}
	return normalized;
};

export const getSongDetailApiUrl = (songId) => {
	const normalizedSongId = normalizeString(songId);
	if (!/^\d+$/.test(normalizedSongId)) {
		return '';
	}

	const domain = window?.APP_CONF?.domain ?? 'https://music.163.com';
	return `${domain}/api/song/detail/?id=${normalizedSongId}&ids=${encodeURIComponent(`[${normalizedSongId}]`)}`;
};

export const fetchSongDetailBySongId = async (songId, { signal } = {}) => {
	const songDetailApiUrl = getSongDetailApiUrl(songId);
	if (!songDetailApiUrl) {
		return null;
	}

	const response = await fetch(songDetailApiUrl, { signal });
	if (!response.ok) {
		throw new Error(`Failed to fetch song detail: ${response.status} ${response.statusText}`);
	}

	const payload = await response.json();
	return payload?.songs?.[0] ?? null;
};

const getDirectPlayerButton = () => (
	document.querySelector(AMLL_PLAYER_BUTTON_SELECTOR)
	|| document.querySelector(V3_PLAY_BUTTON_SELECTOR)
);

export const getPlayerButton = () => (
	findPlayButtonInButtons(sortButtonsByPosition(getFooterButtons()))
	|| getDirectPlayerButton()
);

export const getPlayingPlayerButton = () => (
	document.querySelector(`${AMLL_PLAYER_BUTTON_SELECTOR}.play-pause-btn`)
);

export const getPausedPlayerButton = () => (
	document.querySelector(`${AMLL_PLAYER_BUTTON_SELECTOR}:not(.play-pause-btn)`)
);

export const getIsPlayingFromPlayStateEvent = (stateId) => {
	const state = normalizeString(stateId).toLowerCase().split('|').pop();
	if (state === 'pause') {
		return false;
	}
	if (state === 'resume') {
		return true;
	}
	return null;
};

export const isPlayerButtonPlaying = (button = getPlayerButton()) => {
	if (!button) {
		return false;
	}

	const stateText = [
		button.getAttribute('aria-label'),
		button.getAttribute('title'),
		button.textContent,
	].join(' ').toLowerCase();
	return (
		button.classList?.contains('btnp-pause') ||
		button.classList?.contains('play-pause-btn') ||
		PAUSE_TEXT_PATTERN.test(stateText)
	);
};

export const isPlayerPlaying = () => isPlayerButtonPlaying(getPlayerButton());

const getElementDescriptor = (element) => {
	if (!element) {
		return '';
	}

	const parts = [
		element.getAttribute?.('aria-label'),
		element.getAttribute?.('title'),
		element.getAttribute?.('aria-pressed'),
		element.getAttribute?.('data-state'),
		element.getAttribute?.('data-active'),
		element.getAttribute?.('data-checked'),
		element.getAttribute?.('data-testid'),
		element.getAttribute?.('data-action'),
		normalizeClassName(element.className),
		element.textContent,
	];

	const childDescriptors = Array.from(
		element.querySelectorAll?.('[aria-label], [title], [aria-pressed], [data-state], [data-active], [data-checked], [data-testid], [data-action], [class]') ?? []
	).flatMap((child) => [
		child.getAttribute?.('aria-label'),
		child.getAttribute?.('title'),
		child.getAttribute?.('aria-pressed'),
		child.getAttribute?.('data-state'),
		child.getAttribute?.('data-active'),
		child.getAttribute?.('data-checked'),
		child.getAttribute?.('data-testid'),
		child.getAttribute?.('data-action'),
		normalizeClassName(child.className),
	]);

	return [...parts, ...childDescriptors].join(' ').toLowerCase();
};

const isPlayModeButton = (button) => {
	const descriptor = getElementDescriptor(button);
	return PLAY_MODE_LABEL_PATTERN.test(descriptor) && !PLAY_MODE_EXCLUDE_PATTERN.test(descriptor);
};

const isPlaylistButton = (button) => {
	const descriptor = getElementDescriptor(button);
	return PLAYLIST_LABEL_PATTERN.test(descriptor);
};

const getPlayModeFromDescriptor = (descriptor) => {
	const normalizedDescriptor = normalizeString(descriptor).toLowerCase();
	if (!normalizedDescriptor) {
		return null;
	}

	if (/heart.?mode|intelligence|\bai\b|\u5fc3\u52a8\u6a21\u5f0f/.test(normalizedDescriptor)) {
		return PLAY_MODES.AI;
	}
	if (/single.?loop|single.?repeat|repeat.?one|\u5355\u66f2\u5faa\u73af/.test(normalizedDescriptor)) {
		return PLAY_MODES.ONE;
	}
	if (/shuffle|random|\u968f\u673a\u64ad\u653e|\u968f\u673a/.test(normalizedDescriptor)) {
		return PLAY_MODES.RANDOM;
	}
	if (/order|sequence|\u987a\u5e8f\u64ad\u653e|\u987a\u5e8f/.test(normalizedDescriptor)) {
		return PLAY_MODES.ORDER;
	}
	if (/list.?loop|list.?repeat|repeat|loop|\u5217\u8868\u5faa\u73af|\u5faa\u73af\u64ad\u653e|\u5faa\u73af/.test(normalizedDescriptor)) {
		return PLAY_MODES.REPEAT;
	}

	return null;
};

const hasTransportLabel = (button, action) => (
	TRANSPORT_LABEL_PATTERNS[action]?.test(getElementDescriptor(button))
);

const isLikelyPlayButton = (button) => (
	button?.matches?.(AMLL_PLAYER_BUTTON_SELECTOR)
	|| button?.matches?.(V3_PLAY_BUTTON_SELECTOR)
	|| isPlayerButtonPlaying(button)
);

const findPlayButtonInButtons = (buttons) => (
	buttons.find(isLikelyPlayButton)
	|| buttons.find((button) => (
		hasTransportLabel(button, 'play')
		&& !isPlayModeButton(button)
		&& !PLAY_MODE_EXCLUDE_PATTERN.test(getElementDescriptor(button))
	))
	|| null
);

const isInferredPlayModeCandidate = (button) => {
	if (!button || button.disabled) {
		return false;
	}

	const descriptor = getElementDescriptor(button);
	return (
		!PLAY_MODE_EXCLUDE_PATTERN.test(descriptor)
		&& !isLikelyPlayButton(button)
		&& !hasTransportLabel(button, 'previous')
		&& !hasTransportLabel(button, 'next')
	);
};

const isInferredPlaylistCandidate = (button) => {
	if (!button || button.disabled) {
		return false;
	}

	return (
		!isPlayModeButton(button)
		&& !isLikelyPlayButton(button)
		&& !hasTransportLabel(button, 'previous')
		&& !hasTransportLabel(button, 'next')
	);
};

const getFooterButtons = () => Array.from(document.querySelectorAll('footer .middle button'))
	.filter((button) => !button.disabled);

const sortButtonsByPosition = (buttons) => [...buttons].sort((first, second) => {
	const firstRect = first.getBoundingClientRect?.() ?? { left: 0, top: 0 };
	const secondRect = second.getBoundingClientRect?.() ?? { left: 0, top: 0 };
	if (Math.abs(firstRect.top - secondRect.top) > 4) {
		return firstRect.top - secondRect.top;
	}
	if (firstRect.left !== secondRect.left) {
		return firstRect.left - secondRect.left;
	}
	return 0;
});

const findButtonByActionLabel = (buttons, action) => {
	const pattern = TRANSPORT_LABEL_PATTERNS[action];
	return buttons.find((button) => pattern?.test(getElementDescriptor(button))) ?? null;
};

const findButtonGroupAround = (button) => {
	if (!button) {
		return [];
	}

	for (let node = button.parentElement; node && node !== document.body; node = node.parentElement) {
		const buttons = sortButtonsByPosition(Array.from(node.querySelectorAll('button')).filter((candidate) => !candidate.disabled));
		if (buttons.length >= 3 && buttons.includes(button)) {
			return buttons;
		}
	}

	return [];
};

const findFooterTransportGroup = () => {
	const footerButtons = sortButtonsByPosition(getFooterButtons());
	const playButton = findPlayButtonInButtons(footerButtons);

	if (playButton) {
		const group = findButtonGroupAround(playButton);
		return group.length > 0 ? group : footerButtons;
	}

	return footerButtons;
};

const findAdjacentTransportButton = (action) => {
	const footerGroup = findFooterTransportGroup();
	if (footerGroup.length < 3) {
		return null;
	}

	const playButton = findPlayButtonInButtons(footerGroup);
	const playIndex = footerGroup.indexOf(playButton);
	if (playIndex < 0) {
		return null;
	}

	return action === 'previous'
		? footerGroup[playIndex - 1] ?? null
		: footerGroup[playIndex + 1] ?? null;
};

const findInferredPlayModeButton = () => {
	const footerGroup = sortButtonsByPosition(getFooterButtons());
	const playButton = findPlayButtonInButtons(footerGroup);
	const playIndex = footerGroup.indexOf(playButton);
	if (playIndex < 0) {
		return null;
	}

	const previousButton = findButtonByActionLabel(footerGroup, 'previous') ?? footerGroup[playIndex - 1] ?? null;
	const previousIndex = footerGroup.indexOf(previousButton);
	const candidates = [
		footerGroup[previousIndex - 1],
		footerGroup[playIndex - 2],
		footerGroup[0],
	].filter(Boolean);

	return candidates.find(isInferredPlayModeCandidate) ?? null;
};

const findInferredPlaylistButton = () => {
	const footerGroup = sortButtonsByPosition(getFooterButtons());
	const playButton = findPlayButtonInButtons(footerGroup);
	const playIndex = footerGroup.indexOf(playButton);
	if (playIndex < 0) {
		return null;
	}

	const nextButton = findButtonByActionLabel(footerGroup, 'next') ?? footerGroup[playIndex + 1] ?? null;
	const nextIndex = footerGroup.indexOf(nextButton);
	const candidates = [
		footerGroup[nextIndex + 1],
		footerGroup[playIndex + 2],
		footerGroup[footerGroup.length - 1],
	].filter(Boolean);

	return candidates.find(isInferredPlaylistCandidate) ?? null;
};

export const getTransportButton = (action) => {
	const playerGroup = findButtonGroupAround(getPlayerButton());
	const searchGroups = [
		playerGroup,
		getFooterButtons(),
	].filter((buttons) => buttons.length > 0);

	for (const buttons of searchGroups) {
		const labelledButton = action === 'play'
			? findPlayButtonInButtons(buttons)
			: findButtonByActionLabel(buttons, action);
		if (labelledButton) {
			return labelledButton;
		}
	}

	if (action === 'play') {
		return getPlayerButton();
	}

	return findAdjacentTransportButton(action);
};

export const getFavoriteButton = () => (
	document.querySelector(V3_FAVORITE_BUTTON_SELECTOR)
);

export const getPlayModeButton = () => {
	const exactButton = document.querySelector(V3_PLAY_MODE_BUTTON_SELECTOR);
	if (exactButton && isPlayModeButton(exactButton)) {
		return exactButton;
	}

	return findInferredPlayModeButton()
		?? getFooterButtons().find(isPlayModeButton)
		?? null;
};

export const getPlaylistButton = () => (
	findInferredPlaylistButton()
	?? getFooterButtons().find(isPlaylistButton)
	?? null
);

export const getCurrentPlayMode = () => {
	const modeFromButton = getPlayModeFromDescriptor(getElementDescriptor(getPlayModeButton()));
	if (modeFromButton) {
		return modeFromButton;
	}

	try {
		const setting = JSON.parse(localStorage.getItem('NM_SETTING_PLAYER') || '{}');
		if (setting?.mode2) {
			return PLAY_MODES.AI;
		}

		switch (normalizeString(setting?.mode).toLowerCase()) {
			case 'playonce':
			case 'once':
			case 'sequence':
				return PLAY_MODES.ORDER;
			case 'playorder':
			case 'order':
			case 'loop':
			case 'repeat':
			case 'listloop':
				return PLAY_MODES.REPEAT;
			case 'playcycle':
			case 'singleloop':
			case 'single':
			case 'one':
			case 'repeatone':
				return PLAY_MODES.ONE;
			case 'playrandom':
			case 'random':
			case 'shuffle':
				return PLAY_MODES.RANDOM;
			default:
				break;
		}
	} catch (error) {
		console.debug('Failed to read NM_SETTING_PLAYER.mode', error);
	}

	return PLAY_MODES.ONE;
};

const getButtonBooleanState = (button) => {
	for (const element of [button, ...Array.from(button?.querySelectorAll?.('*') ?? [])]) {
		const pressed = normalizeString(
			element?.getAttribute?.('aria-pressed')
			?? element?.getAttribute?.('data-active')
			?? element?.getAttribute?.('data-checked')
		).toLowerCase();
		if (['true', 'checked', 'selected', 'active', 'on'].includes(pressed)) {
			return true;
		}
		if (['false', 'unchecked', 'unselected', 'inactive', 'off'].includes(pressed)) {
			return false;
		}
	}
	return null;
};

export const isCurrentSongLiked = () => {
	const favoriteButton = getFavoriteButton();
	const booleanState = getButtonBooleanState(favoriteButton);
	if (booleanState !== null) {
		return booleanState;
	}
	const descriptor = getElementDescriptor(favoriteButton);
	if (/\b(loved|liked|selected|checked)\b|z-sel/.test(descriptor)) {
		return true;
	}

	const stateText = [
		favoriteButton?.querySelector?.('span > span')?.getAttribute?.('title'),
		favoriteButton?.querySelector?.('span > span')?.getAttribute?.('aria-label'),
		favoriteButton?.getAttribute?.('aria-label'),
		favoriteButton?.getAttribute?.('title'),
		favoriteButton?.textContent,
	].join(' ').trim();
	const normalizedStateText = stateText.toLowerCase();

	if (/unlike|liked|loved|remove\s+(from\s+)?favou?rite/.test(normalizedStateText) || /\u53d6\u6d88.*(\u559c\u6b22|\u6536\u85cf)/.test(stateText)) {
		return true;
	}
	if (/like|favou?rite/.test(normalizedStateText) || stateText.trim().startsWith('\u559c\u6b22') || stateText.trim().startsWith('\u6536\u85cf')) {
		return false;
	}

	return false;
};

const ensureChannelRegisterCallMultiplexer = () => {
	if (typeof channel === 'undefined' || typeof channel?.registerCall !== 'function') {
		return null;
	}
	if (channel.registerCall.__rnpMultiplexer) {
		return channel.registerCall.__rnpMultiplexer;
	}

	const originalRegisterCall = channel.registerCall;
	const listenersByEvent = new Map();
	const hookedEvents = new Set();

	const dispatchEvent = (eventName, args) => {
		for (const cb of Array.from(listenersByEvent.get(eventName) ?? [])) {
			try {
				cb(...args);
			} catch (error) {
				console.warn(`Failed to handle ${eventName}`, error);
			}
		}
	};

	const ensureHooked = (eventName, target) => {
		if (hookedEvents.has(eventName)) {
			return;
		}
		const preExisting = typeof window !== 'undefined'
			? window?.legacyNativeCmder?._envAdapter?.registerCallStubs?.[eventName]?.nej
			: undefined;
		if (typeof preExisting === 'function' && !preExisting.__rnpFanout) {
			listenersByEvent.get(eventName).add(preExisting);
		}
		const fanout = (...args) => dispatchEvent(eventName, args);
		fanout.__rnpFanout = true;
		// Register on channel's default ('nej') slot so NCM 3.1.46's 'websdk' slot stays intact.
		originalRegisterCall.call(target ?? channel, eventName, fanout);
		hookedEvents.add(eventName);
	};

	const addListener = (eventName, fn, target) => {
		if (typeof fn !== 'function') {
			return;
		}
		if (!listenersByEvent.has(eventName)) {
			listenersByEvent.set(eventName, new Set());
		}
		ensureHooked(eventName, target);
		listenersByEvent.get(eventName).add(fn);
	};

	const removeListener = (eventName, fn) => {
		listenersByEvent.get(eventName)?.delete(fn);
	};

	const wrappedRegisterCall = function (eventName, fn, ...rest) {
		const from = fn?._from ?? (rest.length > 0 ? rest[0] : undefined);
		if ((from && from !== 'nej') || typeof fn !== 'function' || fn.__rnpFanout) {
			return originalRegisterCall.call(this, eventName, fn, ...rest);
		}
		addListener(eventName, fn, this);
	};
	wrappedRegisterCall.__rnpMultiplexer = { addListener, removeListener };
	channel.registerCall = wrappedRegisterCall;
	return wrappedRegisterCall.__rnpMultiplexer;
};

ensureChannelRegisterCallMultiplexer();

export const appendRegisterCall = (name, namespace, callback) => {
	const eventName = `${namespace}.on${name}`;
	const mux = ensureChannelRegisterCallMultiplexer();
	if (!mux) {
		return callback;
	}
	mux.addListener(eventName, callback, channel);
	return callback;
};

export const removeRegisterCall = (name, namespace, callback) => {
	const eventName = `${namespace}.on${name}`;
	channel?.registerCall?.__rnpMultiplexer?.removeListener(eventName, callback);
};
