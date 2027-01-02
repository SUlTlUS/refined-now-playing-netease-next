import './styles.scss';
import './exclusive-modes.scss';
import './experimental.scss';
import manifest from './manifest.json';
import { getSetting, copyTextToClipboard, isPlaceholderCoverUrl } from './utils.js';
import { calcAccentColor } from './accent-color.js';
import {
	EMPTY_IMAGE_URL,
	getAdjacentPlayingCoverUrls,
	getAdjacentPlayingTitles,
	getCurrentPlayingInfo,
	normalizeText,
	preloadAdjacentSongDetails,
	requestPlayingSongDetail,
} from './song-info.js';
import { Background } from './background.js';
import { CoverShadow } from './cover-shadow.js';
import { Lyrics } from './lyrics.js';
import { compatibilityWizard } from './compatibility-check.js';
import { whatsNew } from './whats-new.js';
import { showContextMenu } from './context-menu.js';
import { MiniSongInfo } from './mini-song-info.js';
import {
	appendRegisterCall,
	getArtistHref,
	getNCMStore,
	getPlayingSongId,
	navigateToArtist,
} from './ncm-compat.js';
import { createRoot } from 'react-dom/client';
import { V3PlayerControls } from './v3-player-controls.js';
import { captureRnpLayoutSnapshot, playRnpLayoutSnapshot } from './layout-transition.js';
import {
	NATIVE_BOTTOM_BAR_CONTROL_SELECTOR,
	NATIVE_BOTTOM_BAR_SELECTOR,
	NATIVE_LYRIC_PAGE_BUTTON_SELECTOR,
	appendLineLink,
	appendLineSeparator,
	bindNativeMenuCloseInterceptor,
	clearElementChildren,
	configureNativeBridge,
	findNativeBottomBarMetaTextArea,
	getEventTargetElement,
	getNavigableAncestor,
	getVisibleNativeBottomBar,
	isEventPointInsideElement,
	isNativeBottomBarMetaTextTarget,
	openAlbumFromNativeUI,
	openArtistByName,
	openMoreFromNativeUI,
} from './native-bridge.js';
import {
	addFullScreenClock,
	bindWindowKeyboardShortcuts,
	configureWindowControls,
	dragRnpWindow,
	isRnpFullScreen,
	syncRnpWindowControlState,
	toggleFullScreen,
	triggerNativeWindowAction,
} from './window-controls.js';
import { createSettingsMenuController } from './settings-menu.js';
import { initNcmSystemTheme } from './ncm-system-theme.js';

const PLUGIN_VERSION = String(
	manifest?.version
	?? loadedPlugins?.RefinedNowPlayingNext?.manifest?.version
	?? loadedPlugins?.[manifest?.name]?.manifest?.version
	?? ''
);

let lastCDImage = '';
let lastCoverSongId = '';
let coverLoadSeq = 0;
let pendingCoverUrl = '';
let coverLoadingTimer = 0;
let coverFlipAngle = 0;
let suppressNextCoverFlip = false;
let adjacentCoverPreloadTimer = 0;
let idleTitlePrewarmHandle = 0;
let idleTitlePrewarmUsesRic = false;
const preloadedCoverImages = new Map();
const MAX_PRELOADED_COVERS = 24;
const faceLoadCleanups = new WeakMap();

const prefersReducedMotion = () => (
	typeof window !== 'undefined'
	&& typeof window.matchMedia === 'function'
	&& window.matchMedia('(prefers-reduced-motion: reduce)').matches
);

const clearCoverLoadingState = (realCD) => {
	if (coverLoadingTimer) {
		clearTimeout(coverLoadingTimer);
		coverLoadingTimer = 0;
	}
	if (realCD) {
		realCD.classList.remove('loading');
	}
};

const clearIdleTitlePrewarm = () => {
	if (!idleTitlePrewarmHandle) {
		return;
	}
	if (idleTitlePrewarmUsesRic && typeof window.cancelIdleCallback === 'function') {
		window.cancelIdleCallback(idleTitlePrewarmHandle);
	} else {
		clearTimeout(idleTitlePrewarmHandle);
	}
	idleTitlePrewarmHandle = 0;
	idleTitlePrewarmUsesRic = false;
};

const clearAdjacentCoverPreloadTimer = () => {
	if (adjacentCoverPreloadTimer) {
		clearTimeout(adjacentCoverPreloadTimer);
		adjacentCoverPreloadTimer = 0;
	}
	clearIdleTitlePrewarm();
};

const scheduleIdleTitlePrewarm = (titles) => {
	if (!Array.isArray(titles) || titles.length === 0) {
		return;
	}
	const run = () => {
		idleTitlePrewarmHandle = 0;
		idleTitlePrewarmUsesRic = false;
		if (document.hidden || !document.body.classList.contains(RNP_PAGE_OPEN_CLASS)) {
			return;
		}
		prewarmAdjacentTitleLayouts(titles);
	};
	clearIdleTitlePrewarm();
	if (typeof window.requestIdleCallback === 'function') {
		idleTitlePrewarmUsesRic = true;
		idleTitlePrewarmHandle = window.requestIdleCallback(run, { timeout: 600 });
	} else {
		idleTitlePrewarmUsesRic = false;
		idleTitlePrewarmHandle = window.setTimeout(run, 0);
	}
};

const preloadCoverUrl = (url) => {
	if (!url || isPlaceholderCoverUrl(url)) {
		return;
	}
	const existing = preloadedCoverImages.get(url);
	if (existing) {
		// Refresh insertion order for LRU eviction.
		preloadedCoverImages.delete(url);
		preloadedCoverImages.set(url, existing);
		return;
	}
	const img = new Image();
	img.crossOrigin = 'Anonymous';
	img.decoding = 'async';
	img.onload = () => {
		if (typeof img.decode === 'function') {
			img.decode().catch(() => {});
		}
	};
	img.onerror = () => {
		if (preloadedCoverImages.get(url) === img) {
			preloadedCoverImages.delete(url);
		}
	};
	img.src = url;
	preloadedCoverImages.set(url, img);
	while (preloadedCoverImages.size > MAX_PRELOADED_COVERS) {
		const oldestKey = preloadedCoverImages.keys().next().value;
		if (!oldestKey) {
			break;
		}
		preloadedCoverImages.delete(oldestKey);
	}
};

const scheduleAdjacentCoverPreload = () => {
	clearAdjacentCoverPreloadTimer();
	if (document.hidden || !document.body.classList.contains(RNP_PAGE_OPEN_CLASS)) {
		return;
	}
	adjacentCoverPreloadTimer = window.setTimeout(() => {
		adjacentCoverPreloadTimer = 0;
		if (document.hidden || !document.body.classList.contains(RNP_PAGE_OPEN_CLASS)) {
			return;
		}
		const adjacentTitles = preloadAdjacentSongDetails(2, {
			onSongDetailLoaded: (songDetail) => {
				if (document.hidden || !document.body.classList.contains(RNP_PAGE_OPEN_CLASS)) {
					return;
				}
				const detailName = normalizeText(songDetail?.name);
				if (detailName) {
					scheduleIdleTitlePrewarm([detailName]);
				}
				const detailCover = normalizeText(songDetail?.al?.picUrl ?? songDetail?.album?.picUrl);
				if (detailCover) {
					preloadCoverUrl(applyAlbumImageSize(detailCover));
				}
			},
		});
		scheduleIdleTitlePrewarm(adjacentTitles.length > 0 ? adjacentTitles : getAdjacentPlayingTitles(2));
		const urls = getAdjacentPlayingCoverUrls(2);
		for (const url of urls) {
			preloadCoverUrl(url);
		}
	}, 120);
};

let lastTrackDirection = { direction: 1, at: 0 };
if (typeof document !== 'undefined') {
	document.addEventListener('rnp-track-direction', (event) => {
		const direction = Number(event?.detail?.direction) < 0 ? -1 : 1;
		lastTrackDirection = { direction, at: Date.now() };
	});
}

const consumeCoverFlipDirection = () => {
	if (Date.now() - lastTrackDirection.at <= 4000) {
		const { direction } = lastTrackDirection;
		lastTrackDirection.at = 0;
		return direction;
	}
	return 1;
};

const scheduleCoverLoadingState = (realCD, seq) => {
	if (coverLoadingTimer) {
		clearTimeout(coverLoadingTimer);
		coverLoadingTimer = 0;
	}
	if (!realCD) {
		return;
	}
	coverLoadingTimer = window.setTimeout(() => {
		coverLoadingTimer = 0;
		if (seq === coverLoadSeq && !document.hidden && document.body.classList.contains(RNP_PAGE_OPEN_CLASS)) {
			realCD.classList.add('loading');
		}
	}, 300);
};

const commitCoverMetadata = (imgEl, url) => {
	if (!url || url === lastCDImage) {
		return;
	}
	lastCDImage = url;
	if (!isPlaceholderCoverUrl(url) && imgEl.naturalWidth > 1) {
		document.body.dataset.rnpCoverUrl = url;
		document.dispatchEvent(new CustomEvent('rnp-cover-change', { detail: { url } }));
	}
	calcAccentColor(imgEl);
};

