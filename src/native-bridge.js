import { getCurrentPlayingInfo, normalizeComparableText, normalizeText } from './song-info.js';
import { getNCMStore } from './ncm-compat.js';

export const NATIVE_LYRIC_PAGE_BUTTON_SELECTOR = '.miniVinylWrapper';
export const NATIVE_BOTTOM_BAR_SELECTOR = 'footer';
export const INTERACTIVE_WINDOW_CONTROL_SELECTOR = [
	'button',
	'[role="button"]',
	'a',
	'.btn',
	'[class*="btn"]',
	'[class*="button"]',
	'[class*="close"]',
	'[class*="min"]',
	'[class*="max"]',
	'[class*="zoom"]',
].join(',');

export const NATIVE_BOTTOM_BAR_CONTROL_SELECTOR = [
	'button',
	'a',
	'input',
	'select',
	'textarea',
	'[role="button"]',
	'[role="link"]',
	'[role="slider"]',
	'[aria-disabled]',
	'[data-action]',
	'[tabindex]',
	'.f-cp',
	'.appkit-now-playing-slider',
	'.am-music-controls',
	'.am-music-progress-control',
	'a[class*="btn"]',
	'a[class*="link"]',
	'a[class*="play"]',
	'a[class*="pause"]',
	'a[class*="prev"]',
	'a[class*="next"]',
	'a[class*="volume"]',
	'[class*="slider"]',
	'[class*="volume"]',
	'[class*="progress"]',
].join(',');
const NATIVE_BOTTOM_BAR_META_HOST_SELECTOR = [
	'.left',
	'[class*="left"]',
	'[class*="meta"]',
	'[class*="info"]',
	'[class*="song"]',
	'[class*="title"]',
].join(',');
const NATIVE_BOTTOM_BAR_META_TEXT_AREA_SELECTOR = [
	'.left [class*="info"]',
	'.left [class*="meta"]',
	'.left [class*="song"]',
	'.left [class*="title"]',
	'.left [class*="text"]',
	'.left [class*="desc"]',
	'[class*="songInfo"]',
	'[class*="song-info"]',
	'[class*="track-info"]',
	'[class*="music-info"]',
].join(',');
const NATIVE_BOTTOM_BAR_META_TEXT_EXCLUDE_PATTERN = /play|pause|prev|previous|next|volume|playlist|queue|mode|setting|fullscreen|cover|\u64ad\u653e|\u6682\u505c|\u4e0a\u4e00|\u4e0b\u4e00|\u97f3\u91cf|\u64ad\u653e\u5217\u8868|\u64ad\u653e\u6a21\u5f0f|\u8bbe\u7f6e|\u5168\u5c4f|\u5c01\u9762/;
const NATIVE_MENU_LAYER_SELECTOR = [
	'[role="menu"]',
	'[role="listbox"]',
	'.m-layer',
	'.u-arrlay',
	'[class*="menu"]',
	'[class*="popover"]',
	'[class*="dropdown"]',
	'[class*="context"]',
].join(',');
const NATIVE_MENU_ITEM_SELECTOR = [
	'button',
	'a',
	'li',
	'[role="menuitem"]',
	'[role="option"]',
	'[class*="item"]',
	'[class*="option"]',
	'[tabindex]',
].join(',');
const NATIVE_MENU_SPEED_PATTERN = /(?:^|[\s(])(?:0\.5|0\.75|1(?:\.0)?|1\.25|1\.5|2(?:\.0)?)x(?:$|[\s)])/;
const NATIVE_MENU_CLOSE_DESCRIPTOR_PATTERN = /artist|album|歌手|专辑|speed|rate|倍速|速度|播放速度|播放倍速/;

const NATIVE_NAVIGABLE_SELECTOR = [
	'a',
	'button',
	'[role="button"]',
	'[role="menuitem"]',
	'[data-action]',
	'[onclick]',
	'[_nk]',
	'.f-cp',
	'.link',
	'[tabindex]',
].join(',');
const NATIVE_MORE_BUTTON_PATTERN = /more|\u66f4\u591a|menu|\u8be6\u60c5|\u5c55\u5f00/;
const NATIVE_ARTIST_TARGET_EXCLUDE_PATTERN = /play|pause|prev|previous|next|volume|playlist|queue|mode|close|setting|fullscreen|\u64ad\u653e|\u6682\u505c|\u4e0a\u4e00|\u4e0b\u4e00|\u97f3\u91cf|\u64ad\u653e\u5217\u8868|\u64ad\u653e\u6a21\u5f0f|\u5173\u95ed|\u8bbe\u7f6e|\u5168\u5c4f|\u66f4\u591a/;
const NATIVE_MORE_BUTTON_EXCLUDE_PATTERN = /play|pause|prev|previous|next|volume|playlist|queue|mode|favorite|like|\u64ad\u653e|\u6682\u505c|\u4e0a\u4e00|\u4e0b\u4e00|\u97f3\u91cf|\u64ad\u653e\u5217\u8868|\u64ad\u653e\u6a21\u5f0f|\u7ea2\u5fc3|\u6536\u85cf/;
const NATIVE_ALBUM_TARGET_PATTERN = /album|\u4e13\u8f91/;

