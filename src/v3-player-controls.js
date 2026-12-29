import {
	appendRegisterCall,
	getCurrentAudioQuality,
	getCurrentDurationFromDom,
	getCurrentProgressFromDom,
	getCurrentVolumeFromPlayer,
	getInitialVolume,
	subscribeVolume,
	getNCMStore,
	getIsPlayingFromPlayStateEvent,
	getCurrentPlayMode,
	getFavoriteButton,
	getPlayerButton,
	getPlayModeButton,
	getPlaylistButton,
	getPlayingSong,
	getPlayingSongId,
	getTransportButton,
	isCurrentSongLiked,
	isPlayerButtonPlaying,
	isPlayerPlaying,
	jumpToAdjacentTrack,
	removeRegisterCall,
	resolveDurationSeconds,
	seekPlayingPosition,
	subscribeSeek,
} from './ncm-compat.js';
import { createPortal } from 'react-dom';
import { ProgressbarPreview } from './progressbar-preview.js';
import { useRnpLyricPageOpen } from './rnp-page-state.js';
import { V3Slider } from './v3-slider.js';
import {
	AudioQualityTag,
	FavoriteButton,
	getPlaybackModeLabel,
	NextIcon,
	PauseIcon,
	PlaybackModeIcon,
	PlayIcon,
	PlaylistIcon,
	PrevIcon,
	VolumeHighIcon,
	VolumeLowIcon,
} from './v3-player-icons.js';

const useCallback = React.useCallback;
const useEffect = React.useEffect;
const useMemo = React.useMemo;
const useRef = React.useRef;
const useState = React.useState;

const hasLegacyAdapter = () => (
	typeof legacyNativeCmder !== 'undefined'
	&& typeof legacyNativeCmder?._envAdapter?.callAdapter === 'function'
);

const hasChannelCall = () => (
	typeof channel !== 'undefined'
	&& typeof channel.call === 'function'
);

