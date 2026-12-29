import './lyric-provider.js';
import { getSetting, setSetting, copyTextToClipboard } from './utils.js';
import { showContextMenu } from './context-menu';
import { appendRegisterCall, getIsPlayingFromPlayStateEvent, getPlayerButton, isPlayerPlaying, removeRegisterCall, seekPlayingPosition } from './ncm-compat.js';
import { useRnpLyricPageOpen } from './rnp-page-state.js';
import './lyrics.scss';

const useState = React.useState;
const useEffect = React.useEffect;
const useLayoutEffect = React.useLayoutEffect;
const useMemo = React.useMemo;
const useCallback = React.useCallback;
const useRef = React.useRef;

const nowInMs = () => (
	typeof performance !== 'undefined' && typeof performance.now === 'function'
		? performance.now()
		: Date.now()
);
const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const VIRTUALIZED_LYRIC_MIN_LINES = 90;
const VIRTUALIZED_LYRIC_WINDOW_BEFORE = 24;
const VIRTUALIZED_LYRIC_WINDOW_AFTER = 30;
const VIRTUALIZED_LYRIC_SCROLLING_EXTRA = 12;
const LYRIC_FONT_SIZE_REFERENCE_WIDTH = 1600;
const LYRIC_FONT_SIZE_REFERENCE_HEIGHT = 900;

const resolveLyricFontSize = (fontSize, adaptive, adaptiveScalePercent, viewportWidth, viewportHeight) => {
	const baseFontSize = clamp(Number(fontSize) || 32, 16, 64);
	if (!adaptive) return baseFontSize;

	const adaptiveScale = clamp((Number(adaptiveScalePercent) || 100) / 100, 0.75, 1.5);
	const widthScale = Math.max(0, Number(viewportWidth) || LYRIC_FONT_SIZE_REFERENCE_WIDTH) / LYRIC_FONT_SIZE_REFERENCE_WIDTH;
	const heightScale = Math.max(0, Number(viewportHeight) || LYRIC_FONT_SIZE_REFERENCE_HEIGHT) / LYRIC_FONT_SIZE_REFERENCE_HEIGHT;
	return Math.round(clamp(baseFontSize * Math.min(widthScale, heightScale) * adaptiveScale, 16, 64) * 100) / 100;
};

const estimateLyricLineHeight = (line, options) => {
	const fontSize = Math.max(1, Number(options.fontSize) || 32);
	const baseLineHeight = fontSize * 1.2;
	if (!line || line.isInterlude || (!line.originalLyric && !line.dynamicLyric)) {
		return Math.ceil(baseLineHeight);
	}

	let height = line.dynamicLyric && options.useKaraokeLyrics
		? fontSize * (options.karaokeAnimation === 'slide' ? 1.5 : 1.2)
		: baseLineHeight;
	const gap = fontSize * 0.3;
	if (options.showRomaji && line.romanLyric) {
		height += gap + fontSize * 0.72;
	}
	if (options.showTranslation && line.translatedLyric) {
		height += gap + baseLineHeight;
	}
	return Math.ceil(Math.max(baseLineHeight, height));
};

const customOpacityFunc = localStorage.getItem('rnp-custom-opacity-func', null) ? new Function('offset', localStorage.getItem('rnp-custom-opacity-func')) : null;
const customBlurFunc = localStorage.getItem('rnp-custom-blur-func', null) ? new Function('offset', localStorage.getItem('rnp-custom-blur-func')) : null;
const customScaleFunc = localStorage.getItem('rnp-custom-scale-func', null) ? new Function('offset', localStorage.getItem('rnp-custom-scale-func')) : null;

const useRefState = (initialValue) => {
	const [value, setValue] = useState(initialValue);
	const ref = useRef(value);
	useEffect(() => {
		ref.current = value;
	}, [value]);
	return [value, setValue, ref];
}