const ROOT_ROUTER_CANDIDATES = [
	() => getNCMStore()?.router,
	() => getNCMStore()?.history,
	() => getNCMStore()?.getState?.()?.router,
	() => getNCMStore()?.getState?.()?.history,
	() => document.getElementById('root')?._reactRootContainer?._internalRoot?.current?.child?.child?.memoizedProps,
	() => document.getElementById('root')?._reactRootContainer?._internalRoot?.current?.child?.memoizedProps,
	() => document.getElementById('root')?._reactRootContainer?._internalRoot?.current?.memoizedProps,
];

let bridgeConfig = {
	rnpViewId: 'rnp-view',
	onCloseRnpLyricPage: () => {},
	isRnpPageOpen: () => false,
};

let pendingCloseAfterNativeMenu = false;
let pendingCloseAfterNativeMenuTimer = 0;
let hasBoundNativeMenuCloseInterceptor = false;

export const configureNativeBridge = (config = {}) => {
	bridgeConfig = {
		...bridgeConfig,
		...config,
	};
};

const closeRnpLyricPage = () => bridgeConfig.onCloseRnpLyricPage();
const getRnpViewSelector = () => `#${bridgeConfig.rnpViewId}`;

export const clearElementChildren = (element) => {
	if (element) element.textContent = '';
};

export const getEventTargetElement = (value) => {
	const target = value?.target ?? value;
	if (!target) {
		return null;
	}
	return target.nodeType === Node.TEXT_NODE ? target.parentElement : target;
};

export const isEventPointInsideElement = (event, element) => {
	if (!element || typeof event?.clientX !== 'number' || typeof event?.clientY !== 'number') {
		return false;
	}
	const rect = element.getBoundingClientRect();
	return rect.width > 0
		&& rect.height > 0
		&& event.clientX >= rect.left
		&& event.clientX <= rect.right
		&& event.clientY >= rect.top
		&& event.clientY <= rect.bottom;
};

export const sortElementsByPosition = (elements) => [...elements].sort((first, second) => {
	const firstRect = first.getBoundingClientRect?.() ?? { top: 0, left: 0 };
	const secondRect = second.getBoundingClientRect?.() ?? { top: 0, left: 0 };
	if (Math.abs(firstRect.top - secondRect.top) > 2) {
		return firstRect.top - secondRect.top;
	}
	return firstRect.left - secondRect.left;
});

export const getElementDescriptor = (element) => [
	element?.getAttribute?.('aria-label'),
	element?.getAttribute?.('title'),
	element?.getAttribute?.('data-action'),
	element?.getAttribute?.('class'),
	element?.textContent,
	...Array.from(element?.children ?? []).flatMap((child) => [
		child.getAttribute?.('aria-label'),
		child.getAttribute?.('title'),
		child.getAttribute?.('class'),
	]),
].join(' ').toLowerCase();

export const isVisibleElement = (element) => {
	const rect = element?.getBoundingClientRect?.();
	return Boolean(rect && rect.width > 0 && rect.height > 0);
};

export const getElementCenterPoint = (element) => {
	const rect = element?.getBoundingClientRect?.();
	if (!rect) {
		return {};
	}
	return {
		clientX: rect.left + (rect.width / 2),
		clientY: rect.top + (rect.height / 2),
	};
};

export const getInteractiveWindowControlAncestor = (candidate, group) => {
	for (let element = candidate; element && element !== group; element = element.parentElement) {
		if (element.matches?.(INTERACTIVE_WINDOW_CONTROL_SELECTOR)) {
			return element;
		}
	}
	return null;
};

