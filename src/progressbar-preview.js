import './progressbar-preview.scss';
import { getSetting } from './utils.js';
import { appendRegisterCall, removeRegisterCall } from './ncm-compat.js';

if (getSetting('enable-progressbar-preview', true)) {
	document.body.classList.add('enable-progressbar-preview');
}

const useState = React.useState;
const useEffect = React.useEffect;
const useRef = React.useRef;
const useLayoutEffect = React.useLayoutEffect ?? React.useEffect;
const createPortal = (
	typeof ReactDOM !== 'undefined' && typeof ReactDOM.createPortal === 'function'
		? ReactDOM.createPortal
		: null
);

function useRefState(initialValue) {
	const [value, setValue] = useState(initialValue);
	const valueRef = useRef(value);

	const updateValue = (nextValue) => {
		valueRef.current = nextValue;
		setValue(nextValue);
	};

	return [valueRef, value, updateValue];
}

let totalLengthInit = 0;
appendRegisterCall('Load', 'audioplayer', (_, info) => {
	totalLengthInit = Number(info?.duration) > 0 ? info.duration * 1000 : 0;
});

function formatTime(time) {
	const hours = Math.floor(time / 3600);
	const minutes = Math.floor((time - hours * 3600) / 60);
	const seconds = Math.floor(time - hours * 3600 - minutes * 60);
	return `${hours ? `${hours}:` : ''}${minutes < 10 ? `0${minutes}` : minutes}:${seconds < 10 ? `0${seconds}` : seconds}`;
}