export function Lyrics(props) {
	const pageOpen = useRnpLyricPageOpen();
	const getPlayState = () => {
		return isPlayerPlaying();
	}

	const containerRef = useRef(null);

	let [lyrics, setLyrics] = useState(null);
	const _lyrics = useRef(null);
	const _setLyrics = setLyrics;
	setLyrics = (x) => {
		_lyrics.current = x;
		_setLyrics(x);
	}
	const [hasTranslation, setHasTranslation] = useState(false);
	const [hasRomaji, setHasRomaji] = useState(false);
	const [hasKaraoke, setHasKaraoke] = useState(false);
	const [isUnsynced, setIsUnsynced] = useState(false); // 歌词不支持滚动

	const [lyricContributors, setLyricContributors] = useState(null);

	const [playState, setPlayState] = useState(getPlayState());
	const _playState = useRef(getPlayState());
	const [songId, setSongId] = useState("0");
	const pendingSongId = useRef("0");
	const pageOpenRef = useRef(pageOpen);
	const currentTime = useRef(0); // 当前播放时间
	const currentTimeAnchor = useRef(nowInMs());
	const [seekCounter, setSeekCounter] = useState(0); // 拖动进度条时修改触发重渲染
	const [recalcCounter, setRecalcCounter] = useState(0); // 手动重计算时触发渲染

	let [currentLine, setCurrentLine] = useState(0);
	const _currentLine = useRef(0);
	const _setCurrentLine = setCurrentLine;
	setCurrentLine = (x) => {
		_currentLine.current = x;
		_setCurrentLine(x);
	}
	const [currentLineForScrolling, setCurrentLineForScrolling] = useState(0);	// 为提前 0.2s 滚动，使滚动 delay 与逐词歌词对应 而设置的 提前的，仅用于滚动的 currentLine

	const [globalOffset, setGlobalOffset, _globalOffset] = useRefState(parseInt(getSetting('lyric-offset', 0)));

	const heightOfItems = useRef([]);

	const [containerHeight, setContainerHeight] = useState(0);
	const [containerWidth, setContainerWidth] = useState(0);

	const [fontSize, setFontSize] = useState(getSetting('lyric-font-size', 32));
	const [adaptiveFontSize, setAdaptiveFontSize] = useState(getSetting('lyric-font-size-adaptive', false));
	const [adaptiveFontSizeScale, setAdaptiveFontSizeScale] = useState(getSetting('lyric-font-size-adaptive-scale', 100));
	const [lyricFade, setLyricFade] = useState(getSetting('lyric-fade', false));
	const [lyricZoom, setLyricZoom] = useState(getSetting('lyric-zoom', false));
	const [lyricBlur, setLyricBlur] = useState(getSetting('lyric-blur', false));
	const [lyricRotate, setLyricRotate] = useState(getSetting('lyric-rotate', false));
	const [RotateCurvature, setRotateCurvature] = useState(getSetting('lyric-rotate-curvature', 30));
	const [showTranslation, setShowTranslation] = useState(getSetting('show-translation', true));
	const [showRomaji, setShowRomaji] = useState(getSetting('show-romaji', true));
	const [useKaraokeLyrics, setUseKaraokeLyrics] = useState(getSetting('use-karaoke-lyrics', true));
	const [karaokeAnimation, setKaraokeAnimation] = useState(getSetting('karaoke-animation', 'float'));
	const [currentLyricAlignmentPercentage, setCurrentLyricAlignmentPercentage] = useState(parseInt(getSetting('current-lyric-alignment-percentage', 50)));
	const [lyricStagger, setLyricStagger] = useState(getSetting('lyric-stagger', true));
	const [lyricGlow, setLyricGlow] = useState(getSetting('lyric-glow', true));
	const resolvedFontSize = resolveLyricFontSize(
		fontSize,
		adaptiveFontSize,
		adaptiveFontSizeScale,
		typeof window === 'undefined' ? LYRIC_FONT_SIZE_REFERENCE_WIDTH : window.innerWidth,
		typeof window === 'undefined' ? LYRIC_FONT_SIZE_REFERENCE_HEIGHT : window.innerHeight,
	);

	const [overviewMode, setOverviewMode] = useState(false);
	const [overviewModeScrolling, setOverviewModeScrolling] = useState(false);
	const exitOverviewModeScrollingTimeout = useRef(null);
	const overviewContainerRef = useRef(null);

	const [lineTransforms, setLineTransforms] = useState([]);
	const shouldTransit = useRef(true);

	const [allToNonInterludeLyricsMapping, setAllToNonInterludeLyricsMapping] = useState([]); // 所有歌词 index -> 非间奏歌词 index (间奏歌词则是往前最近的非间奏歌词)
	const [nonInterludeToAllLyricsMapping, setNonInterludeToAllLyricsMapping] = useState([]); // 非间奏歌词 index -> 所有歌词 index

	let [scrollingMode, setScrollingMode] = useState(false);
	const [scrollingFocusLine, setScrollingFocusLine] = useState(0);
	const _scrollingMode = useRef(false);
	const _scrollingFocusLine = useRef(0);
	const exitScrollingModeTimeout = useRef(null);
	const _setScrollingMode = setScrollingMode;
	setScrollingMode = (x) => {
		_scrollingMode.current = x;
		if (x) containerRef.current.classList.add('scrolling');
		else containerRef.current.classList.remove('scrolling');
		_setScrollingMode(x);
	}


	const isPureMusic = lyrics && (
		lyrics.length === 1 ||
		lyrics.length <= 10 && lyrics.some((x) => (x.originalLyric ?? '').includes('纯音乐'))
	);

	const isCurrentModeSession = () => true;

	useEffect(() => {
		pageOpenRef.current = pageOpen;
	}, [pageOpen]);

	const getLiveCurrentTimeRaw = useCallback(() => {
		const elapsed = _playState.current ? Math.max(0, nowInMs() - currentTimeAnchor.current) : 0;
		return currentTime.current + elapsed;
	}, []);

	const getLiveCurrentTime = useCallback(() => {
		return getLiveCurrentTimeRaw() + _globalOffset.current;
	}, [getLiveCurrentTimeRaw]);

	const preProcessMapping = (lyrics) => {
		lyrics ??= [];
		const allToNonInterlude = [], nonInterludeToAll = [];
		let cnt = 0;
		for (let i = 0; i < lyrics.length; i++) {
			const line = lyrics[i];
			if (line.isInterlude) {
				if (allToNonInterlude.length > 0) {
					allToNonInterlude.push(allToNonInterlude[allToNonInterlude.length - 1]);
				} else {
					allToNonInterlude.push(0);
				}
			} else {
				nonInterludeToAll.push(i);
				allToNonInterlude.push(cnt);
				cnt++;
			}
		}
		setAllToNonInterludeLyricsMapping(allToNonInterlude);
		setNonInterludeToAllLyricsMapping(nonInterludeToAll);
	}

	const onLyricsUpdate = (e) => {
		if (!e.detail) {
			return;
		}
		if (!isCurrentModeSession()) {
			return;
		}
		shouldTransit.current = false;
		if (e.detail.songId) {
			pendingSongId.current = e.detail.songId;
			setSongId(e.detail.songId);
		}
		preProcessMapping(e.detail.lyrics);
		if (!e.detail.amend){
			setScrollingMode(false);
			setCurrentLine(0);
			setCurrentLineForScrolling(0);
		}
		setLyrics(e.detail.lyrics);
		setHasTranslation(e.detail.lyrics.some((x) => x.translatedLyric));
		setHasRomaji(e.detail.lyrics.some((x) => x.romanLyric));
		setHasKaraoke(e.detail.lyrics.some((x) => x.dynamicLyric));
		setIsUnsynced(e.detail?.unsynced ?? false);

		setLyricContributors(e.detail.contributors);

		if (e.detail.amend) {
			shouldTransit.current = true;
			setRecalcCounter(+ new Date());
		}
	}

	useEffect(() => {
		shouldTransit.current = false;
		if (window.currentLyrics) {
			const currentLyrics = window.currentLyrics.lyrics;
			if (window.currentLyrics.songId) {
				pendingSongId.current = window.currentLyrics.songId;
				setSongId(window.currentLyrics.songId);
			}
			preProcessMapping(currentLyrics);
			setLyrics(currentLyrics);
			setHasTranslation(currentLyrics.some((x) => x.translatedLyric));
			setHasRomaji(currentLyrics.some((x) => x.romanLyric));
			setHasKaraoke(currentLyrics.some((x) => x.dynamicLyric));
			setIsUnsynced(currentLyrics?.unsynced ?? false);

			setLyricContributors(window.currentLyrics.contributors);
		}
		document.addEventListener('lyrics-updated', onLyricsUpdate);
		return () => {
			document.removeEventListener('lyrics-updated', onLyricsUpdate);
		}
	}, []);


	useEffect(() => { // Recalculate height of each line
		if (!lyrics) return;
		const container = containerRef.current;
		const items = container.children;
		const heights = [];
		for (const item of items) {
			heights.push(item.clientHeight);
		}
		heightOfItems.current = heights;
		//console.log('heightOfItems', heightOfItems.current);
	}, [lyrics, containerWidth, resolvedFontSize, showTranslation, showRomaji, useKaraokeLyrics, karaokeAnimation, currentLine, scrollingMode, scrollingFocusLine, recalcCounter]);

	const recalcHeightOfItems = () => {
		if (!lyrics) return;
		const container = containerRef.current;
		const items = container.children;
		const heights = [];
		for (const item of items) {
			heights.push(item.clientHeight);
		}
		heightOfItems.current = heights;
		//console.log('heightOfItems', heightOfItems.current);
	}
	
	const hasMeasuredContainerRef = useRef(false);
	const onResize = () => {
		const container = containerRef.current;
		if (
			!container
			|| document.hidden
			|| !container.clientWidth
			|| !container.clientHeight
			|| (!document.body.classList.contains('rnp-lyric-page-open') && hasMeasuredContainerRef.current)
		) {
			return;
		}
		hasMeasuredContainerRef.current = true;
		shouldTransit.current = false;
		setContainerHeight(container.clientHeight);
		setContainerWidth(container.clientWidth);
		//console.log('resize', container.clientWidth, container.clientHeight);
	};

	useEffect(() => {
		let resizeRafId = 0;
		const scheduleResize = () => {
			if (resizeRafId) return;
			resizeRafId = requestAnimationFrame(() => {
				resizeRafId = 0;
				onResize();
			});
		};
		const resizeObserver = new ResizeObserver(scheduleResize);
		resizeObserver.observe(containerRef.current);
		window.addEventListener('rnp-lyric-page-opened', scheduleResize);
		scheduleResize();
		//window.addEventListener("resize", onResize);
		return () => {
			//window.removeEventListener("resize", onResize);
			if (resizeRafId) {
				cancelAnimationFrame(resizeRafId);
				resizeRafId = 0;
			}
			window.removeEventListener('rnp-lyric-page-opened', scheduleResize);
			resizeObserver.disconnect();
		}
	}, []);

	useEffect(() => {
		const onRecalc = () => {
			onResize();
			setRecalcCounter(+ new Date());
		}
		window.addEventListener('recalc-lyrics', onRecalc);
		return () => {
			window.removeEventListener('recalc-lyrics', onRecalc);
		}
	}, []);

	const previousFocusedLineRef = useRef(0);
	useEffect(() => { // Recalculate vertical positions and transforms of each line
		if (lyrics == null || lyrics == undefined) return;

		const space = resolvedFontSize * 1.2;
		const delayByOffset = (offset) => {
			//console.log(currentLine, previousFocusedLineRef.current);
			if (currentLineForScrolling == previousFocusedLineRef.current || scrollingMode) {
				return 0;
			}
			if (!lyricStagger) {
				return 0;
			}
			let sign = currentLineForScrolling - previousFocusedLineRef.current > 0 ? 1 : -1;
			offset = Math.max(-4, Math.min(4, offset)) * sign + 4;
			return offset * 50;
		};
		const scaleByOffset = (offset) => {
			if (!lyricZoom) return 1;
			if (customScaleFunc) {
				try {
					return customScaleFunc(offset);
				} catch (e) {
					console.error('Error in custom scale function', e);
				}
			}
			offset = Math.abs(offset);
			offset =  Math.max(1 - offset * 0.2, 0);
			return offset * offset * offset /* offset*/ * 0.3 + 0.7;
		};
		const blurByOffset = (offset) => {
			if (!lyricBlur || scrollingMode) return 0;
			if (customBlurFunc) {
				try {
					return customBlurFunc(offset);
				} catch (e) {
					console.error('Error in custom blur function', e);
				}
			}				
			offset = Math.abs(offset);
			if (offset == 0) return 0;
			return Math.min(0.5 + 1 * offset, 4.5);
		};
		const opacityByOffset = (offset) => {
			if (!lyricFade || scrollingMode) return 1;
			if (customOpacityFunc) {
				try {
					return customOpacityFunc(offset);
				} catch (e) {
					console.error('Error in custom opacity function', e);
				}
			}
			offset = Math.abs(offset);
			if (offset <= 1) return 1;
			return Math.max(1 - 0.4 * (offset - 1), 0);
		};
		const setRotateTransform = (line, yOffset, height) => {
			if (!lyricRotate) return;
			const origin = [-120 + (RotateCurvature - 25), -(yOffset + height / 2)];
			const len = Math.sqrt(origin[0] * origin[0] + origin[1] * origin[1]);
			line.rotate = Math.min(yOffset / window.innerHeight * -RotateCurvature, 90);

			const deg = line.rotate + Math.atan2(origin[1], origin[0]) * 180 / Math.PI;
			line.extraTop = Math.sin(deg * Math.PI / 180) * len - origin[1];
			line.left = Math.cos(deg * Math.PI / 180) * len - origin[0];

			const opacity = 1 - (1 * Math.abs(yOffset * 2 / window.innerHeight) ** 1.15 * 1.2);
			line.opacity = Math.max(opacity, 0);
			if (opacity <= -1.5) line.outOfRangeHidden = true;
			else if (line.outOfRangeHidden) delete line.outOfRangeHidden;
		};


		//console.log(currentLine, previousFocusedLineRef.current, currentLine - previousFocusedLineRef.current > 0 ? 1 : -1);

		const transforms = [];
		for (let i = 0; i <= lyrics.length; i++) transforms.push({ top: 0, scale: 1, delay: 0 });
		//console.log('containerHeight', containerHeight);
		let current = Math.min(Math.max(currentLineForScrolling ?? 0, 0), lyrics.length - 1);
		if (current == -1) current = 0;
		if (scrollingMode) {
			current = Math.min(Math.max(scrollingFocusLine ?? 0, 0), lyrics.length - 1);
		}

		if (!scrollingMode) recalcHeightOfItems();
		//console.log(currentLine, current);
		//transforms[current].top = containerHeight / 2 - heightOfItems.current[current] / 2;
		transforms[current].top = 
			containerRef.current.clientHeight * (currentLyricAlignmentPercentage * 0.01) - 
			heightOfItems.current[current] / 2;
		transforms[current].scale = 1;
		transforms[current].delay = delayByOffset(0);
		transforms[current].blur = blurByOffset(0);
		const currentLineHeight = heightOfItems.current[current];
		if (lyrics[current]?.isInterlude && !scrollingMode) {
			// temporary heighten the interlude line
			heightOfItems.current[current] = currentLineHeight + 50;
		}
		// all lines before current
		for (let i = current - 1; i >= 0; i--) {
			transforms[i].scale = scaleByOffset(current - i);
			transforms[i].blur = blurByOffset(i - current);
			transforms[i].opacity = opacityByOffset(i - current);
			let scaledHeight = heightOfItems.current[i] * transforms[i].scale;
			transforms[i].top = transforms[i + 1].top - scaledHeight - space;
			transforms[i].delay = delayByOffset(i - current);
			setRotateTransform(transforms[i], transforms[current].top - transforms[i].top, heightOfItems.current[i] * transforms[i].scale);
		}
		// all lines after current
		for (let i = current + 1; i < lyrics.length; i++) {
			transforms[i].scale = scaleByOffset(i - current);
			transforms[i].blur = blurByOffset(i - current);
			transforms[i].opacity = opacityByOffset(i - current);
			const previousScaledHeight = heightOfItems.current[i - 1] * transforms[i - 1].scale;
			transforms[i].top = transforms[i - 1].top + previousScaledHeight + space;
			transforms[i].delay = delayByOffset(i - current);
			setRotateTransform(transforms[i], transforms[current].top - transforms[i].top, heightOfItems.current[i] * transforms[i].scale);
		}
		// contributors line
		transforms[lyrics.length].scale = scaleByOffset(lyrics.length - 1 - current);
		transforms[lyrics.length].blur = blurByOffset(lyrics.length - 1 - current);
		transforms[lyrics.length].opacity = opacityByOffset(lyrics.length - 1 - current);
		if (lyrics.length > 0) {
			const previousScaledHeight = heightOfItems.current[lyrics.length - 1] * transforms[lyrics.length - 1].scale;
			transforms[lyrics.length].top = transforms[lyrics.length - 1].top + previousScaledHeight + Math.min(space * 1.5, 90);
		} else {
			transforms[lyrics.length].top = containerHeight / 2 - heightOfItems.current[lyrics.length] / 2;
			transforms[lyrics.length].blur = blurByOffset(0);
			transforms[lyrics.length].scale = scaleByOffset(0);
			transforms[lyrics.length].opacity = opacityByOffset(0);
		}
		transforms[lyrics.length].delay = delayByOffset(lyrics.length - current);
		setRotateTransform(transforms[lyrics.length], transforms[current].top - transforms[lyrics.length].top, heightOfItems.current[lyrics.length] * transforms[lyrics.length].scale);
		// set the height of interlude line back to normal
		heightOfItems.current[current] = currentLineHeight;
		// reset delay to 0 if necessary
		// for no transition when resizing, etc.
		if (!shouldTransit.current && !scrollingMode) {
			for (let i = 0; i <= lyrics.length; i++) {
				transforms[i].delay = 0;
				transforms[i].duration = 0;
			}
		}
		// reduce duration when scrolling
		/*if (scrollingMode) {
			for (let i = 0; i <= lyrics.length; i++) {
				transforms[i].duration = 200;
			}
		}*/
	
		setLineTransforms(transforms);
		//console.log('transforms', transforms);
		previousFocusedLineRef.current = currentLineForScrolling;
	},[
		currentLineForScrolling,
		containerHeight, containerWidth,
		resolvedFontSize, lyricFade, lyricZoom, lyricBlur, lyricRotate, RotateCurvature,
		showTranslation, showRomaji, useKaraokeLyrics,
		scrollingMode, scrollingFocusLine,
		currentLyricAlignmentPercentage,
		lyricStagger,
		recalcCounter,
		lyrics
	]);


	const onPlayStateChange = (id, state) => {
		if (!isCurrentModeSession()) {
			return;
		}
		currentTime.current = getLiveCurrentTimeRaw();
		currentTimeAnchor.current = nowInMs();
		_playState.current = getIsPlayingFromPlayStateEvent(state) ?? getPlayState();
		pendingSongId.current = id;
		if (!pageOpenRef.current) {
			return;
		}
		setPlayState(_playState.current);
		setSongId(id);
	};
	const onPlayProgress = (id, progress) => {
		if (!isCurrentModeSession()) {
			return;
		}
		if (loadedPlugins['LibFrontendPlay'] && loadedPlugins['LibFrontendPlay'].enabled && loadedPlugins['LibFrontendPlay']?.currentAudioPlayer) {
			progress = loadedPlugins['LibFrontendPlay'].currentAudioPlayer.currentTime;
		}
		//console.log("new progress", id, progress);
		//setSongId(id);
		const lastTime = getLiveCurrentTimeRaw() + _globalOffset.current;
		currentTime.current = ((progress * 1000) || 0);
		currentTimeAnchor.current = nowInMs();
		if (!pageOpenRef.current) {
			return;
		}
		const currentTimeWithOffset = currentTime.current + _globalOffset.current;
		if (!_lyrics.current) return;
		let startIndex = 0;
		if (currentTimeWithOffset - lastTime > 0 && currentTimeWithOffset - lastTime < 50) {
			startIndex = Math.max(0, currentLine - 1);
		}
		if (currentTimeWithOffset < lastTime - 10) {
			setSeekCounter(+new Date());
		}
	
		let cur = 0;
		for (let i = startIndex; i < _lyrics.current.length; i++) {
			if (_lyrics.current[i].time <= currentTimeWithOffset) {
				cur = i;
			} else {
				break;
			}
		}
		if (
			cur == _lyrics.current.length - 1 &&
			_lyrics.current[cur].duration &&
			currentTimeWithOffset > _lyrics.current[cur].time + _lyrics.current[cur].duration + 500
		) {
			cur = _lyrics.current.length;
		}
	
		let curForScrolling = Math.max(0, cur - 1);
		const scrollingDelay = lyricStagger ? 200 : 0;
		for (let i = startIndex; i < _lyrics.current.length; i++) {
			if (_lyrics.current[i].time <= currentTimeWithOffset + scrollingDelay) {
				curForScrolling = i;
			} else {
				break;
			}
		}
		
		shouldTransit.current = true;
		if (!_scrollingMode.current) {
			setScrollingFocusLine(cur);
			_scrollingFocusLine.current = cur;
		}
		setCurrentLine(cur);
		setCurrentLineForScrolling(curForScrolling);
	};
	useEffect(() => {
		if (!pageOpen) return;
		setPlayState(_playState.current);
		if (pendingSongId.current) {
			setSongId(pendingSongId.current);
		}
		onPlayProgress(pendingSongId.current || songId, getLiveCurrentTimeRaw() / 1000);
	}, [lyrics, globalOffset, pageOpen]);


	useEffect(() => {
		appendRegisterCall("PlayState", "audioplayer", onPlayStateChange);
		appendRegisterCall("PlayProgress", "audioplayer", onPlayProgress);
		const originalCall = channel.call;
		const handleCall = function (name, ...args) {
			if (name == "audioplayer.seek") {
				if (isCurrentModeSession()) {
					currentTime.current = parseInt(args[1][2] * 1000);
					currentTimeAnchor.current = nowInMs();
					setScrollingMode(false);
					setSeekCounter(+new Date());
				}
			}
			return originalCall.call(this, name, ...args);
		};
		channel.call = handleCall;
		return () => {
			removeRegisterCall("PlayState", "audioplayer", onPlayStateChange);
			removeRegisterCall("PlayProgress", "audioplayer", onPlayProgress);
			if (channel.call === handleCall) channel.call = originalCall;
		}
	}, []);

	const jumpToTime = useCallback((time) => {
		time -= _globalOffset.current;
		shouldTransit.current = true;
		setScrollingMode(false);
		//console.log(songId);
		const targetSeconds = time / 1000;
		if (!seekPlayingPosition(targetSeconds)) {
			channel.call("audioplayer.seek", () => {}, [
				songId,
				`${songId}|seek|${Math.random().toString(36).substring(6)}`,
				targetSeconds,
			]);
		}
		/*console.log("audioplayer.seek", () => {}, [
			songId,
			`${songId}|seek|${Math.random().toString(36).substring(6)}`,
			time / 1000,
		]);*/
		setSeekCounter(+new Date());
		if (!playState) {
			getPlayerButton()?.click();
		}
	}, [songId, playState, globalOffset]);

	// Scrolling mode
	
	const exitScrollingModeSoon = useCallback((timeout = 2500) => {
		cancelExitScrollingModeTimeout();
		if (!_playState.current) return;
		exitScrollingModeTimeout.current = setTimeout(() => {
			setScrollingMode(false);
			setScrollingFocusLine(_currentLine.current);
			shouldTransit.current = true;
			_scrollingFocusLine.current = _currentLine.current;
		}, timeout);
	}, [currentLine]);

	const cancelExitScrollingModeTimeout = useCallback(() => {
		if (exitScrollingModeTimeout.current) {
			clearTimeout(exitScrollingModeTimeout.current);
			exitScrollingModeTimeout.current = null;
		}
	}, []);

	const scrollingFocusOnLine = useCallback((line) => {
		if (line == null) return;
		shouldTransit.current = true;
		setScrollingMode(true);
		setScrollingFocusLine(line);
		_scrollingFocusLine.current = line;
	}, []);

	const onWheel = (e) => {
		if (e.deltaY > 0) {
			for (let target = _scrollingFocusLine.current + 1; target < _lyrics.current.length; target++) {
				if (!_lyrics.current[target].isInterlude) {
					scrollingFocusOnLine(target);
					break;
				}
			}
			exitScrollingModeSoon();
		} else if (e.deltaY < 0) {
			for (let target = _scrollingFocusLine.current - 1; target >= 0; target--) {
				if (!_lyrics.current[target].isInterlude) {
					scrollingFocusOnLine(target);
					break;
				}
			}
			exitScrollingModeSoon();
		}
		return false;
	};

	useEffect(() => {
		containerRef.current.addEventListener("scroll", (e) => {
			e.stopPropagation();
			e.preventDefault();
			return false;
		}, { passive: false });
		containerRef.current.addEventListener("wheel", (e) => {
			e.stopPropagation();
			e.preventDefault();
			onWheel(e);
			return false;
		}, { passive: false });
	}, []);

	useEffect(() => {
		const onMouseLeave = () => {
			exitScrollingModeSoon(0);
		}
		document.addEventListener("mouseleave", onMouseLeave);
		return () => {
			document.removeEventListener("mouseleave", onMouseLeave);
		}
	}, []);

	useEffect(() => {
		const onLyricFontSizeChange = (e) => {
			setFontSize(e.detail ?? 32);
		}
		const onLyricFontSizeAdaptiveChange = (e) => {
			setAdaptiveFontSize(e.detail ?? false);
		}
		const onLyricFontSizeAdaptiveScaleChange = (e) => {
			setAdaptiveFontSizeScale(e.detail ?? 100);
		}
		const onLyricFadeChange = (e) => {
			setLyricFade(e.detail ?? false);
		}
		const onLyricZoomChange = (e) => {
			setLyricZoom(e.detail ?? false);
		}
		const onLyricBlurChange = (e) => {
			setLyricBlur(e.detail ?? false);
		}
		const onLyricRotateChange = (e) => {
			setLyricRotate(e.detail ?? false);
		}
		const onRotateCurvatureChange = (e) => {
			setRotateCurvature(e.detail ?? 30);
		}
		const onKaraokeAnimationChange = (e) => {
			setKaraokeAnimation(e.detail ?? 'float');
			setTimeout(() => {
				window.dispatchEvent(new CustomEvent("recalc-lyrics"));
			}, 0);
		}
		const onCurrentLyricAlignmentPercentageChange = (e) => {
			setCurrentLyricAlignmentPercentage(parseInt(e.detail) ?? 50);
		}
		const onLyricStaggerChange = (e) => {
			setLyricStagger(e.detail ?? true);
		}
		const onLyricGlowChange = (e) => {
			setLyricGlow(e.detail ?? true);
		}
		document.addEventListener("rnp-lyric-font-size", onLyricFontSizeChange);
		document.addEventListener("rnp-lyric-font-size-adaptive", onLyricFontSizeAdaptiveChange);
		document.addEventListener("rnp-lyric-font-size-adaptive-scale", onLyricFontSizeAdaptiveScaleChange);
		document.addEventListener("rnp-lyric-fade", onLyricFadeChange);
		document.addEventListener("rnp-lyric-zoom", onLyricZoomChange);
		document.addEventListener("rnp-lyric-blur", onLyricBlurChange);
		document.addEventListener("rnp-lyric-rotate", onLyricRotateChange);
		document.addEventListener("rnp-rotate-curvature", onRotateCurvatureChange);
		document.addEventListener("rnp-karaoke-animation", onKaraokeAnimationChange);
		document.addEventListener("rnp-current-lyric-alignment-percentage", onCurrentLyricAlignmentPercentageChange);
		document.addEventListener("rnp-lyric-stagger", onLyricStaggerChange);
		document.addEventListener("rnp-lyric-glow", onLyricGlowChange);
		return () => {
			document.removeEventListener("rnp-lyric-font-size", onLyricFontSizeChange);
			document.removeEventListener("rnp-lyric-font-size-adaptive", onLyricFontSizeAdaptiveChange);
			document.removeEventListener("rnp-lyric-font-size-adaptive-scale", onLyricFontSizeAdaptiveScaleChange);
			document.removeEventListener("rnp-lyric-fade", onLyricFadeChange);
			document.removeEventListener("rnp-lyric-zoom", onLyricZoomChange);
			document.removeEventListener("rnp-lyric-blur", onLyricBlurChange);
			document.removeEventListener("rnp-lyric-rotate", onLyricRotateChange);
			document.removeEventListener("rnp-rotate-curvature", onRotateCurvatureChange);
			document.removeEventListener("rnp-karaoke-animation", onKaraokeAnimationChange);
			document.removeEventListener("rnp-current-lyric-alignment-percentage", onCurrentLyricAlignmentPercentageChange);
			document.removeEventListener("rnp-lyric-stagger", onLyricStaggerChange);
			document.removeEventListener("rnp-lyric-glow", onLyricGlowChange);
		}
	}, []);

	useEffect(() => {
		const onGlobalOffsetChange = (e) => {
			setGlobalOffset(parseInt(e.detail) ?? 0);
			setSeekCounter(+new Date());
		}
		document.addEventListener("rnp-global-offset", onGlobalOffsetChange);
		return () => {
			document.removeEventListener("rnp-global-offset", onGlobalOffsetChange);
		}
	}, []);

	// Overview mode related

	useLayoutEffect(() => {
		if (!overviewMode) return;
		if (overviewModeScrolling) return;
		if (!overviewContainerRef.current) return;
		const container = overviewContainerRef.current;
		const current = container.querySelector('.rnp-lyrics-overview-line.current');
		if (!current) return;
		const scrollTop = current.offsetTop - container.clientHeight / 2 + current.clientHeight / 2;
		container.scrollTop = scrollTop;
	}, [overviewMode, showRomaji, showTranslation]);

	useEffect(() => {
		if (!overviewMode) return;
		if (overviewModeScrolling) return;
		if (!overviewContainerRef.current) return;
		const container = overviewContainerRef.current;
		const current = container.querySelector('.rnp-lyrics-overview-line.current');
		if (!current) return;
		const scrollTop = current.offsetTop - container.clientHeight / 2 + current.clientHeight / 2;
		container.scrollTo({ top: scrollTop, behavior: 'smooth' });
	}, [currentLine, overviewModeScrolling]);

	const exitOverviewModeScrollingSoon = useCallback((timeout = 3000) => {
		cancelExitOverviewModeScrollingTimeout();
		exitOverviewModeScrollingTimeout.current = setTimeout(() => {
			setOverviewModeScrolling(false);
		}, timeout);
	}, []);

	const cancelExitOverviewModeScrollingTimeout = useCallback(() => {
		if (exitOverviewModeScrollingTimeout.current) {
			clearTimeout(exitOverviewModeScrollingTimeout.current);
			exitOverviewModeScrollingTimeout.current = null;
		}
	}, []);

	const overviewModeSelectAll = useCallback(() => {
		const container = overviewContainerRef.current;
		const selection = window.getSelection();
		const range = document.createRange();
		range.selectNodeContents(container);
		selection.removeAllRanges();
		selection.addRange(range);
	}, [overviewContainerRef]);

	const length = lyrics?.length ?? 0;
	const virtualFocusLine = scrollingMode ? scrollingFocusLine : currentLine;
	const shouldVirtualizeMainLyrics = length > VIRTUALIZED_LYRIC_MIN_LINES;
	const virtualWindowExtra = scrollingMode ? VIRTUALIZED_LYRIC_SCROLLING_EXTRA : 0;
	const virtualStart = Math.max(0, virtualFocusLine - VIRTUALIZED_LYRIC_WINDOW_BEFORE - virtualWindowExtra);
	const virtualEnd = Math.min(length - 1, virtualFocusLine + VIRTUALIZED_LYRIC_WINDOW_AFTER + virtualWindowExtra);
	const shouldRenderMainLyricLine = (index) => (
		!shouldVirtualizeMainLyrics
		|| index >= virtualStart && index <= virtualEnd
	);

	return (
		<>
			<div
				className={`rnp-lyrics ${isPureMusic ? 'pure-music' : ''} ${(overviewMode || isUnsynced) ? 'overview-mode-hide' : ''}`}
				ref={containerRef}
				style={{
					fontSize: `${resolvedFontSize}px`,
				}}>
				{lyrics && lyrics.map((line, index) => {
					const transforms = lineTransforms[index] ?? { top: 0, scale: 1, delay: 0, blur: 0 };
					const outOfRangeScrolling = scrollingMode && length > 100 && Math.abs(index - scrollingFocusLine) > 20;
					if (!shouldRenderMainLyricLine(index)) {
						return <LinePlaceholder
							key={`${songId} ${index}`}
							id={index}
							line={line}
							currentLine={currentLine}
							transforms={transforms}
							outOfRangeScrolling={outOfRangeScrolling}
							height={estimateLyricLineHeight(line, {
								fontSize: resolvedFontSize,
								showTranslation,
								showRomaji,
								useKaraokeLyrics,
								karaokeAnimation,
							})}
						/>
					}
					return <Line
						key={`${songId} ${index}`}
						id={index}
						line={line}
						currentLine={currentLine}
						currentTime={currentTime.current + globalOffset}
						getCurrentTime={getLiveCurrentTime}
						seekCounter={seekCounter}
						playState={playState && pageOpen}
						showTranslation={showTranslation}
						showRomaji={showRomaji}
						useKaraokeLyrics={useKaraokeLyrics}
						jumpToTime={isPureMusic ? () => {} : jumpToTime}
						transforms={transforms}
						karaokeAnimation={karaokeAnimation}
						outOfRangeScrolling={outOfRangeScrolling}
						outOfRangeKaraoke={/*length > 100 && */Math.abs(index - currentLine) > 10}
						lyricGlow={lyricGlow}
						pageOpen={pageOpen}
					/>
				})}
				<Contributors
					transforms={lineTransforms[lineTransforms.length - 1] ?? { top: 0, scale: 1, delay: 0, blur: 0 }}
					contributors={lyricContributors}
				/>
			</div>
			<Scrollbar
				nonInterludeToAll={nonInterludeToAllLyricsMapping}
				allToNonInterlude={allToNonInterludeLyricsMapping}
				currentLine={currentLine}
				containerHeight={containerHeight}
				scrollingMode={scrollingMode}
				scrollingFocusLine={scrollingFocusLine}
				scrollingFocusOnLine={scrollingFocusOnLine}
				exitScrollingModeSoon={exitScrollingModeSoon}
				overviewMode={overviewMode || isUnsynced}
			/>
			<div className="rnp-lyrics-switch">
				<button
					className={`
						rnp-lyrics-switch-btn
						rnp-lyrics-switch-btn-top
						rnp-lyrics-switch-btn-placeholder
					`}
					style={{visibility: 'hidden'}}
				>
				</button>
				{
					!isUnsynced && <button
						className={`
							rnp-lyrics-switch-btn
							rnp-lyrics-switch-btn-top
							rnp-lyrics-switch-btn-overview-mode
							${overviewMode ? 'active' : ''}
						`}
						title="复制模式"
						onClick={() => {
							setOverviewMode(!overviewMode);
						}}>
						<svg viewBox="0 0 20 20" xmlns="http://www.w3.org/2000/svg" height="20" width="20"><path d="M4.146 14.854v-1.396h6.792v1.396Zm0-2.937v-1.396h11.729v1.396Zm0-2.959V7.562h11.729v1.396Zm0-2.937V4.625h11.729v1.396Z"/></svg>
					</button>
				}
				{
					(overviewMode || isUnsynced) &&
					<button
						className={`
							rnp-lyrics-switch-btn
							rnp-lyrics-switch-btn-top
							rnp-lyrics-switch-btn-select-all
						`}
						title="全选"
						onClick={() => {
							overviewModeSelectAll();
						}}>
						<svg viewBox="0 0 20 20" xmlns="http://www.w3.org/2000/svg" height="20" width="20"><path d="M4.583 16.833q-.583 0-.989-.406t-.406-.989h1.395Zm-1.395-3v-1.479h1.395v1.479Zm0-3.083V9.271h1.395v1.479Zm0-3.083V6.188h1.395v1.479Zm0-3.084q0-.583.406-.989t.989-.406v1.395Zm2.874 9.375V6.062h7.896v7.896Zm.126 2.875v-1.395h1.479v1.395Zm0-12.25V3.188h1.479v1.395Zm1.27 7.979h5.104V7.458H7.458Zm1.813 4.271v-1.395h1.479v1.395Zm0-12.25V3.188h1.479v1.395Zm3.083 12.25v-1.395h1.479v1.395Zm0-12.25V3.188h1.479v1.395Zm3.084 12.25v-1.395h1.395q0 .583-.406.989t-.989.406Zm0-3v-1.479h1.395v1.479Zm0-3.083V9.271h1.395v1.479Zm0-3.083V6.188h1.395v1.479Zm0-3.084V3.188q.583 0 .989.406t.406.989Z" transform="scale(0.8)"/></svg>
					</button>
				}
				<div className="rnp-lyrics-switch-btn-divider"/>
				<button
					className={`
						rnp-lyrics-switch-btn
						generate-gpt-translation-btn
					`}
					style={{display: 'none', marginBottom: '10px'}}
					title="使用 ChatGPT 生成翻译"
					onClick={async () => {
						if (window.generateGPTTranslation) {
							await window.generateGPTTranslation();
						}
					}}>
						<svg viewBox="0 0 24 24" role="img" xmlns="http://www.w3.org/2000/svg"><path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z"/></svg>
					</button>
				<button
					className={`
						rnp-lyrics-switch-btn
						${showTranslation ? 'active' : ''}
						${hasTranslation ? '' : 'unavailable'}
					`}
					title="翻译"
					onClick={() => {
						setSetting("show-translation", !showTranslation);
						setShowTranslation(!showTranslation);
					}}>译</button>
				<button 
					className={`
						rnp-lyrics-switch-btn
						${showRomaji ? 'active' : ''}
						${hasRomaji ? '' : 'unavailable'}
					`}
					title="罗马音"
					onClick={() => {
						setSetting("show-romaji", !showRomaji);
						setShowRomaji(!showRomaji);
					}}>音</button>
				<button 
					className={
						`rnp-lyrics-switch-btn
						${useKaraokeLyrics ? 'active' : ''}
						${hasKaraoke ? '' : 'unavailable'}
					`}
					title="逐字歌词"
					onClick={() => {
						setSetting("use-karaoke-lyrics", !useKaraokeLyrics);
						setUseKaraokeLyrics(!useKaraokeLyrics);
					}}>逐字</button>
			</div>
			{
				(overviewMode || isUnsynced) &&
				<LyricOverview
					lyrics={lyrics}
					currentLine={currentLine}
					showRomaji={showRomaji}
					showTranslation={showTranslation}
					jumpToTime={jumpToTime}
					isUnsynced={isUnsynced}
					overviewContainerRef={overviewContainerRef}
					setOverviewModeScrolling={setOverviewModeScrolling}
					exitOverviewModeScrollingSoon={exitOverviewModeScrollingSoon}
				/>
			}
		</>
	);
}