const getCoverFaces = (cdin, fallbackFrontImg = null) => {
	const faceA = cdin?.querySelector('.cdimg img') ?? fallbackFrontImg ?? document.querySelector('.n-single .cdimg img');
	const faceB = cdin?.querySelector('.cdimg-flip-back img') ?? null;
	if (!faceB) {
		return { activeImg: faceA, inactiveImg: null };
	}
	const isFaceBActive = (Math.abs(Math.round(coverFlipAngle / 180)) % 2) === 1;
	return isFaceBActive
		? { activeImg: faceB, inactiveImg: faceA }
		: { activeImg: faceA, inactiveImg: faceB };
};

const detachFaceLoad = (imgEl) => {
	if (!imgEl) {
		return;
	}
	const prev = faceLoadCleanups.get(imgEl);
	if (prev) {
		faceLoadCleanups.delete(imgEl);
		prev();
	}
};

const bindFaceLoad = (imgEl, seq, onLoaded, onError) => {
	if (!imgEl) {
		return;
	}
	detachFaceLoad(imgEl);
	let done = false;
	let timer = 0;
	const cleanup = () => {
		if (done) {
			return;
		}
		done = true;
		if (timer) {
			clearTimeout(timer);
			timer = 0;
		}
		imgEl.removeEventListener('load', handleLoad);
		imgEl.removeEventListener('error', handleError);
		if (faceLoadCleanups.get(imgEl) === cleanup) {
			faceLoadCleanups.delete(imgEl);
		}
	};
	const handleLoad = () => {
		cleanup();
		if (seq === coverLoadSeq) {
			onLoaded?.();
		}
	};
	const handleError = () => {
		cleanup();
		if (seq === coverLoadSeq) {
			onError?.();
		}
	};
	timer = window.setTimeout(handleError, 5000);
	faceLoadCleanups.set(imgEl, cleanup);
	imgEl.addEventListener('load', handleLoad);
	imgEl.addEventListener('error', handleError);
};

const applyCoverUrl = (coverImage, targetUrl, songId = '') => {
	const nextUrl = targetUrl || EMPTY_IMAGE_URL;
	const cdin = coverImage.closest('.cdin');
	const realCD = coverImage.closest('.cdimg');
	const { activeImg, inactiveImg } = getCoverFaces(cdin, coverImage);

	if (activeImg && nextUrl === lastCDImage && activeImg.getAttribute('src') === nextUrl) {
		suppressNextCoverFlip = false;
		if (songId) {
			lastCoverSongId = songId;
		}
		scheduleAdjacentCoverPreload();
		return;
	}

	const shouldFlip = (
		!suppressNextCoverFlip
		&& getSetting('cover-flip-animation', true)
		&& !document.hidden
		&& document.body.classList.contains(RNP_PAGE_OPEN_CLASS)
		&& !prefersReducedMotion()
		&& Boolean(cdin && inactiveImg)
		&& Boolean(lastCDImage)
		&& !isPlaceholderCoverUrl(lastCDImage)
		&& !isPlaceholderCoverUrl(nextUrl)
		&& nextUrl !== lastCDImage
		&& !(songId && lastCoverSongId && songId === lastCoverSongId)
	);
	suppressNextCoverFlip = false;

	if (!shouldFlip) {
		const seq = ++coverLoadSeq;
		pendingCoverUrl = '';
		clearCoverLoadingState(realCD);
		if (songId) {
			lastCoverSongId = songId;
		}
		const targetImg = activeImg || coverImage;
		detachFaceLoad(targetImg);
		targetImg.classList.remove('is-loading');
		if (targetImg.getAttribute('src') !== nextUrl) {
			targetImg.setAttribute('src', nextUrl);
		}
		if (targetImg.complete && targetImg.naturalWidth > 0) {
			commitCoverMetadata(targetImg, nextUrl);
		} else {
			scheduleCoverLoadingState(realCD, seq);
			bindFaceLoad(
				targetImg,
				seq,
				() => {
					clearCoverLoadingState(realCD);
					if (targetImg.naturalWidth > 0) {
						commitCoverMetadata(targetImg, nextUrl);
					}
				},
				() => {
					clearCoverLoadingState(realCD);
				}
			);
		}
		scheduleAdjacentCoverPreload();
		return;
	}

	const seq = ++coverLoadSeq;
	pendingCoverUrl = nextUrl;
	clearCoverLoadingState(realCD);
	if (songId) {
		lastCoverSongId = songId;
	}

	detachFaceLoad(inactiveImg);
	if (inactiveImg.getAttribute('src') !== nextUrl) {
		inactiveImg.setAttribute('src', nextUrl);
	}
	if (inactiveImg.complete && inactiveImg.naturalWidth > 0) {
		inactiveImg.classList.remove('is-loading');
		pendingCoverUrl = '';
		commitCoverMetadata(inactiveImg, nextUrl);
	} else {
		inactiveImg.classList.add('is-loading');
		bindFaceLoad(
			inactiveImg,
			seq,
			() => {
				inactiveImg.classList.remove('is-loading');
				pendingCoverUrl = '';
				if (inactiveImg.naturalWidth > 0) {
					commitCoverMetadata(inactiveImg, nextUrl);
				}
			},
			() => {
				inactiveImg.classList.remove('is-loading');
				pendingCoverUrl = '';
			}
		);
	}

	const direction = consumeCoverFlipDirection();
	coverFlipAngle += direction * 180;
	cdin.style.transform = `rotateY(${coverFlipAngle}deg)`;
	scheduleAdjacentCoverPreload();
};

const updateCDImage = () => {
	if (document.hidden || !document.body.classList.contains(RNP_PAGE_OPEN_CLASS)) {
		return;
	}
	if (!document.querySelector('.g-single')) {
		return;
	}

	const cdin = document.querySelector('.n-single .cdin');
	const { activeImg } = getCoverFaces(cdin);
	if (!activeImg) {
		return;
	}

	const realCD = document.querySelector('.n-single .cdimg');

	if (activeImg.complete) {
		const cdImage = activeImg.currentSrc || activeImg.src;
		if (activeImg.naturalWidth > 1) {
			commitCoverMetadata(activeImg, cdImage);
		}
		if (!pendingCoverUrl) {
			clearCoverLoadingState(realCD);
		}
	} else if (!pendingCoverUrl) {
		scheduleCoverLoadingState(realCD, coverLoadSeq);
	}
}
	


let lastTitle = "";
const TITLE_MAX_FONT_SIZE = 52;
const TITLE_MIN_FONT_SIZE = 22;
const MAX_TITLE_LAYOUT_CACHE = 48;
const titleLayoutCache = new Map();

const getTitleLayoutCacheKey = (text, targetWidth, maxThreshold, fontFamily) => (
	`${text}\u001f${targetWidth}\u001f${Math.round(maxThreshold)}\u001f${fontFamily}`
);

const getCachedTitleLayout = (key) => {
	if (!titleLayoutCache.has(key)) {
		return null;
	}
	const entry = titleLayoutCache.get(key);
	titleLayoutCache.delete(key);
	titleLayoutCache.set(key, entry);
	return entry;
};

const setCachedTitleLayout = (key, entry) => {
	if (titleLayoutCache.has(key)) {
		titleLayoutCache.delete(key);
	}
	titleLayoutCache.set(key, entry);
	while (titleLayoutCache.size > MAX_TITLE_LAYOUT_CACHE) {
		const oldestKey = titleLayoutCache.keys().next().value;
		if (!oldestKey) {
			break;
		}
		titleLayoutCache.delete(oldestKey);
	}
};

let titleMeasureCtx = null;
let titleWrapMeasureDiv = null;

const getTitleMeasureCtx = () => {
	if (titleMeasureCtx) {
		return titleMeasureCtx;
	}
	if (typeof document === 'undefined') {
		return null;
	}
	const canvas = document.createElement('canvas');
	titleMeasureCtx = canvas.getContext('2d');
	return titleMeasureCtx;
};

const getTitleWrapMeasureDiv = () => {
	if (titleWrapMeasureDiv?.isConnected) {
		return titleWrapMeasureDiv;
	}
	const div = document.createElement('div');
	div.setAttribute('aria-hidden', 'true');
	div.style.position = 'fixed';
	div.style.top = '-99999px';
	div.style.left = '-99999px';
	div.style.visibility = 'hidden';
	div.style.pointerEvents = 'none';
	div.style.height = 'auto';
	div.style.fontWeight = '700';
	div.style.lineHeight = '1.28';
	div.style.whiteSpace = 'normal';
	div.style.wordBreak = 'break-word';
	div.style.overflowWrap = 'anywhere';
	document.body.appendChild(div);
	titleWrapMeasureDiv = div;
	return div;
};

const measureSingleLineTitleWidth = (text, fontSize, fontFamily) => {
	const ctx = getTitleMeasureCtx();
	if (ctx) {
		ctx.font = `700 ${fontSize}px ${fontFamily}`;
		return ctx.measureText(text).width;
	}
	const probe = getTitleWrapMeasureDiv();
	probe.style.width = 'auto';
	probe.style.whiteSpace = 'nowrap';
	probe.style.fontFamily = fontFamily;
	probe.style.fontSize = `${fontSize}px`;
	probe.textContent = text;
	const w = probe.getBoundingClientRect().width;
	probe.style.whiteSpace = 'normal';
	return w;
};

