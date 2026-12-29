import {
	getCurrentProgressFromDom,
	getCurrentVolumeFromPlayer,
	getFavoriteButton,
	getPlayerButton,
	getPlayingState,
	isCurrentSongLiked,
	isPlayerPlaying,
	isWindowMaximized,
	jumpToAdjacentTrack,
	maximizeWindow,
	minimizeWindow,
	seekPlayingPosition,
	setPlayerVolume,
} from './ncm-compat.js';
import {
	INTERACTIVE_WINDOW_CONTROL_SELECTOR,
	clickDomElement,
	getElementCenterPoint,
	getElementDescriptor,
	getInteractiveWindowControlAncestor,
	isVisibleElement,
	sortElementsByPosition,
} from './native-bridge.js';

const NATIVE_WINDOW_CONTROL_SELECTOR = '.m-winctrl';
const WINDOW_CONTROL_LABEL_PATTERNS = {
	minimize: /min|small|hide|minimize|\u6700\u5c0f/,
	maximize: /max|restore|zoom|expand|maximize|\u6700\u5927|\u8fd8\u539f|\u7f29\u653e/,
	close: /close|exit|quit|shutdown|\u5173\u95ed/,
};

let controlsConfig = {
	rnpViewId: 'rnp-view',
	rnpPageOpenClass: 'rnp-lyric-page-open',
	onBeforeResize: () => {},
};

let fullScreenClockTimer = 0;
let shortcutToastTimer = 0;
let lastNonZeroVolume = 0.5;
let hasBoundKeyboardShortcuts = false;
let hasBoundFullScreenChange = false;

const formatShortcutClock = (seconds) => {
	const total = Math.max(0, Math.floor(Number(seconds) || 0));
	const minutes = Math.floor(total / 60);
	const secs = total % 60;
	return `${minutes}:${String(secs).padStart(2, '0')}`;
};

const showShortcutToast = (text) => {
	if (
		!document.body.classList.contains('presentation-mode')
		&& !document.body.classList.contains('hide-player-controls')
	) {
		return;
	}
	const view = document.getElementById(controlsConfig.rnpViewId);
	if (!view) {
		return;
	}
	let toast = view.querySelector('.rnp-shortcut-toast');
	if (!toast) {
		toast = document.createElement('div');
		toast.className = 'rnp-shortcut-toast';
		toast.setAttribute('aria-live', 'polite');
		view.appendChild(toast);
	}
	toast.textContent = text;
	toast.classList.add('is-visible');
	if (shortcutToastTimer) {
		window.clearTimeout(shortcutToastTimer);
	}
	shortcutToastTimer = window.setTimeout(() => {
		shortcutToastTimer = 0;
		toast.classList.remove('is-visible');
	}, 1100);
};

export const configureWindowControls = (config = {}) => {
	controlsConfig = {
		...controlsConfig,
		...config,
	};
	if (!hasBoundFullScreenChange) {
		hasBoundFullScreenChange = true;
		document.addEventListener('fullscreenchange', () => {
			const active = document.fullscreenElement === document.documentElement;
			if (!document.body.classList.contains('rnp-full-screen') &&
				!(active && document.body.classList.contains(controlsConfig.rnpPageOpenClass))) return;
			applyFullScreenState(active);
		});
	}
};

const getRnpViewSelector = () => `#${controlsConfig.rnpViewId}`;

const isWindowControlGroupLeftAnchored = (group) => {
	const rect = group?.getBoundingClientRect?.();
	if (!rect) {
		return false;
	}
	return rect.left < (window.innerWidth / 2);
};

const getNativeWindowControlButtons = (group = getNativeWindowControlGroup()) => {
	if (!group) {
		return [];
	}

	const uniqueTargets = new Set();
	const candidates = [
		...Array.from(group.querySelectorAll(INTERACTIVE_WINDOW_CONTROL_SELECTOR)),
		...Array.from(group.children).filter((child) => child instanceof HTMLElement),
	];
	for (const candidate of candidates) {
		const resolvedTarget = getInteractiveWindowControlAncestor(candidate, group) ?? candidate;
		if (resolvedTarget instanceof HTMLElement && isVisibleElement(resolvedTarget)) {
			uniqueTargets.add(resolvedTarget);
		}
	}

	return sortElementsByPosition(Array.from(uniqueTargets));
};

const getNativeWindowControlGroup = () => {
	const viewSel = getRnpViewSelector();
	const groups = Array.from(document.querySelectorAll(NATIVE_WINDOW_CONTROL_SELECTOR))
		.filter((group) => !group.closest(viewSel) && isVisibleElement(group))
		.map((group) => ({
			group,
			buttons: getNativeWindowControlButtons(group),
		}))
		.filter(({ buttons }) => buttons.length >= 2)
		.sort((first, second) => {
			const firstRect = first.group.getBoundingClientRect();
			const secondRect = second.group.getBoundingClientRect();
			if (Math.abs(firstRect.top - secondRect.top) > 2) {
				return firstRect.top - secondRect.top;
			}
			if (first.buttons.length !== second.buttons.length) {
				return Math.abs(first.buttons.length - 3) - Math.abs(second.buttons.length - 3);
			}
			return secondRect.right - firstRect.right;
		});
	return groups[0]?.group ?? null;
};