function LinePlaceholder(props) {
	const offset = props.id - props.currentLine;
	return (
		<div
			className={`rnp-lyrics-line rnp-lyrics-line-placeholder ${props.line?.isInterlude ? 'rnp-interlude' : ''}`}
			offset={offset}
			style={{
				display: props.outOfRangeScrolling ? 'none' : 'block',
				height: `${props.height}px`,
				pointerEvents: 'none',
				visibility: 'hidden',
				transform: `
					${props.transforms.left ? `translateX(${props.transforms.left}px)` : ''}
					translateY(${props.transforms.top + (props.transforms?.extraTop ?? 0)}px)
					scale(${props.transforms.scale})
					${props.transforms.rotate ? `rotate(${props.transforms.rotate}deg)` : ''}
				`,
				transitionDelay: `${props.transforms.delay}ms`,
				transitionDuration: `${props.transforms?.duration ?? 500}ms`,
				filter: props.transforms?.blur ? `blur(${props.transforms?.blur}px)` : 'none',
				opacity: props.transforms?.opacity ?? 1,
				...props.transforms?.outOfRangeHidden && {visibility: 'hidden'}
			}}
		/>
	);
}

function Line(props) {
	const offset = props.id - props.currentLine;
	if (props.outOfRangeScrolling) {
		return (
			<div
				className={`rnp-lyrics-line ${props.line.isInterlude ? 'rnp-interlude' : ''}`}
				offset={offset}
				style={{display: 'none'}}
			/>
		)
	}
	if (props.line.originalLyric == '') {
		props.line.isInterlude = true;
	}
	const karaokeLineBaseTime = props.line.dynamicLyricTime ?? props.line.time ?? 0;
	const karaokeLineRef = useRef(null);
	const getDisplayedCurrentTime = useCallback(() => {
		return props.getCurrentTime ? props.getCurrentTime() : props.currentTime;
	}, [props.getCurrentTime, props.currentTime]);
	const effectiveCurrentTime = props.currentLine === props.id ? getDisplayedCurrentTime() : props.currentTime;
	const getWordAbsoluteTime = (word) => {
		const wordTime = word?.time ?? 0;
		// Netease YRC usually stores word timestamps as absolute song time.
		// Keep relative providers working by only adding the line base for small offsets.
		if (wordTime >= karaokeLineBaseTime - 1000) {
			return wordTime;
		}
		return karaokeLineBaseTime + wordTime;
	};
	const getWordDuration = (word) => Math.max(1, word?.duration ?? 0);
	const getWordProgress = (word, currentTimeValue = effectiveCurrentTime) => {
		return clamp((currentTimeValue - getWordAbsoluteTime(word)) / getWordDuration(word));
	};
	const karaokeAnimationFloat = (word) => {
		if (props.currentLine != props.id) {
			return {
				transitionDuration: '200ms',
				transitionDelay: '0ms',
				opacity: 0.4,
				transform: 'translateY(0px)',
			};
		}
		const wordDuration = getWordDuration(word);
		const wordDelay = getWordAbsoluteTime(word) - effectiveCurrentTime;
		const progress = getWordProgress(word);
		if (props.playState == false) {
			return {
				transitionDuration: '0s',
				transitionDelay: '0ms',
				opacity: 0.4 + progress * 0.6,
				transform: `translateY(-${progress * 2}px)`,
			};
		}
		return {
			transitionDuration: `${wordDuration}ms, ${wordDuration + 150}ms`,
			transitionDelay: `${wordDelay}ms`,
		};
	};
	const karaokeAnimationSlide = (word) => {
		if (props.currentLine != props.id) {
			return {
				transitionDuration: '0ms, 0ms, 0.5s',
				transitionDelay: '0ms',
				transform: 'translateY(0px)',
			};
		}
		const wordDuration = getWordDuration(word);
		const wordDelay = getWordAbsoluteTime(word) - effectiveCurrentTime;
		const progress = getWordProgress(word);
		if (props.playState == false) {
			return {
				transitionDuration: '0s, 0s, 0.5s',
				transitionDelay: '0ms',
				transform: `translateY(-${progress}px)`,
			};
		}
		return {
			transitionDuration: `${wordDuration}ms, ${wordDuration * 0.8}ms, 0.5s`,
			transitionDelay: `${wordDelay}ms, ${wordDelay + wordDuration * 0.5}ms, 0ms`,
		};
	};
	const karaokeFillerAnimationSlide = (word) => {
		if (props.currentLine != props.id) {
			return {
				transitionDuration: '0ms, 0ms, 0.5s',
				transitionDelay: '0ms',
				opacity: 0,
				WebkitMaskPositionX: '100%',
			};
		}
		const wordDuration = getWordDuration(word);
		const wordDelay = getWordAbsoluteTime(word) - effectiveCurrentTime;
		const progress = getWordProgress(word);
		if (props.playState == false) {
			return {
				transitionDuration: '0s, 0s, 0.5s',
				transitionDelay: '0ms',
				opacity: progress > 0 ? 1 : 0,
				WebkitMaskPositionX: `${100 * (1 - progress)}%`,
				transform: 'none',
			};
		}
		return {
			transitionDuration: `${wordDuration}ms, ${wordDuration * 0.8}ms, 0.5s`,
			transitionDelay: `${wordDelay}ms, ${wordDelay + wordDuration * 0.5}ms, 0ms`,
		};
	};
	const getKaraokeAnimation = (word) => {
		if (props.karaokeAnimation == 'float') {
			return karaokeAnimationFloat(word);
		}
		if (props.karaokeAnimation == 'slide') {
			return karaokeAnimationSlide(word);
		}
		return {};
	};
	const getKaraokeFillerAnimation = (word) => {
		if (props.karaokeAnimation == 'slide') {
			return karaokeFillerAnimationSlide(word);
		}
		return {};
	};

	const glowAnimationsRef = useRef([]);
	useEffect(() => {
		if (!props.pageOpen) return;
		if (!props.lyricGlow) return;

		if (!props.line?.dynamicLyric) return;

		const trailingIndexes = [];
		for (let i = 0; i < props.line.dynamicLyric.length; i++) {
			if (props.line.dynamicLyric[i]?.trailing) {
				trailingIndexes.push(i);
			}
		}
		if (trailingIndexes.length == 0) return;

		const glowAnimation = (index) => {
			if (!karaokeLineRef.current?.children[index]) return null;
			const fadeIn = props.line.dynamicLyric[index].duration * 0.6;
			const keep = props.line.dynamicLyric[index].duration * 0.4;
			const fadeAway = 500;
			const duration = fadeIn + keep + fadeAway;
			const glowAnimationTiming = {
				fadeIn: fadeIn,
				keep: keep,
				fadeAway: fadeAway,
				duration: duration,
				wordTime: getWordAbsoluteTime(props.line.dynamicLyric[index]),
				wordDuration: props.line.dynamicLyric[index].duration
			};

			const glowTarget = karaokeLineRef.current?.children[index];
			const glowAnimation = glowTarget.animate([
				{filter: 'drop-shadow(0 0 0px rgba(var(--rnp-accent-color-shade-2-rgb), 0)) drop-shadow(0 0 0px rgba(var(--rnp-accent-color-shade-2-rgb), 0))'},
				{filter: 'drop-shadow(0 0 15px rgba(var(--rnp-accent-color-shade-2-rgb), 1)) drop-shadow(0 0 10px rgba(var(--rnp-accent-color-shade-2-rgb), 0.5))', offset: fadeIn / duration},
				{filter: 'drop-shadow(0 0 15px rgba(var(--rnp-accent-color-shade-2-rgb), 1)) drop-shadow(0 0 10px rgba(var(--rnp-accent-color-shade-2-rgb), 0.5))', offset: (fadeIn + keep) / duration},
				{filter: 'drop-shadow(0 0 0px rgba(var(--rnp-accent-color-shade-2-rgb), 0)) drop-shadow(0 0 0px rgba(var(--rnp-accent-color-shade-2-rgb), 0))', offset: 1}
			], {
				duration: duration,
				fill: 'forwards',
				delay: 0
			});
			glowAnimation.pause();
			glowAnimation.currentTime = 0;
			return {
				animation: glowAnimation,
				timing: glowAnimationTiming
			}
		}

		glowAnimationsRef.current = [];
		for (let i = 0; i < trailingIndexes.length; i++) {
			const tmp = glowAnimation(trailingIndexes[i]);
			if (tmp) glowAnimationsRef.current.push(tmp);
		}

		return () => {
			for (let i = 0; i < glowAnimationsRef.current.length; i++) {
				glowAnimationsRef.current[i].animation.cancel();
			}
			glowAnimationsRef.current = [];
		};
	}, [props.line, props.useKaraokeLyrics, props.outOfRangeKaraoke, props.karaokeAnimation, props.lyricGlow, props.pageOpen]);

	// update glow animation
	useEffect(() => {
		if (!props.pageOpen) {
			for (let glowAnimation of glowAnimationsRef.current) {
				glowAnimation.animation.pause();
			}
			return;
		}
		for (let glowAnimation of glowAnimationsRef.current) {
			//console.log(glowAnimation, glowAnimationsRef.current);
			const animation = glowAnimation.animation;
			const timing = glowAnimation.timing;

			if (props.currentLine != props.id) {
				if (props.currentLine > props.id) { 
					if (animation.playState == 'running') {
						continue;
					}
					animation.currentTime = timing.duration;
				} else {
					animation.currentTime = 0;
					animation.pause();
				}
				continue;
			}
			if (props.playState == false) {
				animation.pause();
				//console.log(animation.currentTime);
				animation.currentTime = effectiveCurrentTime - timing.wordTime;
				//console.log(effectiveCurrentTime, timing.wordTime, effectiveCurrentTime - timing.wordTime);
				continue;
			}
			animation.play();
			animation.currentTime = effectiveCurrentTime - timing.wordTime;
			//console.log(effectiveCurrentTime, timing.wordTime, effectiveCurrentTime - timing.wordTime);
		}

	}, [props.currentLine, props.useKaraokeLyrics, props.seekCounter, props.karaokeAnimation, props.playState, props.lyricGlow, props.pageOpen, effectiveCurrentTime]);


	return (
		<div
			className={`rnp-lyrics-line ${offset < 0 ? 'passed' : ''} ${props.line.isInterlude ? 'rnp-interlude' : ''}`}
			offset={offset}
			onClick={() => props.jumpToTime(props.line.time + 50)}
			onContextMenu={(e) => {
				e.preventDefault();
				if (props.line.isInterlude || !props.line.originalLyric) return;
				let all = props.line.originalLyric;
				if (props.showRomaji && props.line.romanLyric) all += '\n' + props.line.romanLyric;
				if (props.showTranslation && props.line.translatedLyric) all += '\n' + props.line.translatedLyric;
				const items = [
					{
						label: '复制该句歌词',
						callback: () => {
							copyTextToClipboard(all);
						}
					},
				];
				if (props.line.romanLyric || props.line.translatedLyric) {
					items.push({
						divider: true
					});
					items.push({
						label: '复制原文',
						callback: () => {
							copyTextToClipboard(props.line.originalLyric);
						}
					});
					if (props.line.romanLyric) {
						items.push({
							label: '复制罗马音',
							callback: () => {
								copyTextToClipboard(props.line.romanLyric);
							}
						});
					}
					if (props.line.translatedLyric) {
						items.push({
							label: '复制翻译',
							callback: () => {
								copyTextToClipboard(props.line.translatedLyric);
							}
						});
					}
				}
				showContextMenu(e.clientX, e.clientY, items);
			}}
			style={{
				display: (props.outOfRangeScrolling) ? 'none' : 'block',
				transform: `
					${props.transforms.left ? `translateX(${props.transforms.left}px)` : ''}
					translateY(${props.transforms.top + (props.transforms?.extraTop ?? 0)}px)
					scale(${props.transforms.scale})
					${props.transforms.rotate ? `rotate(${props.transforms.rotate}deg)` : ''}
				`,
				transitionDelay: `${props.transforms.delay}ms`,
				transitionDuration: `${props.transforms?.duration ?? 500}ms`,
				filter: props.transforms?.blur ? `blur(${props.transforms?.blur}px)` : 'none',
				opacity: props.transforms?.opacity ?? 1,
				...props.transforms?.outOfRangeHidden && {visibility: 'hidden'}
			}}>
			{ props.line.dynamicLyric && props.useKaraokeLyrics && !props.outOfRangeKaraoke && <div className="rnp-lyrics-line-karaoke" ref={karaokeLineRef}>
				{props.line.dynamicLyric.map((word, index) => {
					return <div
						key={`${props.karaokeAnimation} ${index}`}
						ref={karaokeLineRef.current?.children[index]}
						className={`rnp-karaoke-word ${word?.isCJK ? 'is-cjk' : ''} ${word?.endsWithSpace ? 'end-with-space' : ''}`}
						style={getKaraokeAnimation(word)}>
							<span>{word.word}</span>
							{
								props.karaokeAnimation == 'slide' && <span className="rnp-karaoke-word-filler" style={getKaraokeFillerAnimation(word)}>{word.word}</span>
							}
					</div>
				})}
			</div> }
			{ !(props.line.dynamicLyric && props.useKaraokeLyrics && !props.outOfRangeKaraoke) && props.line.originalLyric && <div className="rnp-lyrics-line-original">
				{ props.line.originalLyric }
			</div> }
			{ props.line.romanLyric && props.showRomaji && <div className="rnp-lyrics-line-romaji">
				{ props.line.romanLyric }
			</div> }
			{ props.line.translatedLyric && props.showTranslation && <div className="rnp-lyrics-line-translated">
				{ props.line.translatedLyric }
			</div> }
			{ props.line.isInterlude && <Interlude
				id={props.id}
				line={props.line}
				currentLine={props.currentLine}
				currentTime={props.currentTime}
				getCurrentTime={getDisplayedCurrentTime}
				seekCounter={props.seekCounter}
				playState={props.playState}
				pageOpen={props.pageOpen}
			/> }
		</div>
	)

}