const computeTitleLayout = (text, targetWidth, maxThreshold, referenceEl) => {
	const resolvedText = String(text ?? '').replace(/\u00a0/g, ' ').trim();
	if (!resolvedText || !targetWidth || targetWidth <= 0) {
		return null;
	}
	const computedStyle = window.getComputedStyle(referenceEl);
	const fontFamily = computedStyle.fontFamily || 'sans-serif';
	const cacheKey = getTitleLayoutCacheKey(resolvedText, targetWidth, maxThreshold, fontFamily);
	const cached = getCachedTitleLayout(cacheKey);
	if (cached) {
		return cached;
	}

	let l = TITLE_MIN_FONT_SIZE;
	let r = Math.ceil(maxThreshold) + 1;
	while (l < r) {
		const mid = Math.floor((l + r) / 2);
		const width = measureSingleLineTitleWidth(resolvedText, mid, fontFamily);
		if (width <= targetWidth) {
			l = mid + 1;
		} else {
			r = mid;
		}
	}
	const fontSize = Math.max(Math.min(l - 1, maxThreshold), TITLE_MIN_FONT_SIZE);
	const innerWidth = measureSingleLineTitleWidth(resolvedText, fontSize, fontFamily);
	let shouldWrapTwoLines = false;
	let shouldScroll = false;

	if ((innerWidth - targetWidth) > 1) {
		const probe = getTitleWrapMeasureDiv();
		probe.style.width = `${targetWidth}px`;
		probe.style.fontFamily = fontFamily;
		probe.style.fontSize = `${fontSize}px`;
		probe.textContent = resolvedText;
		const wrappedHeight = probe.getBoundingClientRect().height;
		const lineHeight = fontSize * 1.28;
		if (wrappedHeight <= lineHeight * 2.25) {
			shouldWrapTwoLines = true;
		} else {
			shouldScroll = true;
		}
	}

	const entry = {
		fontSize,
		innerWidth,
		shouldWrapTwoLines,
		shouldScroll,
	};
	setCachedTitleLayout(cacheKey, entry);
	return entry;
};

const prewarmAdjacentTitleLayouts = (titles) => {
	if (!Array.isArray(titles) || titles.length === 0) {
		return;
	}
	const title = document.querySelector(`#${RNP_VIEW_ID} .g-singlec-ct .n-single .mn .head .inf .title`)
		?? document.querySelector('.g-single .g-singlec-ct .n-single .mn .head .inf .title');
	const titleContainer = title?.querySelector('.name');
	if (!title || !titleContainer) {
		return;
	}
	const targetWidth = titleContainer.clientWidth || title.clientWidth;
	if (!targetWidth) {
		return;
	}
	const maxThreshold = Math.max(Math.min(document.body.clientHeight * 0.045, TITLE_MAX_FONT_SIZE), 34);
	const titleInnerEl = title.querySelector('.name-inner') ?? titleContainer;
	for (const text of titles) {
		computeTitleLayout(text, targetWidth, maxThreshold, titleInnerEl);
	}
};

const recalculateTitleSize = (forceRefresh = false) => {
	const title = document.querySelector(`#${RNP_VIEW_ID} .g-singlec-ct .n-single .mn .head .inf .title`)
		?? document.querySelector('.g-single .g-singlec-ct .n-single .mn .head .inf .title');
	if (!title) {
		return false;
	}
	if (title.innerText === lastTitle && !forceRefresh) {
		return true;
	}
	lastTitle = title.innerText;
	const titleContainer = title.querySelector('.name');
	const text = title.querySelector('.name-inner')?.textContent ?? titleContainer?.textContent ?? title.innerText;
	if (!titleContainer || !text.trim()) {
		return false;
	}
	const titleInnerEl = title.querySelector('.name-inner') ?? titleContainer;
	const maxThreshold = Math.max(Math.min(document.body.clientHeight * 0.045, TITLE_MAX_FONT_SIZE), 34);
	const targetWidth = titleContainer.clientWidth || title.clientWidth;
	if (targetWidth == 0) {
		return false;
	}
	const layout = computeTitleLayout(text, targetWidth, maxThreshold, titleInnerEl);
	if (!layout) {
		return false;
	}
	(document.getElementById(RNP_VIEW_ID) ?? document.documentElement).style.setProperty('--rnp-title-font-size', `${layout.fontSize}px`);
	calcTitleScroll(layout);
	return true;
}
const verticalAlignMiddleController = document.createElement('style');
verticalAlignMiddleController.innerHTML = '';
document.head.appendChild(verticalAlignMiddleController);

let resizeRecalcRafId = 0;
let pendingResizeFlipSnapshot = null;
window.addEventListener('resize', () => {
	if (document.hidden || !document.body.classList.contains(RNP_PAGE_OPEN_CLASS) || resizeRecalcRafId) {
		return;
	}
	resizeRecalcRafId = requestAnimationFrame(() => {
		resizeRecalcRafId = 0;
		if (document.hidden || !document.body.classList.contains(RNP_PAGE_OPEN_CLASS)) {
			return;
		}
		recalculateTitleSize(true);
		applyV3LyricPageAlignment();
		scheduleAdjacentCoverPreload();
		if (pendingResizeFlipSnapshot) {
			const snapshot = pendingResizeFlipSnapshot;
			pendingResizeFlipSnapshot = null;
			playRnpLayoutSnapshot(snapshot);
		}
	});
});
window.addEventListener('recalc-lyrics', applyV3LyricPageAlignment);

const ensureTitleScrollStructure = (titleContainer) => {
	if ((titleContainer?.firstChild?.nodeType ?? 0) === 3) {
		const titleInner = document.createElement('span');
		titleInner.classList.add('name-inner');
		titleInner.textContent = titleContainer.textContent?.replace(/\u00a0/g, ' ') ?? '';
		titleContainer.textContent = '';
		titleContainer.appendChild(titleInner);
	}

	let titleTrack = titleContainer.querySelector('.name-marquee-track');
	let titleInner = titleContainer.querySelector('.name-inner');
	if (!titleInner) {
		titleInner = document.createElement('span');
		titleInner.classList.add('name-inner');
		titleContainer.appendChild(titleInner);
	}
	if (!titleTrack) {
		titleTrack = document.createElement('span');
		titleTrack.classList.add('name-marquee-track');
		titleContainer.insertBefore(titleTrack, titleInner);
		titleTrack.appendChild(titleInner);
	}

	let titleDuplicate = titleTrack.querySelector('.name-duplicate');
	if (!titleDuplicate) {
		titleDuplicate = document.createElement('span');
		titleDuplicate.classList.add('name-duplicate');
		titleDuplicate.setAttribute('aria-hidden', 'true');
		titleTrack.appendChild(titleDuplicate);
	}

	return {
		titleTrack,
		titleInner,
		titleDuplicate,
	};
};
const calcTitleScroll = (cachedLayout = null) => {
	const titleContainer = document.querySelector(`#${RNP_VIEW_ID} .g-singlec-ct .n-single .mn .head .inf .title .name`)
		?? document.querySelector('.g-single .g-singlec-ct .n-single .mn .head .inf .title .name');
	if (!titleContainer) {
		return;
	}
	const { titleTrack, titleInner, titleDuplicate } = ensureTitleScrollStructure(titleContainer);
	const containerWidth = titleContainer.clientWidth;
	const titleText = String(titleInner.textContent ?? '').replace(/\u00a0/g, ' ').trim();
	const gap = Math.max(12, Math.min(Math.round(containerWidth * 0.045), 20));
	let innerWidth;
	let shouldWrapTwoLines = false;
	let shouldScroll = false;

	if (cachedLayout && Number.isFinite(cachedLayout.innerWidth)) {
		innerWidth = cachedLayout.innerWidth;
		shouldWrapTwoLines = Boolean(cachedLayout.shouldWrapTwoLines);
		shouldScroll = Boolean(cachedLayout.shouldScroll);
	} else {
		const computed = window.getComputedStyle(titleInner);
		const fontSize = parseFloat(computed.fontSize) || 28;
		const fontFamily = computed.fontFamily || 'sans-serif';
		innerWidth = titleText ? measureSingleLineTitleWidth(titleText, fontSize, fontFamily) : 0;
		const overflowsOneLine = containerWidth > 0 && (innerWidth - containerWidth) > 1;
		if (overflowsOneLine) {
			const lineHeight = parseFloat(computed.lineHeight) || (fontSize * 1.28);
			const probe = getTitleWrapMeasureDiv();
			probe.style.width = `${containerWidth}px`;
			probe.style.fontFamily = fontFamily;
			probe.style.fontSize = `${fontSize}px`;
			probe.textContent = titleText;
			const wrappedHeight = probe.getBoundingClientRect().height;
			if (wrappedHeight <= lineHeight * 2.25) {
				shouldWrapTwoLines = true;
			} else {
				shouldScroll = true;
			}
		}
	}

	titleContainer.classList.toggle('wrap-two-lines', shouldWrapTwoLines);
	titleDuplicate.textContent = shouldScroll ? titleText : '';
	titleContainer.style.setProperty('--scroll-gap', `${gap}px`);
	if (shouldScroll) {
		titleTrack.style.transform = '';
		titleContainer.classList.add('scroll');
	} else {
		titleContainer.classList.remove('scroll');
		titleTrack.style.transform = 'translateX(0)';
	}
	titleContainer.style.setProperty('--scroll-distance', `${Math.max(innerWidth + gap, 0)}px`);
	titleContainer.style.setProperty('--scroll-speed', `${Math.max((innerWidth + gap) / 30, 6)}s`);
}