const getPrimaryWindowControlButtons = (group = getNativeWindowControlGroup(), buttons = getNativeWindowControlButtons(group)) => {
	if (buttons.length <= 3) {
		return buttons;
	}

	const orderedButtons = sortElementsByPosition(buttons);
	return isWindowControlGroupLeftAnchored(group)
		? orderedButtons.slice(0, 3)
		: orderedButtons.slice(-3);
};

const getWindowControlSlotPoint = (group, action) => {
	const rect = group?.getBoundingClientRect?.();
	if (!rect) {
		return null;
	}

	const isLeftAnchored = isWindowControlGroupLeftAnchored(group);
	const order = isLeftAnchored
		? ['close', 'minimize', 'maximize']
		: ['minimize', 'maximize', 'close'];
	const index = Math.max(order.indexOf(action), 0);
	return {
		clientX: rect.left + (rect.width * ((index * 2) + 1)) / (order.length * 2),
		clientY: rect.top + (rect.height / 2),
	};
};

const getNativeWindowControlButton = (action) => {
	const group = getNativeWindowControlGroup();
	const buttons = getNativeWindowControlButtons(group);
	if (buttons.length === 0) {
		return null;
	}

	const labelledButton = buttons.find((button) => WINDOW_CONTROL_LABEL_PATTERNS[action]?.test(getElementDescriptor(button)));
	if (labelledButton) {
		return labelledButton;
	}

	const primaryButtons = getPrimaryWindowControlButtons(group, buttons);
	if (primaryButtons.length >= 3) {
		const orderedButtons = [...primaryButtons].sort((first, second) => {
			const firstRect = first.getBoundingClientRect();
			const secondRect = second.getBoundingClientRect();
			return firstRect.left - secondRect.left;
		});
		if (isWindowControlGroupLeftAnchored(group)) {
			switch (action) {
				case 'close':
					return orderedButtons[0] ?? null;
				case 'minimize':
					return orderedButtons[1] ?? orderedButtons[0] ?? null;
				case 'maximize':
					return orderedButtons[2] ?? orderedButtons[orderedButtons.length - 1] ?? null;
				default:
					break;
			}
		} else {
			switch (action) {
				case 'minimize':
					return orderedButtons[0] ?? null;
				case 'maximize':
					return orderedButtons[1] ?? orderedButtons[0] ?? null;
				case 'close':
					return orderedButtons[orderedButtons.length - 1] ?? null;
				default:
					break;
			}
		}
	}

	if (action === 'minimize') return null;
	const slotPoint = getWindowControlSlotPoint(group, action);
	if (slotPoint) {
		const nearestButton = [...buttons].sort((first, second) => {
			const firstPoint = getElementCenterPoint(first);
			const secondPoint = getElementCenterPoint(second);
			const firstDistance = Math.hypot((firstPoint.clientX ?? 0) - slotPoint.clientX, (firstPoint.clientY ?? 0) - slotPoint.clientY);
			const secondDistance = Math.hypot((secondPoint.clientX ?? 0) - slotPoint.clientX, (secondPoint.clientY ?? 0) - slotPoint.clientY);
			return firstDistance - secondDistance;
		})[0];
		if (nearestButton) {
			return nearestButton;
		}
	}

	switch (action) {
		case 'minimize':
			return buttons[0] ?? null;
		case 'maximize':
			return buttons[Math.max(buttons.length - 2, 1)] ?? buttons[1] ?? null;
		case 'close':
			return buttons[buttons.length - 1] ?? null;
		default:
			return null;
	}
};

const findNativeWindowControlBySelector = (selector) => {
	const viewSel = getRnpViewSelector();
	return Array.from(document.querySelectorAll(selector)).find((element) => !element.closest(viewSel)) ?? null;
};