function Interlude(props) {
	const dotContainerRef = useRef(null);
	const getDisplayedCurrentTime = useCallback(() => {
		return props.getCurrentTime ? props.getCurrentTime() : props.currentTime;
	}, [props.getCurrentTime, props.currentTime]);
	const [renderTime, setRenderTime] = useState(getDisplayedCurrentTime());
	const effectiveCurrentTime = props.currentLine === props.id ? renderTime : props.currentTime;

	const dotCount = 3;
	const perDotTime = parseInt(props.line.duration / dotCount);
	const dots = [];
	for (let i = 0; i < dotCount; i++) {
		dots.push({
			time: props.line.time + perDotTime * i,
			duration: perDotTime,
		});
	}
	const dotAnimation = (dot) => {
		if (props.currentLine != props.id){
			return {
				transition: 'opacity 200ms ease, transform 200ms ease',
				opacity: 0.2,
				transform: 'scale(0.9)',
			};
		}
		const progress = clamp((effectiveCurrentTime - dot.time) / Math.max(dot.duration, 1));
		return {
			transition: 'none',
			opacity: 0.2 + 0.7 * progress,
			transform: `scale(${0.9 + 0.1 * progress})`,
		};
	};

	useEffect(() => {
		setRenderTime(getDisplayedCurrentTime());
	}, [getDisplayedCurrentTime, props.currentLine, props.id, props.seekCounter, props.playState]);

	useEffect(() => {
		if (!props.pageOpen || props.currentLine !== props.id || !props.playState) {
			return;
		}
		let rafId = 0;
		let lastTick = 0;
		const tick = (now) => {
			if (lastTick === 0 || now - lastTick >= 33) {
				lastTick = now;
				setRenderTime(getDisplayedCurrentTime());
			}
			rafId = requestAnimationFrame(tick);
		};
		rafId = requestAnimationFrame(tick);
		return () => {
			cancelAnimationFrame(rafId);
		};
	}, [props.currentLine, props.id, props.playState, props.pageOpen, props.seekCounter, getDisplayedCurrentTime]);

	return (
		<div
			className={`rnp-interlude-inner ${props.currentLine != props.id || props.playState == false ? 'pause-breath' : ''}`}
			ref={dotContainerRef}>
			{dots.map((dot, index) => {
				return <div
					key={index}
					className="rnp-interlude-dot"
					style={dotAnimation(dot)}
				/>
			})}
		</div>
	)
}

