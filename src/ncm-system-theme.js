import {
	getSetting as defaultGetSetting,
	setSetting as defaultSetSetting,
} from './utils.js';

export const NCM_THEMES = ['light', 'red', 'dark', 'transparentglass'];

const KEY_ENABLED = 'ncm-auto-theme-enabled';
const KEY_LIGHT = 'ncm-auto-theme-light';
const KEY_DARK = 'ncm-auto-theme-dark';

const CARD_ID = 'rnp-ncm-sys-theme-card';
const STYLE_ID = 'rnp-ncm-sys-theme-style';

const DEFAULT_CONFIG = {
	enabled: false,
	lightTheme: 'light',
	darkTheme: 'dark',
};

const LIGHT_OPTIONS = [
	['light', '默认'],
	['red', '经典红'],
	['dark', '酷炫黑'],
	['transparentglass', '透明'],
];

const DARK_OPTIONS = [
	['dark', '酷炫黑'],
	['light', '默认'],
	['red', '经典红'],
	['transparentglass', '透明'],
];

function sanitizeConfig(raw) {
	return {
		enabled: raw?.enabled === true,
		lightTheme: NCM_THEMES.includes(raw?.lightTheme) ? raw.lightTheme : DEFAULT_CONFIG.lightTheme,
		darkTheme: NCM_THEMES.includes(raw?.darkTheme) ? raw.darkTheme : DEFAULT_CONFIG.darkTheme,
	};
}

function defaultGetThemeContext() {
	const root = typeof document !== 'undefined' ? document.getElementById('root') : null;
	const fiber = root?._reactRootContainer?._internalRoot?.current;
	if (!fiber) return null;
	const stack = [fiber];
	const visited = new Set();
	let steps = 0;
	while (stack.length > 0 && steps++ < 6000) {
		const cur = stack.pop();
		if (!cur || visited.has(cur)) continue;
		visited.add(cur);
		const value = cur.memoizedProps?.value;
		if (
			value &&
			typeof value === 'object' &&
			typeof value.toggleTheme === 'function' &&
			typeof value.theme === 'string'
		) {
			return value;
		}
		if (cur.child) stack.push(cur.child);
		if (cur.sibling) stack.push(cur.sibling);
	}
	return null;
}

export function createNcmSystemThemeController({
	getSetting = defaultGetSetting,
	setSetting = defaultSetSetting,
	getThemeContext = defaultGetThemeContext,
	matchMedia = typeof globalThis.matchMedia === 'function'
		? (q) => globalThis.matchMedia(q)
		: null,
} = {}) {
	let config = { ...DEFAULT_CONFIG };
	let mql = null;
	let retryTimer = 0;
	let disposed = false;
	const listeners = new Set();

	const getSystemDark = () => Boolean(mql?.matches);

	const getConfig = () => ({
		...config,
		systemDark: getSystemDark(),
	});

	const notify = () => {
		const snapshot = getConfig();
		for (const fn of [...listeners]) {
			try {
				fn(snapshot);
			} catch (err) {
				console.error('[RefinedNowPlayingNext] ncmSystemTheme listener error:', err);
			}
		}
	};

	const loadConfig = () => {
		try {
			return sanitizeConfig({
				enabled: getSetting(KEY_ENABLED, false) === true,
				lightTheme: getSetting(KEY_LIGHT, DEFAULT_CONFIG.lightTheme),
				darkTheme: getSetting(KEY_DARK, DEFAULT_CONFIG.darkTheme),
			});
		} catch {
			return { ...DEFAULT_CONFIG };
		}
	};

	const applyNow = () => {
		if (disposed || !config.enabled) return false;
		const target = getSystemDark() ? config.darkTheme : config.lightTheme;
		let ctx = null;
		try {
			ctx = getThemeContext();
		} catch {
			ctx = null;
		}
		if (!ctx || typeof ctx.toggleTheme !== 'function') return false;
		if (ctx.theme !== target) {
			ctx.toggleTheme(target);
		}
		return true;
	};

	const scheduleApplyRetry = (remaining = 10) => {
		clearTimeout(retryTimer);
		retryTimer = 0;
		if (disposed || !config.enabled) return;
		if (applyNow() || remaining <= 0) return;
		retryTimer = setTimeout(() => {
			retryTimer = 0;
			scheduleApplyRetry(remaining - 1);
		}, 400);
	};

	const onSchemeChange = () => {
		if (disposed) return;
		if (config.enabled) scheduleApplyRetry(5);
		notify();
	};

	const bindMediaQuery = () => {
		if (mql || typeof matchMedia !== 'function') return;
		try {
			mql = matchMedia('(prefers-color-scheme: dark)');
		} catch {
			mql = null;
			return;
		}
		if (!mql) return;
		if (typeof mql.addEventListener === 'function') {
			mql.addEventListener('change', onSchemeChange);
		} else if (typeof mql.addListener === 'function') {
			mql.addListener(onSchemeChange);
		}
	};

	const init = () => {
		if (disposed) return getConfig();
		bindMediaQuery();
		config = loadConfig();
		if (config.enabled) scheduleApplyRetry(10);
		notify();
		return getConfig();
	};

	const updateConfig = (patch = {}) => {
		config = sanitizeConfig({ ...config, ...patch });
		try {
			setSetting(KEY_ENABLED, String(config.enabled));
			setSetting(KEY_LIGHT, config.lightTheme);
			setSetting(KEY_DARK, config.darkTheme);
		} catch (err) {
			console.error('[RefinedNowPlayingNext] failed to save ncmSystemTheme config:', err);
		}
		if (config.enabled) scheduleApplyRetry(5);
		else {
			clearTimeout(retryTimer);
			retryTimer = 0;
		}
		const snapshot = getConfig();
		notify();
		return snapshot;
	};

	const subscribe = (fn) => {
		if (typeof fn !== 'function') return () => {};
		listeners.add(fn);
		return () => listeners.delete(fn);
	};

	const dispose = () => {
		disposed = true;
		clearTimeout(retryTimer);
		retryTimer = 0;
		if (mql) {
			if (typeof mql.removeEventListener === 'function') {
				mql.removeEventListener('change', onSchemeChange);
			} else if (typeof mql.removeListener === 'function') {
				mql.removeListener(onSchemeChange);
			}
			mql = null;
		}
		listeners.clear();
	};

	return {
		init,
		applyNow,
		getConfig,
		getSystemDark,
		updateConfig,
		subscribe,
		dispose,
	};
}