const RNP_VIEW_ID = 'rnp-view';
const RNP_PAGE_OPEN_CLASS = 'rnp-lyric-page-open';
const RNP_WINDOW_TOOLS_VISIBLE_CLASS = 'rnp-window-tools-visible';
const RNP_CONTROL_THUMB_VISIBLE_CLASS = 'rnp-control-thumb-visible';
const RNP_SETTINGS_OPEN_CLASS = 'rnp-settings-open';
const RNP_TOUCH_REVEAL_CLASS = 'rnp-touch-reveal';
const RNP_TOUCH_REVEAL_DURATION_MS = 6000;

let rnpTouchRevealTimer = 0;
let lastPointerWasTouch = false;

document.addEventListener('pointerdown', (event) => {
	lastPointerWasTouch = (event.pointerType === 'touch' || event.pointerType === 'pen');
}, { capture: true, passive: true });
document.addEventListener('touchstart', () => {
	lastPointerWasTouch = true;
}, { capture: true, passive: true });

const clearRnpTouchReveal = (view = getRnpView()) => {
	if (rnpTouchRevealTimer) {
		window.clearTimeout(rnpTouchRevealTimer);
		rnpTouchRevealTimer = 0;
	}
	view?.classList?.remove(RNP_TOUCH_REVEAL_CLASS);
};

const showRnpTouchReveal = (view = getRnpView()) => {
	if (!view) {
		return;
	}
	view.classList.add(RNP_TOUCH_REVEAL_CLASS);
	if (rnpTouchRevealTimer) {
		window.clearTimeout(rnpTouchRevealTimer);
	}
	const scheduleHide = () => {
		rnpTouchRevealTimer = window.setTimeout(() => {
			rnpTouchRevealTimer = 0;
			if (view.classList.contains(RNP_SETTINGS_OPEN_CLASS)) {
				scheduleHide();
				return;
			}
			view.classList.remove(RNP_TOUCH_REVEAL_CLASS);
		}, RNP_TOUCH_REVEAL_DURATION_MS);
	};
	scheduleHide();
};

const syncRnpSettingsState = (view = getRnpView()) => {
	const input = document.getElementById('rnp-settings');
	const isOpen = Boolean(input?.checked);
	view?.classList?.toggle(RNP_SETTINGS_OPEN_CLASS, isOpen);
	view?.querySelector('.rnp-window-tool-settings')?.classList?.toggle('is-active', isOpen);
	return isOpen;
};

const applyV3LyricPageAlignment = () => {
	const page = getV3LyricPage();
	if (!page) {
		return;
	}

	const wrap = page.querySelector('.g-singlec-ct .n-single .wrap');
	const sideEl = page.querySelector('.g-singlec-ct .n-single .rnp-v3-side');
	const contentEl = page.querySelector('.g-singlec-ct .n-single .content');
	const coverBlock = page.querySelector('.g-singlec-ct .n-single .sd');
	if (!wrap || !coverBlock) {
		return;
	}

	const prevCoverWidthProp = page.style.getPropertyValue('--rnp-v3-cover-width');
	page.style.setProperty('--rnp-v3-meta-offset-x', '0px');
	page.style.setProperty('--rnp-v3-meta-offset-y', '0px');
	page.style.removeProperty('--rnp-v3-cover-width');

	const wrapRect = wrap.getBoundingClientRect();
	const coverRect = coverBlock.getBoundingClientRect();

	if (!wrapRect.width || !wrapRect.height || !coverRect.width || !coverRect.height) {
		return;
	}

	const sideStyle = sideEl ? window.getComputedStyle(sideEl) : null;
	const sidePadY = sideStyle
		? ((parseFloat(sideStyle.paddingTop) || 0) + (parseFloat(sideStyle.paddingBottom) || 0))
		: 0;
	const availableHeight = Math.max(0, (sideEl?.clientHeight || wrapRect.height) - sidePadY);
	const contentHeight = contentEl ? contentEl.getBoundingClientRect().height : 0;
	const sideGap = sideStyle
		? (parseFloat(sideStyle.rowGap || sideStyle.gap) || 16)
		: 16;
	const maxCoverByHeight = Math.max(140, Math.floor(availableHeight - contentHeight - sideGap));
	const effectiveCoverWidth = Math.min(coverRect.width, maxCoverByHeight);
	let nextCoverWidthProp = '';
	if (effectiveCoverWidth < coverRect.width - 1) {
		nextCoverWidthProp = `${Math.round(effectiveCoverWidth)}px`;
		page.style.setProperty('--rnp-v3-cover-width', nextCoverWidthProp);
	}

	const wrapStyle = window.getComputedStyle(wrap);
	const wrapPadLeft = parseFloat(wrapStyle.paddingLeft) || 0;
	const wrapPadRight = parseFloat(wrapStyle.paddingRight) || 0;
	const wrapColGap = parseFloat(wrapStyle.columnGap) || 0;
	const innerWidth = Math.max(0, wrapRect.width - wrapPadLeft - wrapPadRight);
	const sideInset = Math.round(Math.min(Math.max(wrapRect.width * 0.018, 12), 36));
	const minLyricWidth = Math.min(520, Math.max(360, innerWidth * 0.44));
	const preferredSideWidth = Math.max(effectiveCoverWidth * 1.65, innerWidth * 0.42);
	const minSideWidth = effectiveCoverWidth + sideInset;
	const maxSideWidth = Math.max(minSideWidth, innerWidth - wrapColGap - minLyricWidth);
	const sideWidth = Math.max(
		minSideWidth,
		Math.min(maxSideWidth, preferredSideWidth),
	);
	const leftSpace = Math.max(0, wrapRect.left) + wrapPadLeft;
	const idealCenterOffset = Math.round((sideWidth + wrapColGap - effectiveCoverWidth - leftSpace) / 2);
	const maxCenterOffset = Math.max(0, Math.round(sideWidth - effectiveCoverWidth));
	const centerOffset = Math.max(0, Math.min(maxCenterOffset, idealCenterOffset));
	const leftOffset = Math.round(Math.min(sideInset, centerOffset));
	const sideOffsetX = document.body.classList.contains('horizontal-align-center')
		? centerOffset
		: leftOffset;

	page.style.setProperty('--rnp-v3-side-inset', `${sideInset}px`);
	page.style.setProperty('--rnp-v3-side-width', `${Math.round(sideWidth)}px`);
	page.style.setProperty('--rnp-v3-side-offset-x', `${sideOffsetX}px`);

	if (nextCoverWidthProp !== prevCoverWidthProp) {
		recalculateTitleSize(true);
	}
};

let lastV3LyricPageSignature = '';
let lastV3SongId = '';
const updateV3LyricPageInfo = () => {
	if (document.hidden || !document.body.classList.contains(RNP_PAGE_OPEN_CLASS)) {
		return;
	}
	const page = document.querySelector(`#${RNP_VIEW_ID} .g-single`);
	if (!page) {
		return;
	}

	const info = getCurrentPlayingInfo();
	const songDetailRequest = requestPlayingSongDetail(info.songId);
	if (songDetailRequest) {
		void songDetailRequest.then((songDetail) => {
			if (songDetail && normalizeText(getPlayingSongId()) === info.songId) {
				scheduleV3LyricPageInfoUpdate();
			}
		});
	}
	const commentSelector = 'footer [title*="评论"], footer [aria-label*="评论"], footer #btn_pc_minibar_comment';
	const hasCommentButton = Boolean(document.querySelector(commentSelector));
	const artistsSignature = info.artists.map((artist) => `${artist.id || ''}:${artist.name || ''}`).join('|');
	const nextSignature = [
		info.songId,
		info.title,
		info.alias,
		info.artistText,
		artistsSignature,
		info.album.id,
		info.album.name,
		info.coverUrl,
		hasCommentButton ? '1' : '0',
	].join('\u001f');

	const playfrom = page.querySelector('.info .playfrom');
	if (
		nextSignature === lastV3LyricPageSignature
		&& (!playfrom || playfrom.childElementCount > 0)
	) {
		return;
	}
	lastV3LyricPageSignature = nextSignature;

	const isTrackChange = Boolean(lastV3SongId && info.songId && lastV3SongId !== info.songId);
	lastV3SongId = info.songId || lastV3SongId;

	const titleInner = page.querySelector('.title .name .name-inner');
	const alias = page.querySelector('.info .alias');
	const coverImage = page.querySelector('.n-single .cdimg img');

	// 1. Update alias BEFORE title so .title is already at its final Y position before sizing.
	if (alias) {
		if (isTrackChange) {
			alias.classList.add('rnp-alias-instant');
			alias.textContent = info.alias || '\u00a0';
			alias.classList.toggle('empty', !info.alias);
			void alias.offsetHeight;
			alias.classList.remove('rnp-alias-instant');
		} else {
			alias.textContent = info.alias || '\u00a0';
			alias.classList.toggle('empty', !info.alias);
		}
	}

	// 2. Update title text and compute font size/wrap/scroll synchronously.
	let didSizeTitle = false;
	if (titleInner) {
		titleInner.textContent = info.title;
		didSizeTitle = recalculateTitleSize(true);
	}
	if (playfrom) {
		clearElementChildren(playfrom);

		const artistLine = document.createElement('li');
		artistLine.classList.add('rnp-artist-line');
		for (const [index, artist] of info.artists.entries()) {
			const artistHref = getArtistHref(artist);
			if (index > 0) {
				appendLineSeparator(artistLine);
			}
			appendLineLink(
				artistLine,
				artist.name,
				{
					href: artistHref,
					// Use NCM v3 MemoryHistory route directly to avoid v2 hash routes and footer ancestor clicks.
					onNavigate: () => {
						if (navigateToArtist(artist)) {
							closeRnpLyricPage();
							return true;
						}
						return openArtistByName(artist);
					},
					className: 'rnp-artist-link',
				}
			);
		}
		if (artistLine.childNodes.length === 0) {
			const artistName = document.createElement('span');
			artistName.className = 'rnp-static-line-text rnp-static-line-artist';
			artistName.textContent = info.artistText;
			artistLine.appendChild(artistName);
		}

		const albumLine = document.createElement('li');
		const albumHref = info.album.id ? `#/m/album/?id=${info.album.id}` : '';
		appendLineLink(
			albumLine,
			info.album.name || 'Unknown Album',
			{
				href: albumHref,
				onNavigate: info.album.name ? () => openAlbumFromNativeUI(info.album, albumHref) : null,
				className: 'rnp-album-link rnp-static-line-album',
			}
		);

		const sourceLine = document.createElement('li');
		if (hasCommentButton) {
			appendLineLink(sourceLine, '评论', {
				onNavigate: () => {
					const target = document.querySelector(commentSelector);
					if (!target) return false;
					closeRnpLyricPage();
					target.click();
					return true;
				},
			});
			appendLineSeparator(sourceLine, ' · ');
		}
		sourceLine.classList.add('rnp-song-id-line');
		const songIdText = info.songId ? String(info.songId) : '';
		if (songIdText) {
			let copyResetTimer = 0;
			const songIdLink = appendLineLink(
				sourceLine,
				`歌曲 ID ${songIdText}`,
				{
					className: 'rnp-song-id-link',
					onNavigate: () => {
						copyTextToClipboard(songIdText);
						const labelEl = songIdLink.querySelector('span');
						if (labelEl) {
							labelEl.textContent = `已复制 ID ${songIdText}`;
							if (copyResetTimer) {
								window.clearTimeout(copyResetTimer);
							}
							copyResetTimer = window.setTimeout(() => {
								copyResetTimer = 0;
								if (labelEl.isConnected) {
									labelEl.textContent = `歌曲 ID ${songIdText}`;
								}
							}, 1500);
						}
						return true;
					},
				}
			);
			songIdLink.title = '点击复制歌曲 ID';
		} else {
			appendLineLink(sourceLine, '网易云音乐');
		}

		playfrom.appendChild(artistLine);
		playfrom.appendChild(albumLine);
		playfrom.appendChild(sourceLine);
	}
	if (coverImage) {
		applyCoverUrl(coverImage, info.coverUrl, info.songId);
	}

	setTimeout(() => {
		if (!didSizeTitle) {
			recalculateTitleSize(true);
		}
		updateCDImage();
		if (!page.style.getPropertyValue('--rnp-v3-side-width')) {
			applyV3LyricPageAlignment();
		}
	}, 0);
};