export function ProgressbarPreview(props) {
	const [visible, setVisible] = useState(false);
	const xRef = useRef(0);
	const yRef = useRef(0);
	const touchPointerIdRef = useRef(null);

	const progressBarRef = useRef(null);
	useEffect(() => {
		progressBarRef.current = props.dom ?? null;
	}, [props.dom]);

	const [_lyrics, lyrics, setLyrics] = useRefState(null);
	const [nonInterludeCount, setNonInterludeCount] = useState(0);
	const [currentLine, setCurrentLine] = useState(0);
	const [currentNonInterludeIndex, setCurrentNonInterludeIndex] = useState(0);
	const [currentTime, setCurrentTime] = useState(0);
	const [_totalLength, totalLength, setTotalLength] = useRefState(totalLengthInit);

	const anchorRef = useRef(null);
	const containerRef = useRef(null);
	const contentRef = useRef(null);
	const subprogressbarInnerRef = useRef(null);
	const previewSizeRef = useRef({ width: 0, height: 0 });

	const syncLyricsState = (detail = window.currentLyrics) => {
		const nextLyrics = Array.isArray(detail?.lyrics) ? detail.lyrics : null;
		setLyrics(nextLyrics);
		setNonInterludeCount(nextLyrics?.filter((line) => line.originalLyric).length ?? 0);
	};

	useEffect(() => {
		const onLyricsUpdate = (event) => {
			syncLyricsState(event.detail);
		};

		syncLyricsState();
		document.addEventListener('lyrics-updated', onLyricsUpdate);
		return () => {
			document.removeEventListener('lyrics-updated', onLyricsUpdate);
		};
	}, []);

	useEffect(() => {
		const onLoad = (_, info) => {
			if (Number(info?.duration) > 0) setTotalLength(info.duration * 1000);
		};

		appendRegisterCall('Load', 'audioplayer', onLoad);
		return () => {
			removeRegisterCall('Load', 'audioplayer', onLoad);
		};
	}, []);

	useEffect(() => {
		const duration = Number(props.duration);
		if (Number.isFinite(duration) && duration > 0) {
			setTotalLength(duration * 1000);
		}
	}, [props.duration]);

	const updateHoverPercent = () => {
		if (!progressBarRef.current) {
			return;
		}

		const rect = progressBarRef.current.getBoundingClientRect();
		if (!rect.width) {
			return;
		}

		const percent = Math.max(0, Math.min(1, (xRef.current - rect.left) / rect.width));
		const hoveredTime = _totalLength.current * percent;
		setCurrentTime(hoveredTime);

		if (!_lyrics.current?.length) {
			return;
		}

		let hoveredLineIndex = 0;
		let currentNonInterludeLine = 0;
		for (let index = 0; index < _lyrics.current.length; index += 1) {
			if (_lyrics.current[index].time <= hoveredTime) {
				hoveredLineIndex = index;
				if (_lyrics.current[index].originalLyric) {
					currentNonInterludeLine += 1;
				}
			} else {
				break;
			}
		}

		if (
			hoveredLineIndex === _lyrics.current.length - 1 &&
			_lyrics.current[hoveredLineIndex].duration &&
			hoveredTime > _lyrics.current[hoveredLineIndex].time + _lyrics.current[hoveredLineIndex].duration + 500
		) {
			hoveredLineIndex = _lyrics.current.length;
		}

		setCurrentLine(hoveredLineIndex);
		setCurrentNonInterludeIndex(Math.max(currentNonInterludeLine, 1));

		if (!subprogressbarInnerRef.current) {
			return;
		}

		const hoveredLine = _lyrics.current[hoveredLineIndex];
		if (!hoveredLine) {
			subprogressbarInnerRef.current.style.width = '0%';
			return;
		}

		let duration = hoveredLine.duration;
		if (duration === 0) {
			duration = _totalLength.current - hoveredLine.time;
		}
		duration = Math.max(duration || 0, 1);
		const subProgress = Math.max(0, Math.min(100, (hoveredTime - hoveredLine.time) / duration * 100));
		subprogressbarInnerRef.current.style.width = `${subProgress}%`;
	};

	const updatePosition = () => {
		if (!anchorRef.current || !progressBarRef.current) {
			return;
		}

		const rect = progressBarRef.current.getBoundingClientRect();
		anchorRef.current.style.left = `${xRef.current}px`;
		anchorRef.current.style.top = `${rect.top - 5}px`;
	};

	const syncPreviewSize = () => {
		if (!containerRef.current || !contentRef.current) {
			return;
		}

		const contentRect = contentRef.current.getBoundingClientRect();
		const nextSize = {
			width: Math.ceil(contentRect.width),
			height: Math.ceil(contentRect.height),
		};
		if (!nextSize.width || !nextSize.height) {
			return;
		}

		if (previewSizeRef.current.width !== nextSize.width || previewSizeRef.current.height !== nextSize.height) {
			previewSizeRef.current = nextSize;
			containerRef.current.style.width = `${nextSize.width}px`;
			containerRef.current.style.height = `${nextSize.height}px`;
		}

		updatePosition();
	};

	useLayoutEffect(() => {
		syncPreviewSize();

		if (typeof window.ResizeObserver !== 'function' || !contentRef.current) {
			return undefined;
		}

		const observer = new window.ResizeObserver(syncPreviewSize);
		observer.observe(contentRef.current);
		return () => observer.disconnect();
	}, []);

	useLayoutEffect(() => {
		syncPreviewSize();
	}, [lyrics, currentLine, nonInterludeCount, totalLength]);

	useEffect(() => {
		updatePosition();
	}, [visible, currentLine]);

	const handlePointerEnter = (event) => {
		if (event.pointerType && event.pointerType !== 'mouse') {
			return;
		}
		syncLyricsState();
		setVisible(true);
		xRef.current = event.clientX;
		yRef.current = event.clientY;
		updateHoverPercent();
		updatePosition();
	};

	const handlePointerLeave = (event) => {
		if (event?.pointerType && event.pointerType !== 'mouse') {
			return;
		}
		setVisible(false);
	};

	const handlePointerMove = (event) => {
		if (event.pointerType && event.pointerType !== 'mouse') {
			return;
		}
		xRef.current = event.clientX;
		yRef.current = event.clientY;
		updateHoverPercent();
		updatePosition();
	};

	const handleTouchPointerDown = (event) => {
		const progressSlider = progressBarRef.current?.closest?.('.appkit-now-playing-slider');
		if (!event.pointerType || event.pointerType === 'mouse' || touchPointerIdRef.current !== null || !progressSlider?.contains(event.target)) {
			return;
		}
		touchPointerIdRef.current = event.pointerId;
		syncLyricsState();
		setVisible(true);
		xRef.current = event.clientX;
		yRef.current = event.clientY;
		updateHoverPercent();
		updatePosition();
	};

	const handleTouchPointerMove = (event) => {
		if (event.pointerId !== touchPointerIdRef.current) {
			return;
		}
		xRef.current = event.clientX;
		yRef.current = event.clientY;
		updateHoverPercent();
		updatePosition();
	};

	const handleTouchPointerEnd = (event) => {
		if (event.pointerId !== touchPointerIdRef.current) {
			return;
		}
		touchPointerIdRef.current = null;
		setVisible(false);
	};

	useEffect(() => {
		const progressBar = progressBarRef.current;
		if (!progressBar) {
			return;
		}
		const touchTarget = progressBar.closest?.('.appkit-now-playing-slider') ?? progressBar;

		const addEvent = (name, handler) => {
			progressBar.addEventListener(name, handler);
		};
		const removeEvent = (name, handler) => {
			progressBar.removeEventListener(name, handler);
		};

		addEvent('mouseenter', handlePointerEnter);
		addEvent('mouseleave', handlePointerLeave);
		addEvent('mousemove', handlePointerMove);
		addEvent('pointerenter', handlePointerEnter);
		addEvent('pointerleave', handlePointerLeave);
		addEvent('pointermove', handlePointerMove);
		touchTarget.addEventListener('pointerdown', handleTouchPointerDown);
		window.addEventListener('pointermove', handleTouchPointerMove);
		window.addEventListener('pointerup', handleTouchPointerEnd);
		window.addEventListener('pointercancel', handleTouchPointerEnd);

		return () => {
			removeEvent('mouseenter', handlePointerEnter);
			removeEvent('mouseleave', handlePointerLeave);
			removeEvent('mousemove', handlePointerMove);
			removeEvent('pointerenter', handlePointerEnter);
			removeEvent('pointerleave', handlePointerLeave);
			removeEvent('pointermove', handlePointerMove);
			touchTarget.removeEventListener('pointerdown', handleTouchPointerDown);
			window.removeEventListener('pointermove', handleTouchPointerMove);
			window.removeEventListener('pointerup', handleTouchPointerEnd);
			window.removeEventListener('pointercancel', handleTouchPointerEnd);
			touchPointerIdRef.current = null;
		};
	}, [props.dom]);

	const isPureMusic = lyrics && (
		lyrics.length === 1 ||
		(lyrics.length <= 10 && lyrics.some((line) => /纯音乐|instrumental/i.test(line.originalLyric ?? ''))) ||
		lyrics[0]?.unsynced
	);
	const previewContentKey = `${currentLine}:${lyrics?.[currentLine]?.time ?? 'empty'}:${lyrics?.[currentLine]?.originalLyric ?? ''}`;
	const preview = (
		<div
			ref={anchorRef}
			className="progressbar-preview-anchor"
		>
			<div ref={containerRef} className={`progressbar-preview ${(visible && !isPureMusic) ? '' : 'invisible'}`}>
				<div ref={contentRef} className="progressbar-preview-content">
					<div key={previewContentKey} className="progressbar-preview-content-body">
				{lyrics && lyrics[currentLine]?.originalLyric ? (
					<div className="progressbar-preview-number">{currentNonInterludeIndex} / {nonInterludeCount}</div>
				) : null}
				{lyrics && lyrics[currentLine]?.dynamicLyric ? (
					<div className="progressbar-preview-line-karaoke">
						{lyrics[currentLine].dynamicLyric.map((word, index) => {
							const wordAbsoluteTime = (lyrics[currentLine].dynamicLyricTime ?? lyrics[currentLine].time ?? 0) + (word.time ?? 0);
							const wordDuration = Math.max(word.duration ?? 0, 1);
							const percent = (currentTime - wordAbsoluteTime) / wordDuration;
							return (
								<span
									key={index}
									className={`progressbar-preview-line-karaoke-word ${percent >= 0 && percent <= 1 ? 'current' : ''} ${percent < 0 ? 'upcoming' : ''}`}
									style={{
										'-webkit-mask-position': `${100 * (1 - Math.max(0, Math.min(1, (currentTime - wordAbsoluteTime) / wordDuration)))}%`,
									}}
								>
									{word.word}
								</span>
							);
						})}
					</div>
				) : null}
				{lyrics && !lyrics[currentLine]?.dynamicLyric && lyrics[currentLine]?.originalLyric ? (
					<div className="progressbar-preview-line-original">{lyrics[currentLine]?.originalLyric}</div>
				) : null}
				{lyrics && lyrics[currentLine]?.originalLyric === '' ? (
					<div className="progressbar-preview-line-original">-</div>
				) : null}
				{lyrics && lyrics[currentLine]?.translatedLyric ? (
					<div className="progressbar-preview-line-translated">{lyrics[currentLine]?.translatedLyric}</div>
				) : null}
				{lyrics && lyrics[currentLine] ? (
					<div className="progressbar-preview-subprogressbar">
						<div className="progressbar-preview-subprogressbar-inner" ref={subprogressbarInnerRef}></div>
					</div>
				) : null}
				{lyrics && lyrics[currentLine] ? (
					<div className="progressbar-preview-line-time">
						<div>{formatTime(lyrics[currentLine]?.time / 1000)}</div>
						<div>{lyrics[currentLine]?.duration > 0 ? formatTime((lyrics[currentLine]?.time + lyrics[currentLine]?.duration) / 1000) : formatTime(totalLength / 1000)}</div>
					</div>
				) : null}
					</div>
				</div>
			</div>
		</div>
	);

	if (createPortal && document.body) {
		return createPortal(preview, document.body);
	}

	return preview;
}
