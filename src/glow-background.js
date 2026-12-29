import {
	appendRegisterCall,
	getIsPlayingFromPlayStateEvent,
	isPlayerPlaying,
	removeRegisterCall,
} from './ncm-compat.js';
import { useRnpLyricPageOpen } from './rnp-page-state.js';
import { isPlaceholderCoverUrl } from './utils.js';

const { useState, useEffect, useRef, useCallback } = React;

const TWO_PI = 6.283185;
const COVER_TRANSITION_MS = 800;
const FRAME_INTERVAL_MS = 24;
const MAX_GLOW_WIDTH = 640;
const MAX_GLOW_HEIGHT = 360;
const MAX_FRAME_DELTA_MS = 100;
const MAX_ALBUM_PALETTE_CACHE = 32;
const albumPaletteCache = new Map();

const getCachedAlbumPalette = (url) => {
	if (!url || !albumPaletteCache.has(url)) {
		return null;
	}
	const entry = albumPaletteCache.get(url);
	albumPaletteCache.delete(url);
	albumPaletteCache.set(url, entry);
	return entry;
};

const setCachedAlbumPalette = (url, palette) => {
	if (!url || !palette) {
		return;
	}
	if (albumPaletteCache.has(url)) {
		albumPaletteCache.delete(url);
	}
	albumPaletteCache.set(url, palette);
	while (albumPaletteCache.size > MAX_ALBUM_PALETTE_CACHE) {
		const oldestKey = albumPaletteCache.keys().next().value;
		if (!oldestKey) {
			break;
		}
		albumPaletteCache.delete(oldestKey);
	}
};

const rgbDistanceSq = (a, b) => {
	const dr = ((a >>> 16) & 255) - ((b >>> 16) & 255);
	const dg = ((a >>> 8) & 255) - ((b >>> 8) & 255);
	const db = (a & 255) - (b & 255);
	return dr * dr + dg * dg + db * db;
};

const shadeRgb = (base, target, amount) => {
	const mixChannel = (shift) => Math.floor((((base >>> shift) & 255) * (100 - amount) + target * amount) / 100);
	return ((mixChannel(16) & 255) << 16) | ((mixChannel(8) & 255) << 8) | (mixChannel(0) & 255);
};

const intRgbToUnit = (color) => [
	((color >>> 16) & 255) / 255,
	((color >>> 8) & 255) / 255,
	(color & 255) / 255,
];

const fromSwatches = (intColors) => {
	let selected;
	if (intColors.length > 1) {
		selected = intColors.slice(0, 3);
	} else {
		const base = intColors[0];
		selected = [base, shadeRgb(base, 255, 32), shadeRgb(base, 0, 25)];
	}
	const colors = selected.map(intRgbToUnit);
	return {
		colors,
		stop(index) {
			return colors[((index % colors.length) + colors.length) % colors.length];
		},
	};
};

