export const RNP_LAYOUT_TRANSITION_SELECTORS = [
	'.g-single-track .g-singlec-ct .n-single .sd',
	'.g-single-track .content',
	'.g-single-track .g-singlec-ct .n-single .mn .head .inf .title',
	'.g-single-track .g-singlec-ct .n-single .mn .head .inf .info .alias',
	'.g-single-track .g-singlec-ct .n-single .mn .head .inf .info ul',
	'.rnp-cover-favorite-host',
	'.rnp-v3-controls-host',
	'.g-single-track .g-singlec-ct .lyric',
	'.rnp-lyrics-line:not(.rnp-lyrics-line-placeholder)',
	'.rnp-contributors',
	'.rnp-mini-song-info',
	'.rnp-window-tools',
	'.rnp-window-tool-settings',
	'.rnp-window-tool-minimize',
	'.rnp-window-tool-maximize',
	'.rnp-window-tool-plugin-close',
	'.rnp-window-tool-fullscreen',
];

const EXIT_GHOST_SELECTORS = [
	'.rnp-v3-controls-host',
	'.rnp-cover-favorite-host',
	'.alias',
	'.rnp-mini-song-info',
];

const MOVE_THRESHOLD_PX = 0.5;
const MOVE_DURATION_MS = 420;
const ENTER_DURATION_MS = 320;
const EXIT_DURATION_MS = 220;
const FLIP_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
const MEASURING_CLASS = 'rnp-layout-measuring';
const EXIT_GHOST_CLASS = 'rnp-flip-exit-ghost';

const activeAnimations = new WeakMap();
const activeExitGhosts = new Set();

const isRectVisible = (rect) => Boolean(rect && rect.width > 0 && rect.height > 0);

/**
 * Pure FLIP delta calculator.
 * Expects entries ordered parent-before-child.
 */
export const computeFlipDeltas = (entries = []) => {
	const parentByEl = new Map();
	const totalByEl = new Map();
	const results = [];

	for (const entry of entries) {
		if (!entry?.el) continue;
		parentByEl.set(entry.el, entry.parentEl ?? null);
	}

	for (const entry of entries) {
		if (!entry?.el) continue;
		const wasVisible = isRectVisible(entry.first);
		const isVisible = isRectVisible(entry.last);

		if (wasVisible && isVisible) {
			const totalDx = entry.first.left - entry.last.left;
			const totalDy = entry.first.top - entry.last.top;
			totalByEl.set(entry.el, { dx: totalDx, dy: totalDy });

			let ancDelta = null;
			let cur = parentByEl.get(entry.el) ?? null;
			while (cur) {
				if (totalByEl.has(cur)) {
					ancDelta = totalByEl.get(cur);
					break;
				}
				cur = parentByEl.get(cur) ?? null;
			}

			const relDx = totalDx - (ancDelta ? ancDelta.dx : 0);
			const relDy = totalDy - (ancDelta ? ancDelta.dy : 0);

			if (Math.abs(relDx) > MOVE_THRESHOLD_PX || Math.abs(relDy) > MOVE_THRESHOLD_PX) {
				results.push({
					el: entry.el,
					kind: 'move',
					dx: relDx,
					dy: relDy,
				});
			}
		} else if (!wasVisible && isVisible) {
			results.push({
				el: entry.el,
				kind: 'enter',
				dx: 0,
				dy: 0,
			});
		} else if (wasVisible && !isVisible) {
			results.push({
				el: entry.el,
				kind: 'exit',
				dx: 0,
				dy: 0,
				rect: entry.first,
			});
		}
	}

	return results;
};

const collectTrackedElements = (view) => {
	const seen = new Set();
	const list = [];
	for (const selector of RNP_LAYOUT_TRANSITION_SELECTORS) {
		const isLyricLineSelector = selector.includes('.rnp-lyrics-line');
		const nodes = view.querySelectorAll(selector);
		for (const el of nodes) {
			if (isLyricLineSelector && (el.style?.display === 'none' || el.style?.visibility === 'hidden')) {
				continue;
			}
			if (!seen.has(el)) {
				seen.add(el);
				list.push(el);
			}
		}
	}

	return list.map((el) => {
		let parentEl = null;
		let cur = el.parentElement;
		while (cur && cur !== view) {
			if (seen.has(cur)) {
				parentEl = cur;
				break;
			}
			cur = cur.parentElement;
		}
		return { el, parentEl, first: null, last: null };
	});
};

const snapshotRect = (el) => {
	const r = el.getBoundingClientRect();
	return {
		left: r.left,
		top: r.top,
		width: r.width,
		height: r.height,
	};
};

const clearExitGhosts = () => {
	for (const ghost of activeExitGhosts) {
		try {
			ghost.remove();
		} catch {}
	}
	activeExitGhosts.clear();
};

const cancelActiveAnimations = (entries) => {
	for (const entry of entries) {
		const prev = activeAnimations.get(entry.el);
		if (prev) {
			activeAnimations.delete(entry.el);
			try {
				prev.cancel();
			} catch {}
		}
	}
};

const shouldSpawnExitGhost = (el) => (
	typeof el?.matches === 'function'
	&& !el.classList?.contains(EXIT_GHOST_CLASS)
	&& EXIT_GHOST_SELECTORS.some((selector) => {
		try {
			return el.matches(selector);
		} catch {
			return false;
		}
	})
);

