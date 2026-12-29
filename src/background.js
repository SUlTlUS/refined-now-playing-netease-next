import './background.scss';
import { getGradientFromPalette } from './color-utils';
import { appendRegisterCall, getIsPlayingFromPlayStateEvent, isPlayerPlaying, removeRegisterCall } from './ncm-compat.js';
import { useRnpLyricPageOpen } from './rnp-page-state.js';
import { getSetting, isPlaceholderCoverUrl } from './utils.js';
import { extractImagePalette } from './accent-color.js';
import { GlowBackground } from './glow-background.js';

const useState = React.useState;
const useEffect = React.useEffect;
const useRef = React.useRef;

export function Background(props) {
	const [type, setType] = useState(props.type ?? 'blur'); // blur, gradient, fluid , solid
	const [url, setUrl] = useState('');
	const [staticFluid, setStaticFluid] = useState(true);
	const [powerSave, setPowerSave] = useState(() => Boolean(getSetting('fluid-power-save', false)));
	const [glowFollowCover, setGlowFollowCover] = useState(() => Boolean(getSetting('glow-bg-follow-cover', true)));
	const image = props.image;
	const pageOpen = useRnpLyricPageOpen();

	useEffect(() => {
		if (!pageOpen) return;
		const updateUrlIfReady = () => {
			const activeUrl = document.body?.dataset?.rnpCoverUrl;
			if (activeUrl && !isPlaceholderCoverUrl(activeUrl)) {
				setUrl(activeUrl);
				return;
			}
			if (!image) return;
			const src = image.currentSrc || image.src;
			if (!image.complete || isPlaceholderCoverUrl(src) || image.naturalWidth <= 1) return;
			setUrl(src);
		};
		const onCoverChange = (e) => {
			const nextUrl = e.detail?.url;
			if (!nextUrl || isPlaceholderCoverUrl(nextUrl)) return;
			setUrl(nextUrl);
		};
		updateUrlIfReady();
		document.addEventListener('rnp-cover-change', onCoverChange);
		return () => {
			document.removeEventListener('rnp-cover-change', onCoverChange);
		};
	}, [image, pageOpen]);

	useEffect(() => {
		const onType = (e) => setType(e.detail.type ?? 'blur');
		const onStatic = (e) => setStaticFluid(e.detail ?? false);
		const onPowerSave = (e) => setPowerSave(Boolean(e.detail));
		const onGlowFollowCover = (e) => setGlowFollowCover(Boolean(e.detail));
		document.addEventListener('rnp-background-type', onType);
		document.addEventListener('rnp-static-fluid', onStatic);
		document.addEventListener('rnp-fluid-power-save', onPowerSave);
		document.addEventListener('rnp-glow-bg-follow-cover', onGlowFollowCover);
		return () => {
			document.removeEventListener('rnp-background-type', onType);
			document.removeEventListener('rnp-static-fluid', onStatic);
			document.removeEventListener('rnp-fluid-power-save', onPowerSave);
			document.removeEventListener('rnp-glow-bg-follow-cover', onGlowFollowCover);
		};
	}, []);
	
	return (
		<>
			{type === 'blur' && (
				<BlurBackground url={url} />
			)}
			{type === 'gradient' && (
				<GradientBackground url={url} />
			)}
			{type === 'fluid' && (
				<FluidBackground url={url} static={staticFluid} powerSave={powerSave} />
			)}
			{type === 'glow' && (
				<GlowBackground url={url} followCover={glowFollowCover} />
			)}
			{type === 'solid' && (
				<SolidBackground />
			)}
			{type === 'none' && (
				<>
					<div className="rnp-background-none"></div>
					<style>
						{`
							body.rnp-lyric-page-open #rnp-view,
							body.rnp-lyric-page-open #rnp-view .g-single {
								background: transparent !important;
							}
						`}
					</style>
				</>
			)}
		</>
	);
}
function BlurBackground(props) {
	const ref = useRef();
	useEffect(() => {
		if (!props.url) return;
		ref.current.style.backgroundImage = `url(${props.url})`;
		ref.current.style.transition = 'background-image 1.5s ease';
	}, [props.url]);

	return (
		<div ref={ref} className="rnp-background-blur"/>
	);
}