function Contributors(props) {
	const contributors = props.contributors;
	return (
		<div
			className="rnp-contributors"
			style={{
				transform: `
					${props.transforms.left ? `translateX(${props.transforms.left}px)` : ''}
					translateY(${props.transforms.top + (props.transforms?.extraTop ?? 0)}px)
					scale(${props.transforms.scale})
					${props.transforms.rotate ? `rotate(${props.transforms.rotate}deg)` : ''}
				`,
				transitionDelay: `${props.transforms.delay}ms, ${props.transforms.delay}ms`,
				transitionDuration: `${props.transforms?.duration ?? 500}ms`,
				filter: props.transforms?.blur ? `blur(${props.transforms?.blur}px)` : 'none',
				opacity: props.transforms?.opacity ?? 1,
				...props.transforms?.outOfRangeHidden && {visibility: 'hidden'}
			}}>	
			<div className="rnp-contributors-inner">
				{
					(contributors?.roles ?? []).map((role, index) => {
						return <Artist key={index} role={role} />
					})
				}
				<Contributor text="歌词贡献者" user={contributors?.original} />
				<Contributor text="翻译贡献者" user={contributors?.translation} />
				<Contributor text="歌词来源" user={contributors?.lyricSource} />
			</div>
		</div>
	);
}

function Artist(props) {
	if (!props.role) {
		return null;
	}
	return (
		<div className="rnp-contributor rnp-contributor-artist">
			<span>{props.role.roleName}: </span>
			{
				props.role.artistMetaList.map((artist, index) => {
					return (
						<>
							{
								artist.artistId ?
								<a className="rnp-contributor-artist" href={`#/m/artist/?id=${artist.artistId}`}>
									{artist.artistName}
								</a> :
								<span className="rnp-contributor-artist">
									{artist.artistName}
								</span>
							}
							{index < props.role.artistMetaList.length - 1 && <span>, </span>}
						</>
					);
				})
			}
		</div>
	);
}
function Contributor(props) {
	if (!props.user) {
		return null;
	}
	return (
		<div className="rnp-contributor rnp-contributor-lyrics">
			<span>{props.text}: </span>
			{
				props?.user?.userid ?	
				<a className="rnp-contributor-user" href={`#/m/personal/?uid=${props.user.userid}`}>
					{props.user.name}
				</a> :
				<span className="rnp-contributor-user">
					{props.user.name}
				</span>
			}
		</div>
	);
}
function Scrollbar(props) {
	const scrollbarRef = useRef(null);
	const thumbRef = useRef(null);

	const currentLine = props.scrollingMode ? props.scrollingFocusLine : props.currentLine;
	const totalSteps = props.nonInterludeToAll.length;
	const SCROLLBAR_TOP_INSET = 32;
	const effectiveContainerHeight = props.containerHeight || (scrollbarRef.current?.clientHeight ? scrollbarRef.current.clientHeight + SCROLLBAR_TOP_INSET : 0);
	const trackHeight = Math.max(effectiveContainerHeight - SCROLLBAR_TOP_INSET, 30);
	const thumbHeight = Math.max(trackHeight / totalSteps, 30);
	const heightOfTrack = Math.max(trackHeight - thumbHeight, 0);
	const perStep = totalSteps > 1 ? heightOfTrack / (totalSteps - 1) : 0;
	const current = props.allToNonInterlude[currentLine];

	useEffect(() => {
		const thumb = thumbRef.current;
		const heightOfTrack = Math.max(trackHeight - thumbHeight, 0);
		const perStep = totalSteps > 1 ? heightOfTrack / (totalSteps - 1) : 0;
		let dragging = false;
		let activePointerId = null;
		let startX, startY, offsetX, offsetY, trackTopY;
		const onPointerDown = (e) => {
			if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
			dragging = true;
			activePointerId = e.pointerId;
			thumb.classList.add('dragging');
			thumb.style.transitionDuration = '0.2s';
			thumb.style.transltionTimingFunction = 'ease-out';
			startX = e.clientX;
			startY = e.clientY;
			offsetX = e.offsetX;
			offsetY = e.offsetY;
			trackTopY = scrollbarRef.current.getBoundingClientRect().top;
			thumb.setPointerCapture?.(e.pointerId);
			thumb.addEventListener('pointermove', onPointerMove);
			thumb.addEventListener('pointerup', onPointerUp);
			thumb.addEventListener('pointercancel', onPointerUp);
		}
		let lastFocusLine = props.current;
		const onPointerMove = (e) => {
			if (!dragging || e.pointerId !== activePointerId) return;
			if (!(perStep > 0)) return;
			const diffX = e.clientX - startX;
			let y = e.clientY - trackTopY - offsetY;
			if (Math.abs(diffX) > 300) {
				y = startY - trackTopY - offsetY;
			}
			const cloest = Math.max(Math.min(Math.round(y / perStep), totalSteps - 1), 0);
			//console.log(cloest);
			const yOfCloest = cloest * perStep;
			//const distance = y - cloest * perStep;
			thumb.style.top = `${yOfCloest}px`;
			//thumb.style.transform = `translateY(${distance * 0.3}px)`;
			if (lastFocusLine == cloest) return;
			lastFocusLine = cloest;
			//console.log(props.nonInterludeToAll[cloest]);
			props.scrollingFocusOnLine(props.nonInterludeToAll[cloest]);
		}
		const onPointerUp = (e) => {
			if (e.pointerId !== activePointerId) return;
			dragging = false;
			activePointerId = null;
			thumb.classList.remove('dragging');
			thumb.style.transitionDuration = '';
			//thumb.style.transform = `none`;
			thumb.style.transltionTimingFunction = '';
			thumb.removeEventListener('pointermove', onPointerMove);
			thumb.removeEventListener('pointerup', onPointerUp);
			thumb.removeEventListener('pointercancel', onPointerUp);
			props.exitScrollingModeSoon();
		}
		thumb.addEventListener('pointerdown', onPointerDown);
		return () => {
			dragging = false;
			activePointerId = null;
			thumb.classList.remove('dragging');
			thumb.style.transitionDuration = '';
			thumb.style.transltionTimingFunction = '';
			thumb.removeEventListener('pointerdown', onPointerDown);
			thumb.removeEventListener('pointermove', onPointerMove);
			thumb.removeEventListener('pointerup', onPointerUp);
			thumb.removeEventListener('pointercancel', onPointerUp);
			props.exitScrollingModeSoon();
		}
	}, [props.nonInterludeToAll, props.allToNonInterlude, props.containerHeight]);

	return (
		<div 
			className={`rnp-lyrics-scrollbar ${props.overviewMode ? 'overview-mode-hide' : ''}`}
			ref={scrollbarRef}>
			<div 
				className={`rnp-lyrics-scrollbar-thumb ${totalSteps > 1 ? '' : 'no-scroll'}`}
				ref={thumbRef}
				style={{
					height: thumbHeight,
					top: `${current * perStep}px`
				}}/>
			{/*<div>{ props.allToNonInterlude[currentLine] }</div>*/}
		</div>
	)
}