// Exact port of ColorGlass AlbumPalette.sample(pixels) for RGBA byte arrays.
export const sampleAlbumPalette = (pixels) => {
	if (!pixels || pixels.length < 4) {
		return null;
	}
	const counts = new Map();
	for (let i = 0; i + 3 < pixels.length; i += 4) {
		const alpha = pixels[i + 3];
		if (alpha === 0) {
			continue;
		}
		const bin = ((pixels[i] & 0xf0) << 16) | ((pixels[i + 1] & 0xf0) << 8) | (pixels[i + 2] & 0xf0);
		counts.set(bin, (counts.get(bin) || 0) + alpha);
	}
	if (counts.size === 0) {
		return null;
	}

	let seedColor = 0;
	let seedWeight = -1;
	for (const [color, weight] of counts.entries()) {
		if (weight > seedWeight) {
			seedWeight = weight;
			seedColor = color;
		}
	}

	const centers = [seedColor];
	while (centers.length < 4) {
		let bestColor = null;
		let bestScore = -1;
		let bestDist = 0;
		for (const [color, area] of counts.entries()) {
			let minDist = Infinity;
			for (let j = 0; j < centers.length; j += 1) {
				const d = rgbDistanceSq(centers[j], color);
				if (d < minDist) {
					minDist = d;
				}
			}
			const score = minDist < 3600 ? 0 : area * minDist;
			if (score > bestScore) {
				bestScore = score;
				bestColor = color;
				bestDist = minDist;
			}
		}
		if (bestColor === null || bestDist < 3600) {
			break;
		}
		centers.push(bestColor);
	}

	const k = centers.length;
	const mass = new Array(k);
	const red = new Array(k);
	const green = new Array(k);
	const blue = new Array(k);

	for (let iter = 0; iter < 5; iter += 1) {
		mass.fill(0);
		red.fill(0);
		green.fill(0);
		blue.fill(0);

		for (let i = 0; i + 3 < pixels.length; i += 4) {
			const alpha = pixels[i + 3];
			if (alpha === 0) {
				continue;
			}
			const r = pixels[i];
			const g = pixels[i + 1];
			const b = pixels[i + 2];
			const px = (r << 16) | (g << 8) | b;
			let bestIdx = 0;
			let bestD = Infinity;
			for (let j = 0; j < k; j += 1) {
				const d = rgbDistanceSq(centers[j], px);
				if (d < bestD) {
					bestD = d;
					bestIdx = j;
				}
			}
			mass[bestIdx] += alpha;
			red[bestIdx] += r * alpha;
			green[bestIdx] += g * alpha;
			blue[bestIdx] += b * alpha;
		}

		for (let j = 0; j < k; j += 1) {
			const n = mass[j];
			if (n > 0) {
				centers[j] = (Math.floor(red[j] / n) << 16)
					| (Math.floor(green[j] / n) << 8)
					| Math.floor(blue[j] / n);
			}
		}
	}

	const ordered = [];
	for (let j = 0; j < k; j += 1) {
		if (mass[j] > 0) {
			ordered.push({ color: centers[j], mass: mass[j] });
		}
	}
	if (ordered.length === 0) {
		return null;
	}
	ordered.sort((a, b) => b.mass - a.mass);
	return fromSwatches(ordered.slice(0, 3).map((item) => item.color));
};

// Exact port of ColorGlass CoverTransition (800ms smoothstep fade across 6 stops).
export const createCoverTransition = () => {
	const from = Array.from({ length: 6 }, () => [0, 0, 0]);
	const current = Array.from({ length: 6 }, () => [0, 0, 0]);
	let target = null;
	let started = 0;

	return {
		update(next, now, animate) {
			const previous = target;
			if (previous === null || !animate) {
				if (!next) {
					target = null;
					return null;
				}
				target = next;
				for (let i = 0; i < 6; i += 1) {
					const s = next.stop(i);
					current[i][0] = s[0];
					current[i][1] = s[1];
					current[i][2] = s[2];
					from[i][0] = s[0];
					from[i][1] = s[1];
					from[i][2] = s[2];
				}
				started = now;
				return current;
			}

			const t = Math.max(0, Math.min(1, (now - started) / COVER_TRANSITION_MS));
			const blend = t * t * (3 - 2 * t);
			for (let i = 0; i < 6; i += 1) {
				const a = from[i];
				const b = previous.stop(i);
				if (t >= 1 || (a[0] === b[0] && a[1] === b[1] && a[2] === b[2])) {
					current[i][0] = b[0];
					current[i][1] = b[1];
					current[i][2] = b[2];
				} else {
					current[i][0] = a[0] + (b[0] - a[0]) * blend;
					current[i][1] = a[1] + (b[1] - a[1]) * blend;
					current[i][2] = a[2] + (b[2] - a[2]) * blend;
				}
			}

			if (next && next !== previous) {
				for (let i = 0; i < 6; i += 1) {
					from[i][0] = current[i][0];
					from[i][1] = current[i][1];
					from[i][2] = current[i][2];
				}
				target = next;
				started = now;
			}
			return current;
		},
		reset() {
			target = null;
			started = 0;
		},
	};
};

const VERTEX_SHADER_SOURCE = `
	attribute vec2 a_pos;
	void main() {
		gl_Position = vec4(a_pos, 0.0, 1.0);
	}
`;