function GradientBackground(props) {
	const pageOpen = useRnpLyricPageOpen();
	const [gradient, setGradient] = useState('linear-gradient(-45deg, #666, #fff)');
	useEffect(() => {
		if (!pageOpen || !props.url) return;
		const image = new Image();
		image.crossOrigin = 'Anonymous';
		image.onload = () => {
			const palette = extractImagePalette(image, 10);
			setGradient(getGradientFromPalette(palette));
		};
		image.src = props.url;
		return () => {
			image.onload = null;
			image.onerror = null;
			image.src = '';
		};
	}, [props.url, pageOpen]);

	return (
		<div className="rnp-background-gradient" style={{ backgroundImage: gradient }} />
	);
}

function FluidBackground(props) {
	const [canvas1, canvas2, canvas3, canvas4, backdropCanvas] = [useRef(), useRef(), useRef(), useRef(), useRef()];
	const [feTurbulence, feDisplacementMap] = [useRef(), useRef()];
	const fluidContainer = useRef();
	const initialSeedRef = useRef(null);
	if (initialSeedRef.current === null) {
		initialSeedRef.current = String(parseInt(Math.random() * 1000));
	}
	const staticFluidCssRef = useRef(null);
	if (staticFluidCssRef.current === null) {
		const containerDelay = parseInt(Math.random() * 150);
		const canvasDelay = parseInt(Math.random() * 60);
		staticFluidCssRef.current = `
			body.static-fluid .rnp-background-fluid-rect {
				animation-play-state: paused !important;
				animation-delay: -${containerDelay}s !important;
			}
			body.static-fluid .rnp-background-fluid-rect canvas {
				animation-play-state: paused !important;
				animation-delay: -${canvasDelay}s !important;
			}
		`;
	}
	const [songId, setSongId] = useState("0");
	const pageOpen = useRnpLyricPageOpen();
	const pageOpenRef = useRef(pageOpen);
	const powerSaveRef = useRef(Boolean(props.powerSave));
	const prevCanvasesRef = useRef([]);
	const nextCanvasesRef = useRef([]);
	const hasDrawnRef = useRef(false);
	const lastRenderedUrlRef = useRef('');
	const transitionRafRef = useRef(0);
	const pauseTimerRef = useRef(0);

	const playState = useRef(isPlayerPlaying());

	const syncPausedState = React.useCallback((immediate = false) => {
		if (pauseTimerRef.current) {
			window.clearTimeout(pauseTimerRef.current);
			pauseTimerRef.current = 0;
		}
		if (!pageOpenRef.current) {
			fluidContainer.current?.classList.add("paused");
			return;
		}
		if (playState.current) {
			fluidContainer.current?.classList.remove("paused");
			return;
		}
		if (immediate) {
			fluidContainer.current?.classList.add("paused");
			return;
		}
		// Briefly debounce pause state so track-switch buffering does not stutter rotation.
		pauseTimerRef.current = window.setTimeout(() => {
			pauseTimerRef.current = 0;
			if (!playState.current || !pageOpenRef.current) {
				fluidContainer.current?.classList.add("paused");
			}
		}, 350);
	}, []);

	useEffect(() => {
		powerSaveRef.current = Boolean(props.powerSave);
	}, [props.powerSave]);

	useEffect(() => {
		pageOpenRef.current = pageOpen;
		if (!pageOpen && transitionRafRef.current) {
			cancelAnimationFrame(transitionRafRef.current);
			transitionRafRef.current = 0;
			const canvasRefs = [canvas1, canvas2, canvas3, canvas4, backdropCanvas];
			const nextCanvases = nextCanvasesRef.current;
			if (hasDrawnRef.current && nextCanvases.length === 5) {
				for (let i = 0; i < 5; i++) {
					const ctx = canvasRefs[i].current?.getContext('2d');
					if (ctx) {
						ctx.globalAlpha = 1;
						ctx.clearRect(0, 0, 100, 100);
						ctx.drawImage(nextCanvases[i], 0, 0);
					}
				}
			}
		}
	}, [pageOpen]);

	const onPlayStateChange = (id, state) => {
		playState.current = getIsPlayingFromPlayStateEvent(state) ?? isPlayerPlaying();
		setSongId(id);
		syncPausedState(false);
	};

	useEffect(() => {
		syncPausedState(!pageOpen);
	}, [songId, pageOpen, syncPausedState]);

	useEffect(() => {
		appendRegisterCall(
			"PlayState",
			"audioplayer",
			onPlayStateChange
		);
		return () => {
			removeRegisterCall(
				"PlayState",
				"audioplayer",
				onPlayStateChange
			);
		}
	}, []);

	useEffect(() => {
		const createOffscreen = () => {
			const c = document.createElement('canvas');
			c.width = 100;
			c.height = 100;
			return c;
		};
		prevCanvasesRef.current = Array.from({ length: 5 }, createOffscreen);
		nextCanvasesRef.current = Array.from({ length: 5 }, () => {
			const c = createOffscreen();
			const ctx = c.getContext('2d');
			if (ctx) ctx.filter = 'blur(5px)';
			return c;
		});

		const canvasRefs = [canvas1, canvas2, canvas3, canvas4, backdropCanvas];
		return () => {
			if (transitionRafRef.current) {
				cancelAnimationFrame(transitionRafRef.current);
				transitionRafRef.current = 0;
			}
			if (pauseTimerRef.current) {
				window.clearTimeout(pauseTimerRef.current);
				pauseTimerRef.current = 0;
			}
			for (const ref of canvasRefs) {
				if (ref.current) {
					ref.current.width = 0;
					ref.current.height = 0;
				}
			}
			for (const c of [...prevCanvasesRef.current, ...nextCanvasesRef.current]) {
				c.width = 0;
				c.height = 0;
			}
			prevCanvasesRef.current = [];
			nextCanvasesRef.current = [];
			hasDrawnRef.current = false;
			lastRenderedUrlRef.current = '';
		};
	}, []);

	useEffect(() => {
		if (!pageOpen || !props.url || isPlaceholderCoverUrl(props.url)) return;
		if (hasDrawnRef.current && props.url === lastRenderedUrlRef.current) return;

		let imageCancelled = false;
		const image = new Image();
		image.crossOrigin = 'Anonymous';
		image.onload = () => {
			if (imageCancelled || !pageOpenRef.current) return;
			const visibleCanvases = [canvas1.current, canvas2.current, canvas3.current, canvas4.current, backdropCanvas.current];
			const prevCanvases = prevCanvasesRef.current;
			const nextCanvases = nextCanvasesRef.current;
			if (visibleCanvases.some((c) => !c) || prevCanvases.length < 5 || nextCanvases.length < 5) return;
			const { width, height } = image;
			if (!width || !height || width <= 1 || height <= 1) return;

			if (transitionRafRef.current) {
				cancelAnimationFrame(transitionRafRef.current);
				transitionRafRef.current = 0;
			}

			const halfW = width / 2;
			const halfH = height / 2;
			const crops = [
				[0, 0, halfW, halfH],
				[halfW, 0, halfW, halfH],
				[0, halfH, halfW, halfH],
				[halfW, halfH, halfW, halfH],
				[0, 0, width, height],
			];
			// Draw slightly oversized (-10,-10,120,120) so blur(5px) never leaves semi-transparent edges.
			for (let i = 0; i < 5; i++) {
				const nCtx = nextCanvases[i].getContext('2d');
				if (!nCtx) continue;
				nCtx.clearRect(0, 0, 100, 100);
				nCtx.drawImage(image, crops[i][0], crops[i][1], crops[i][2], crops[i][3], -10, -10, 120, 120);
			}

			if (!hasDrawnRef.current) {
				for (let i = 0; i < 5; i++) {
					const ctx = visibleCanvases[i].getContext('2d');
					if (!ctx) continue;
					ctx.globalAlpha = 1;
					ctx.clearRect(0, 0, 100, 100);
					ctx.drawImage(nextCanvases[i], 0, 0);
				}
				hasDrawnRef.current = true;
				lastRenderedUrlRef.current = props.url;
				return;
			}

			// Snapshot current displayed frame so rapid skips crossfade from the exact live blend.
			for (let i = 0; i < 5; i++) {
				const pCtx = prevCanvases[i].getContext('2d');
				if (!pCtx) continue;
				pCtx.globalAlpha = 1;
				pCtx.clearRect(0, 0, 100, 100);
				pCtx.drawImage(visibleCanvases[i], 0, 0);
			}
			lastRenderedUrlRef.current = props.url;

			const duration = 1200;
			let startTime = null;
			const step = (now) => {
				if (!pageOpenRef.current) {
					transitionRafRef.current = 0;
					return;
				}
				if (startTime === null) {
					startTime = now;
				}
				const t = Math.max(0, Math.min(1, (now - startTime) / duration));
				const eased = Math.max(0, Math.min(1, t < 0.5
					? 4 * t * t * t
					: 1 - Math.pow(-2 * t + 2, 3) / 2));

				for (let i = 0; i < 5; i++) {
					const ctx = visibleCanvases[i].getContext('2d');
					if (!ctx) continue;
					ctx.globalAlpha = 1;
					ctx.drawImage(prevCanvases[i], 0, 0);
					if (eased > 0) {
						ctx.globalAlpha = eased;
						ctx.drawImage(nextCanvases[i], 0, 0);
					}
					ctx.globalAlpha = 1;
				}

				if (t < 1) {
					transitionRafRef.current = requestAnimationFrame(step);
				} else {
					transitionRafRef.current = 0;
				}
			};
			transitionRafRef.current = requestAnimationFrame(step);
		};
		image.src = props.url;
		return () => {
			imageCancelled = true;
			image.onload = null;
			image.onerror = null;
			image.src = '';
		};
	}, [props.url, pageOpen]);

	const setDisplacementScale = React.useCallback((value) => {
		if (!feDisplacementMap.current) return;
		feDisplacementMap.current.setAttribute('scale', value);
	}, []);

	// Audio-responsive background (For LibVolumeLevelProvider)
	if (loadedPlugins.LibFrontendPlay) {
		const processor = useRef({});
		useEffect(() => {
			processor.current.bufferLength = 1024;
			processor.current.dataArray = new Float32Array(processor.current.bufferLength);
		}, []);

		const request = useRef(0);
		useEffect(() => {
			if (!pageOpen || props.powerSave) return;
			let lastTick = 0;
			const animate = (now) => {
				request.current = requestAnimationFrame(animate);
				if (!pageOpenRef.current || !playState.current || powerSaveRef.current) return;
				if (lastTick !== 0 && now - lastTick < 33) return;
				lastTick = now;
				loadedPlugins.LibFrontendPlay.currentAudioAnalyser.getFloatFrequencyData(processor.current.dataArray);
				let max = -Infinity;
				for (let i = 0; i < processor.current.dataArray.length; i++) {
					if (processor.current.dataArray[i] > max) {
						max = processor.current.dataArray[i];
					}
				}
				const percentage = Math.pow(1.3, max / 20) * 2 - 1;
				setDisplacementScale(Math.min(600, Math.max(200, 800 - percentage * 800)));
			};
			request.current = requestAnimationFrame(animate);
			return () => {
				cancelAnimationFrame(request.current);
			};
		}, [pageOpen, props.powerSave]);
	}
	// Audio-responsive background (For LibVolumeLevelProvider)
	else if (typeof(registerAudioLevelCallback) == "function") {
		let audioLevels = {}, audioLevelSum = 0, now = 0;
		let maxq = [], minq = [];
		let percentage;
		const onAudioLevelChange = (value) => {
			if (!pageOpenRef.current || !playState.current || powerSaveRef.current) return;
			now += 1;
			if (now <= 100) {
				audioLevels[now] = value;
				audioLevelSum += value;
				while (maxq.length && audioLevels[maxq[maxq.length - 1]] <= value) maxq.pop();
				maxq.push(now);
				while (minq.length && audioLevels[minq[minq.length - 1]] >= value) minq.pop();
				minq.push(now);
				setDisplacementScale(400 - value * 200);
				return;
			}
			audioLevelSum -= audioLevels[now - 100];
			delete audioLevels[now - 100];
			audioLevels[now] = value;
			audioLevelSum += value;
			while (maxq.length && audioLevels[maxq[maxq.length - 1]] <= value) maxq.pop();
			maxq.push(now);
			while (maxq[0] <= now - 100) maxq.shift();
			while (minq.length && audioLevels[minq[minq.length - 1]] >= value) minq.pop();
			minq.push(now);
			while (minq[0] <= now - 100) minq.shift();
			//console.log(audioLevels[maxq[0]], audioLevels[minq[0]], audioLevels[maxq[0]] - audioLevels[minq[0]]);
			//console.log(value, audioLevelSum / 100, value - audioLevelSum / 100);
			percentage = (value - audioLevels[minq[0]]) / (audioLevels[maxq[0]] - audioLevels[minq[0]]);
			if (percentage != percentage) percentage = 1 / 3; // NaN
			function easeInOutQuint(x) {
				return x < 0.5 ? 16 * x * x * x * x * x : 1 - Math.pow(-2 * x + 2, 5) / 2;
			}
			//console.log('percentage', percentage, easeInOutQuint(percentage));
			percentage = easeInOutQuint(percentage);
			const scale = 500 - (percentage) * 300;
			//feDisplacementMap.current.setAttribute('scale', scale);
			if (!feDisplacementMap.current) return;
			const oldScale = parseFloat(feDisplacementMap.current.getAttribute('scale'));
			setDisplacementScale(oldScale + (scale - oldScale) * 0.1);
		}
		useEffect(() => {
			if (!pageOpen || props.powerSave) return;
			registerAudioLevelCallback(onAudioLevelChange);
			return () => {
				unregisterAudioLevelCallback(onAudioLevelChange);
				setDisplacementScale(400);
			}
		}, [pageOpen, props.powerSave]);
		useEffect(() => {
			audioLevels = [];
			audioLevelSum = 0;
		}, [songId]);
	}

	return (
		<>
			<style type="text/css">
				{staticFluidCssRef.current}
			</style>
			<svg width="0" height="0" style={{ position: 'absolute' }}>
				<filter id="fluid-filter" x="-20%" y="-20%" width="140%" height="140%" filterUnits="objectBoundingBox" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB">
					<feTurbulence ref={feTurbulence} type="fractalNoise" baseFrequency="0.005" numOctaves="1" seed={initialSeedRef.current}></feTurbulence> 
					{
						props.static ?
						<feDisplacementMap key={1} in="SourceGraphic" scale="400"></feDisplacementMap> :
						<feDisplacementMap key={2} ref={feDisplacementMap} in="SourceGraphic" scale="400"></feDisplacementMap>
					}
					{/*<feGaussianBlur stdDeviation="80 60" x="0%" y="0%" width="100%" height="100%" in="" edgeMode="duplicate" result="blur"></feGaussianBlur>*/}
				</filter>
			</svg>
			<div className="rnp-background-fluid">
				<canvas ref={backdropCanvas} className="rnp-background-fluid-backdrop" width="100" height="100" />
				<div className="rnp-background-fluid-rect" ref={fluidContainer} >
					<canvas ref={canvas1} className="rnp-background-fluid-canvas" canvasID="1" width="100" height="100"/>
					<canvas ref={canvas2} className="rnp-background-fluid-canvas" canvasID="2" width="100" height="100"/>
					<canvas ref={canvas3} className="rnp-background-fluid-canvas" canvasID="3" width="100" height="100"/>
					<canvas ref={canvas4} className="rnp-background-fluid-canvas" canvasID="4" width="100" height="100"/>
				</div>
			</div>
		</>
	);
}

function SolidBackground() {
	return (
		<div className="rnp-background-solid"></div>
	);
}
