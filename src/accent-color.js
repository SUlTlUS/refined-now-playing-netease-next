import { themeFromSourceColor, QuantizerCelebi, Hct, Score } from '@importantimport/material-color-utilities';
import { argb2Rgb, rgb2Argb } from './color-utils.js';

const updateAccentColor = (name, argb) => {
	const [r, g, b] = [...argb2Rgb(argb)];
	document.body.style.setProperty(`--${name}`, `rgb(${r}, ${g}, ${b})`);
	document.body.style.setProperty(`--${name}-rgb`, `${r}, ${g}, ${b}`);
};

const useGreyAccentColor = () => {
	updateAccentColor('rnp-accent-color-dark', rgb2Argb(150, 150, 150));
	updateAccentColor('rnp-accent-color-on-primary-dark', rgb2Argb(10, 10, 10));
	updateAccentColor('rnp-accent-color-shade-1-dark', rgb2Argb(210, 210, 210));
	updateAccentColor('rnp-accent-color-shade-2-dark', rgb2Argb(255, 255, 255));
	updateAccentColor('rnp-accent-color-bg-dark', rgb2Argb(50, 50, 50));

	updateAccentColor('rnp-accent-color-light', rgb2Argb(120, 120, 120));
	updateAccentColor('rnp-accent-color-on-primary-light', rgb2Argb(250, 250, 250));
	updateAccentColor('rnp-accent-color-shade-1-light', rgb2Argb(40, 40, 40));
	updateAccentColor('rnp-accent-color-shade-2-light', rgb2Argb(20, 20, 20));
	updateAccentColor('rnp-accent-color-bg-light', rgb2Argb(190, 190, 190));
};

const ACCENT_COLOR_SAMPLE_SIZE = 32;
const MAX_ACCENT_THEME_CACHE = 32;
const accentColorCanvas = document.createElement('canvas');
accentColorCanvas.width = ACCENT_COLOR_SAMPLE_SIZE;
accentColorCanvas.height = ACCENT_COLOR_SAMPLE_SIZE;
const accentThemeCache = new Map();
let lastDom = null;
let lastThemeEntry = null;

const getCachedAccentTheme = (key) => {
	if (!key || !accentThemeCache.has(key)) {
		return null;
	}
	const entry = accentThemeCache.get(key);
	accentThemeCache.delete(key);
	accentThemeCache.set(key, entry);
	return entry;
};

const setCachedAccentTheme = (key, entry) => {
	if (!key || !entry) {
		return;
	}
	if (accentThemeCache.has(key)) {
		accentThemeCache.delete(key);
	}
	accentThemeCache.set(key, entry);
	while (accentThemeCache.size > MAX_ACCENT_THEME_CACHE) {
		const oldestKey = accentThemeCache.keys().next().value;
		if (!oldestKey) {
			break;
		}
		accentThemeCache.delete(oldestKey);
	}
};

const applyAccentTheme = (entry) => {
	if (!entry) {
		return;
	}
	updateSongColorScheme(entry.isLight);
	if (entry.isGrey || !entry.theme) {
		useGreyAccentColor();
		return;
	}

	const { theme } = entry;
	const variant = window.accentColorVariant ?? 'primary';

	updateAccentColor('rnp-accent-color-dark', theme.schemes.dark[variant]);
	updateAccentColor('rnp-accent-color-on-primary-dark', (Hct.from(theme.palettes[variant].hue, theme.palettes[variant].chroma, 20)).toInt());
	updateAccentColor('rnp-accent-color-shade-1-dark', (Hct.from(theme.palettes[variant].hue, theme.palettes[variant].chroma, 80)).toInt());
	updateAccentColor('rnp-accent-color-shade-2-dark', (Hct.from(theme.palettes[variant].hue, theme.palettes[variant].chroma, 90)).toInt());
	updateAccentColor('rnp-accent-color-bg-dark', (Hct.from(theme.palettes.secondary.hue, theme.palettes.secondary.chroma, 20)).toInt());

	const palette = theme.palettes[variant];
	const lightChroma = variant === 'tertiary' ? Math.max(palette.chroma, 36) : palette.chroma;
	const lightAccent = variant === 'tertiary'
		? Hct.from(palette.hue, lightChroma, 40).toInt()
		: theme.schemes.light[variant];

	updateAccentColor('rnp-accent-color-light', lightAccent);
	updateAccentColor('rnp-accent-color-on-primary-light', (Hct.from(palette.hue, lightChroma, 100)).toInt());
	updateAccentColor('rnp-accent-color-shade-1-light', (Hct.from(palette.hue, lightChroma, 40)).toInt());
	updateAccentColor('rnp-accent-color-shade-2-light', (Hct.from(palette.hue, lightChroma, 30)).toInt());
	updateAccentColor('rnp-accent-color-bg-light', (Hct.from(palette.hue, Math.min(palette.chroma, 24), 90)).toInt());
};