export const clickDomElement = (target, point = null) => {
	if (!target) {
		return false;
	}

	let dispatchTarget = target;
	if (point) {
		const pointTarget = getEventTargetElement(document.elementFromPoint?.(point.clientX, point.clientY));
		if (pointTarget instanceof HTMLElement && (pointTarget === target || target.contains?.(pointTarget))) {
			dispatchTarget = getInteractiveWindowControlAncestor(pointTarget, target) ?? pointTarget;
		}
	}

	const eventInit = {
		bubbles: true,
		cancelable: true,
		composed: true,
		view: window,
		button: 0,
		...(point ?? {}),
	};
	const dispatchEventByType = (eventName, buttons) => {
		const resolvedEventInit = {
			...eventInit,
			buttons,
		};
		if (eventName.startsWith('pointer') && typeof PointerEvent === 'function') {
			dispatchTarget.dispatchEvent(new PointerEvent(eventName, {
				...resolvedEventInit,
				pointerId: 1,
				isPrimary: true,
				pointerType: 'mouse',
			}));
			return;
		}
		dispatchTarget.dispatchEvent(new MouseEvent(eventName, resolvedEventInit));
	};
	dispatchEventByType('pointerdown', 1);
	dispatchEventByType('mousedown', 1);
	dispatchEventByType('pointerup', 0);
	dispatchEventByType('mouseup', 0);
	if (typeof dispatchTarget.click === 'function') {
		dispatchTarget.click();
	} else if (dispatchTarget !== target && typeof target.click === 'function') {
		target.click();
	}
	return true;
};