export const triggerNativeWindowAction = (action) => {
	if (action === 'minimize') {
		if (minimizeWindow()) {
			return true;
		}
		const nativeMinimizeButton = findNativeWindowControlBySelector(
			'.cmd-icon-minimize, [aria-label="minimize"], [title="最小化"]'
		) ?? getNativeWindowControlButton('minimize');
		if (nativeMinimizeButton && typeof nativeMinimizeButton.click === 'function') {
			nativeMinimizeButton.click();
			return true;
		}
		return false;
	}
	if (action === 'maximize') {
		if (maximizeWindow()) {
			return true;
		}
		const nativeMaximizeButton = findNativeWindowControlBySelector(
			'.cmd-icon-maximize, .cmd-icon-unmaximize, .cmd-icon-restore, [aria-label="maximize"], [aria-label="unmaximize"], [aria-label="restore"], [title="最大化"], [title="向下还原"], [title="还原"]'
		) ?? getNativeWindowControlButton('maximize');
		if (nativeMaximizeButton && typeof nativeMaximizeButton.click === 'function') {
			nativeMaximizeButton.click();
			return true;
		}
		return false;
	}

	const target = getNativeWindowControlButton(action);
	if (target && clickDomElement(target, getElementCenterPoint(target))) {
		return true;
	}

	const group = getNativeWindowControlGroup();
	const slotPoint = getWindowControlSlotPoint(group, action);
	if (group && slotPoint && clickDomElement(group, slotPoint)) {
		return true;
	}
	if (action === 'close' && typeof window.close === 'function') {
		window.close();
		return true;
	}
	return false;
};

export const dragRnpWindow = () => {
	if (typeof channel?.call === 'function') {
		channel.call('winhelper.dragWindow', () => {}, []);
		return true;
	}
	if (window.legacyNativeCmder?._envAdapter?.callAdapter) {
		window.legacyNativeCmder._envAdapter.callAdapter('winhelper.dragWindow', () => {}, []);
		return true;
	}
	return false;
};

export const isRnpFullScreen = () => Boolean(
	document.fullscreenElement || document.body.classList.contains('rnp-full-screen')
);

export const syncRnpWindowControlState = () => {
	const viewSel = getRnpViewSelector();
	const maximizeButton = document.querySelector(`${viewSel} .rnp-window-tool-maximize`);
	if (maximizeButton) {
		const isMaximized = isWindowMaximized();
		const maximizeLabel = isMaximized ? '向下还原' : '最大化';
		maximizeButton.classList.toggle('is-active', isMaximized);
		maximizeButton.title = maximizeLabel;
		maximizeButton.setAttribute('aria-label', maximizeLabel);
	}
	const fullScreenButton = document.querySelector(`${viewSel} .rnp-window-tool-fullscreen`);
	if (!fullScreenButton) {
		return;
	}
	const isFullScreen = isRnpFullScreen();
	fullScreenButton.classList.toggle('is-active', isFullScreen);
	fullScreenButton.title = isFullScreen ? '退出全屏' : '全屏';
	fullScreenButton.setAttribute('aria-label', isFullScreen ? '退出全屏' : '全屏');
};

const updateFullScreenClock = () => {
	if (document.hidden || !document.body.classList.contains('rnp-full-screen')) {
		return;
	}
	const fullScreenClock = document.querySelector('.rnp-full-screen-clock');
	if (!fullScreenClock) {
		return;
	}
	const currentTime = new Date();
	const hours = String(currentTime.getHours()).padStart(2, '0');
	const minutes = String(currentTime.getMinutes()).padStart(2, '0');
	const nextText = `${hours}:${minutes}`;
	if (fullScreenClock.textContent !== nextText) {
		fullScreenClock.textContent = nextText;
	}
};

export const applyFullScreenState = (active) => {
	document.documentElement.classList.toggle('rnp-full-screen', active);
	document.body.classList.toggle('rnp-full-screen', active);
	if (loadedPlugins['RoundCornerNCM']) {
		betterncm.app.setRoundedCorner(!active);
	}
	if (active) {
		updateFullScreenClock();
		if (!fullScreenClockTimer) {
			fullScreenClockTimer = window.setInterval(updateFullScreenClock, 5000);
		}
	} else if (fullScreenClockTimer) {
		window.clearInterval(fullScreenClockTimer);
		fullScreenClockTimer = 0;
	}
	syncRnpWindowControlState();
};

const callNativeWinHelper = (method, args = [], timeout = 400) => new Promise((resolve) => {
	if (typeof channel === 'undefined' || typeof channel?.call !== 'function') {
		resolve({ ok: false });
		return;
	}
	let settled = false;
	const finish = (result) => {
		if (!settled) {
			settled = true;
			resolve(result);
		}
	};
	const timer = window.setTimeout(() => finish({ ok: false }), timeout);
	try {
		channel.call(method, (value) => {
			window.clearTimeout(timer);
			finish({ ok: true, value });
		}, args);
	} catch {
		window.clearTimeout(timer);
		finish({ ok: false });
	}
});

export const toggleFullScreen = async (force = null) => {
	try {
		controlsConfig.onBeforeResize?.();
		const nativeState = await callNativeWinHelper('winhelper.isWindowFullScreen');
		if (nativeState.ok && typeof nativeState.value === 'boolean') {
			const current = nativeState.value;
			const target = force === null ? !current : Boolean(force);
			if (target !== current) {
				await callNativeWinHelper('winhelper.setWindowFullScreen', [target]);
			}
			applyFullScreenState(target);
			return;
		}
		if (!document.fullscreenElement && force !== false) {
			await document.documentElement.requestFullscreen();
		} else if (document.fullscreenElement && force !== true) {
			await document.exitFullscreen();
		}
	} catch (error) {
		console.warn('Failed to toggle fullscreen', error);
	}
};