const spawnExitGhost = (view, el, rect, exitDuration) => {
	if (!view || !view.isConnected || !isRectVisible(rect)) {
		return null;
	}
	const viewRect = view.getBoundingClientRect();
	const clone = el.cloneNode(true);
	if (clone.removeAttribute) {
		clone.removeAttribute('id');
	}
	clone.querySelectorAll?.('[id]')?.forEach((node) => node.removeAttribute('id'));
	clone.classList.add(EXIT_GHOST_CLASS);
	clone.setAttribute('aria-hidden', 'true');
	clone.style.position = 'absolute';
	clone.style.left = `${rect.left - viewRect.left}px`;
	clone.style.top = `${rect.top - viewRect.top}px`;
	clone.style.width = `${rect.width}px`;
	clone.style.height = `${rect.height}px`;
	clone.style.setProperty('margin', '0', 'important');
	clone.style.setProperty('pointer-events', 'none', 'important');
	clone.style.zIndex = '20';
	clone.style.visibility = 'visible';

	view.appendChild(clone);
	activeExitGhosts.add(clone);

	const anim = clone.animate(
		[
			{ opacity: 1, transform: 'translate3d(0, 0, 0)' },
			{ opacity: 0, transform: 'translate3d(0, 8px, 0)' },
		],
		{
			duration: exitDuration,
			easing: 'ease-out',
			fill: 'forwards',
		},
	);
	const cleanup = () => {
		activeExitGhosts.delete(clone);
		try {
			clone.remove();
		} catch {}
	};
	anim.addEventListener?.('finish', cleanup, { once: true });
	anim.addEventListener?.('cancel', cleanup, { once: true });
	return anim;
};

const playDeltas = (view, deltas, options = {}) => {
	const moveDuration = options.duration ?? MOVE_DURATION_MS;
	const enterDuration = options.enterDuration ?? ENTER_DURATION_MS;
	const exitDuration = options.exitDuration ?? EXIT_DURATION_MS;
	const started = [];

	for (const delta of deltas) {
		const { el, kind, dx, dy, rect } = delta;
		if (kind === 'exit') {
			if (shouldSpawnExitGhost(el)) {
				const ghostAnim = spawnExitGhost(view, el, rect, exitDuration);
				if (ghostAnim) started.push(ghostAnim);
			}
			continue;
		}
		let anim;
		const baseTransform = el.style?.transform?.trim() || '';
		if (kind === 'move') {
			const fromTransform = baseTransform
				? `translate3d(${dx}px, ${dy}px, 0) ${baseTransform}`
				: `translate3d(${dx}px, ${dy}px, 0)`;
			const toTransform = baseTransform || 'translate3d(0, 0, 0)';
			anim = el.animate(
				[
					{ transform: fromTransform },
					{ transform: toTransform },
				],
				{
					duration: moveDuration,
					easing: FLIP_EASING,
				},
			);
		} else if (kind === 'enter') {
			const fromTransform = baseTransform
				? `translate3d(0, 10px, 0) ${baseTransform}`
				: 'translate3d(0, 10px, 0)';
			const toTransform = baseTransform || 'translate3d(0, 0, 0)';
			anim = el.animate(
				[
					{ opacity: 0, transform: fromTransform },
					{ opacity: 1, transform: toTransform },
				],
				{
					duration: enterDuration,
					easing: FLIP_EASING,
				},
			);
		}
		if (!anim) continue;
		activeAnimations.set(el, anim);
		const cleanup = () => {
			if (activeAnimations.get(el) === anim) {
				activeAnimations.delete(el);
			}
		};
		anim.addEventListener?.('finish', cleanup, { once: true });
		anim.addEventListener?.('cancel', cleanup, { once: true });
		started.push(anim);
	}

	return started;
};

const canAnimateView = () => {
	if (typeof document === 'undefined' || document.hidden) return null;
	const view = document.getElementById('rnp-view');
	if (
		!view
		|| !document.body.classList.contains('rnp-lyric-page-open')
		|| typeof Element === 'undefined'
		|| typeof Element.prototype?.animate !== 'function'
	) {
		return null;
	}
	return view;
};

export const captureRnpLayoutSnapshot = (ttlMs = 900) => {
	const view = canAnimateView();
	if (!view) return null;
	const entries = collectTrackedElements(view);
	for (const entry of entries) {
		entry.first = snapshotRect(entry.el);
	}
	return {
		view,
		entries,
		expiresAt: Date.now() + ttlMs,
	};
};

export const playRnpLayoutSnapshot = (snapshot, options = {}) => {
	if (!snapshot || Date.now() > snapshot.expiresAt) return [];
	const view = canAnimateView();
	if (!view || view !== snapshot.view) return [];

	const { entries } = snapshot;
	clearExitGhosts();
	cancelActiveAnimations(entries);

	view.classList.add(MEASURING_CLASS);
	try {
		void view.offsetHeight;
		for (const entry of entries) {
			if (entry.el?.isConnected) {
				entry.last = snapshotRect(entry.el);
			} else {
				entry.last = { left: 0, top: 0, width: 0, height: 0 };
			}
		}
	} finally {
		view.classList.remove(MEASURING_CLASS);
	}

	return playDeltas(view, computeFlipDeltas(entries), options);
};

export const animateRnpLayoutTransition = (mutateFn, options = {}) => {
	const runMutate = typeof mutateFn === 'function' ? mutateFn : () => {};
	const view = canAnimateView();
	if (!view) {
		runMutate();
		return [];
	}

	clearExitGhosts();
	const entries = collectTrackedElements(view);
	for (const entry of entries) {
		entry.first = snapshotRect(entry.el);
	}

	cancelActiveAnimations(entries);

	view.classList.add(MEASURING_CLASS);
	try {
		runMutate();
		// Force layout with transitions suppressed before measuring final rects.
		void view.offsetHeight;
		for (const entry of entries) {
			entry.last = snapshotRect(entry.el);
		}
	} finally {
		view.classList.remove(MEASURING_CLASS);
	}

	return playDeltas(view, computeFlipDeltas(entries), options);
};