export const isLightCoverPixels = (imageData, threshold = 0.56) => {
	if (!imageData || !imageData.length) {
		return false;
	}
	let totalLuminance = 0;
	let opaqueCount = 0;
	for (let i = 0; i + 3 < imageData.length; i += 4) {
		if (imageData[i + 3] < 128) continue;
		totalLuminance += (
			0.2126 * imageData[i]
			+ 0.7152 * imageData[i + 1]
			+ 0.0722 * imageData[i + 2]
		) / 255;
		opaqueCount += 1;
	}
	if (opaqueCount === 0) {
		return false;
	}
	return (totalLuminance / opaqueCount) >= threshold;
};

const updateSongColorScheme = (isLight) => {
	if (typeof document === 'undefined' || !document.body?.classList) {
		return;
	}
	document.body.classList.toggle('rnp-song-light', isLight);
	document.body.classList.toggle('rnp-song-dark', !isLight);
};

const sampleQuantizedImage = (dom, maxColors = 128) => {
	if (!dom?.complete || !dom.naturalWidth || !dom.naturalHeight) {
		return null;
	}
	const ctx = accentColorCanvas.getContext('2d', { willReadFrequently: true });
	if (!ctx) {
		return null;
	}
	let imageData;
	try {
		ctx.clearRect(0, 0, ACCENT_COLOR_SAMPLE_SIZE, ACCENT_COLOR_SAMPLE_SIZE);
		ctx.drawImage(
			dom,
			0,
			0,
			dom.naturalWidth,
			dom.naturalHeight,
			0,
			0,
			ACCENT_COLOR_SAMPLE_SIZE,
			ACCENT_COLOR_SAMPLE_SIZE
		);
		imageData = ctx.getImageData(0, 0, ACCENT_COLOR_SAMPLE_SIZE, ACCENT_COLOR_SAMPLE_SIZE).data;
	} catch (error) {
		console.debug('Failed to sample accent color', error);
		return null;
	}
	const pixels = new Array(ACCENT_COLOR_SAMPLE_SIZE * ACCENT_COLOR_SAMPLE_SIZE);
	for (let i = 0, pixelIndex = 0; i < imageData.length; i += 4, pixelIndex++) {
		pixels[pixelIndex] = (
			(imageData[i + 3] << 24 >>> 0)
			| (imageData[i] << 16 >>> 0)
			| (imageData[i + 1] << 8 >>> 0)
			| imageData[i + 2]
		) >>> 0;
	}
	const quantizedColors = QuantizerCelebi.quantize(pixels, maxColors);
	return {
		imageData,
		sorted: Array.from(quantizedColors).sort((a, b) => b[1] - a[1]),
	};
};

export const extractImagePalette = (dom, count = 10) => {
	const result = sampleQuantizedImage(dom, count);
	const palette = (result?.sorted || []).slice(0, count).map((x) => argb2Rgb(x[0]));
	while (palette.length < count) {
		palette.push(palette.length ? [...palette[palette.length - 1]] : [80, 80, 80]);
	}
	return palette;
};

export const calcAccentColor = (dom) => {
	if (!dom?.complete || !dom.naturalWidth || !dom.naturalHeight) {
		return;
	}
	lastDom = dom;

	const cacheKey = String(dom.currentSrc || dom.src || '').trim();
	const cached = getCachedAccentTheme(cacheKey);
	if (cached) {
		lastThemeEntry = cached;
		applyAccentTheme(cached);
		return;
	}

	const sample = sampleQuantizedImage(dom);
	if (!sample?.sorted?.length) {
		return;
	}
	const sortedQuantizedColors = sample.sorted;
	const isLight = isLightCoverPixels(sample.imageData);

	const mostFrequentColors = sortedQuantizedColors.slice(0, 5).map((x) => argb2Rgb(x[0]));
	let entry;
	if (mostFrequentColors.every((x) => Math.max(...x) - Math.min(...x) < 5)) {
		entry = { isLight, isGrey: true, theme: null };
	} else {
		const ranked = Score.score(new Map(sortedQuantizedColors.slice(0, 50)));
		const top = ranked[0];
		entry = { isLight, isGrey: false, theme: themeFromSourceColor(top) };
	}

	setCachedAccentTheme(cacheKey, entry);
	lastThemeEntry = entry;
	applyAccentTheme(entry);
};

export const recalcAccentColor = () => {
	if (lastThemeEntry) {
		applyAccentTheme(lastThemeEntry);
		return;
	}
	if (lastDom) {
		calcAccentColor(lastDom);
	}
};