function ensureStyle() {
	if (document.getElementById(STYLE_ID)) return;
	const style = document.createElement('style');
	style.id = STYLE_ID;
	style.textContent = `
		#${CARD_ID} {
			margin: 0 0 18px 0;
			padding: 14px 18px;
			border-radius: 12px;
			border: 1px solid var(--colorBlack10, rgba(40,50,72,0.1));
			background: var(--colorBlack12, rgba(40,50,72,0.03));
			display: flex;
			flex-direction: column;
			gap: 12px;
			color: var(--colorBlack1, #283248);
			font-family: inherit;
		}
		#${CARD_ID} .rnp-ncm-st-head {
			display: flex;
			align-items: center;
			justify-content: space-between;
			gap: 12px;
		}
		#${CARD_ID} .rnp-ncm-st-title-wrap {
			display: flex;
			align-items: center;
			gap: 10px;
			flex-wrap: wrap;
		}
		#${CARD_ID} .rnp-ncm-st-title {
			font-size: 14px;
			font-weight: 600;
			color: var(--colorBlack1, #283248);
		}
		#${CARD_ID} .rnp-ncm-st-badge {
			font-size: 12px;
			padding: 2px 8px;
			border-radius: 999px;
			background: var(--colorBlack11, rgba(40,50,72,0.06));
			color: var(--colorBlack4, rgba(40,50,72,0.7));
		}
		#${CARD_ID} .rnp-ncm-st-switch {
			position: relative;
			width: 40px;
			height: 22px;
			border-radius: 999px;
			border: none;
			padding: 0;
			cursor: pointer;
			background: var(--colorBlack9, rgba(40,50,72,0.25));
			transition: background 180ms ease;
			flex: none;
		}
		#${CARD_ID} .rnp-ncm-st-switch::after {
			content: "";
			position: absolute;
			top: 2px;
			left: 2px;
			width: 18px;
			height: 18px;
			border-radius: 50%;
			background: #fff;
			box-shadow: 0 1px 3px rgba(0,0,0,0.22);
			transition: transform 180ms ease;
		}
		#${CARD_ID} .rnp-ncm-st-switch[aria-checked="true"] {
			background: var(--colorPrimary1, #ff3a3a);
		}
		#${CARD_ID} .rnp-ncm-st-switch[aria-checked="true"]::after {
			transform: translateX(18px);
		}
		#${CARD_ID} .rnp-ncm-st-rows {
			display: flex;
			flex-wrap: wrap;
			align-items: center;
			gap: 10px 24px;
			transition: opacity 180ms ease;
		}
		#${CARD_ID}[data-enabled="false"] .rnp-ncm-st-rows {
			opacity: 0.55;
		}
		#${CARD_ID} .rnp-ncm-st-group {
			display: flex;
			align-items: center;
			gap: 8px;
		}
		#${CARD_ID} .rnp-ncm-st-label {
			font-size: 12.5px;
			color: var(--colorBlack4, rgba(40,50,72,0.7));
			white-space: nowrap;
		}
		#${CARD_ID} .rnp-ncm-st-pills {
			display: flex;
			align-items: center;
			gap: 6px;
		}
		#${CARD_ID} .rnp-ncm-st-pill {
			height: 26px;
			padding: 0 11px;
			border-radius: 999px;
			border: 1px solid var(--colorBlack10, rgba(40,50,72,0.1));
			background: transparent;
			color: var(--colorBlack3, rgba(40,50,72,0.8));
			font-size: 12px;
			cursor: pointer;
			transition: all 150ms ease;
		}
		#${CARD_ID} .rnp-ncm-st-pill:hover {
			border-color: var(--colorPrimary4, rgba(255,58,58,0.6));
			color: var(--colorPrimary1, #ff3a3a);
		}
		#${CARD_ID} .rnp-ncm-st-pill[aria-pressed="true"] {
			border-color: var(--colorPrimary1, #ff3a3a);
			background: var(--colorPrimary7, rgba(255,58,58,0.1));
			color: var(--colorPrimary1, #ff3a3a);
			font-weight: 600;
		}
	`;
	document.head.appendChild(style);
}