let v3LyricPageUpdateTimer = 0;
const scheduleV3LyricPageInfoUpdate = () => {
	if (document.hidden || !document.body.classList.contains(RNP_PAGE_OPEN_CLASS) || v3LyricPageUpdateTimer) return;
	v3LyricPageUpdateTimer = window.setTimeout(() => {
		v3LyricPageUpdateTimer = 0;
		if (!document.hidden && document.body.classList.contains(RNP_PAGE_OPEN_CLASS)) updateV3LyricPageInfo();
	}, 0);
};

document.addEventListener('visibilitychange', () => {
	if (!document.hidden && document.body.classList.contains(RNP_PAGE_OPEN_CLASS)) {
		scheduleV3LyricPageInfoUpdate();
	}
});

const getV3LyricPage = () => document.querySelector(`#${RNP_VIEW_ID} .g-single`);
const getRnpView = () => document.getElementById(RNP_VIEW_ID);
let v3LyricPagePatchPromise = null;
let ensureV3LyricPagePatched = async () => getV3LyricPage();

const resetRnpEdgeRevealState = (view = getRnpView(), { keepTouchReveal = false } = {}) => {
	view?.classList?.remove(RNP_WINDOW_TOOLS_VISIBLE_CLASS, RNP_CONTROL_THUMB_VISIBLE_CLASS);
	if (!keepTouchReveal) {
		clearRnpTouchReveal(view);
	}
};

const isPointInsideExpandedRect = (clientX, clientY, rect, marginX = 0, marginY = marginX) => {
	if (typeof clientX !== 'number' || typeof clientY !== 'number' || !rect) {
		return false;
	}

	return (
		clientX >= (rect.left - marginX)
		&& clientX <= (rect.right + marginX)
		&& clientY >= (rect.top - marginY)
		&& clientY <= (rect.bottom + marginY)
	);
};

const isPointNearElement = (clientX, clientY, element, marginX = 0, marginY = marginX) => {
	const rect = element?.getBoundingClientRect?.();
	if (!rect || rect.width <= 0 || rect.height <= 0) {
		return false;
	}
	return isPointInsideExpandedRect(clientX, clientY, rect, marginX, marginY);
};

const updateRnpEdgeRevealState = (event, view = getRnpView()) => {
	if (!view || !document.body.classList.contains(RNP_PAGE_OPEN_CLASS)) {
		resetRnpEdgeRevealState(view);
		return;
	}
	if (typeof event?.clientX !== 'number' || typeof event?.clientY !== 'number') {
		return;
	}

	const rect = view.getBoundingClientRect();
	if (!rect.width || !rect.height) {
		resetRnpEdgeRevealState(view);
		return;
	}

	const relativeX = event.clientX - rect.left;
	const relativeY = event.clientY - rect.top;
	const topHotzoneHeight = Math.min(Math.max(rect.height * 0.1, 76), 112);
	const bottomHotzoneHeight = Math.min(Math.max(rect.height * 0.12, 92), 132);
	const rightHotzoneWidth = Math.min(Math.max(rect.width * 0.22, 180), 270);
	const windowTools = view.querySelector('.rnp-window-tools');
	const controlThumb = view.querySelector('.rnp-control-thumb');
	const showWindowTools = (
		view.classList.contains(RNP_SETTINGS_OPEN_CLASS)
		|| (relativeY >= 0 && relativeY <= topHotzoneHeight && relativeX >= (rect.width - rightHotzoneWidth))
		|| isPointNearElement(event.clientX, event.clientY, windowTools, 24, 18)
	);
	const showControlThumb = (
		(relativeY >= (rect.height - bottomHotzoneHeight) && relativeY <= rect.height)
		|| isPointNearElement(event.clientX, event.clientY, controlThumb, 24, 24)
	);

	view.classList.toggle(RNP_WINDOW_TOOLS_VISIBLE_CLASS, showWindowTools);
	view.classList.toggle(RNP_CONTROL_THUMB_VISIBLE_CLASS, showControlThumb);
};

const closeNativeNowPlayingPage = () => {
	document.querySelectorAll(`#root .g-single`).forEach((page) => {
		if (page.closest(`#${RNP_VIEW_ID}`)) {
			return;
		}
		page.classList.remove('z-show');
		page.setAttribute('aria-hidden', 'true');
		page.dataset.rnpHidden = 'true';
		page.style.setProperty('visibility', 'hidden', 'important');
		page.style.setProperty('pointer-events', 'none', 'important');
		page.style.setProperty('opacity', '0', 'important');
	});
};

const restoreNativeNowPlayingPage = () => {
	document.querySelectorAll(`#root .g-single[aria-hidden="true"]`).forEach((page) => {
		page.removeAttribute('aria-hidden');
		if (page.dataset.rnpHidden === 'true') {
			delete page.dataset.rnpHidden;
			page.style.removeProperty('visibility');
			page.style.removeProperty('pointer-events');
			page.style.removeProperty('opacity');
		}
	});
};

const syncV3LyricPageState = () => {
	const nowPlayingPage = getV3LyricPage();
	const isOpen = document.body.classList.contains(RNP_PAGE_OPEN_CLASS);
	nowPlayingPage?.classList?.toggle('z-show', isOpen);
	if (isOpen) {
		closeNativeNowPlayingPage();
	} else {
		restoreNativeNowPlayingPage();
		resetRnpEdgeRevealState();
	}
	syncRnpWindowControlState();
	return nowPlayingPage;
};

let nativeNowPlayingSuppressionTimerIds = [];
const suppressNativeNowPlayingPage = () => {
	nativeNowPlayingSuppressionTimerIds.forEach((timerId) => clearTimeout(timerId));
	nativeNowPlayingSuppressionTimerIds = [];

	closeNativeNowPlayingPage();
	[0, 32, 96, 180, 320].forEach((delay) => {
		const timerId = window.setTimeout(() => {
			if (document.body.classList.contains(RNP_PAGE_OPEN_CLASS)) {
				closeNativeNowPlayingPage();
			}
		}, delay);
		nativeNowPlayingSuppressionTimerIds.push(timerId);
	});
};

const openRnpLyricPage = () => {
	createV3LyricPage();
	resetRnpEdgeRevealState();
	if (!document.body.classList.contains(RNP_PAGE_OPEN_CLASS)) {
		suppressNextCoverFlip = true;
	}
	document.body.classList.add(RNP_PAGE_OPEN_CLASS);
	syncV3LyricPageState();
	if (lastPointerWasTouch) {
		showRnpTouchReveal(getRnpView());
	}
	suppressNativeNowPlayingPage();
	void ensureV3LyricPagePatched()
		.catch((error) => {
			console.warn('Failed to patch V3 lyric page', error);
		})
		.finally(() => {
			window.dispatchEvent(new Event('rnp-lyric-page-opened'));
			scheduleV3LyricPageInfoUpdate();
		});
};