const normalizeRoutePath = (href) => {
	const normalizedHref = normalizeText(href);
	if (!normalizedHref || normalizedHref.startsWith('javascript:')) {
		return '';
	}

	const nextHash = normalizedHref.startsWith('#') ? normalizedHref : `#${normalizedHref}`;
	const nextPath = nextHash.replace(/^#/, '');
	return nextPath.startsWith('/') ? nextPath : `/${nextPath}`;
};

const getRouteNavigator = () => {
	const visited = new Set();
	const candidates = [];

	for (const getCandidate of ROOT_ROUTER_CANDIDATES) {
		try {
			const candidate = getCandidate();
			if (candidate) {
				candidates.push(candidate);
			}
		} catch (error) {
			console.debug('Failed to resolve router candidate', error);
		}
	}

	while (candidates.length > 0) {
		const candidate = candidates.shift();
		if (!candidate || visited.has(candidate)) {
			continue;
		}
		visited.add(candidate);

		if (typeof candidate.navigate === 'function') {
			return (path) => candidate.navigate(path);
		}
		if (typeof candidate.push === 'function') {
			return (path) => candidate.push(path);
		}
		if (typeof candidate.replace === 'function' && typeof candidate.location === 'object') {
			return (path) => candidate.replace(path);
		}

		['router', 'history', 'navigator', 'props'].forEach((key) => {
			const nested = candidate?.[key];
			if (nested && typeof nested === 'object') {
				candidates.push(nested);
			}
		});
	}

	return null;
};

const dispatchRouteFallbackEvents = (oldURL, newURL) => {
	try {
		if (typeof HashChangeEvent === 'function') {
			window.dispatchEvent(new HashChangeEvent('hashchange', {
				oldURL,
				newURL,
			}));
		} else {
			window.dispatchEvent(new Event('hashchange'));
		}
	} catch {
		window.dispatchEvent(new Event('hashchange'));
	}

	try {
		if (typeof PopStateEvent === 'function') {
			window.dispatchEvent(new PopStateEvent('popstate', {
				state: window.history?.state,
			}));
		} else {
			window.dispatchEvent(new Event('popstate'));
		}
	} catch {
		window.dispatchEvent(new Event('popstate'));
	}
};

const fallbackNavigateWithinApp = (normalizedHref) => {
	const nextHash = normalizedHref.startsWith('#') ? normalizedHref : `#${normalizedHref}`;
	const oldURL = window.location.href;
	const newURL = new URL(window.location.href);
	newURL.hash = nextHash;

	try {
		window.location.hash = nextHash;
	} catch {
		window.location.href = nextHash;
	}

	if (window.location.hash !== nextHash) {
		window.location.hash = nextHash;
	}
	dispatchRouteFallbackEvents(oldURL, newURL.toString());
};

export const navigateWithinApp = (href) => {
	const normalizedHref = normalizeText(href);
	if (!normalizedHref || normalizedHref.startsWith('javascript:')) {
		return false;
	}

	closeRnpLyricPage();
	const nextPath = normalizeRoutePath(normalizedHref);
	window.setTimeout(() => {
		const routeNavigator = getRouteNavigator();
		if (routeNavigator && nextPath) {
			try {
				routeNavigator(nextPath);
				window.setTimeout(() => {
					const currentRoute = normalizeComparableText(`${window.location.pathname}${window.location.search}${window.location.hash}`);
					const targetRoute = normalizeComparableText(nextPath);
					if (!currentRoute.includes(targetRoute)) {
						fallbackNavigateWithinApp(normalizedHref);
					}
				}, 48);
				return;
			} catch (error) {
				console.warn('Failed to navigate with app router, falling back to hash navigation', error);
			}
		}
		fallbackNavigateWithinApp(normalizedHref);
	}, 0);
	return true;
};

export const appendLineSeparator = (container, label = '/', className = 'rnp-line-separator') => {
	const separator = document.createElement('span');
	separator.textContent = label;
	separator.className = className;
	container.appendChild(separator);
	return separator;
};

export const getVisibleNativeBottomBar = () => (
	Array.from(document.querySelectorAll(NATIVE_BOTTOM_BAR_SELECTOR)).find((element) => (
		!element.closest(getRnpViewSelector()) && isVisibleElement(element)
	)) ?? null
);

const getVisibleNativeMenuLayers = () => (
	sortElementsByPosition(
		Array.from(document.querySelectorAll(NATIVE_MENU_LAYER_SELECTOR)).filter((element) => (
			!element.closest(getRnpViewSelector())
			&& isVisibleElement(element)
			&& normalizeText(element.textContent)
		))
	)
);

const getActiveNativeMenuLayer = () => {
	const layers = getVisibleNativeMenuLayers();
	return layers[layers.length - 1] ?? null;
};

export const getNavigableAncestor = (element, boundary = document.body) => {
	for (let node = element; node && node !== boundary; node = node.parentElement) {
		if (node.matches?.(NATIVE_NAVIGABLE_SELECTOR)) {
			return node;
		}
	}
	if (boundary?.matches?.(NATIVE_NAVIGABLE_SELECTOR)) {
		return boundary;
	}
	return null;
};

const closeRnpLyricPageSoon = () => {
	window.setTimeout(() => {
		closeRnpLyricPage();
	}, 0);
	return true;
};

const disarmCloseAfterNativeMenu = () => {
	pendingCloseAfterNativeMenu = false;
	clearTimeout(pendingCloseAfterNativeMenuTimer);
};

const armCloseAfterNativeMenu = () => {
	pendingCloseAfterNativeMenu = true;
	clearTimeout(pendingCloseAfterNativeMenuTimer);
	pendingCloseAfterNativeMenuTimer = window.setTimeout(() => {
		disarmCloseAfterNativeMenu();
	}, 8000);
};

const activateNativeNavigationTarget = (target, { allowHidden = false } = {}) => {
	if (!target || (!allowHidden && !isVisibleElement(target))) {
		return false;
	}
	return clickDomElement(target, allowHidden ? null : getElementCenterPoint(target));
};

const clickNativeNavigationTarget = (target) => activateNativeNavigationTarget(target);

const getNativeJumpDescriptor = (element) => normalizeComparableText([
	getElementDescriptor(element),
	element?.getAttribute?.('_nk'),
	element?.getAttribute?.('href'),
].join(' '));

const getNativeJumpText = (element) => normalizeComparableText(
	element?.getAttribute?.('title') || element?.textContent
);

const findNativeArtistJumpTarget = (artist) => {
	const artistName = normalizeComparableText(artist?.name);
	const artistId = normalizeComparableText(artist?.id);
	if (!artistName) {
		return null;
	}

	const viewSel = getRnpViewSelector();
	const candidates = sortElementsByPosition(
		Array.from(document.querySelectorAll('.author span, .author [_nk], .author .link, .author'))
			.filter((element) => (
				!element.closest(viewSel)
				&& isVisibleElement(element)
				&& normalizeText(element.textContent)
			))
	);
	const scoredTargets = new Map();

	for (const element of candidates) {
		const text = getNativeJumpText(element);
		const descriptor = getNativeJumpDescriptor(element);
		if (!text || (!text.includes(artistName) && !(artistId && descriptor.includes(artistId)))) {
			continue;
		}

		const target = element.matches?.('[_nk], .link, a, button, [role="button"]')
			? element
			: getNavigableAncestor(element, element.closest('.author') ?? document.body) ?? element;
		if (!target || target.closest?.(viewSel) || scoredTargets.has(target) || !isVisibleElement(target)) {
			continue;
		}

		const targetText = getNativeJumpText(target);
		const targetDescriptor = getNativeJumpDescriptor(target);
		let score = 0;
		if (targetText === artistName) {
			score += 30;
		} else if (text === artistName) {
			score += 24;
		} else if (targetText.includes(artistName) || text.includes(artistName)) {
			score += 10;
		}
		if (artistId && targetDescriptor.includes(artistId)) {
			score += 16;
		}
		if (target.matches?.('[_nk]')) {
			score += 10;
		}
		if (target.closest?.('.author')) {
			score += 8;
		}
		if (targetText.includes('/') || targetText.includes(',')) {
			score -= 8;
		}
		if (score > 0) {
			scoredTargets.set(target, score);
		}
	}

	return [...scoredTargets.entries()]
		.sort((first, second) => second[1] - first[1])
		.map(([target]) => target)[0] ?? null;
};

const findNativeArtistTarget = (artist) => {
	const pageJumpTarget = findNativeArtistJumpTarget(artist);
	if (pageJumpTarget) {
		return pageJumpTarget;
	}

	const footer = getVisibleNativeBottomBar();
	const artistName = normalizeComparableText(artist?.name);
	const artistId = normalizeComparableText(artist?.id);
	if (!footer || !artistName) {
		return null;
	}

	const footerMetaHost = footer.querySelector('.left, [class*="left"]') ?? footer;
	const scoredTargets = new Map();
	const elementCandidates = sortElementsByPosition(
		Array.from(footerMetaHost.querySelectorAll('a, button, [role="button"], span, div'))
			.filter((element) => isVisibleElement(element))
	);

	for (const element of elementCandidates) {
		const text = normalizeComparableText(element.textContent);
		if (!text || !text.includes(artistName)) {
			continue;
		}

		const target = getNavigableAncestor(element, footerMetaHost) ?? (element.matches?.(NATIVE_NAVIGABLE_SELECTOR) ? element : null);
		if (!target || scoredTargets.has(target) || !isVisibleElement(target)) {
			continue;
		}

		const descriptor = getElementDescriptor(target);
		const targetText = normalizeComparableText(target.textContent);
		const elementText = normalizeComparableText(element.textContent);
		let score = 0;
		if (artistId && descriptor.includes(artistId)) {
			score += 8;
		}
		if (/artist|\u6b4c\u624b/.test(descriptor)) {
			score += 6;
		}
		if (elementText === artistName) {
			score += 12;
		} else if (elementText.startsWith(artistName) || elementText.endsWith(artistName)) {
			score += 8;
		}
		if (targetText === artistName) {
			score += 10;
		} else if (targetText.includes(artistName)) {
			score += 4;
		}
		if (/[/,&]| feat\.| ft\.|、|，|,/.test(targetText)) {
			score -= 6;
		}
		if (target.tagName === 'A') {
			score += 2;
		}
		if (NATIVE_ARTIST_TARGET_EXCLUDE_PATTERN.test(descriptor)) {
			score -= 10;
		}
		if (score > 0) {
			scoredTargets.set(target, score);
		}
	}

	return [...scoredTargets.entries()]
		.sort((first, second) => second[1] - first[1])
		.map(([target]) => target)[0] ?? null;
};

const findNativeMoreButton = () => {
	const footer = getVisibleNativeBottomBar();
	if (!footer) {
		return null;
	}

	const viewSel = getRnpViewSelector();
	const buttonCandidates = sortElementsByPosition(
		Array.from(footer.querySelectorAll('button, a, [role="button"]'))
			.filter((element) => !element.closest(viewSel) && isVisibleElement(element))
	);
	const scoredButtons = buttonCandidates.map((button) => {
		const descriptor = getElementDescriptor(button);
		const rect = button.getBoundingClientRect?.() ?? { left: 0 };
		let score = rect.left / Math.max(window.innerWidth || 1, 1);
		if (NATIVE_MORE_BUTTON_PATTERN.test(descriptor)) {
			score += 8;
		}
		if (button.closest('.right, [class*="right"]')) {
			score += 2;
		}
		if (NATIVE_MORE_BUTTON_EXCLUDE_PATTERN.test(descriptor)) {
			score -= 10;
		}
		return { button, score };
	});

	return scoredButtons
		.sort((first, second) => second.score - first.score)
		.find(({ score }) => score > 0)?.button ?? null;
};

const findNativeAlbumMenuTarget = (album) => {
	const albumId = normalizeComparableText(album?.id);
	const albumName = normalizeComparableText(album?.name);
	const viewSel = getRnpViewSelector();
	const scoredTargets = new Map();
	const menuCandidates = sortElementsByPosition(
		Array.from(document.querySelectorAll('a, button, li, [role="button"], [role="menuitem"], [data-action], [tabindex]'))
			.filter((element) => (
				!element.closest(viewSel)
				&& !element.closest(NATIVE_BOTTOM_BAR_SELECTOR)
				&& isVisibleElement(element)
			))
	);

	for (const element of menuCandidates) {
		const target = getNavigableAncestor(element) ?? (element.matches?.(NATIVE_NAVIGABLE_SELECTOR) ? element : null);
		if (!target || scoredTargets.has(target) || !isVisibleElement(target)) {
			continue;
		}

		const descriptor = getElementDescriptor(target);
		const href = normalizeText(target.getAttribute?.('href'));
		const text = normalizeComparableText(target.textContent);
		let score = 0;
		if (albumId && descriptor.includes(albumId)) {
			score += 10;
		}
		if (albumName && text.includes(albumName)) {
			score += 7;
		}
		if (NATIVE_ALBUM_TARGET_PATTERN.test(descriptor)) {
			score += 6;
		}
		if (/album/.test(href.toLowerCase())) {
			score += 6;
		}
		if (target.closest('[role="menu"], .m-layer, .u-arrlay, [class*="menu"], [class*="popover"], [class*="dropdown"]')) {
			score += 2;
		}
		if (/artist|\u6b4c\u624b|playlist|queue|\u64ad\u653e\u5217\u8868/.test(descriptor)) {
			score -= 4;
		}
		if (score > 0) {
			scoredTargets.set(target, score);
		}
	}

	return [...scoredTargets.entries()]
		.sort((first, second) => second[1] - first[1])
		.map(([target]) => target)[0] ?? null;
};

const findNativeAlbumInfoTarget = (album) => {
	const albumId = normalizeComparableText(album?.id);
	const albumName = normalizeComparableText(album?.name);
	const viewSel = getRnpViewSelector();
	const candidates = Array.from(document.querySelectorAll([
		'li.info.album .link',
		'.info.album .link',
		'[class~="info"][class~="album"] .link',
		'.g-single [class*="album"] .link',
	].join(',')))
		.filter((element) => (
			!element.closest(viewSel)
			&& !element.closest(NATIVE_BOTTOM_BAR_SELECTOR)
		));
	const scoredTargets = candidates
		.map((element) => {
			const row = element.closest('li.info.album, .info.album, [class~="info"][class~="album"]');
			const descriptor = `${getElementDescriptor(element)} ${getElementDescriptor(row)}`;
			const text = normalizeComparableText(
				element.textContent
				|| element.getAttribute?.('title')
				|| element.getAttribute?.('aria-label')
			);
			let score = 0;
			if (albumName && text === albumName) {
				score += 16;
			} else if (albumName && text.includes(albumName)) {
				score += 10;
			}
			if (albumName && descriptor.includes(albumName)) {
				score += 4;
			}
			if (albumId && descriptor.includes(albumId)) {
				score += 6;
			}
			if (row) {
				score += 12;
			}
			if (/\u4e13\u8f91|album/.test(normalizeText(row?.textContent) || descriptor)) {
				score += 6;
			}
			if (element.closest('.g-single')) {
				score += 4;
			}
			if (element.closest('[data-rnp-hidden="true"]')) {
				score += 4;
			}
			if (/\blink\b/.test(element.className || '')) {
				score += 2;
			}
			if (/artist|\u6b4c\u624b|author|playlist|queue|\u64ad\u653e\u5217\u8868/.test(descriptor)) {
				score -= 12;
			}
			return { element, score };
		})
		.filter(({ score }) => score > 0)
		.sort((first, second) => second.score - first.score);

	return scoredTargets[0]?.element ?? null;
};

const waitForNativeMenu = (delay = 80) => new Promise((resolve) => {
	window.setTimeout(resolve, delay);
});

export const openArtistByName = (artist) => {
	const target = findNativeArtistTarget(artist);
	if (target && getNativeJumpText(target) === normalizeComparableText(artist?.name) && clickNativeNavigationTarget(target)) {
		return closeRnpLyricPageSoon();
	}
	return false;
};

export const openMoreFromNativeUI = () => {
	const moreButton = findNativeMoreButton();
	if (clickNativeNavigationTarget(moreButton)) {
		armCloseAfterNativeMenu();
		return true;
	}
	return false;
};

const openAlbumInfoTargetFromNativeUI = async (albumInfoTarget) => {
	if (!albumInfoTarget) {
		return false;
	}

	closeRnpLyricPage();
	await waitForNativeMenu(32);
	return clickNativeNavigationTarget(albumInfoTarget)
		|| activateNativeNavigationTarget(albumInfoTarget, { allowHidden: true });
};

export const openAlbumFromNativeUI = async (album) => {
	const albumInfoTarget = findNativeAlbumInfoTarget(album);
	if (await openAlbumInfoTargetFromNativeUI(albumInfoTarget)) {
		return true;
	}

	const moreButton = findNativeMoreButton();
	if (clickNativeNavigationTarget(moreButton)) {
		await waitForNativeMenu();
		const albumTarget = findNativeAlbumMenuTarget(album);
		if (clickNativeNavigationTarget(albumTarget)) {
			return closeRnpLyricPageSoon();
		}
	}
	return false;
};

export const appendLineLink = (container, label, { href = '', onNavigate = null, className = '' } = {}) => {
	const link = document.createElement('a');
	link.href = href || 'javascript:void(0)';
	if (className) {
		link.className = className;
	}
	const text = document.createElement('span');
	text.textContent = label;
	link.appendChild(text);
	if (href || typeof onNavigate === 'function') {
		let lastNavigationAt = 0;
		const triggerNavigation = () => {
			const now = Date.now();
			if (now - lastNavigationAt < 120) {
				return true;
			}
			lastNavigationAt = now;
			if (typeof onNavigate === 'function') {
				const handled = onNavigate();
				if (handled) {
					return handled;
				}
			}
			return href ? navigateWithinApp(href) : false;
		};
		link.addEventListener('click', (event) => {
			event.preventDefault();
			event.stopPropagation();
			triggerNavigation();
		});
		link.addEventListener('keydown', (event) => {
			if (event.key !== 'Enter' && event.key !== ' ') {
				return;
			}
			event.preventDefault();
			triggerNavigation();
		});
	}
	container.appendChild(link);
	return link;
};

export const findNativeBottomBarMetaTextArea = (bottomBar) => {
	if (!bottomBar) {
		return null;
	}

	const currentInfo = getCurrentPlayingInfo();
	const artistNames = currentInfo.artists
		.map((artist) => normalizeComparableText(artist?.name))
		.filter(Boolean);
	const titleText = normalizeComparableText(currentInfo.title);
	if (artistNames.length === 0) {
		return null;
	}

	const candidates = sortElementsByPosition(
		Array.from(bottomBar.querySelectorAll(NATIVE_BOTTOM_BAR_META_TEXT_AREA_SELECTOR)).filter((element) => (
			isVisibleElement(element)
			&& normalizeText(element.textContent)
			&& !element.querySelector('img, picture, video, canvas, [class*="cover"], [class*="vinyl"]')
		))
	);

	const scoreArtistArea = (element) => {
		const text = normalizeComparableText(element.textContent);
		if (!text) {
			return -Infinity;
		}

		let score = 0;
		for (const artistName of artistNames) {
			if (text === artistName) {
				score += 12;
			} else if (text.includes(artistName)) {
				score += 6;
			}
		}
		if (titleText && text.includes(titleText)) {
			score -= 10;
		}
		if (/[/,&]| feat\.| ft\.|、|，|,/.test(text)) {
			score += 1;
		}
		if (/artist|\u6b4c\u624b/.test(getElementDescriptor(element))) {
			score += 3;
		}
		return score;
	};

	const bestCandidate = candidates
		.map((element) => ({ element, score: scoreArtistArea(element) }))
		.sort((first, second) => second.score - first.score)[0];
	if (bestCandidate?.score > 0) {
		return bestCandidate.element;
	}

	const leftHost = bottomBar.querySelector('.left, [class*="left"]');
	if (!leftHost || !isVisibleElement(leftHost)) {
		return null;
	}

	const fallbackCandidates = sortElementsByPosition(
		Array.from(leftHost.querySelectorAll('a, span, p, div, strong, em')).filter((element) => (
			isVisibleElement(element)
			&& normalizeText(element.textContent)
			&& !element.querySelector('img, picture, video, canvas, [class*="cover"], [class*="vinyl"]')
		))
	);
	return fallbackCandidates
		.map((element) => ({ element, score: scoreArtistArea(element) }))
		.sort((first, second) => second.score - first.score)
		.find(({ score }) => score > 0)?.element ?? null;
};

export const isNativeBottomBarMetaTextTarget = (element, bottomBar) => {
	const resolvedElement = getEventTargetElement(element);
	if (!resolvedElement || !bottomBar?.contains?.(resolvedElement)) {
		return false;
	}
	if (resolvedElement.closest(NATIVE_BOTTOM_BAR_CONTROL_SELECTOR)) {
		return false;
	}
	const metaHost = resolvedElement.closest(NATIVE_BOTTOM_BAR_META_HOST_SELECTOR);
	if (!metaHost || !bottomBar.contains(metaHost)) {
		return false;
	}
	const artistArea = findNativeBottomBarMetaTextArea(bottomBar);
	if (!artistArea || (!artistArea.contains(resolvedElement) && !resolvedElement.contains?.(artistArea))) {
		return false;
	}
	const textCarrier = resolvedElement.closest('a, span, p, div, strong, em') ?? resolvedElement;
	const text = normalizeText(textCarrier.textContent || metaHost.textContent);
	if (!text) {
		return false;
	}
	const descriptor = `${getElementDescriptor(textCarrier)} ${getElementDescriptor(metaHost)}`;
	return !NATIVE_BOTTOM_BAR_META_TEXT_EXCLUDE_PATTERN.test(descriptor);
};

const getNativeMenuActionTarget = (element) => {
	const resolvedElement = getEventTargetElement(element);
	const viewSel = getRnpViewSelector();
	if (!resolvedElement || resolvedElement.closest?.(viewSel)) {
		return null;
	}

	const menuLayer = resolvedElement.closest?.(NATIVE_MENU_LAYER_SELECTOR);
	if (menuLayer && (!isVisibleElement(menuLayer) || menuLayer.closest(viewSel))) {
		return null;
	}

	const boundary = menuLayer ?? document.body;
	const actionTarget = resolvedElement.closest?.(NATIVE_MENU_ITEM_SELECTOR)
		?? getNavigableAncestor(resolvedElement, boundary)
		?? resolvedElement;
	if (!actionTarget || actionTarget === menuLayer || !isVisibleElement(actionTarget)) {
		return null;
	}
	if (actionTarget.closest?.(viewSel) || actionTarget.closest?.(NATIVE_BOTTOM_BAR_SELECTOR)) {
		return null;
	}

	const descriptor = getElementDescriptor(actionTarget);
	const text = normalizeText(actionTarget.textContent || actionTarget.getAttribute?.('aria-label') || actionTarget.getAttribute?.('title'));
	if (!text || /more|\u66f4\u591a/.test(descriptor)) {
		return null;
	}
	const normalizedText = normalizeComparableText(text);
	const normalizedDescriptor = normalizeComparableText(descriptor);
	const currentInfo = getCurrentPlayingInfo();
	const artistMatched = currentInfo.artists.some((artist) => {
		const name = normalizeComparableText(artist?.name);
		return name && (normalizedText.includes(name) || normalizedDescriptor.includes(name));
	});
	const albumName = normalizeComparableText(currentInfo.album?.name);
	const albumMatched = albumName && (normalizedText.includes(albumName) || normalizedDescriptor.includes(albumName));
	const speedMatched = NATIVE_MENU_SPEED_PATTERN.test(text.toLowerCase()) || /倍速|速度|speed|rate/.test(descriptor);
	const descriptorMatched = NATIVE_MENU_CLOSE_DESCRIPTOR_PATTERN.test(descriptor);
	if (!artistMatched && !albumMatched && !speedMatched && !descriptorMatched) {
		return null;
	}

	return actionTarget;
};

export const bindNativeMenuCloseInterceptor = () => {
	if (hasBoundNativeMenuCloseInterceptor) {
		return;
	}
	hasBoundNativeMenuCloseInterceptor = true;
	const handleNativeMenuCloseEvent = (event) => {
		if (!pendingCloseAfterNativeMenu) {
			return;
		}

		const pointTarget = getEventTargetElement(document.elementFromPoint?.(event.clientX ?? 0, event.clientY ?? 0));
		const actionTarget = getNativeMenuActionTarget(event.target) ?? getNativeMenuActionTarget(pointTarget);
		if (actionTarget) {
			disarmCloseAfterNativeMenu();
			window.setTimeout(() => {
				if (bridgeConfig.isRnpPageOpen()) {
					closeRnpLyricPage();
				}
			}, 0);
			return;
		}

		const activeMenuLayer = getActiveNativeMenuLayer();
		if (!activeMenuLayer || (!activeMenuLayer.contains(event.target) && !activeMenuLayer.contains(pointTarget))) {
			disarmCloseAfterNativeMenu();
		}
	};
	['pointerup', 'mouseup', 'click'].forEach((eventName) => {
		document.addEventListener(eventName, handleNativeMenuCloseEvent, true);
	});
};
