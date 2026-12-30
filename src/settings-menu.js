import { createRoot } from 'react-dom/client';
import settingsMenuHTML from './settings-menu.html';
import './settings-menu.scss';
import { getSetting, setSetting } from './utils.js';
import { recalcAccentColor } from './accent-color.js';
import { applyAlbumImageSize, resolveAlbumImageSize } from './song-info.js';
import { FontSettings, applySavedCustomFontStyle } from './font-settings.js';
import { whatsNew } from './whats-new.js';
import { hijackFailureNoticeCheck } from './compatibility-check.js';
import { animateRnpLayoutTransition } from './layout-transition.js';
import {
	DEFAULT_LYRIC_SOURCE_ORDER,
	LYRIC_SOURCE_ITEMS,
	getVisibleLyricSourceOrder,
	parseLyricSourceOrder,
	serializeLyricSourceOrder,
} from './lyric-source-order.js';

const addOrRemoveGlobalClassByOption = (className, optionValue) => {
	document.body.classList.toggle(className, Boolean(optionValue));
};

export const createSettingsMenuController = ({
	pluginVersion,
	rnpPageOpenClass,
	getV3LyricPage,
	syncRnpSettingsState,
	recalculateTitleSize,
	applyV3LyricPageAlignment,
	updateV3LyricPageInfo,
	scheduleV3LyricPageInfoUpdate,
}) => {
	let shouldSettingMenuReload = true;

	const addSettingsMenu = async () => {
		if (shouldSettingMenuReload) {
			shouldSettingMenuReload = false;
		} else {
			return;
		}

		const sliderEnhance = (slider) => {
			const isMidSlider = slider.classList.contains('mid-slider');
			slider.addEventListener('input', (e) => {
				const value = e.target.value;
				const min = e.target.min;
				const max = e.target.max;
				const percent = (value - min) / (max - min);
				const bg = `linear-gradient(90deg, var(--rnp-accent-color) ${percent * 100}%, rgba(255, 255, 255, 0.14) ${percent * 100}%)`;
				if (!isMidSlider) e.target.style.background = bg;

				if (value !== e.target.getAttribute('default')) {
					e.target.parentElement.classList.add('changed');
				} else {
					e.target.parentElement.classList.remove('changed');
				}
			});
			const resetBtn = slider.parentElement.querySelector('.rnp-slider-reset');
			if (resetBtn) {
				resetBtn.addEventListener('click', (e) => {
					const targetSlider = e.target.parentElement.parentElement.querySelector('.rnp-slider');
					targetSlider.value = targetSlider.getAttribute('default');
					targetSlider.dispatchEvent(new Event('input'));
					targetSlider.dispatchEvent(new Event('change'));
				});
			}
			slider.dispatchEvent(new Event('input'));
		};

		const bindCheckboxToClass = (checkbox, className, defaultValue = false, callback = () => {}, options = {}) => {
			checkbox.checked = getSetting(checkbox.id, defaultValue);
			checkbox.addEventListener('change', (e) => {
				shouldSettingMenuReload = true;
				setSetting(checkbox.id, e.target.checked);
				const apply = () => {
					addOrRemoveGlobalClassByOption(className, e.target.checked);
					callback(e.target.checked);
				};
				if (options.animateLayout) {
					animateRnpLayoutTransition(apply);
				} else {
					apply();
				}
			});
			addOrRemoveGlobalClassByOption(className, checkbox.checked);
			callback(checkbox.checked);
		};

		const bindCheckboxToFunction = (checkbox, func, defaultValue = false) => {
			checkbox.checked = getSetting(checkbox.id, defaultValue);
			checkbox.addEventListener('change', (e) => {
				shouldSettingMenuReload = true;
				setSetting(checkbox.id, e.target.checked);
				func(e.target.checked);
			});
			func(checkbox.checked);
		};

		const bindSlider = (slider, { variable = null, func = null, defaultValue = 0, event = 'input', mapping = (x) => x, addClassWhenAdjusting = '' } = {}) => {
			slider.value = getSetting(slider.id, defaultValue);
			slider.dispatchEvent(new Event('input'));
			const applyValue = (value) => {
				const mapped = mapping(value);
				if (variable) document.body.style.setProperty(variable, mapped);
				if (func) func(mapped);
			};
			slider.addEventListener(event, (e) => {
				applyValue(e.target.value);
			});
			slider.addEventListener('change', (e) => {
				shouldSettingMenuReload = true;
				setSetting(slider.id, e.target.value);
			});
			if (addClassWhenAdjusting) {
				slider.addEventListener('mousedown', () => {
					document.body.classList.add(addClassWhenAdjusting);
				});
				slider.addEventListener('mouseup', () => {
					document.body.classList.remove(addClassWhenAdjusting);
				});
				slider.addEventListener('pointerdown', () => {
					document.body.classList.add(addClassWhenAdjusting);
				});
				const finishTouchAdjusting = () => {
					document.body.classList.remove(addClassWhenAdjusting);
				};
				slider.addEventListener('pointerup', finishTouchAdjusting);
				slider.addEventListener('pointercancel', finishTouchAdjusting);
				slider.addEventListener('lostpointercapture', finishTouchAdjusting);
			}
			applyValue(slider.value);
			sliderEnhance(slider);
		};

		const bindSliderToCSSVariable = (slider, variable, defaultValue = 0, event = 'input', mapping = (x) => x, addClassWhenAdjusting = '') => {
			bindSlider(slider, { variable, defaultValue, event, mapping, addClassWhenAdjusting });
		};

		const bindSliderToFunction = (slider, func, defaultValue = 0, event = 'input', mapping = (x) => x, addClassWhenAdjusting = '') => {
			bindSlider(slider, { func, defaultValue, event, mapping, addClassWhenAdjusting });
		};

		const bindSelectGroupToClasses = (selectGroup, defaultValue, mapping = (x) => x, callback = () => {}, options = {}) => {
			const buttons = selectGroup.querySelectorAll('.rnp-select-group-btn');
			buttons.forEach((button) => {
				button.addEventListener('click', (e) => {
					const value = e.target.getAttribute('value');
					shouldSettingMenuReload = true;
					setSetting(selectGroup.id, value);
					const apply = () => {
						buttons.forEach((btn) => {
							btn.classList.remove('selected');
							document.body.classList.remove(mapping(btn.getAttribute('value')));
						});
						e.target.classList.add('selected');
						document.body.classList.add(mapping(value));
						callback(value);
					};
					if (options.animateLayout) {
						animateRnpLayoutTransition(apply);
					} else {
						apply();
					}
				});
			});
			const value = getSetting(selectGroup.id, defaultValue);
			buttons.forEach((button) => {
				if (button.getAttribute('value') === value) {
					button.classList.add('selected');
					document.body.classList.add(mapping(value));
				} else {
					button.classList.remove('selected');
					document.body.classList.remove(mapping(button.getAttribute('value')));
				}
			});
			callback(value);
		};

		const getOptionDom = (selector) => document.querySelector(selector);

		const initSettings = () => {
			// 外观
			const exclusiveModes = getOptionDom('#exclusive-modes');
			const centerLyric = getOptionDom('#center-lyric');
			const autoHideMiniSongInfo = getOptionDom('#auto-hide-mini-song-info');
			const colorScheme = getOptionDom('#color-scheme');
			const accentColorVariant = getOptionDom('#accent-color-variant');
			const textShadow = getOptionDom('#text-shadow');
			const textGlow = getOptionDom('#text-glow');
			const enableProgressbarPreview = getOptionDom('#enable-progressbar-preview');
			const hidePlayerControls = getOptionDom('#hide-player-controls');
			bindSelectGroupToClasses(exclusiveModes, 'none', (x) => (x === 'all' ? 'no-exclusive-mode' : x), () => {
				window.dispatchEvent(new Event('recalc-lyrics'));
				recalculateTitleSize();
				applyV3LyricPageAlignment();
			}, { animateLayout: true });
			bindCheckboxToClass(centerLyric, 'center-lyric', false, () => {}, { animateLayout: true });
			bindCheckboxToClass(autoHideMiniSongInfo, 'auto-hide-mini-song-info', true, () => {}, { animateLayout: true });
			bindSelectGroupToClasses(colorScheme, 'auto', (x) => `rnp-${x}`, (x) => {
				if (x === 'song') recalcAccentColor();
			});
			bindSelectGroupToClasses(accentColorVariant, 'primary', (x) => `accent-color-${x}`, (x) => {
				if (x === 'off') document.body.classList.remove('enable-accent-color');
				else document.body.classList.add('enable-accent-color');
				window.accentColorVariant = (x === 'off') ? 'primary' : x;
				recalcAccentColor();
			});
			bindCheckboxToClass(textShadow, 'rnp-shadow', false, (x) => {
				if (x) {
					textGlow.checked = false;
					textGlow.dispatchEvent(new Event('change'));
				}
			});
			bindCheckboxToClass(textGlow, 'rnp-text-glow', false, (x) => {
				if (x) {
					textShadow.checked = false;
					textShadow.dispatchEvent(new Event('change'));
				}
			});
			bindCheckboxToClass(enableProgressbarPreview, 'enable-progressbar-preview', true);
			bindCheckboxToClass(hidePlayerControls, 'hide-player-controls', false, () => {
				recalculateTitleSize(true);
				applyV3LyricPageAlignment();
			}, { animateLayout: true });

			// 封面
			const horizontalAlign = getOptionDom('#horizontal-align');
			const verticalAlign = getOptionDom('#vertical-align');
			const rectangleCover = getOptionDom('#rectangle-cover');
			const albumSize = getOptionDom('#album-size');
			const coverBlurryShadow = getOptionDom('#cover-blurry-shadow');
			const coverFlipAnimation = getOptionDom('#cover-flip-animation');
			const circularCoverSpin = getOptionDom('#circular-cover-spin');
			bindSelectGroupToClasses(horizontalAlign, 'left', (x) => `horizontal-align-${x}`, () => {
				recalculateTitleSize();
				applyV3LyricPageAlignment();
				scheduleV3LyricPageInfoUpdate();
			}, { animateLayout: true });
			bindSelectGroupToClasses(verticalAlign, 'bottom', (x) => `vertical-align-${x}`, () => {
				recalculateTitleSize();
				applyV3LyricPageAlignment();
				scheduleV3LyricPageInfoUpdate();
			}, { animateLayout: true });
			let coverShapeTransitionTimer = 0;
			let isRectangleCoverBound = false;
			bindCheckboxToClass(rectangleCover, 'rectangle-cover', true, (x) => {
				if (isRectangleCoverBound) {
					document.body.classList.add('rnp-cover-shape-transitioning');
					if (coverShapeTransitionTimer) {
						clearTimeout(coverShapeTransitionTimer);
					}
					coverShapeTransitionTimer = window.setTimeout(() => {
						coverShapeTransitionTimer = 0;
						document.body.classList.remove('rnp-cover-shape-transitioning');
					}, 380);
				}
				isRectangleCoverBound = true;
				document.dispatchEvent(new CustomEvent('rnp-rectangle-cover', { detail: x }));
			});
			bindSliderToFunction(albumSize, (x) => {
				window.albumSize = resolveAlbumImageSize(x);
				document.querySelectorAll('.n-single .cdimg img, .n-single .cdimg-flip-back img').forEach((img) => {
					if (!img?.src) return;
					const newSrc = applyAlbumImageSize(img.src, window.albumSize);
					if (img.src !== newSrc) {
						img.src = newSrc;
					}
				});
				scheduleV3LyricPageInfoUpdate();
			}, 200, 'input');
			bindCheckboxToClass(coverBlurryShadow, 'cover-blurry-shadow', true, (x) => {
				document.dispatchEvent(new CustomEvent('rnp-cover-shadow-type', { detail: { type: x ? 'colorful' : 'black' } }));
			});
			bindCheckboxToClass(coverFlipAnimation, 'cover-flip-animation', true);
			bindCheckboxToClass(circularCoverSpin, 'circular-cover-spin', true);

			// 背景
			const backgroundType = getOptionDom('#background-type');
			const bgBlur = getOptionDom('#bg-blur');
			const bgDim = getOptionDom('#bg-dim');
			const bgDimForGradientBg = getOptionDom('#bg-dim-for-gradient-bg');
			const bgDimForFluidBg = getOptionDom('#bg-dim-for-fluid-bg');
			const bgDimForGlowBg = getOptionDom('#bg-dim-for-glow-bg');
			const glowBgFollowCover = getOptionDom('#glow-bg-follow-cover');
			const bgBlurForNoneBgMask = getOptionDom('#bg-blur-for-none-bg-mask');
			const bgDimForNoneBgMask = getOptionDom('#bg-dim-for-none-bg-mask');
			const gradientBgDynamic = getOptionDom('#gradient-bg-dynamic');
			const staticFluid = getOptionDom('#static-fluid');
			const fluidPowerSave = getOptionDom('#fluid-power-save');
			bindSelectGroupToClasses(backgroundType, 'blur', (x) => `rnp-bg-${x}`, (x) => {
				document.dispatchEvent(new CustomEvent('rnp-background-type', { detail: { type: x } }));
			});
			bindSliderToCSSVariable(bgBlur, '--bg-blur', 90, 'change', (x) => `${x}px`);
			bindSliderToCSSVariable(bgDim, '--bg-dim', 55, 'change', (x) => x / 100);
			bindSliderToCSSVariable(bgDimForGradientBg, '--bg-dim-for-gradient-bg', 45, 'change', (x) => x / 100);
			bindSliderToCSSVariable(bgDimForFluidBg, '--bg-dim-for-fluid-bg', 30, 'change', (x) => x / 100);
			bindSliderToCSSVariable(bgDimForGlowBg, '--bg-dim-for-glow-bg', 20, 'change', (x) => x / 100);
			bindCheckboxToClass(glowBgFollowCover, 'glow-bg-follow-cover', true, (x) => {
				document.dispatchEvent(new CustomEvent('rnp-glow-bg-follow-cover', { detail: x }));
			});
			bindSliderToCSSVariable(bgBlurForNoneBgMask, '--bg-blur-for-none-bg-mask', 0, 'change', (x) => `${x}px`);
			bindSliderToCSSVariable(bgDimForNoneBgMask, '--bg-dim-for-none-bg-mask', 0, 'change', (x) => x / 100);
			bindCheckboxToClass(gradientBgDynamic, 'gradient-bg-dynamic', true);
			bindCheckboxToClass(staticFluid, 'static-fluid', false, (x) => {
				document.dispatchEvent(new CustomEvent('rnp-static-fluid', { detail: x }));
			});
			bindCheckboxToClass(fluidPowerSave, 'fluid-power-save', false, (x) => {
				document.dispatchEvent(new CustomEvent('rnp-fluid-power-save', { detail: x }));
			});

			// 歌词
			const originalLyricBold = getOptionDom('#original-lyric-bold');
			const lyricFontSize = getOptionDom('#lyric-font-size');
			const lyricFontSizeAdaptive = getOptionDom('#lyric-font-size-adaptive');
			const lyricFontSizeAdaptiveScale = getOptionDom('#lyric-font-size-adaptive-scale');
			const lyricRomajiSizeEm = getOptionDom('#lyric-romaji-size-em');
			const lyricTranslationSizeEm = getOptionDom('#lyric-translation-size-em');
			const lyricFade = getOptionDom('#lyric-fade');
			const lyricZoom = getOptionDom('#lyric-zoom');
			const lyricBlur = getOptionDom('#lyric-blur');
			const lyricRotate = getOptionDom('#lyric-rotate');
			const rotateCurvature = getOptionDom('#rotate-curvature');
			const karaokeAnimation = getOptionDom('#karaoke-animation');
			const enableAmllTtmlDb = getOptionDom('#enable-amll-ttml-db');
			const lyricTranslationLang = getOptionDom('#lyric-translation-lang');
			const lyricSourceOrderList = getOptionDom('#lyric-source-order');
			const lyricSourceOrderReset = getOptionDom('#lyric-source-order-reset');
			const lyricDuetAlign = getOptionDom('#lyric-duet-align');
			const currentLyricAlignmentPercentage = getOptionDom('#current-lyric-alignment-percentage');
			const lyricStagger = getOptionDom('#lyric-stagger');
			const lyricAnimationTiming = getOptionDom('#lyric-animation-timing');
			const lyricGlow = getOptionDom('#lyric-glow');
			const lyricContributorsDisplay = getOptionDom('#lyric-contributors-display');

			bindCheckboxToClass(originalLyricBold, 'original-lyric-bold', true);
			bindSliderToFunction(lyricFontSize, (x) => {
				document.dispatchEvent(new CustomEvent('rnp-lyric-font-size', { detail: x }));
			}, 32, 'change');
			bindCheckboxToFunction(lyricFontSizeAdaptive, (x) => {
				lyricFontSize.disabled = x;
				lyricFontSize.parentElement.classList.toggle('disabled', x);
				document.dispatchEvent(new CustomEvent('rnp-lyric-font-size-adaptive', { detail: x }));
			}, false);
			bindSliderToFunction(lyricFontSizeAdaptiveScale, (x) => {
				document.dispatchEvent(new CustomEvent('rnp-lyric-font-size-adaptive-scale', { detail: x }));
			}, 100, 'input');
			bindSliderToFunction(lyricRomajiSizeEm, (x) => {
				document.body.style.setProperty('--lyric-romaji-size-em', `${x}em`);
				window.dispatchEvent(new Event('recalc-lyrics'));
			}, 0.6, 'change');
			bindSliderToFunction(lyricTranslationSizeEm, (x) => {
				document.body.style.setProperty('--lyric-translation-size-em', `${x}em`);
				window.dispatchEvent(new Event('recalc-lyrics'));
			}, 1.0, 'change');
			bindCheckboxToFunction(lyricZoom, (x) => {
				document.dispatchEvent(new CustomEvent('rnp-lyric-zoom', { detail: x }));
			}, false);
			bindCheckboxToFunction(lyricFade, (x) => {
				document.dispatchEvent(new CustomEvent('rnp-lyric-fade', { detail: x }));
			}, false);
			bindCheckboxToFunction(lyricBlur, (x) => {
				document.dispatchEvent(new CustomEvent('rnp-lyric-blur', { detail: x }));
			}, false);
			bindCheckboxToClass(lyricRotate, 'lyric-rotate', false, (x) => {
				document.dispatchEvent(new CustomEvent('rnp-lyric-rotate', { detail: x }));
			});
			bindCheckboxToClass(lyricDuetAlign, 'rnp-lyric-duet', true, () => {}, { animateLayout: true });
			bindSliderToFunction(rotateCurvature, (x) => {
				document.dispatchEvent(new CustomEvent('rnp-rotate-curvature', { detail: x }));
			}, 25, 'change');
			bindSelectGroupToClasses(karaokeAnimation, 'float', (x) => `rnp-karaoke-animation-${x}`, (x) => {
				document.dispatchEvent(new CustomEvent('rnp-karaoke-animation', { detail: x }));
			});
			if (enableAmllTtmlDb) {
				bindCheckboxToFunction(enableAmllTtmlDb, () => {
					document.dispatchEvent(new Event('rnp-lyric-format-changed'));
				}, true);
			}
			if (lyricTranslationLang) {
				let lyricTranslationLangReady = false;
				bindSelectGroupToClasses(lyricTranslationLang, 'zh-Hans', (x) => `rnp-lyric-translation-lang-${x}`, () => {
					if (lyricTranslationLangReady) {
						document.dispatchEvent(new Event('rnp-lyric-format-changed'));
					}
				});
				lyricTranslationLangReady = true;
			}
			if (lyricSourceOrderList) {
				const sourceItemMap = new Map(LYRIC_SOURCE_ITEMS.map((item) => [item.id, item]));
				let currentOrder = parseLyricSourceOrder(getSetting('lyric-source-order', ''));
				const hasLyricAligner = () => (
					typeof window.rnpLyricAlignerBridge?.alignLyrics === 'function'
					|| Boolean(window.loadedPlugins?.['LyricAligner'] || window.loadedPlugins?.['HubertFALyrics'])
				);

				const updateResetState = (visibleOrder, alignerAvailable) => {
					if (!lyricSourceOrderReset) return;
					const defaultVisible = getVisibleLyricSourceOrder(DEFAULT_LYRIC_SOURCE_ORDER, alignerAvailable);
					const isDefault = visibleOrder.length === defaultVisible.length
						&& visibleOrder.every((id, idx) => id === defaultVisible[idx]);
					lyricSourceOrderReset.disabled = isDefault;
				};

				const swapInCurrentOrder = (idA, idB) => {
					const idxA = currentOrder.indexOf(idA);
					const idxB = currentOrder.indexOf(idB);
					if (idxA === -1 || idxB === -1) return currentOrder;
					const next = currentOrder.slice();
					[next[idxA], next[idxB]] = [next[idxB], next[idxA]];
					return next;
				};

				const renderOrderList = () => {
					const alignerAvailable = hasLyricAligner();
					const visibleOrder = getVisibleLyricSourceOrder(currentOrder, alignerAvailable);
					lyricSourceOrderList.innerHTML = '';
					visibleOrder.forEach((id, index) => {
						const meta = sourceItemMap.get(id);
						if (!meta) return;

						const row = document.createElement('div');
						row.className = 'rnp-lyric-source-order-item';
						row.dataset.sourceId = id;

						const rank = document.createElement('span');
						rank.className = 'rnp-lyric-source-order-rank';
						rank.textContent = String(index + 1);

						const info = document.createElement('div');
						info.className = 'rnp-lyric-source-order-info';
						const title = document.createElement('div');
						title.className = 'rnp-lyric-source-order-title';
						title.textContent = meta.label;
						const desc = document.createElement('div');
						desc.className = 'rnp-lyric-source-order-desc';
						desc.textContent = meta.desc;
						info.appendChild(title);
						info.appendChild(desc);

						const actions = document.createElement('div');
						actions.className = 'rnp-lyric-source-order-actions';

						const upBtn = document.createElement('button');
						upBtn.type = 'button';
						upBtn.className = 'rnp-lyric-source-order-btn';
						upBtn.textContent = '↑';
						upBtn.title = '上移';
						upBtn.disabled = index === 0;
						upBtn.addEventListener('click', () => {
							if (index === 0) return;
							applyOrder(swapInCurrentOrder(visibleOrder[index - 1], id));
						});

						const downBtn = document.createElement('button');
						downBtn.type = 'button';
						downBtn.className = 'rnp-lyric-source-order-btn';
						downBtn.textContent = '↓';
						downBtn.title = '下移';
						downBtn.disabled = index === visibleOrder.length - 1;
						downBtn.addEventListener('click', () => {
							if (index === visibleOrder.length - 1) return;
							applyOrder(swapInCurrentOrder(id, visibleOrder[index + 1]));
						});

						actions.appendChild(upBtn);
						actions.appendChild(downBtn);
						row.appendChild(rank);
						row.appendChild(info);
						row.appendChild(actions);
						lyricSourceOrderList.appendChild(row);
					});
					updateResetState(visibleOrder, alignerAvailable);
				};

				const applyOrder = (nextOrder) => {
					currentOrder = parseLyricSourceOrder(nextOrder);
					shouldSettingMenuReload = true;
					setSetting('lyric-source-order', serializeLyricSourceOrder(currentOrder));
					renderOrderList();
					document.dispatchEvent(new Event('rnp-lyric-source-order-changed'));
				};

				if (lyricSourceOrderReset) {
					lyricSourceOrderReset.addEventListener('click', () => {
						applyOrder(DEFAULT_LYRIC_SOURCE_ORDER);
					});
				}
				getOptionDom('.rnp-settings-menu-tab[data-tab="lyric"]')?.addEventListener('click', renderOrderList);
				getOptionDom('#rnp-settings')?.addEventListener('change', (e) => {
					if (e.target.checked) renderOrderList();
				});
				renderOrderList();
			}
			bindSelectGroupToClasses(currentLyricAlignmentPercentage, '50', (x) => `rnp-current-lyric-alignment-${x}`, (x) => {
				document.dispatchEvent(new CustomEvent('rnp-current-lyric-alignment-percentage', { detail: parseInt(x) }));
			});
			bindCheckboxToFunction(lyricStagger, (x) => {
				document.dispatchEvent(new CustomEvent('rnp-lyric-stagger', { detail: x }));
			}, true);
			bindSelectGroupToClasses(lyricAnimationTiming, 'smooth', (x) => `rnp-lyric-animation-timing-${x}`);
			bindCheckboxToFunction(lyricGlow, (x) => {
				document.dispatchEvent(new CustomEvent('rnp-lyric-glow', { detail: x }));
			}, true);
			bindSelectGroupToClasses(lyricContributorsDisplay, 'hover', (x) => `rnp-lyric-contributors-${x}`);

			const lyricOffsetSlider = getOptionDom('#rnp-lyric-offset-slider');
			const lyricOffsetAdd = getOptionDom('#rnp-lyric-offset-add');
			const lyricOffsetSub = getOptionDom('#rnp-lyric-offset-sub');
			const lyricOffsetReset = getOptionDom('#rnp-lyric-offset-reset');
			const lyricOffsetNumber = getOptionDom('#rnp-lyric-offset-number');
			const lyricOffsetTip = getOptionDom('#rnp-lyric-offset-tip');
			bindSliderToFunction(lyricOffsetSlider, (ms) => {
				ms = parseInt(ms);
				document.dispatchEvent(new CustomEvent('rnp-global-offset', { detail: ms }));
				lyricOffsetNumber.innerHTML = `${['-', '', '+'][Math.sign(ms) + 1]}${(Math.abs(ms) / 1000).toFixed(1).replace(/\.0$/, '')}s`;
				if (ms === 0) lyricOffsetTip.innerHTML = '未设置';
				else lyricOffsetTip.innerHTML = (ms > 0 ? '歌词提前' : '歌词滞后');
				if (ms === 0) lyricOffsetReset.classList.remove('active');
				else lyricOffsetReset.classList.add('active');
				shouldSettingMenuReload = true;
				setSetting('lyric-offset', ms);
			}, parseInt(getSetting('lyric-offset', 0)), 'change');

			const setLyricOffsetValue = (ms) => {
				lyricOffsetSlider.value = ms;
				lyricOffsetSlider.dispatchEvent(new Event('input'));
				lyricOffsetSlider.dispatchEvent(new Event('change'));
			};
			lyricOffsetAdd.addEventListener('click', () => {
				setLyricOffsetValue(parseInt(getSetting('lyric-offset', 0)) + 100);
			});
			lyricOffsetSub.addEventListener('click', () => {
				setLyricOffsetValue(parseInt(getSetting('lyric-offset', 0)) - 100);
			});
			lyricOffsetReset.addEventListener('click', () => {
				setLyricOffsetValue(0);
			});

			// 字体（样式立即生效，React 组件延迟到打开设置或切到字体页时挂载）
			const customFont = getOptionDom('#custom-font');
			bindCheckboxToClass(customFont, 'rnp-custom-font', false);
			applySavedCustomFontStyle();
			const customFontSectionContainer = getOptionDom('#rnp-custom-font-section');
			let fontSettingsMounted = false;
			const mountFontSettingsOnce = () => {
				if (fontSettingsMounted || !customFontSectionContainer) return;
				fontSettingsMounted = true;
				const containerRoot = createRoot(customFontSectionContainer);
				containerRoot.render(<FontSettings />);
			};
			const settingsCheckbox = getOptionDom('#rnp-settings');
			if (settingsCheckbox?.checked) {
				mountFontSettingsOnce();
			} else {
				settingsCheckbox?.addEventListener('change', () => {
					if (settingsCheckbox.checked) {
						mountFontSettingsOnce();
					}
				});
			}
			customFont?.addEventListener('change', () => {
				mountFontSettingsOnce();
			});
			getOptionDom('.rnp-settings-menu-tab[data-tab="font"]')?.addEventListener('click', () => {
				mountFontSettingsOnce();
			});

			// 流体模糊度 & 演示模式
			const fluidBlur = getOptionDom('#fluid-blur');
			const presentationMode = getOptionDom('#presentation-mode');
			bindSliderToCSSVariable(fluidBlur, '--fluid-blur', 6, 'change', (x) => `${parseInt(Math.pow(2, x))}px`);
			const setPresentationMode = (enabled) => {
				const next = !!enabled;
				animateRnpLayoutTransition(() => {
					addOrRemoveGlobalClassByOption('presentation-mode', next);
					if (presentationMode) {
						presentationMode.checked = next;
					}
					applyV3LyricPageAlignment();
				});
				if (next) {
					const settingsInput = document.getElementById('rnp-settings');
					if (settingsInput?.checked) {
						settingsInput.checked = false;
						syncRnpSettingsState();
					}
				}
			};
			presentationMode.addEventListener('change', (e) => {
				setPresentationMode(e.target.checked);
			});
			document.addEventListener('keydown', (event) => {
				if (event.key === 'Escape' && document.body.classList.contains('presentation-mode')) {
					setPresentationMode(false);
				}
			});
			window.addEventListener('rnp-lyric-page-closed', () => {
				if (document.body.classList.contains('presentation-mode')) {
					setPresentationMode(false);
				}
			});

			// 杂项
			const songAliasDisplayMode = getOptionDom('#song-alias-display-mode');
			const preferLineLyrics = getOptionDom('#prefer-line-lyrics');
			bindCheckboxToClass(preferLineLyrics, 'prefer-line-lyrics', false);
			preferLineLyrics.addEventListener('change', () => {
				document.dispatchEvent(new Event('rnp-lyric-format-changed'));
			});
			bindCheckboxToClass(getOptionDom('#cover-only'), 'cover-only', false);
			if (getSetting('hide-song-alias-name', false)) {
				setSetting('song-alias-display-mode', 'hide');
				setSetting('hide-song-alias-name', false);
			}
			bindSelectGroupToClasses(
				songAliasDisplayMode,
				'alias-first',
				(x) => `rnp-song-alias-display-${x}`,
				(x) => {
					addOrRemoveGlobalClassByOption('hide-song-alias-name', x === 'hide');
					recalculateTitleSize(true);
					if (document.body.classList.contains(rnpPageOpenClass)) {
						updateV3LyricPageInfo();
						applyV3LyricPageAlignment();
					} else {
						scheduleV3LyricPageInfoUpdate();
					}
				},
				{ animateLayout: true }
			);

			// 关于
			const versionNumber = getOptionDom('#rnp-version-number');
			if (versionNumber) {
				versionNumber.textContent = pluginVersion || 'Unknown';
			}
			const openWhatsNew = getOptionDom('#open-whats-new');
			openWhatsNew.addEventListener('click', () => {
				whatsNew(true);
			});
		};

		const initTabs = (menu) => {
			const tabs = menu.querySelectorAll('.rnp-settings-menu-tabs .rnp-settings-menu-tab');
			const container = menu.querySelector('.rnp-settings-menu-inner');
			const sections = container.querySelectorAll('.rnp-group');
			let active = container.querySelector('.rnp-group.active')?.dataset?.tab ?? 'appearance';
			const setActive = (name) => {
				if (name === active) return;
				active = name;
				tabs.forEach((x) => {
					if (x.dataset.tab === name) x.classList.add('active');
					else x.classList.remove('active');
				});
			};
			tabs.forEach((x) => {
				x.addEventListener('click', () => {
					const top = container.querySelector(`.rnp-group[data-tab="${x.dataset.tab}"]`).offsetTop + 5;
					container.scrollTo({ top, behavior: 'smooth' });
				});
			});
			container.addEventListener('scroll', () => {
				const top = container.scrollTop;
				if (top + container.clientHeight >= container.scrollHeight) {
					setActive(sections[sections.length - 1].dataset.tab);
					return;
				}
				let name = active;
				sections.forEach((x) => {
					if (x.offsetTop <= top) name = x.dataset.tab;
				});
				setActive(name);
			});
			const settingsInput = menu.querySelector('input.rnp-settings');
			settingsInput?.addEventListener('click', () => {
				container.dispatchEvent(new Event('scroll'));
				syncRnpSettingsState();
			});
			settingsInput?.addEventListener('change', () => {
				syncRnpSettingsState();
			});
		};

		const settingsMenu = document.createElement('div');
		settingsMenu.id = 'settings-menu';
		settingsMenu.innerHTML = settingsMenuHTML;

		if (document.querySelector(`#${settingsMenu.id}`)) {
			document.querySelector(`#${settingsMenu.id}`).remove();
		}

		getV3LyricPage()?.appendChild(settingsMenu);
		initSettings();
		initTabs(settingsMenu);
		hijackFailureNoticeCheck();
	};

	return { addSettingsMenu };
};