const closeRnpLyricPage = () => {
	nativeNowPlayingSuppressionTimerIds.forEach((timerId) => clearTimeout(timerId));
	nativeNowPlayingSuppressionTimerIds = [];
	clearAdjacentCoverPreloadTimer();
	coverLoadSeq += 1;
	pendingCoverUrl = '';
	clearCoverLoadingState(document.querySelector('.n-single .cdimg'));
	const settingsInput = document.getElementById('rnp-settings');
	if (settingsInput?.checked) {
		settingsInput.checked = false;
	}
	syncRnpSettingsState();
	document.body.classList.remove(RNP_PAGE_OPEN_CLASS);
	resetRnpEdgeRevealState();
	syncV3LyricPageState();
	window.dispatchEvent(new Event('rnp-lyric-page-closed'));
};

const onLyricPageButtonClickedV3 = (event) => {
	if (event.shiftKey) {
		return;
	}

	suppressEvent(event);
	openRnpLyricPage();
};

const stopNativeNowPlayingEvent = (event) => {
	suppressEvent(event);
};

const suppressEvent = (event) => {
	event.preventDefault();
	event.stopImmediatePropagation();
	event.stopPropagation();
};

const suppressEventAndBlur = (event) => {
	suppressEvent(event);
	event.currentTarget?.blur?.();
};


const getNativeNowPlayingTrigger = (event) => {
	const target = getEventTargetElement(event);
	if (!target?.closest) {
		return null;
	}
	if (target.closest(`#${RNP_VIEW_ID}`)) {
		return null;
	}

	const vinylButton = target.closest(NATIVE_LYRIC_PAGE_BUTTON_SELECTOR);
	if (vinylButton) {
		return vinylButton;
	}

	const bottomBar = target.closest(NATIVE_BOTTOM_BAR_SELECTOR)
		?? Array.from(document.querySelectorAll(NATIVE_BOTTOM_BAR_SELECTOR)).find((candidate) => (
			!candidate.closest(`#${RNP_VIEW_ID}`) && isEventPointInsideElement(event, candidate)
		));
	if (!bottomBar) {
		return null;
	}
	const pointTarget = getEventTargetElement(document.elementFromPoint?.(event.clientX ?? 0, event.clientY ?? 0));
	const metaTextArea = findNativeBottomBarMetaTextArea(bottomBar);
	if (metaTextArea && (
		metaTextArea.contains(target)
		|| metaTextArea.contains(pointTarget)
		|| isEventPointInsideElement(event, metaTextArea)
	)) {
		return null;
	}
	const controlTarget = target.closest(NATIVE_BOTTOM_BAR_CONTROL_SELECTOR)
		?? pointTarget?.closest?.(NATIVE_BOTTOM_BAR_CONTROL_SELECTOR)
		?? getNavigableAncestor(target, bottomBar)
		?? getNavigableAncestor(pointTarget, bottomBar);
	if (controlTarget && controlTarget !== bottomBar && bottomBar.contains(controlTarget)) {
		return null;
	}
	if (isNativeBottomBarMetaTextTarget(target, bottomBar) || isNativeBottomBarMetaTextTarget(pointTarget, bottomBar)) {
		return null;
	}
	return bottomBar;
};

let lastNativeNowPlayingTriggerTime = 0;
const openRnpLyricPageFromNativeEvent = (event) => {
	const now = Date.now();
	if (now - lastNativeNowPlayingTriggerTime < 250) {
		return;
	}
	lastNativeNowPlayingTriggerTime = now;
	openRnpLyricPage();
};

const onNativeNowPlayingTriggerEvent = (event) => {
	if (event.shiftKey) {
		return;
	}
	const trigger = getNativeNowPlayingTrigger(event);
	if (!trigger) {
		return;
	}

	stopNativeNowPlayingEvent(event);
	if (trigger.matches(NATIVE_BOTTOM_BAR_SELECTOR) && getSetting('cover-only', false)) {
		return;
	}
	if (event.type === 'pointerup' || event.type === 'mouseup' || event.type === 'click') {
		openRnpLyricPageFromNativeEvent(event);
	}
};

let hasBoundNativeNowPlayingInterceptor = false;
const bindNativeNowPlayingInterceptor = () => {
	if (hasBoundNativeNowPlayingInterceptor) {
		return;
	}
	hasBoundNativeNowPlayingInterceptor = true;
	['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click'].forEach((eventName) => {
		document.addEventListener(eventName, onNativeNowPlayingTriggerEvent, true);
	});
};

let hasInjectedV3LyricPage = false;
let v3LyricPageButtonObserver = null;
const bindV3LyricPageButton = (button) => {
	if (!button || button.dataset.rnpLyricPageBound === 'true') {
		return false;
	}

	button.dataset.rnpLyricPageBound = 'true';
	button.addEventListener('click', onLyricPageButtonClickedV3, true);
	return true;
};

const syncRnpPageWindowTools = (view) => {
	if (!view) {
		return;
	}

	const windowTools = view.querySelector('.rnp-window-tools');
	view.querySelectorAll('.rnp-window-tool-close').forEach((button) => {
		button.remove();
	});
	if (windowTools && !windowTools.querySelector('.rnp-window-tool-settings')) {
		const settingsButton = document.createElement('button');
		settingsButton.type = 'button';
		settingsButton.className = 'rnp-window-tool rnp-window-tool-settings';
		settingsButton.title = '设置';
		settingsButton.setAttribute('aria-label', '设置');
		windowTools.insertBefore(settingsButton, windowTools.firstChild);
	}
	const settingsButton = view.querySelector('.rnp-window-tool-settings');
	if (settingsButton && settingsButton.dataset.rnpSettingsBound !== 'true') {
		settingsButton.dataset.rnpSettingsBound = 'true';
		settingsButton.addEventListener('click', (event) => {
			suppressEventAndBlur(event);
			const input = document.getElementById('rnp-settings');
			if (input) {
				input.click();
				syncRnpSettingsState(view);
			}
		});
	}
	syncRnpSettingsState(view);
	const maximizeButton = view.querySelector('.rnp-window-tool-maximize');
	maximizeButton?.setAttribute('title', '最大化 / 还原');
	maximizeButton?.setAttribute('aria-label', '最大化 / 还原');
	const fullScreenButton = view.querySelector('.rnp-window-tool-fullscreen');
	fullScreenButton?.setAttribute('title', '全屏');
	fullScreenButton?.setAttribute('aria-label', '全屏');
	if (windowTools && !windowTools.querySelector('.rnp-window-tool-plugin-close')) {
		const pluginCloseButton = document.createElement('button');
		pluginCloseButton.type = 'button';
		pluginCloseButton.className = 'rnp-window-tool rnp-window-tool-plugin-close';
		pluginCloseButton.title = '关闭正在播放页';
		pluginCloseButton.setAttribute('aria-label', '关闭正在播放页');
		windowTools.appendChild(pluginCloseButton);
	}
	const topCloseButton = view.querySelector('.rnp-window-tool-plugin-close');
	topCloseButton?.setAttribute('title', '关闭正在播放页');
	topCloseButton?.setAttribute('aria-label', '关闭正在播放页');
	if (topCloseButton && topCloseButton.dataset.rnpCloseBound !== 'true') {
		topCloseButton.dataset.rnpCloseBound = 'true';
		topCloseButton.addEventListener('click', (event) => {
			suppressEventAndBlur(event);
			resetRnpEdgeRevealState(view);
			closeRnpLyricPage();
		});
	}
	const bottomCloseButton = view.querySelector('.rnp-control-thumb');
	bottomCloseButton?.setAttribute('title', '关闭正在播放页');
	bottomCloseButton?.setAttribute('aria-label', '关闭正在播放页');
};