function buildPills(field, options) {
	const wrap = document.createElement('div');
	wrap.className = 'rnp-ncm-st-pills';
	for (const [value, label] of options) {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'rnp-ncm-st-pill';
		btn.dataset.field = field;
		btn.dataset.value = value;
		btn.textContent = label;
		btn.setAttribute('aria-pressed', 'false');
		wrap.appendChild(btn);
	}
	return wrap;
}

function syncCard(card, controller) {
	const cfg = controller.getConfig();
	card.dataset.enabled = String(cfg.enabled);
	const badge = card.querySelector('.rnp-ncm-st-badge');
	if (badge) badge.textContent = cfg.systemDark ? '当前系统：深色' : '当前系统：浅色';
	const sw = card.querySelector('.rnp-ncm-st-switch');
	if (sw) sw.setAttribute('aria-checked', String(cfg.enabled));
	const pills = card.querySelectorAll('.rnp-ncm-st-pill');
	for (const btn of pills) {
		const active = btn.dataset.field === 'lightTheme'
			? cfg.lightTheme === btn.dataset.value
			: cfg.darkTheme === btn.dataset.value;
		btn.setAttribute('aria-pressed', String(active));
	}
}

function createCard(controller) {
	const card = document.createElement('div');
	card.id = CARD_ID;

	const head = document.createElement('div');
	head.className = 'rnp-ncm-st-head';

	const titleWrap = document.createElement('div');
	titleWrap.className = 'rnp-ncm-st-title-wrap';
	const title = document.createElement('span');
	title.className = 'rnp-ncm-st-title';
	title.textContent = '跟随系统深浅色切换主题';
	const badge = document.createElement('span');
	badge.className = 'rnp-ncm-st-badge';
	titleWrap.append(title, badge);

	const sw = document.createElement('button');
	sw.type = 'button';
	sw.className = 'rnp-ncm-st-switch';
	sw.setAttribute('role', 'switch');
	sw.setAttribute('aria-label', '跟随系统深浅色切换主题');
	sw.setAttribute('aria-checked', 'false');
	sw.addEventListener('click', () => {
		controller.updateConfig({ enabled: !controller.getConfig().enabled });
	});

	head.append(titleWrap, sw);

	const rows = document.createElement('div');
	rows.className = 'rnp-ncm-st-rows';

	const lightGroup = document.createElement('div');
	lightGroup.className = 'rnp-ncm-st-group';
	const lightLabel = document.createElement('span');
	lightLabel.className = 'rnp-ncm-st-label';
	lightLabel.textContent = '系统浅色时';
	lightGroup.append(lightLabel, buildPills('lightTheme', LIGHT_OPTIONS));

	const darkGroup = document.createElement('div');
	darkGroup.className = 'rnp-ncm-st-group';
	const darkLabel = document.createElement('span');
	darkLabel.className = 'rnp-ncm-st-label';
	darkLabel.textContent = '系统深色时';
	darkGroup.append(darkLabel, buildPills('darkTheme', DARK_OPTIONS));

	rows.append(lightGroup, darkGroup);

	card.addEventListener('click', (e) => {
		const btn = e.target.closest('.rnp-ncm-st-pill');
		if (!btn) return;
		const { field, value } = btn.dataset;
		if (field === 'lightTheme' || field === 'darkTheme') {
			controller.updateConfig({ [field]: value });
		}
	});

	card.append(head, rows);
	syncCard(card, controller);
	return card;
}

export function initNcmSystemTheme() {
	ensureStyle();
	const controller = createNcmSystemThemeController();
	controller.init();

	const ensureCard = () => {
		const grid = document.querySelector('.offical-card-grid');
		if (!grid) return;
		const officialWrapper = grid.closest('[class*="OfficialWrapper_"]') || grid;
		const container = officialWrapper.parentElement;
		if (!container) return;
		const existing = document.getElementById(CARD_ID);
		if (existing && existing.parentElement === container && existing.nextElementSibling === officialWrapper) {
			syncCard(existing, controller);
			return;
		}
		if (existing) existing.remove();
		container.insertBefore(createCard(controller), officialWrapper);
	};

	ensureCard();
	const unsub = controller.subscribe(() => {
		const card = document.getElementById(CARD_ID);
		if (card) syncCard(card, controller);
	});
	const observer = new MutationObserver(() => ensureCard());
	observer.observe(document.body, { childList: true, subtree: true });

	return () => {
		observer.disconnect();
		unsub();
		document.getElementById(CARD_ID)?.remove();
		controller.dispose();
	};
}