function LyricOverview(props) {
	useEffect(() => {
		const container = props.overviewContainerRef.current;
		let selecting = false;
		const onUserScroll = () => {
			props.setOverviewModeScrolling(true);
			if (!selecting) props.exitOverviewModeScrollingSoon();
		};
		const onMouseDown = (e) => {
			if (e.button != 0) return;
			const line = e.target.closest('.rnp-lyrics-overview-line');
			if (!line) return;
			selecting = true;
			props.setOverviewModeScrolling(true);
			document.addEventListener('mousemove', onMouseMove);
			document.addEventListener('mouseup', onMouseUp);
		};
		const onMouseMove = (e) => {
			if (!selecting) return;
			props.setOverviewModeScrolling(true);
		};
		const onMouseUp = (e) => {
			if (!selecting) return;
			selecting = false;
			props.setOverviewModeScrolling(true);
			props.exitOverviewModeScrollingSoon();
			document.removeEventListener('mousemove', onMouseMove);
			document.removeEventListener('mouseup', onMouseUp);
		};
		container.addEventListener('wheel', onUserScroll);
		container.addEventListener('scroll', onUserScroll, { passive: true });
		container.addEventListener('mousedown', onMouseDown);
		return () => {
			container.removeEventListener('wheel', onUserScroll);
			container.removeEventListener('scroll', onUserScroll);
			container.removeEventListener('mousedown', onMouseDown);
			document.removeEventListener('mousemove', onMouseMove);
			document.removeEventListener('mouseup', onMouseUp);
		};
	}, []);

	return (
		<div className="rnp-lyrics rnp-lyrics-overview-container" ref={props.overviewContainerRef}>
			<div className="rnp-lyrics-overview">
				{
					props.isUnsynced && <div className="rnp-lyrics-overview-line unsynced-indicator">
						歌词暂不支持滚动
					</div>
				}
				{props.lyrics.map((line, index) => {
					return !(props.isUnsynced && index == 0) && <div 
						key={index}
						className={`
							rnp-lyrics-overview-line
							${index == props.currentLine ? 'current' : ''}
							${index < props.currentLine ? 'passed' : ''}
							${line.isInterlude ? 'interlude' : ''}
						`}
						onContextMenu={(e) => {
							e.preventDefault();
							if (props.isUnsynced) return;
							props.jumpToTime(line.time + 50);
							props.exitOverviewModeScrollingSoon(0);
						}}>
							{ !line.isInterlude && <div className="rnp-lyrics-overview-line-original">{line.originalLyric}</div> }
							{ line.romanLyric && props.showRomaji && <div className="rnp-lyrics-overview-line-romaji">{line.romanLyric}</div> }
							{ line.translatedLyric && props.showTranslation && <div className="rnp-lyrics-overview-line-translation">{line.translatedLyric}</div> }
					</div>
				})}
			</div>
		</div>
	);
}