const createV3LyricPage = () => {
	const existingView = document.getElementById(RNP_VIEW_ID);
	if (existingView) {
		syncRnpPageWindowTools(existingView);
		resetRnpEdgeRevealState(existingView, { keepTouchReveal: true });
		return getV3LyricPage();
	}

	lastV3LyricPageSignature = '';
	const view = document.createElement('div');
	view.id = RNP_VIEW_ID;
	view.innerHTML = `
		<div class="rnp-window-topbar">
			<div class="rnp-window-drag-region" aria-hidden="true"></div>
			<div class="rnp-window-tools">
				<button type="button" class="rnp-window-tool rnp-window-tool-settings" title="设置" aria-label="设置"></button>
				<button type="button" class="rnp-window-tool rnp-window-tool-minimize" title="最小化" aria-label="最小化"></button>
				<button type="button" class="rnp-window-tool rnp-window-tool-maximize" title="窗口缩放" aria-label="窗口缩放"></button>
				<button type="button" class="rnp-window-tool rnp-window-tool-close" title="关闭窗口" aria-label="关闭窗口"></button>
				<button type="button" class="rnp-window-tool rnp-window-tool-fullscreen" title="全屏" aria-label="全屏"></button>
			</div>
		</div>
		<div class="rnp-bottom-hover-zone">
			<button type="button" class="rnp-control-thumb" title="关闭正在播放页" aria-label="关闭正在播放页">
				<span class="rnp-control-thumb-bar"></span>
				<span class="rnp-control-thumb-close rnp-control-thumb-close-a"></span>
				<span class="rnp-control-thumb-close rnp-control-thumb-close-b"></span>
			</button>
		</div>
		<div class="g-single g-single-track">
			<div class="g-singlec-ct">
				<div class="n-single">
					<div class="wrap">
						<div class="rnp-v3-side">
							<div class="sd">
								<div class="sd-wrap">
									<div class="cdwrap">
										<div class="cd">
											<div class="cdin">
												<div class="cdimg">
													<img class="j-flag" crossorigin="anonymous" src="${EMPTY_IMAGE_URL}" alt="">
												</div>
												<div class="cdimg-flip-back" aria-hidden="true">
													<img crossorigin="anonymous" src="${EMPTY_IMAGE_URL}" alt="">
												</div>
											</div>
										</div>
										<div class="cdbg"></div>
										<div class="cdrun"></div>
										<div class="cdbox"></div>
									</div>
									<div class="rnp-cover-favorite-host"></div>
								</div>
							</div>
							<div class="content">
								<div class="mn">
									<div class="head">
										<div class="inf">
											<div class="title">
												<h1>
													<span class="name">
														<span class="name-marquee-track">
															<span class="name-inner"></span>
															<span class="name-duplicate" aria-hidden="true"></span>
														</span>
														<span class="tag-wrap"></span>
													</span>
												</h1>
											</div>
											<div class="info">
												<div class="alias"></div>
												<ul class="playfrom"></ul>
												<button type="button" class="rnp-info-more-button" title="更多" aria-label="更多"></button>
											</div>
										</div>
									</div>
									<div class="rnp-v3-controls-host"></div>
								</div>
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>
	`;
	document.body.prepend(view);
	syncRnpPageWindowTools(view);
	view.addEventListener('pointerdown', (event) => {
		if (event.pointerType === 'touch' || event.pointerType === 'pen') {
			showRnpTouchReveal(view);
		}
	}, { passive: true });
	view.addEventListener('touchstart', () => {
		showRnpTouchReveal(view);
	}, { passive: true });
	view.addEventListener('pointermove', (event) => {
		if (event.pointerType === 'touch' || event.pointerType === 'pen') {
			return;
		}
		if (event.pointerType === 'mouse') {
			clearRnpTouchReveal(view);
		}
		updateRnpEdgeRevealState(event, view);
	});
	view.addEventListener('pointerleave', (event) => {
		if (event.pointerType && event.pointerType !== 'mouse') {
			return;
		}
		resetRnpEdgeRevealState(view, { keepTouchReveal: false });
	});
	view.querySelector('.rnp-control-thumb')?.addEventListener('click', (event) => {
		suppressEventAndBlur(event);
		resetRnpEdgeRevealState(view);
		closeRnpLyricPage();
	});
	view.querySelector('.rnp-window-drag-region')?.addEventListener('mousedown', (event) => {
		if (event.button !== 0) {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		dragRnpWindow();
	});
	view.querySelector('.rnp-window-drag-region')?.addEventListener('pointerdown', (event) => {
		if (event.pointerType === 'mouse' || !event.isPrimary) {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		dragRnpWindow();
	});
	view.querySelector('.rnp-window-tool-minimize')?.addEventListener('click', (event) => {
		suppressEventAndBlur(event);
		if (isRnpFullScreen()) {
			void toggleFullScreen(false).then(() => triggerNativeWindowAction('minimize'));
		} else {
			triggerNativeWindowAction('minimize');
		}
	});
	view.querySelector('.rnp-window-tool-maximize')?.addEventListener('click', (event) => {
		suppressEventAndBlur(event);
		pendingResizeFlipSnapshot = captureRnpLayoutSnapshot();
		if (isRnpFullScreen()) {
			void toggleFullScreen(false).then(() => triggerNativeWindowAction('maximize'));
		} else {
			triggerNativeWindowAction('maximize');
		}
	});
	view.querySelector('.rnp-window-tool-close')?.addEventListener('click', (event) => {
		suppressEventAndBlur(event);
		triggerNativeWindowAction('close');
	});
	view.querySelector('.rnp-window-tool-fullscreen')?.addEventListener('click', (event) => {
		suppressEventAndBlur(event);
		toggleFullScreen();
	});
	view.querySelector('.rnp-info-more-button')?.addEventListener('click', (event) => {
		suppressEventAndBlur(event);
		openMoreFromNativeUI();
	});
	syncRnpWindowControlState();

	try {
		const store = getNCMStore();
		store?.subscribe?.(() => {
			scheduleV3LyricPageInfoUpdate();
		});
		appendRegisterCall('Load', 'audioplayer', () => {
			scheduleV3LyricPageInfoUpdate();
		});
	} catch (error) {
		console.warn('Failed to bind V3 lyric page updates', error);
	}
	scheduleV3LyricPageInfoUpdate();
	return getV3LyricPage();
};

const injectV3LyricPage = async () => {
	bindNativeNowPlayingInterceptor();
	bindNativeMenuCloseInterceptor();

	if (v3LyricPageButtonObserver) {
		return;
	}

	let lastBoundLyricPageButton = null;
	let bindLyricPageButtonTimer = 0;
	const bindCurrentV3LyricPageButton = () => {
		if (lastBoundLyricPageButton?.isConnected) {
			return false;
		}
		const lyricPageButton = document.querySelector('.miniVinylWrapper');
		if (!lyricPageButton) {
			return false;
		}

		const didBind = bindV3LyricPageButton(lyricPageButton);
		lastBoundLyricPageButton = lyricPageButton;
		hasInjectedV3LyricPage = hasInjectedV3LyricPage || didBind;
		return didBind;
	};

	await betterncm.utils.waitForElement('.miniVinylWrapper');
	bindCurrentV3LyricPageButton();

	v3LyricPageButtonObserver = new MutationObserver(() => {
		if (lastBoundLyricPageButton?.isConnected || bindLyricPageButtonTimer) {
			return;
		}
		bindLyricPageButtonTimer = window.setTimeout(() => {
			bindLyricPageButtonTimer = 0;
			bindCurrentV3LyricPageButton();
		}, 100);
	});
	v3LyricPageButtonObserver.observe(document.body, { childList: true, subtree: true });
};

const { addSettingsMenu } = createSettingsMenuController({
	pluginVersion: PLUGIN_VERSION,
	rnpPageOpenClass: RNP_PAGE_OPEN_CLASS,
	getV3LyricPage,
	syncRnpSettingsState,
	recalculateTitleSize,
	applyV3LyricPageAlignment,
	updateV3LyricPageInfo,
	scheduleV3LyricPageInfoUpdate,
});

configureNativeBridge({
	rnpViewId: RNP_VIEW_ID,
	onCloseRnpLyricPage: closeRnpLyricPage,
	isRnpPageOpen: () => document.body.classList.contains(RNP_PAGE_OPEN_CLASS),
});

configureWindowControls({
	rnpViewId: RNP_VIEW_ID,
	rnpPageOpenClass: RNP_PAGE_OPEN_CLASS,
	onBeforeResize: () => {
		pendingResizeFlipSnapshot = captureRnpLayoutSnapshot();
	},
});

bindWindowKeyboardShortcuts();

plugin.onLoad(async (p) => {
	compatibilityWizard();

	document.body.classList.add('refined-now-playing');

	if (!loadedPlugins['MaterialYouTheme']) {
		document.body.classList.add('no-material-you-theme');
	}

	await betterncm.utils.waitForFunction(() => {
		return document.getElementById('root')?._reactRootContainer?._internalRoot?.current?.child?.child?.memoizedProps?.store;
	});
	injectV3LyricPage();

	const patchNowPlayingPage = async () => {
		const nowPlayingPage = getV3LyricPage();
		if (!nowPlayingPage || nowPlayingPage.classList.contains('patched')) {
			return;
		}

		nowPlayingPage.classList.add('patched');
			const coverImage = nowPlayingPage.querySelector('.n-single .cdimg img');
			const infoContainer = nowPlayingPage.querySelector('.g-singlec-ct .n-single .mn .head .inf');
			const contentWrap = nowPlayingPage.querySelector('.g-singlec-ct .n-single .wrap');
			const controlsHost = nowPlayingPage.querySelector('.g-singlec-ct .n-single .mn .rnp-v3-controls-host');

			if (!coverImage || !infoContainer || !contentWrap || !controlsHost) {
				nowPlayingPage.classList.remove('patched');
				return;
			}

			coverImage.addEventListener('load', updateCDImage);
			new MutationObserver(updateCDImage).observe(coverImage, { attributes: true, attributeFilter: ['src'] });
			const cdinForMenu = coverImage.closest('.cdin') || coverImage;
			cdinForMenu.addEventListener('contextmenu', (e) => {
				e.preventDefault();
				e.stopPropagation();
				const { activeImg } = getCoverFaces(coverImage.closest('.cdin'), coverImage);
				const rawURL = lastCDImage || activeImg?.src || coverImage.src;
				const imageURL = rawURL.replace(/^orpheus:\/\/cache\/\?/, '').replace(/\?.*$/, '');
				showContextMenu(e.clientX, e.clientY, [
					{
						label: '复制封面链接',
						callback: () => {
							copyTextToClipboard(imageURL);
						}
					},
					{
						label: '在浏览器中打开封面',
						callback: () => {
							betterncm.app.exec(`${imageURL}`);
						}
					}
				]);
			});

			const addCopySelectionToItems = (items, closetSelector) => {
				const selection = window.getSelection();
				if (selection?.toString?.().trim() && selection.baseNode?.parentElement?.closest?.(closetSelector)) {
					const selectedText = selection.toString().trim();
					items.unshift({
						label: '复制选中文本',
						callback: () => {
							copyTextToClipboard(selectedText);
						}
					});
				}
			};

			infoContainer.addEventListener('contextmenu', (e) => {
				e.preventDefault();
				e.stopPropagation();

				if (e.target.closest('.title .name')) {
					const songName = infoContainer.querySelector('.title .name')?.innerText ?? '';
					const items = [
						{
							label: '复制歌曲名',
							callback: () => {
								copyTextToClipboard(songName);
							}
						}
					];
					addCopySelectionToItems(items, '.title .name');
					showContextMenu(e.clientX, e.clientY, items);
					return;
				}

				if (e.target.closest('.info .alias')) {
					const songAlias = infoContainer.querySelector('.info .alias')?.innerText ?? '';
					const items = [
						{
							label: '复制歌曲别名/译名',
							callback: () => {
								copyTextToClipboard(songAlias);
							}
						}
					];
					addCopySelectionToItems(items, '.info .alias');
					showContextMenu(e.clientX, e.clientY, items);
				}
			});

			const background = document.createElement('div');
			background.classList.add('rnp-bg');
			ReactDOM.render(
				<Background
					type={getSetting('background-type', 'fluid')}
					image={coverImage}
				/>
			, background);
			nowPlayingPage.appendChild(background);

			const coverShadowController = document.createElement('div');
			coverShadowController.classList.add('rnp-cover-shadow-controller');
			ReactDOM.render(<CoverShadow image={coverImage} />, coverShadowController);
			document.body.appendChild(coverShadowController);

			const lyrics = document.createElement('div');
			lyrics.classList.add('lyric');
			ReactDOM.render(<Lyrics />, lyrics);
			contentWrap.appendChild(lyrics);

			const miniSongInfo = document.createElement('div');
			miniSongInfo.classList.add('rnp-mini-song-info');
			ReactDOM.render(
				<MiniSongInfo
					image={coverImage}
					infContainer={infoContainer}
				/>
			, miniSongInfo);
			nowPlayingPage.appendChild(miniSongInfo);

			ReactDOM.render(
				<V3PlayerControls coverFavoriteHost={nowPlayingPage.querySelector('.rnp-cover-favorite-host')} />,
				controlsHost
			);

			addSettingsMenu();
			addFullScreenClock();
			updateCDImage();
			scheduleV3LyricPageInfoUpdate();
			whatsNew();

	};

	// Keep the expensive React mounts off the startup path; install them on first open.
	ensureV3LyricPagePatched = async () => {
		const nowPlayingPage = createV3LyricPage();
		if (!nowPlayingPage || nowPlayingPage.classList.contains('patched')) {
			return nowPlayingPage;
		}
		if (!v3LyricPagePatchPromise) {
			v3LyricPagePatchPromise = patchNowPlayingPage().finally(() => {
				v3LyricPagePatchPromise = null;
			});
		}
		await v3LyricPagePatchPromise;
		return getV3LyricPage();
	};

	// Pre-warm the hidden lyric page skeleton during browser idle time so the first open stays smooth.
	const scheduleIdlePrewarm = () => {
		const runPrewarm = () => {
			if (document.hidden || document.getElementById(RNP_VIEW_ID)) {
				return;
			}
			void ensureV3LyricPagePatched().catch((error) => {
				console.debug('Failed to pre-warm V3 lyric page', error);
			});
		};
		if (typeof window.requestIdleCallback === 'function') {
			window.requestIdleCallback(runPrewarm, { timeout: 3000 });
		} else {
			window.setTimeout(runPrewarm, 1500);
		}
	};
	scheduleIdlePrewarm();

	syncV3LyricPageState();
	let openRecalcTimerIds = [];
	const clearOpenRecalcTimers = () => {
		openRecalcTimerIds.forEach((timerId) => clearTimeout(timerId));
		openRecalcTimerIds = [];
	};
	const scheduleOpenRecalc = () => {
		clearOpenRecalcTimers();
		[0, 500].forEach((delay) => {
			openRecalcTimerIds.push(setTimeout(() => {
				if (document.hidden || !document.body.classList.contains(RNP_PAGE_OPEN_CLASS)) return;
				window.dispatchEvent(new Event('recalc-lyrics'));
				window.dispatchEvent(new Event('recalc-title'));
				recalculateTitleSize(true);
			}, delay));
		});
	};
	document.addEventListener('lyrics-updated', scheduleV3LyricPageInfoUpdate);
	window.addEventListener('rnp-lyric-page-opened', () => {
		syncV3LyricPageState();
		scheduleV3LyricPageInfoUpdate();
		scheduleOpenRecalc();
	});
	window.addEventListener('rnp-lyric-page-closed', () => {
		clearOpenRecalcTimers();
		syncV3LyricPageState();
	});

	// Sync fullscreen exit and open recalculation when lyric page open state changes
	let previousHasClass = document.body.classList.contains(RNP_PAGE_OPEN_CLASS);
	new MutationObserver(() => {
		const hasClass = document.body.classList.contains(RNP_PAGE_OPEN_CLASS);
		if (!hasClass && document.body.classList.contains('rnp-full-screen')) {
			toggleFullScreen(false);
		}
		if (hasClass !== previousHasClass) {
			previousHasClass = hasClass;
			if (hasClass) {
				scheduleOpenRecalc();
			} else {
				clearOpenRecalcTimers();
			}
		}
	}).observe(document.body, { attributes: true, attributeFilter: ['class'] });

	// Listen system theme change
	const toggleSystemDarkmodeClass = (media) => {
		document.body.classList.add(media.matches ? 'rnp-system-dark' : 'rnp-system-light');
		document.body.classList.remove(media.matches ? 'rnp-system-light' : 'rnp-system-dark');
		if (document.body.classList.contains('rnp-system-dynamic-theme-auto')) {
			window.mdThemeType = media.matches ? 'dark' : 'light';
		}
	};
	const systemDarkmodeMedia = window.matchMedia('(prefers-color-scheme: dark)');
	systemDarkmodeMedia.addEventListener('change', () => { toggleSystemDarkmodeClass(systemDarkmodeMedia); });
	toggleSystemDarkmodeClass(systemDarkmodeMedia);
	initNcmSystemTheme();

	// Idle detection (only active while lyric page is open)
	const IdleThreshold = 1.5 * 1000;
	const IdleResetThrottleMs = 200;
	let idleTimer = null;
	let idle = false;
	let debounceTime = null;
	let debounceTimer = null;
	let lastResetAt = 0;
	const clearIdleTimers = () => {
		if (idleTimer) {
			clearTimeout(idleTimer);
			idleTimer = null;
		}
		if (debounceTimer) {
			clearTimeout(debounceTimer);
			debounceTimer = null;
		}
	};
	const isPageOpenForIdle = () => !document.hidden && document.body.classList.contains(RNP_PAGE_OPEN_CLASS);
	const resetIdleTimer = () => {
		if (!isPageOpenForIdle()) return;
		if (idleTimer) clearTimeout(idleTimer);
		lastResetAt = Date.now();
		idleTimer = setTimeout(() => {
			idleTimer = null;
			if (!isPageOpenForIdle()) return;
			idle = true;
			document.body.classList.add('rnp-idle');
			if (debounceTimer) {
				clearTimeout(debounceTimer);
				debounceTimer = null;
			}
		}, IdleThreshold);
	};
	const resetIdle = () => {
		if (!isPageOpenForIdle()) return;
		if (idle) {
			idle = false;
			document.body.classList.remove('rnp-idle');
			debounceTime = Date.now();
			resetIdleTimer();
			return;
		}
		if (Date.now() - lastResetAt < IdleResetThrottleMs) return;
		resetIdleTimer();
	};
	const setIdle = () => {
		if (!isPageOpenForIdle()) return;
		if (debounceTimer) clearTimeout(debounceTimer);
		debounceTimer = setTimeout(() => {
			debounceTimer = null;
			if (!isPageOpenForIdle()) return;
			if (idleTimer) {
				clearTimeout(idleTimer);
				idleTimer = null;
			}
			idle = true;
			document.body.classList.add('rnp-idle');
		}, Math.max((debounceTime ?? 0) + 325 - Date.now(), 0));
	};
	window.addEventListener('rnp-lyric-page-opened', () => {
		idle = false;
		document.body.classList.remove('rnp-idle');
		resetIdleTimer();
	});
	window.addEventListener('rnp-lyric-page-closed', () => {
		clearIdleTimers();
		idle = false;
		document.body.classList.remove('rnp-idle');
	});
	if (isPageOpenForIdle()) {
		resetIdleTimer();
	}
	document.addEventListener('mousemove', resetIdle, { passive: true });
	document.addEventListener('pointerdown', resetIdle, { passive: true });
	document.addEventListener('touchmove', resetIdle, { passive: true });
	document.addEventListener('mouseout', (e) => {
		if (e.relatedTarget === null) {
			setIdle();
		}
	});
});

plugin.onConfig((tools) => {
	return dom("div", {},
		dom("span", { innerHTML: "打开正在播放界面以调整设置 " , style: { fontSize: "18px" } }),
		tools.makeBtn("打开", async () => {
			openRnpLyricPage();
		}),
		dom("div", { innerHTML: "" , style: { height: "20px" } }),
		dom("span", { innerHTML: "进入兼容性检查页面 " , style: { fontSize: "18px" } }),
		tools.makeBtn("兼容性检查", async () => {
			compatibilityWizard(true);
		})
	);
});