export const addFullScreenClock = () => {
	if (document.querySelector('.rnp-full-screen-clock')) {
		updateFullScreenClock();
		return;
	}
	const fullScreenClock = document.createElement('div');
	fullScreenClock.classList.add('rnp-full-screen-clock');
	document.body.appendChild(fullScreenClock);
	updateFullScreenClock();
};

export const bindWindowKeyboardShortcuts = () => {
	if (hasBoundKeyboardShortcuts) {
		return;
	}
	hasBoundKeyboardShortcuts = true;
	document.addEventListener('keydown', (event) => {
		if (event.key === 'Escape' && document.body.classList.contains('rnp-full-screen')) {
			void toggleFullScreen(false);
			return;
		}
		if (document.hidden || !document.body.classList.contains(controlsConfig.rnpPageOpenClass)) {
			return;
		}
		if (event.ctrlKey || event.altKey || event.metaKey) {
			return;
		}
		const target = event.target;
		const tagName = target?.tagName?.toUpperCase?.() || '';
		if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT' || target?.isContentEditable) {
			return;
		}
		if (event.code === 'Space') {
			if (tagName === 'BUTTON' || tagName === 'A') {
				return;
			}
			const wasPlaying = isPlayerPlaying();
			event.preventDefault();
			getPlayerButton()?.click();
			showShortcutToast(wasPlaying ? '已暂停' : '继续播放');
			return;
		}
		if ((event.code === 'ArrowLeft' || event.code === 'ArrowRight') && event.shiftKey) {
			event.preventDefault();
			const direction = event.code === 'ArrowRight' ? 1 : -1;
			document.dispatchEvent(new CustomEvent('rnp-track-direction', { detail: { direction } }));
			jumpToAdjacentTrack(direction > 0 ? 'next' : 'previous');
			showShortcutToast(direction > 0 ? '下一首' : '上一首');
			return;
		}
		if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
			const playingState = getPlayingState();
			const rawDuration = Number(playingState?.resource?.duration ?? playingState?.duration ?? 0);
			const duration = Number.isFinite(rawDuration) && rawDuration > 0
				? (rawDuration > 1000 ? rawDuration / 1000 : rawDuration)
				: 0;
			const domProgress = getCurrentProgressFromDom(duration);
			const fallbackProgress = Number(playingState?.playingPosition ?? 0);
			const current = Number.isFinite(domProgress) && domProgress !== null
				? domProgress
				: (Number.isFinite(fallbackProgress) ? fallbackProgress : 0);
			const delta = event.code === 'ArrowRight' ? 5 : -5;
			const next = Math.max(0, duration > 0 ? Math.min(duration, current + delta) : current + delta);
			event.preventDefault();
			seekPlayingPosition(next);
			showShortcutToast(`${delta > 0 ? '快进 5s' : '快退 5s'} · ${formatShortcutClock(next)}`);
			return;
		}
		if (event.code === 'ArrowUp' || event.code === 'ArrowDown') {
			const currentVolume = getCurrentVolumeFromPlayer() ?? 0.5;
			const delta = event.code === 'ArrowUp' ? 0.05 : -0.05;
			const nextVolume = Math.max(0, Math.min(1, Math.round((currentVolume + delta) * 100) / 100));
			event.preventDefault();
			setPlayerVolume(nextVolume);
			showShortcutToast(`音量 ${Math.round(nextVolume * 100)}%`);
			return;
		}
		if (event.code === 'KeyM') {
			event.preventDefault();
			const currentVolume = getCurrentVolumeFromPlayer() ?? 0.5;
			if (currentVolume > 0.001) {
				lastNonZeroVolume = currentVolume;
				setPlayerVolume(0);
				showShortcutToast('已静音');
			} else {
				const nextVolume = lastNonZeroVolume > 0.001 ? lastNonZeroVolume : 0.5;
				setPlayerVolume(nextVolume);
				showShortcutToast(`取消静音 · ${Math.round(nextVolume * 100)}%`);
			}
			return;
		}
		if (event.code === 'KeyL') {
			event.preventDefault();
			const wasLiked = isCurrentSongLiked();
			getFavoriteButton()?.click();
			showShortcutToast(wasLiked ? '已取消喜欢' : '已喜欢');
			return;
		}
		if (event.code === 'KeyF') {
			event.preventDefault();
			showShortcutToast(isRnpFullScreen() ? '退出全屏' : '进入全屏');
			void toggleFullScreen();
		}
	});
};