const FRAGMENT_SHADER_SOURCE = `
	precision mediump float;

	uniform vec2 u_resolution;
	uniform float u_glowTime;
	uniform vec4 u_glowFlow;
	uniform float u_useCover;
	uniform float u_isLight;
	uniform vec3 u_cover0;
	uniform vec3 u_cover1;
	uniform vec3 u_cover2;
	uniform vec3 u_cover3;
	uniform vec3 u_cover4;
	uniform vec3 u_cover5;

	vec3 palette(float seconds) {
		float s = mod(seconds, 6.0);
		if (s < 0.0) s += 6.0;
		bool media = u_useCover > 0.5;
		vec3 first = media ? u_cover0 : vec3(0.16, 0.35, 0.82);
		vec3 c = mix(first, media ? u_cover1 : vec3(0.03, 0.55, 0.72), smoothstep(0.35, 1.55, s));
		c = mix(c, media ? u_cover2 : vec3(0.02, 0.67, 0.30), smoothstep(1.40, 2.45, s));
		c = mix(c, media ? u_cover3 : vec3(0.96, 0.80, 0.02), smoothstep(2.55, 3.85, s));
		c = mix(c, media ? u_cover4 : vec3(0.98, 0.54, 0.13), smoothstep(3.85, 4.35, s));
		c = mix(c, media ? u_cover5 : vec3(0.79, 0.24, 0.64), smoothstep(4.28, 4.98, s));
		return mix(c, first, smoothstep(4.96, 5.94, s));
	}

	void main() {
		vec2 pGlow = vec2(gl_FragCoord.x, u_resolution.y - gl_FragCoord.y);
		float u = pGlow.x / max(u_resolution.x, 1.0);
		float v = pGlow.y / max(u_resolution.y, 1.0);
		float t = u_glowTime * 1.04719755;
		float drift = sin(4.7 * u + t + 1.6 * v);
		float curl = sin(8.3 * u - 2.0 * t + 1.4 * drift - 2.1 * v);
		float broad = sin(6.8 * u + u_glowFlow.x - 4.0 * u_glowFlow.w + 0.72 * drift);
		float fold = sin(13.7 * u + u_glowFlow.y + 7.0 * u_glowFlow.w + 1.21 * broad);
		float small = sin(24.2 * u + u_glowFlow.z - 9.0 * u_glowFlow.w + 1.5 * fold);

		float reach = clamp(0.60 + 0.245 * broad + 0.17 * fold + 0.064 * small, 0.20, 0.99);
		float y = v / reach;
		float shift = 0.56 - 1.12 * u + 0.34 * fold + 0.46 * drift * v + 0.18 * curl;
		vec3 glow = palette(u_glowTime + shift);
		if (u_isLight > 0.5) {
			float luma = dot(glow, vec3(0.299, 0.587, 0.114));
			vec3 richGlow = clamp(mix(vec3(luma), glow, 1.55), 0.0, 1.0);
			float brightExcess = smoothstep(0.52, 0.95, luma);
			richGlow = mix(richGlow, richGlow * 0.62, brightExcess * 0.75);
			glow = mix(glow, richGlow, u_isLight);
		}
		float decayRate = mix(1.85, 1.15, u_isLight);
		float baseGain = mix(0.66, 0.88, u_isLight);
		float fadeStart = mix(0.62, 0.72, u_isLight);
		float wash = clamp((baseGain + 0.09 * fold + 0.07 * broad)
			* exp(-decayRate * y * y)
			* (1.0 - smoothstep(fadeStart, 1.0, y)), 0.0, 0.95);
		gl_FragColor = vec4(glow * wash, wash);
	}
`;

const compileShader = (gl, type, source) => {
	const shader = gl.createShader(type);
	if (!shader) {
		return null;
	}
	gl.shaderSource(shader, source);
	gl.compileShader(shader);
	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		console.warn('GlowBackground shader compile error:', gl.getShaderInfoLog(shader));
		gl.deleteShader(shader);
		return null;
	}
	return shader;
};

const isLightThemeActive = () => {
	const cl = document.body?.classList;
	if (!cl) {
		return false;
	}
	return cl.contains('rnp-light')
		|| (cl.contains('rnp-auto') && cl.contains('rnp-system-light'))
		|| (cl.contains('rnp-song') && cl.contains('rnp-song-light'));
};

const isReducedMotionPreferred = () => Boolean(
	typeof window !== 'undefined'
	&& window.matchMedia
	&& window.matchMedia('(prefers-reduced-motion: reduce)').matches
);

const randomSeed = () => ({
	startColor: Math.random() * 6,
	bend: Math.random() * TWO_PI,
	swell: Math.random() * TWO_PI,
	ripple: Math.random() * TWO_PI,
});