const normalizeNumber = (value) => {
	const numericValue = Number(value);
	return Number.isFinite(numericValue) ? numericValue : 0;
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const formatTime = (value) => {
	const totalSeconds = Math.max(0, Math.floor(normalizeNumber(value)));
	const hours = Math.floor(totalSeconds / 3600);
	const minutes = Math.floor((totalSeconds % 3600) / 60);
	const seconds = totalSeconds % 60;

	if (hours > 0) {
		return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
	}

	return `${minutes}:${String(seconds).padStart(2, '0')}`;
};

const getDurationFromPlayingSong = () => {
	return resolveDurationSeconds(getPlayingSong(), getCurrentDurationFromDom() || 0);
};

const getCurrentProgressFromPlayer = (duration = 0) => {
	const resolvedDuration = normalizeNumber(duration) > 0 ? normalizeNumber(duration) : getDurationFromPlayingSong();
	const domProgress = getCurrentProgressFromDom(resolvedDuration);
	if (domProgress !== null && Number.isFinite(domProgress)) {
		return domProgress;
	}

	const playingSong = getPlayingSong();
	const trialStart = normalizeNumber(playingSong?.freeTrialInfo?.start);
	const restoredCurrent = normalizeNumber(playingSong?.restoreResource?.current);
	if (restoredCurrent > 0) {
		return restoredCurrent + Math.max(0, trialStart);
	}

	const progressCandidates = [
		playingSong?.progress,
		playingSong?.playProgress,
		playingSong?.currentTime,
		playingSong?.time,
		playingSong?.curTrack?.progress,
		playingSong?.data?.progress,
	];

	for (const candidate of progressCandidates) {
		const numericValue = normalizeNumber(candidate);
		if (numericValue > 0) {
			const looksLikeMs = (
				(resolvedDuration > 0 && numericValue > resolvedDuration * 1.5 && (numericValue / 1000) <= resolvedDuration * 1.1)
				|| (resolvedDuration <= 0 && numericValue > 86400)
			);
			return looksLikeMs ? numericValue / 1000 : numericValue;
		}
	}

	return 0;
};

const genAudioPlayerCommand = (audioId, command) => {
	return `${audioId}|${command}|${Math.random().toString(36).slice(2, 8)}`;
};

const seekToProgress = (songId, progress) => {
	const normalizedProgress = Math.max(0, normalizeNumber(progress));
	if (seekPlayingPosition(normalizedProgress)) {
		return;
	}

	const normalizedSongId = String(songId || getPlayingSongId() || '').trim();
	if (!normalizedSongId) {
		return;
	}

	if (hasLegacyAdapter()) {
		legacyNativeCmder._envAdapter.callAdapter('audioplayer.seek', () => {}, [
			normalizedSongId,
			genAudioPlayerCommand(normalizedSongId, 'seek'),
			normalizedProgress,
		]);
		return;
	}

	if (hasChannelCall()) {
		channel.call('audioplayer.seek', () => {}, [
			normalizedSongId,
			genAudioPlayerCommand(normalizedSongId, 'seek'),
			normalizedProgress,
		]);
	}
};

const setPlayerVolume = (volume) => {
	const normalizedVolume = clamp(normalizeNumber(volume), 0, 1);
	if (hasLegacyAdapter()) {
		legacyNativeCmder._envAdapter.callAdapter('audioplayer.setVolume', () => {}, ['', '', normalizedVolume]);
		return;
	}

	if (hasChannelCall()) {
		channel.call('audioplayer.setVolume', () => {}, ['', '', normalizedVolume]);
	}
};

const clickButton = (target) => {
	if (typeof target?.click !== 'function') {
		return false;
	}

	const eventInit = {
		bubbles: true,
		cancelable: true,
		view: window,
		button: 0,
	};
	const dispatchPointerEvent = (type, buttons) => {
		const EventConstructor = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
		target.dispatchEvent(new EventConstructor(type, { ...eventInit, buttons, pointerType: 'mouse' }));
	};
	const dispatchMouseEvent = (type, buttons) => {
		target.dispatchEvent(new MouseEvent(type, { ...eventInit, buttons }));
	};

	dispatchPointerEvent('pointerdown', 1);
	dispatchMouseEvent('mousedown', 1);
	dispatchPointerEvent('pointerup', 0);
	dispatchMouseEvent('mouseup', 0);
	target.click();
	return Boolean(target);
};

const clickTransportButton = (action) => clickButton(getTransportButton(action));

const playPreviousSong = () => {
	document.dispatchEvent(new CustomEvent('rnp-track-direction', { detail: { direction: -1 } }));
	return jumpToAdjacentTrack(-1) || clickTransportButton('previous');
};

const playNextSong = () => {
	document.dispatchEvent(new CustomEvent('rnp-track-direction', { detail: { direction: 1 } }));
	return jumpToAdjacentTrack(1) || clickTransportButton('next');
};


function AmlLikePlayControls(props) {
	return (
		<div className="am-music-controls">
			<button
				type="button"
				className="am-music-track-btn rnp-amll-play-mode"
				onClick={props.onTogglePlayMode}
				aria-label={`Playback mode: ${getPlaybackModeLabel(props.playMode)}`}
				title={getPlaybackModeLabel(props.playMode)}
			>
				<PlaybackModeIcon playMode={props.playMode} />
			</button>
			<button
				type="button"
				className="am-music-track-prev"
				onClick={props.onPrevious}
				aria-label="Previous"
			>
				<PrevIcon />
			</button>
			<button
				type="button"
				className="am-music-play"
				onClick={props.onTogglePlay}
				aria-label={props.isPlaying ? 'Pause' : 'Play'}
			>
				{props.isPlaying ? <PauseIcon /> : <PlayIcon />}
			</button>
			<button
				type="button"
				className="am-music-track-next"
				onClick={props.onNext}
				aria-label="Next"
			>
				<NextIcon />
			</button>
			<button
				type="button"
				className="am-music-track-btn rnp-amll-playlist"
				onClick={props.onOpenPlaylist}
				aria-label="Playlist"
				title="Playlist"
			>
				<PlaylistIcon />
			</button>
		</div>
	);
}

export function V3PlayerControls(props) {
	const pageOpen = useRnpLyricPageOpen();
	const [songId, setSongId] = useState(getPlayingSongId());
	const [isPlaying, setIsPlaying] = useState(isPlayerPlaying());
	const [duration, setDuration] = useState(getDurationFromPlayingSong);
	const [progress, setProgress] = useState(() => getCurrentProgressFromPlayer());
	const [sliderValue, setSliderValue] = useState(() => getCurrentProgressFromPlayer());
	const [volume, setVolume] = useState(getInitialVolume);
	const [playMode, setPlayMode] = useState(getCurrentPlayMode());
	const [audioQuality, setAudioQuality] = useState(getCurrentAudioQuality);
	const [isFavorite, setIsFavorite] = useState(isCurrentSongLiked());
	const [isDragging, setIsDragging] = useState(false);
	const [progressPreviewAnchor, setProgressPreviewAnchor] = useState(null);
	const progressTrackRef = useRef(null);
	const handleProgressTrackRef = useCallback((el) => {
		progressTrackRef.current = el;
		setProgressPreviewAnchor(el);
	}, []);
	const dragValueRef = useRef(sliderValue);
	const progressRef = useRef(progress);
	const lastRenderedProgressRef = useRef(-1);
	const lastRenderedSongIdRef = useRef(songId);
	const lastKnownProgressRef = useRef({ songId, progress });
	const isDraggingRef = useRef(false);
	const isVolumeDraggingRef = useRef(false);
	const durationRef = useRef(duration);
	const syncProgressValue = (nextProgress, targetSongId = '') => {
		const normalizedProgress = Math.max(0, normalizeNumber(nextProgress));
		progressRef.current = normalizedProgress;
		lastRenderedProgressRef.current = normalizedProgress;
		const resolvedSongId = String(targetSongId || getPlayingSongId() || '').trim();
		if (resolvedSongId) {
			lastRenderedSongIdRef.current = resolvedSongId;
			lastKnownProgressRef.current = { songId: resolvedSongId, progress: normalizedProgress };
		}
		setProgress(normalizedProgress);
		if (!isDraggingRef.current) {
			setSliderValue(normalizedProgress);
			dragValueRef.current = normalizedProgress;
		}
	};
	const syncOuterProgress = ({ allowZero = false } = {}) => {
		if (isDraggingRef.current) {
			return;
		}
		const domDuration = getCurrentDurationFromDom();
		let nextDuration = durationRef.current;
		if (nextDuration <= 0) {
			const fallbackDuration = getDurationFromPlayingSong();
			if (fallbackDuration > 0) {
				nextDuration = fallbackDuration;
				durationRef.current = fallbackDuration;
				setDuration(fallbackDuration);
			}
		} else if (domDuration !== null && domDuration > 0 && Math.abs(domDuration - nextDuration) >= 2) {
			nextDuration = domDuration;
			durationRef.current = domDuration;
			setDuration(domDuration);
		}
		const nextProgress = getCurrentProgressFromDom(nextDuration);
		if (nextProgress === null || !Number.isFinite(nextProgress)) {
			return;
		}
		if (!allowZero && nextProgress <= 0) {
			return;
		}
		if (Math.abs(nextProgress - progressRef.current) >= 0.5) {
			syncProgressValue(nextProgress);
		}
	};
	const syncAccessoryState = () => {
		setPlayMode(getCurrentPlayMode());
		setAudioQuality(getCurrentAudioQuality());
		setIsFavorite(isCurrentSongLiked());
		syncOuterProgress();
	};
	const accessoryTimers = useRef([]);
	const clearAccessoryTimers = () => {
		accessoryTimers.current.forEach((timer) => window.clearTimeout(timer));
		accessoryTimers.current = [];
	};
	const syncAccessoryStateSoon = () => {
		clearAccessoryTimers();
		accessoryTimers.current = [80, 180, 360, 700].map((delay) => window.setTimeout(syncAccessoryState, delay));
	};

	useEffect(() => {
		isDraggingRef.current = isDragging;
	}, [isDragging]);

	useEffect(() => {
		progressRef.current = progress;
	}, [progress]);

	useEffect(() => {
		durationRef.current = duration;
	}, [duration]);

	useEffect(() => {
		document.body.classList.toggle('rnp-is-playing', Boolean(isPlaying));
		return () => {
			document.body.classList.remove('rnp-is-playing');
		};
	}, [isPlaying]);

	useEffect(() => subscribeSeek((seconds, nextSongId) => {
		const resolvedSongId = String(nextSongId || getPlayingSongId() || '').trim();
		if (resolvedSongId) {
			setSongId(resolvedSongId);
		}
		syncProgressValue(seconds, resolvedSongId);
	}), []);

	useEffect(() => {
		if (!pageOpen) return;
		const currentVolume = getCurrentVolumeFromPlayer();
		if (currentVolume !== null && !isVolumeDraggingRef.current) {
			setVolume(currentVolume);
		}
		return subscribeVolume(setVolume, () => isVolumeDraggingRef.current);
	}, [pageOpen]);

	useEffect(() => {
		if (!pageOpen) return;
		const footer = document.querySelector('footer');
		let accessoryRafId = 0;
		const scheduleAccessorySync = () => {
			if (accessoryRafId) return;
			accessoryRafId = requestAnimationFrame(() => {
				accessoryRafId = 0;
				syncAccessoryState();
			});
		};
		const observer = new MutationObserver(scheduleAccessorySync);
		let quality = getCurrentAudioQuality();
		const unsubscribe = getNCMStore()?.subscribe(() => {
			const next = getCurrentAudioQuality();
			if (quality !== next) {
				quality = next;
				setAudioQuality(next);
			}
		});

		syncAccessoryState();
		if (footer) {
			observer.observe(footer, {
				attributes: true,
				attributeFilter: ['aria-label', 'aria-pressed', 'class', 'data-active', 'data-checked', 'data-state', 'title'],
				childList: true,
				subtree: true,
			});
		}
		appendRegisterCall('Load', 'audioplayer', syncAccessoryStateSoon);

		return () => {
			observer.disconnect();
			if (accessoryRafId) {
				cancelAnimationFrame(accessoryRafId);
				accessoryRafId = 0;
			}
			unsubscribe?.();
			clearAccessoryTimers();
			removeRegisterCall('Load', 'audioplayer', syncAccessoryStateSoon);
		};
	}, [pageOpen]);

	useEffect(() => {
		if (!pageOpen) return;
		const syncTrackState = () => {
			const currentSongId = getPlayingSongId();
			const currentDuration = getDurationFromPlayingSong();
			const domProgress = getCurrentProgressFromDom(currentDuration);
			let currentProgress = 0;
			if (domProgress !== null && Number.isFinite(domProgress) && domProgress > 0) {
				currentProgress = domProgress;
			} else if (lastKnownProgressRef.current.songId === currentSongId && lastKnownProgressRef.current.progress > 0) {
				currentProgress = lastKnownProgressRef.current.progress;
			} else {
				currentProgress = getCurrentProgressFromPlayer(currentDuration);
			}
			setSongId(currentSongId);
			setDuration(currentDuration);
			setIsPlaying(isPlayerPlaying());
			setAudioQuality(getCurrentAudioQuality());
			if (!isDraggingRef.current) {
				syncProgressValue(currentProgress, currentSongId);
			}
		};
		syncTrackState();

		const onFooterSliderInput = () => syncOuterProgress({ allowZero: true });
		const footer = document.querySelector('footer');
		let sliderSyncRafId = 0;
		const scheduleOuterProgressSync = () => {
			if (sliderSyncRafId) return;
			sliderSyncRafId = requestAnimationFrame(() => {
				sliderSyncRafId = 0;
				syncOuterProgress();
			});
		};
		const sliderObserver = new MutationObserver(scheduleOuterProgressSync);
		const sliderTargets = footer
			? footer.querySelectorAll('[class*="StyledSliderContainer"], [class*="slider-default"], input[type="range"]')
			: [];
		for (const target of sliderTargets) {
			sliderObserver.observe(target, {
				attributes: true,
				attributeFilter: ['style', 'value', 'aria-valuenow'],
			});
		}
		footer?.addEventListener('input', onFooterSliderInput, true);
		footer?.addEventListener('change', onFooterSliderInput, true);

		const onPlayStateChange = (nextSongId, nextStateId) => {
			const nextIsPlaying = getIsPlayingFromPlayStateEvent(nextStateId ?? nextSongId);
			const resolvedSongId = nextStateId === undefined ? getPlayingSongId() : nextSongId;
			setSongId(String(resolvedSongId || getPlayingSongId() || '').trim());
			setIsPlaying(nextIsPlaying ?? isPlayerPlaying());
			setAudioQuality(getCurrentAudioQuality());
		};

		const onPlayProgressChange = (nextSongId, nextProgress) => {
			const normalizedSongId = String(nextSongId || getPlayingSongId() || '').trim();
			const normalizedProgress = Math.max(0, normalizeNumber(nextProgress));
			const songChanged = normalizedSongId !== lastRenderedSongIdRef.current;
			progressRef.current = normalizedProgress;
			if (normalizedSongId) {
				lastKnownProgressRef.current = { songId: normalizedSongId, progress: normalizedProgress };
			}
			let resolvedDuration = durationRef.current;
			if (resolvedDuration <= 0 || songChanged || normalizedProgress > resolvedDuration + 1) {
				const candidateDuration = getDurationFromPlayingSong();
				if (candidateDuration > 0) {
					resolvedDuration = candidateDuration;
					durationRef.current = candidateDuration;
					setDuration(candidateDuration);
				}
			}
			if (!isDraggingRef.current) {
				const thumb = progressTrackRef.current?.querySelector?.('.thumb');
				if (thumb) {
					const maxValue = Math.max(resolvedDuration, normalizedProgress, 1);
					const percent = Math.min(100, Math.max(0, (normalizedProgress / maxValue) * 100));
					thumb.style.width = `${percent}%`;
				}
			}
			const secondChanged = Math.floor(normalizedProgress) !== Math.floor(lastRenderedProgressRef.current);
			const jumped = Math.abs(normalizedProgress - lastRenderedProgressRef.current) >= 1;
			if (!songChanged && !secondChanged && !jumped) {
				return;
			}
			lastRenderedProgressRef.current = normalizedProgress;
			lastRenderedSongIdRef.current = normalizedSongId;
			if (songChanged) {
				setSongId(normalizedSongId);
			}
			setProgress(normalizedProgress);
			if (!isDraggingRef.current) {
				setSliderValue(normalizedProgress);
				dragValueRef.current = normalizedProgress;
			}
		};

		const onSongLoad = (nextSongId, info) => {
			const normalizedSongId = String(nextSongId || getPlayingSongId() || '').trim();
			const rawInfoDuration = normalizeNumber(info?.duration);
			const normalizedInfoDuration = rawInfoDuration > 86400 ? rawInfoDuration / 1000 : rawInfoDuration;
			const resolvedDuration = normalizedInfoDuration > 0 ? normalizedInfoDuration : getDurationFromPlayingSong();
			setSongId(normalizedSongId);
			durationRef.current = resolvedDuration;
			setDuration(resolvedDuration);
			progressRef.current = 0;
			lastRenderedProgressRef.current = 0;
			lastRenderedSongIdRef.current = normalizedSongId;
			lastKnownProgressRef.current = { songId: normalizedSongId, progress: 0 };
			setProgress(0);
			setIsPlaying(isPlayerPlaying());
			setAudioQuality(getCurrentAudioQuality());
			if (!isDraggingRef.current) {
				setSliderValue(0);
				dragValueRef.current = 0;
			}
		};

		appendRegisterCall('PlayState', 'audioplayer', onPlayStateChange);
		appendRegisterCall('PlayProgress', 'audioplayer', onPlayProgressChange);
		appendRegisterCall('Load', 'audioplayer', onSongLoad);

		return () => {
			sliderObserver.disconnect();
			if (sliderSyncRafId) {
				cancelAnimationFrame(sliderSyncRafId);
				sliderSyncRafId = 0;
			}
			footer?.removeEventListener('input', onFooterSliderInput, true);
			footer?.removeEventListener('change', onFooterSliderInput, true);
			removeRegisterCall('PlayState', 'audioplayer', onPlayStateChange);
			removeRegisterCall('PlayProgress', 'audioplayer', onPlayProgressChange);
			removeRegisterCall('Load', 'audioplayer', onSongLoad);
		};
	}, [pageOpen]);

	useEffect(() => {
		if (!isDragging) {
			setSliderValue(progress);
			dragValueRef.current = progress;
		}
	}, [isDragging, progress]);

	const sliderMax = useMemo(() => {
		return Math.max(duration, sliderValue, progress, 1);
	}, [duration, progress, sliderValue]);

	const remainText = useMemo(() => {
		return `-${formatTime(Math.max(duration - sliderValue, 0))}`;
	}, [duration, sliderValue]);

	const handleProgressChange = (nextValue) => {
		const normalizedValue = Math.max(0, normalizeNumber(nextValue));
		dragValueRef.current = normalizedValue;
		setSliderValue(normalizedValue);
	};

	const handleProgressCommit = (nextValue) => {
		const normalizedValue = Math.max(0, normalizeNumber(nextValue));
		dragValueRef.current = normalizedValue;
		setSliderValue(normalizedValue);
		setProgress(normalizedValue);
		setIsDragging(false);
		seekToProgress(songId, normalizedValue);
	};

	const handleVolumeChange = (nextValue) => {
		const normalizedValue = clamp(normalizeNumber(nextValue), 0, 1);
		setVolume(normalizedValue);
		setPlayerVolume(normalizedValue);
	};

	const handleVolumeCommit = (nextValue) => {
		isVolumeDraggingRef.current = false;
		handleVolumeChange(nextValue);
	};

	const syncPlaybackStateSoon = () => {
		window.setTimeout(() => {
			setIsPlaying(isPlayerPlaying());
		}, 120);
	};

	const handleTogglePlay = () => {
		const didClick = clickTransportButton('play');
		if (didClick) {
			setIsPlaying((currentPlaying) => !currentPlaying);
		}
		syncPlaybackStateSoon();
	};

	const handleTogglePlayMode = () => {
		if (clickButton(getPlayModeButton())) {
			syncAccessoryStateSoon();
		}
	};

	const handleToggleFavorite = () => {
		if (clickButton(getFavoriteButton())) {
			syncAccessoryStateSoon();
		}
	};

	const handleOpenPlaylist = () => {
		clickButton(getPlaylistButton());
	};

	return (
		<React.Fragment>
			<div className="rnp-v3-controls">
				<div className="am-music-progress-control">
					<V3Slider
						className="rnp-amll-progress-slider"
						min={0}
						max={sliderMax}
						value={Math.min(sliderValue, sliderMax)}
						onBeforeChange={() => setIsDragging(true)}
						onChange={handleProgressChange}
						onAfterChange={handleProgressCommit}
						trackRef={handleProgressTrackRef}
					/>
					<div className="am-music-progress-tips">
						<div>{formatTime(sliderValue)}</div>
						<AudioQualityTag quality={audioQuality} />
						<div>{remainText}</div>
					</div>
					{progressPreviewAnchor ? <ProgressbarPreview dom={progressPreviewAnchor} duration={duration} /> : null}
				</div>
				<AmlLikePlayControls
					isPlaying={isPlaying}
					playMode={playMode}
					onPrevious={() => {
						playPreviousSong();
					}}
					onTogglePlay={handleTogglePlay}
					onTogglePlayMode={handleTogglePlayMode}
					onOpenPlaylist={handleOpenPlaylist}
					onNext={() => {
						playNextSong();
					}}
				/>
				<div className="am-music-volume-controls">
					<V3Slider
						className="rnp-amll-volume-slider"
						min={0}
						max={1}
						step={0.01}
						value={volume}
						beforeIcon={<VolumeLowIcon />}
						afterIcon={<VolumeHighIcon />}
						onBeforeChange={() => {
							isVolumeDraggingRef.current = true;
						}}
						onChange={handleVolumeChange}
						onAfterChange={handleVolumeCommit}
					/>
				</div>
			</div>
			{props.coverFavoriteHost ? createPortal(
				<FavoriteButton
					isFavorite={isFavorite}
					onToggleFavorite={handleToggleFavorite}
				/>,
				props.coverFavoriteHost
			) : null}
		</React.Fragment>
	);
}