export function GlowBackground(props) {
	const followCover = props.followCover !== false;
	const url = props.url || '';
	const pageOpen = useRnpLyricPageOpen();

	const canvasRef = useRef(null);
	const glStateRef = useRef(null);
	const sampleCanvasRef = useRef(null);
	const paletteRef = useRef(null);
	const transitionRef = useRef(createCoverTransition());
	const seedRef = useRef(randomSeed());
	const sizeRef = useRef({ width: 1, height: 1 });
	const elapsedMsRef = useRef(0);
	const lastTickMsRef = useRef(0);
	const lastFrameRef = useRef(0);
	const rafRef = useRef(0);
	const playStateRef = useRef(isPlayerPlaying());
	const pauseTimerRef = useRef(0);
	const optionsRef = useRef({ followCover, pageOpen });
	const isLightRef = useRef(isLightThemeActive());
	const [fallbackCss, setFallbackCss] = useState(null);

	optionsRef.current = { followCover, pageOpen };

	const updateCanvasSize = useCallback(() => {
		const canvas = canvasRef.current;
		if (!canvas) {
			return;
		}
		const cssW = Math.max(1, canvas.clientWidth || window.innerWidth || 1);
		const cssH = Math.max(1, canvas.clientHeight || window.innerHeight || 1);
		const scale = Math.min(0.5, MAX_GLOW_WIDTH / cssW, MAX_GLOW_HEIGHT / cssH);
		const width = Math.max(1, Math.round(cssW * scale));
		const height = Math.max(1, Math.round(cssH * scale));
		sizeRef.current.width = width;
		sizeRef.current.height = height;
		if (canvas.width !== width || canvas.height !== height) {
			canvas.width = width;
			canvas.height = height;
		}
	}, []);

	const renderFrame = useCallback((nowMs, advance = false) => {
		const state = glStateRef.current;
		const canvas = canvasRef.current;
		if (!state || !canvas || state.lost) {
			return;
		}
		const { gl, program, uniforms } = state;
		const { width, height } = sizeRef.current;
		const opts = optionsRef.current;
		const animate = opts.pageOpen && playStateRef.current && !isReducedMotionPreferred();

		if (advance && animate) {
			const dt = lastTickMsRef.current
				? Math.min(MAX_FRAME_DELTA_MS, Math.max(0, nowMs - lastTickMsRef.current))
				: 0;
			elapsedMsRef.current += dt;
			lastTickMsRef.current = nowMs;
		} else {
			lastTickMsRef.current = 0;
		}

		const glowElapsed = elapsedMsRef.current * 0.8;
		const gs = seedRef.current;
		const glowTime = ((glowElapsed % 6000) / 1000 + gs.startColor) % 6;

		gl.viewport(0, 0, width, height);
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT);
		gl.useProgram(program);

		gl.uniform2f(uniforms.u_resolution, width, height);
		gl.uniform1f(uniforms.u_glowTime, glowTime);
		gl.uniform4f(uniforms.u_glowFlow, gs.bend, gs.swell, gs.ripple, (glowElapsed % 30000) * (TWO_PI / 30000));
		gl.uniform1f(uniforms.u_isLight, isLightRef.current ? 1 : 0);

		const stops = opts.followCover
			? transitionRef.current.update(paletteRef.current, nowMs, animate)
			: null;
		if (stops) {
			gl.uniform1f(uniforms.u_useCover, 1);
			for (let i = 0; i < 6; i += 1) {
				gl.uniform3f(uniforms.covers[i], stops[i][0], stops[i][1], stops[i][2]);
			}
		} else {
			gl.uniform1f(uniforms.u_useCover, 0);
		}

		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
	}, []);

	const stopLoop = useCallback(() => {
		if (rafRef.current) {
			cancelAnimationFrame(rafRef.current);
			rafRef.current = 0;
		}
		lastTickMsRef.current = 0;
	}, []);

	const syncLoop = useCallback(() => {
		stopLoop();
		if (!glStateRef.current || glStateRef.current.lost) {
			return;
		}
		if (!optionsRef.current.pageOpen) {
			return;
		}
		updateCanvasSize();
		const startNow = performance.now();
		renderFrame(startNow, false);
		if (!playStateRef.current || isReducedMotionPreferred()) {
			return;
		}
		lastTickMsRef.current = startNow;
		lastFrameRef.current = startNow;
		const tick = (now) => {
			rafRef.current = 0;
			if (!optionsRef.current.pageOpen || !playStateRef.current || !glStateRef.current || glStateRef.current.lost) {
				return;
			}
			if (now - lastFrameRef.current >= FRAME_INTERVAL_MS) {
				lastFrameRef.current = now;
				renderFrame(now, true);
			}
			rafRef.current = requestAnimationFrame(tick);
		};
		rafRef.current = requestAnimationFrame(tick);
	}, [renderFrame, stopLoop, updateCanvasSize]);

	// Initialize WebGL1 once and handle context loss / restore.
	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) {
			return undefined;
		}
		elapsedMsRef.current = 0;
		lastTickMsRef.current = 0;

		const initGl = () => {
			const gl = canvas.getContext('webgl', {
				alpha: true,
				premultipliedAlpha: true,
				antialias: false,
				depth: false,
				stencil: false,
				preserveDrawingBuffer: false,
			});
			if (!gl) {
				setFallbackCss('radial-gradient(ellipse at 30% 0%, rgba(41, 89, 209, 0.55), transparent 65%), radial-gradient(ellipse at 75% 0%, rgba(201, 61, 163, 0.45), transparent 65%)');
				return null;
			}

			const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
			const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE);
			if (!vs || !fs) {
				if (vs) gl.deleteShader(vs);
				if (fs) gl.deleteShader(fs);
				setFallbackCss('radial-gradient(ellipse at 30% 0%, rgba(41, 89, 209, 0.55), transparent 65%), radial-gradient(ellipse at 75% 0%, rgba(201, 61, 163, 0.45), transparent 65%)');
				return null;
			}

			const program = gl.createProgram();
			gl.attachShader(program, vs);
			gl.attachShader(program, fs);
			gl.linkProgram(program);
			gl.deleteShader(vs);
			gl.deleteShader(fs);
			if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
				console.warn('GlowBackground program link error:', gl.getProgramInfoLog(program));
				gl.deleteProgram(program);
				setFallbackCss('radial-gradient(ellipse at 30% 0%, rgba(41, 89, 209, 0.55), transparent 65%), radial-gradient(ellipse at 75% 0%, rgba(201, 61, 163, 0.45), transparent 65%)');
				return null;
			}

			const buffer = gl.createBuffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
			gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
			const aPos = gl.getAttribLocation(program, 'a_pos');
			gl.enableVertexAttribArray(aPos);
			gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

			gl.enable(gl.BLEND);
			gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

			const uniforms = {
				u_resolution: gl.getUniformLocation(program, 'u_resolution'),
				u_glowTime: gl.getUniformLocation(program, 'u_glowTime'),
				u_glowFlow: gl.getUniformLocation(program, 'u_glowFlow'),
				u_useCover: gl.getUniformLocation(program, 'u_useCover'),
				u_isLight: gl.getUniformLocation(program, 'u_isLight'),
				covers: [
					gl.getUniformLocation(program, 'u_cover0'),
					gl.getUniformLocation(program, 'u_cover1'),
					gl.getUniformLocation(program, 'u_cover2'),
					gl.getUniformLocation(program, 'u_cover3'),
					gl.getUniformLocation(program, 'u_cover4'),
					gl.getUniformLocation(program, 'u_cover5'),
				],
			};

			setFallbackCss(null);
			return { gl, program, buffer, lost: false, uniforms };
		};

		const destroyGl = (state) => {
			if (!state) return;
			try {
				if (state.buffer) state.gl.deleteBuffer(state.buffer);
				if (state.program) state.gl.deleteProgram(state.program);
			} catch (_) {
				// ignore teardown errors on lost context
			}
		};

		glStateRef.current = initGl();
		syncLoop();

		const onContextLost = (e) => {
			e.preventDefault();
			if (glStateRef.current) {
				glStateRef.current.lost = true;
			}
			stopLoop();
		};
		const onContextRestored = () => {
			destroyGl(glStateRef.current);
			glStateRef.current = initGl();
			syncLoop();
		};
		const onResize = () => {
			updateCanvasSize();
			if (optionsRef.current.pageOpen) {
				renderFrame(performance.now(), false);
			}
		};

		let resizeObserver = null;
		if (typeof ResizeObserver === 'function') {
			resizeObserver = new ResizeObserver(onResize);
			resizeObserver.observe(canvas);
		}

		canvas.addEventListener('webglcontextlost', onContextLost, false);
		canvas.addEventListener('webglcontextrestored', onContextRestored, false);
		window.addEventListener('resize', onResize);

		return () => {
			stopLoop();
			if (resizeObserver) {
				resizeObserver.disconnect();
				resizeObserver = null;
			}
			canvas.removeEventListener('webglcontextlost', onContextLost, false);
			canvas.removeEventListener('webglcontextrestored', onContextRestored, false);
			window.removeEventListener('resize', onResize);
			destroyGl(glStateRef.current);
			glStateRef.current = null;
			if (sampleCanvasRef.current) {
				sampleCanvasRef.current.width = 0;
				sampleCanvasRef.current.height = 0;
				sampleCanvasRef.current = null;
			}
			transitionRef.current.reset();
		};
	}, [renderFrame, stopLoop, syncLoop, updateCanvasSize]);

	// Watch light/dark theme body classes so light mode boosts glow saturation & contrast immediately.
	useEffect(() => {
		const observer = new MutationObserver(() => {
			const nextIsLight = isLightThemeActive();
			if (nextIsLight !== isLightRef.current) {
				isLightRef.current = nextIsLight;
				if (optionsRef.current.pageOpen) {
					renderFrame(performance.now());
				}
			}
		});
		observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
		return () => observer.disconnect();
	}, [renderFrame]);

	// Sync playback state with a 350ms pause debounce matching FluidBackground.
	useEffect(() => {
		const onPlayStateChange = (_id, state) => {
			playStateRef.current = getIsPlayingFromPlayStateEvent(state) ?? isPlayerPlaying();
			if (pauseTimerRef.current) {
				window.clearTimeout(pauseTimerRef.current);
				pauseTimerRef.current = 0;
			}
			if (playStateRef.current) {
				syncLoop();
				return;
			}
			pauseTimerRef.current = window.setTimeout(() => {
				pauseTimerRef.current = 0;
				if (!playStateRef.current) {
					stopLoop();
				}
			}, 350);
		};
		appendRegisterCall('PlayState', 'audioplayer', onPlayStateChange);
		return () => {
			if (pauseTimerRef.current) {
				window.clearTimeout(pauseTimerRef.current);
				pauseTimerRef.current = 0;
			}
			removeRegisterCall('PlayState', 'audioplayer', onPlayStateChange);
		};
	}, [stopLoop, syncLoop]);

	// Re-sync loop whenever page visibility or followCover changes.
	useEffect(() => {
		syncLoop();
	}, [pageOpen, followCover, syncLoop]);

	// Sample 48x48 cover pixels into ColorGlass AlbumPalette.
	useEffect(() => {
		if (!pageOpen || !followCover || !url || isPlaceholderCoverUrl(url)) {
			if (!followCover) {
				paletteRef.current = null;
				transitionRef.current.reset();
				if (pageOpen) {
					renderFrame(performance.now(), false);
				}
			}
			return undefined;
		}
		const cached = getCachedAlbumPalette(url);
		if (cached) {
			paletteRef.current = cached;
			renderFrame(performance.now(), false);
			return undefined;
		}
		let cancelled = false;
		const img = new Image();
		img.crossOrigin = 'Anonymous';
		img.onload = () => {
			if (cancelled || !img.naturalWidth || !img.naturalHeight) {
				return;
			}
			try {
				let c = sampleCanvasRef.current;
				if (!c) {
					c = document.createElement('canvas');
					sampleCanvasRef.current = c;
				}
				c.width = 48;
				c.height = 48;
				const ctx = c.getContext('2d');
				if (!ctx) {
					return;
				}
				ctx.clearRect(0, 0, 48, 48);
				ctx.drawImage(img, 0, 0, 48, 48);
				const data = ctx.getImageData(0, 0, 48, 48).data;
				const sampled = sampleAlbumPalette(data);
				if (sampled) {
					setCachedAlbumPalette(url, sampled);
					paletteRef.current = sampled;
					if (optionsRef.current.pageOpen) {
						renderFrame(performance.now(), false);
					}
				}
			} catch (_) {
				// Tainted canvas or image decode error — keep existing palette.
			}
		};
		img.src = url;
		return () => {
			cancelled = true;
			img.onload = null;
			img.onerror = null;
			img.src = '';
		};
	}, [url, pageOpen, followCover, renderFrame]);

	return React.createElement(
		'div',
		{
			className: 'rnp-background-glow',
			style: fallbackCss ? { backgroundImage: fallbackCss } : undefined,
		},
		React.createElement('canvas', { ref: canvasRef })
	);
}
