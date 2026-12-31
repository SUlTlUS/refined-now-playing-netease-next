import { copyTextToClipboard } from './utils.js';
import { showContextMenu } from './context-menu';
import { groupKaraokeWords } from './karaoke-word-groups.js';

const useState = React.useState;
const useEffect = React.useEffect;
const useCallback = React.useCallback;
const useRef = React.useRef;

const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));

const areTransformsEqual = (a, b) => {
	if (a === b) return true;
	if (!a || !b) return false;
	return (
		a.top === b.top
		&& a.extraTop === b.extraTop
		&& a.left === b.left
		&& a.scale === b.scale
		&& a.rotate === b.rotate
		&& a.delay === b.delay
		&& a.duration === b.duration
		&& a.blur === b.blur
		&& a.opacity === b.opacity
		&& a.outOfRangeHidden === b.outOfRangeHidden
	);
};

const arePlaceholderPropsEqual = (prev, next) => (
	prev.id === next.id
	&& prev.line === next.line
	&& prev.currentLine === next.currentLine
	&& prev.height === next.height
	&& prev.outOfRangeScrolling === next.outOfRangeScrolling
	&& areTransformsEqual(prev.transforms, next.transforms)
);

const areLinePropsEqual = (prev, next) => {
	if (
		prev.outOfRangeScrolling
		&& next.outOfRangeScrolling
		&& prev.currentLine === next.currentLine
		&& prev.line === next.line
		&& prev.id === next.id
	) {
		return true;
	}
	if (
		prev.id !== next.id
		|| prev.line !== next.line
		|| prev.currentLine !== next.currentLine
		|| prev.isActive !== next.isActive
		|| prev.seekCounter !== next.seekCounter
		|| prev.playState !== next.playState
		|| prev.pageOpen !== next.pageOpen
		|| prev.outOfRangeScrolling !== next.outOfRangeScrolling
		|| prev.outOfRangeKaraoke !== next.outOfRangeKaraoke
		|| prev.useKaraokeLyrics !== next.useKaraokeLyrics
		|| prev.karaokeAnimation !== next.karaokeAnimation
		|| prev.lyricGlow !== next.lyricGlow
		|| prev.showTranslation !== next.showTranslation
		|| prev.showRomaji !== next.showRomaji
		|| prev.jumpToTime !== next.jumpToTime
	) {
		return false;
	}
	const nextIsActive = next.isActive ?? (next.id === next.currentLine);
	if (nextIsActive && (prev.currentTime !== next.currentTime || prev.getCurrentTime !== next.getCurrentTime)) {
		return false;
	}
	return areTransformsEqual(prev.transforms, next.transforms);
};

export const LinePlaceholder = React.memo(function LinePlaceholder(props) {
	const offset = props.id - props.currentLine;
	return (
		<div
			className={`rnp-lyrics-line rnp-lyrics-line-placeholder ${props.line?.isInterlude ? 'rnp-interlude' : ''} ${props.line?.isDuet ? 'is-duet' : ''}`}
			offset={offset}
			style={{
				display: props.outOfRangeScrolling ? 'none' : 'block',
				height: `${props.height}px`,
				pointerEvents: 'none',
				visibility: 'hidden',
				transform: `
					${props.transforms.left ? `translateX(${props.transforms.left}px)` : ''}
					translateY(${props.transforms.top + (props.transforms?.extraTop ?? 0)}px)
					scale(${props.transforms.scale})
					${props.transforms.rotate ? `rotate(${props.transforms.rotate}deg)` : ''}
				`,
				transitionDelay: `${props.transforms.delay}ms`,
				transitionDuration: `${props.transforms?.duration ?? 500}ms`,
				filter: props.transforms?.blur ? `blur(${props.transforms?.blur}px)` : 'none',
				opacity: props.transforms?.opacity ?? 1,
				...props.transforms?.outOfRangeHidden && {visibility: 'hidden'}
			}}
		/>
	);
}, arePlaceholderPropsEqual);

export const Line = React.memo(function Line(props) {
	const offset = props.id - props.currentLine;
	const isActive = props.isActive ?? (props.currentLine === props.id);
	if (props.outOfRangeScrolling) {
		return (
			<div
				className={`rnp-lyrics-line ${props.line.isInterlude ? 'rnp-interlude' : ''} ${props.line.isDuet ? 'is-duet' : ''}`}
				offset={offset}
				style={{display: 'none'}}
			/>
		)
	}
	if (props.line.originalLyric == '') {
		props.line.isInterlude = true;
	}
	const karaokeLineBaseTime = props.line.dynamicLyricTime ?? props.line.time ?? 0;
	const karaokeLineRef = useRef(null);
	const getDisplayedCurrentTime = useCallback(() => {
		return props.getCurrentTime ? props.getCurrentTime() : props.currentTime;
	}, [props.getCurrentTime, props.currentTime]);
	const effectiveCurrentTime = isActive ? getDisplayedCurrentTime() : props.currentTime;
	const getWordAbsoluteTime = (word) => {
		const wordTime = word?.time ?? 0;
		// Netease YRC usually stores word timestamps as absolute song time.
		// Keep relative providers working by only adding the line base for small offsets.
		if (wordTime >= karaokeLineBaseTime - 1000) {
			return wordTime;
		}
		return karaokeLineBaseTime + wordTime;
	};
	const getWordDuration = (word) => Math.max(1, word?.duration ?? 0);
	const getWordProgress = (word, currentTimeValue = effectiveCurrentTime) => {
		return clamp((currentTimeValue - getWordAbsoluteTime(word)) / getWordDuration(word));
	};
	const karaokeAnimationFloat = (word) => {
		if (!isActive) {
			return {
				transitionDuration: '200ms',
				transitionDelay: '0ms',
				opacity: 0.4,
				transform: 'translateY(0px)',
			};
		}
		const wordDuration = getWordDuration(word);
		const wordDelay = getWordAbsoluteTime(word) - effectiveCurrentTime;
		const progress = getWordProgress(word);
		if (props.playState == false) {
			return {
				transitionDuration: '0s',
				transitionDelay: '0ms',
				opacity: 0.4 + progress * 0.6,
				transform: `translateY(-${progress * 2}px)`,
			};
		}
		return {
			transitionDuration: `${wordDuration}ms, ${wordDuration + 150}ms`,
			transitionDelay: `${wordDelay}ms`,
		};
	};
	const karaokeAnimationSlide = (word) => {
		if (!isActive) {
			return {
				transitionDuration: '0ms, 0ms, 0.5s',
				transitionDelay: '0ms',
				transform: 'translateY(0px)',
			};
		}
		const wordDuration = getWordDuration(word);
		const wordDelay = getWordAbsoluteTime(word) - effectiveCurrentTime;
		const progress = getWordProgress(word);
		if (props.playState == false) {
			return {
				transitionDuration: '0s, 0s, 0.5s',
				transitionDelay: '0ms',
				transform: `translateY(-${progress}px)`,
			};
		}
		return {
			transitionDuration: `${wordDuration}ms, ${wordDuration * 0.8}ms, 0.5s`,
			transitionDelay: `${wordDelay}ms, ${wordDelay + wordDuration * 0.5}ms, 0ms`,
		};
	};
	const karaokeFillerAnimationSlide = (word) => {
		if (!isActive) {
			return {
				transitionDuration: '0ms, 0ms, 0.5s',
				transitionDelay: '0ms',
				opacity: 0,
				WebkitMaskPositionX: '100%',
			};
		}
		const wordDuration = getWordDuration(word);
		const wordDelay = getWordAbsoluteTime(word) - effectiveCurrentTime;
		const progress = getWordProgress(word);
		if (props.playState == false) {
			return {
				transitionDuration: '0s, 0s, 0.5s',
				transitionDelay: '0ms',
				opacity: progress > 0 ? 1 : 0,
				WebkitMaskPositionX: `${100 * (1 - progress)}%`,
				transform: 'none',
			};
		}
		return {
			transitionDuration: `${wordDuration}ms, ${wordDuration * 0.8}ms, 0.5s`,
			transitionDelay: `${wordDelay}ms, ${wordDelay + wordDuration * 0.5}ms, 0ms`,
		};
	};
	const getKaraokeAnimation = (word) => {
		if (props.karaokeAnimation == 'float') {
			return karaokeAnimationFloat(word);
		}
		if (props.karaokeAnimation == 'slide') {
			return karaokeAnimationSlide(word);
		}
		return {};
	};
	const getKaraokeFillerAnimation = (word) => {
		if (props.karaokeAnimation == 'slide') {
			return karaokeFillerAnimationSlide(word);
		}
		return {};
	};

	const glowAnimationsRef = useRef([]);
	useEffect(() => {
		if (!props.pageOpen) return;
		if (!props.lyricGlow) return;

		if (!props.line?.dynamicLyric) return;

		const trailingIndexes = [];
		for (let i = 0; i < props.line.dynamicLyric.length; i++) {
			if (props.line.dynamicLyric[i]?.trailing) {
				trailingIndexes.push(i);
			}
		}
		if (trailingIndexes.length == 0) return;

		const glowAnimation = (index) => {
			const glowTarget = karaokeLineRef.current?.querySelector(`[data-word-index="${index}"]`);
			if (!glowTarget) return null;
			const fadeIn = props.line.dynamicLyric[index].duration * 0.6;
			const keep = props.line.dynamicLyric[index].duration * 0.4;
			const fadeAway = 500;
			const duration = fadeIn + keep + fadeAway;
			const glowAnimationTiming = {
				fadeIn: fadeIn,
				keep: keep,
				fadeAway: fadeAway,
				duration: duration,
				wordTime: getWordAbsoluteTime(props.line.dynamicLyric[index]),
				wordDuration: props.line.dynamicLyric[index].duration
			};

			const glowAnimation = glowTarget.animate([
				{filter: 'drop-shadow(0 0 0px rgba(var(--rnp-accent-color-shade-2-rgb), 0)) drop-shadow(0 0 0px rgba(var(--rnp-accent-color-shade-2-rgb), 0))'},
				{filter: 'drop-shadow(0 0 15px rgba(var(--rnp-accent-color-shade-2-rgb), 1)) drop-shadow(0 0 10px rgba(var(--rnp-accent-color-shade-2-rgb), 0.5))', offset: fadeIn / duration},
				{filter: 'drop-shadow(0 0 15px rgba(var(--rnp-accent-color-shade-2-rgb), 1)) drop-shadow(0 0 10px rgba(var(--rnp-accent-color-shade-2-rgb), 0.5))', offset: (fadeIn + keep) / duration},
				{filter: 'drop-shadow(0 0 0px rgba(var(--rnp-accent-color-shade-2-rgb), 0)) drop-shadow(0 0 0px rgba(var(--rnp-accent-color-shade-2-rgb), 0))', offset: 1}
			], {
				duration: duration,
				fill: 'forwards',
				delay: 0
			});
			glowAnimation.pause();
			glowAnimation.currentTime = 0;
			return {
				animation: glowAnimation,
				timing: glowAnimationTiming
			}
		}

		glowAnimationsRef.current = [];
		for (let i = 0; i < trailingIndexes.length; i++) {
			const tmp = glowAnimation(trailingIndexes[i]);
			if (tmp) glowAnimationsRef.current.push(tmp);
		}

		return () => {
			for (let i = 0; i < glowAnimationsRef.current.length; i++) {
				glowAnimationsRef.current[i].animation.cancel();
			}
			glowAnimationsRef.current = [];
		};
	}, [props.line, props.useKaraokeLyrics, props.outOfRangeKaraoke, props.karaokeAnimation, props.lyricGlow, props.pageOpen]);

	// update glow animation
	useEffect(() => {
		if (!props.pageOpen) {
			for (let glowAnimation of glowAnimationsRef.current) {
				glowAnimation.animation.pause();
			}
			return;
		}
		for (let glowAnimation of glowAnimationsRef.current) {
			//console.log(glowAnimation, glowAnimationsRef.current);
			const animation = glowAnimation.animation;
			const timing = glowAnimation.timing;

			if (!isActive) {
				if (props.currentLine > props.id) { 
					if (animation.playState == 'running') {
						continue;
					}
					animation.currentTime = timing.duration;
				} else {
					animation.currentTime = 0;
					animation.pause();
				}
				continue;
			}
			if (props.playState == false) {
				animation.pause();
				//console.log(animation.currentTime);
				animation.currentTime = effectiveCurrentTime - timing.wordTime;
				//console.log(effectiveCurrentTime, timing.wordTime, effectiveCurrentTime - timing.wordTime);
				continue;
			}
			animation.play();
			animation.currentTime = effectiveCurrentTime - timing.wordTime;
			//console.log(effectiveCurrentTime, timing.wordTime, effectiveCurrentTime - timing.wordTime);
		}

	}, [props.currentLine, isActive, props.useKaraokeLyrics, props.seekCounter, props.karaokeAnimation, props.playState, props.lyricGlow, props.pageOpen, effectiveCurrentTime]);


	return (
		<div
			className={`rnp-lyrics-line ${offset < 0 && !isActive ? 'passed' : ''} ${isActive ? 'is-active' : ''} ${props.line.isInterlude ? 'rnp-interlude' : ''} ${props.line.isDuet ? 'is-duet' : ''}`}
			offset={offset}
			onClick={() => props.jumpToTime(props.line.time + 50)}
			onContextMenu={(e) => {
				e.preventDefault();
				if (props.line.isInterlude || !props.line.originalLyric) return;
				let all = props.line.originalLyric;
				if (props.showRomaji && props.line.romanLyric) all += '\n' + props.line.romanLyric;
				if (props.showTranslation && props.line.translatedLyric) all += '\n' + props.line.translatedLyric;
				const items = [
					{
						label: '复制该句歌词',
						callback: () => {
							copyTextToClipboard(all);
						}
					},
				];
				if (props.line.romanLyric || props.line.translatedLyric) {
					items.push({
						divider: true
					});
					items.push({
						label: '复制原文',
						callback: () => {
							copyTextToClipboard(props.line.originalLyric);
						}
					});
					if (props.line.romanLyric) {
						items.push({
							label: '复制罗马音',
							callback: () => {
								copyTextToClipboard(props.line.romanLyric);
							}
						});
					}
					if (props.line.translatedLyric) {
						items.push({
							label: '复制翻译',
							callback: () => {
								copyTextToClipboard(props.line.translatedLyric);
							}
						});
					}
				}
				showContextMenu(e.clientX, e.clientY, items);
			}}
			style={{
				display: (props.outOfRangeScrolling) ? 'none' : 'block',
				transform: `
					${props.transforms.left ? `translateX(${props.transforms.left}px)` : ''}
					translateY(${props.transforms.top + (props.transforms?.extraTop ?? 0)}px)
					scale(${props.transforms.scale})
					${props.transforms.rotate ? `rotate(${props.transforms.rotate}deg)` : ''}
				`,
				transitionDelay: `${props.transforms.delay}ms`,
				transitionDuration: `${props.transforms?.duration ?? 500}ms`,
				filter: props.transforms?.blur ? `blur(${props.transforms?.blur}px)` : 'none',
				opacity: props.transforms?.opacity ?? 1,
				...props.transforms?.outOfRangeHidden && {visibility: 'hidden'}
			}}>
			{ props.line.dynamicLyric && props.useKaraokeLyrics && !props.outOfRangeKaraoke && <div className="rnp-lyrics-line-karaoke" ref={karaokeLineRef}>
				{groupKaraokeWords(props.line.dynamicLyric).map((group, gIndex) => {
					const renderWord = ({ word, index }) => (
						<div
							key={`${props.karaokeAnimation} ${index}`}
							data-word-index={index}
							className={`rnp-karaoke-word ${word?.isCJK ? 'is-cjk' : ''} ${word?.endsWithSpace ? 'end-with-space' : ''}`}
							style={getKaraokeAnimation(word)}>
								<span>{word.word}</span>
								{
									props.karaokeAnimation == 'slide' && <span className="rnp-karaoke-word-filler" style={getKaraokeFillerAnimation(word)}>{word.word}</span>
								}
						</div>
					);
					if (group.length > 1) {
						return <span key={`grp-${gIndex}`} className="rnp-karaoke-word-group">
							{group.map(renderWord)}
						</span>;
					}
					return renderWord(group[0]);
				})}
			</div> }
			{ !(props.line.dynamicLyric && props.useKaraokeLyrics && !props.outOfRangeKaraoke) && props.line.originalLyric && <div className="rnp-lyrics-line-original">
				{ props.line.originalLyric }
			</div> }
			{ props.line.romanLyric && props.showRomaji && <div className="rnp-lyrics-line-romaji">
				{ props.line.romanLyric }
			</div> }
			{ props.line.translatedLyric && props.showTranslation && <div className="rnp-lyrics-line-translated">
				{ props.line.translatedLyric }
			</div> }
			{ props.line.isInterlude && <Interlude
				id={props.id}
				line={props.line}
				currentLine={props.currentLine}
				currentTime={props.currentTime}
				getCurrentTime={getDisplayedCurrentTime}
				seekCounter={props.seekCounter}
				playState={props.playState}
				pageOpen={props.pageOpen}
			/> }
		</div>
	)

}, areLinePropsEqual);

export function Interlude(props) {
	const dotContainerRef = useRef(null);
	const getDisplayedCurrentTime = useCallback(() => {
		return props.getCurrentTime ? props.getCurrentTime() : props.currentTime;
	}, [props.getCurrentTime, props.currentTime]);
	const [renderTime, setRenderTime] = useState(getDisplayedCurrentTime());
	const effectiveCurrentTime = props.currentLine === props.id ? renderTime : props.currentTime;

	const dotCount = 3;
	const perDotTime = parseInt(props.line.duration / dotCount);
	const dots = [];
	for (let i = 0; i < dotCount; i++) {
		dots.push({
			time: props.line.time + perDotTime * i,
			duration: perDotTime,
		});
	}
	const dotAnimation = (dot) => {
		if (props.currentLine != props.id){
			return {
				transition: 'opacity 200ms ease, transform 200ms ease',
				opacity: 0.2,
				transform: 'scale(0.9)',
			};
		}
		const progress = clamp((effectiveCurrentTime - dot.time) / Math.max(dot.duration, 1));
		return {
			transition: 'none',
			opacity: 0.2 + 0.7 * progress,
			transform: `scale(${0.9 + 0.1 * progress})`,
		};
	};

	useEffect(() => {
		setRenderTime(getDisplayedCurrentTime());
	}, [getDisplayedCurrentTime, props.currentLine, props.id, props.seekCounter, props.playState]);

	useEffect(() => {
		if (!props.pageOpen || props.currentLine !== props.id || !props.playState) {
			return;
		}
		let rafId = 0;
		let lastTick = 0;
		const tick = (now) => {
			if (lastTick === 0 || now - lastTick >= 33) {
				lastTick = now;
				setRenderTime(getDisplayedCurrentTime());
			}
			rafId = requestAnimationFrame(tick);
		};
		rafId = requestAnimationFrame(tick);
		return () => {
			cancelAnimationFrame(rafId);
		};
	}, [props.currentLine, props.id, props.playState, props.pageOpen, props.seekCounter, getDisplayedCurrentTime]);

	return (
		<div
			className={`rnp-interlude-inner ${props.currentLine != props.id || props.playState == false ? 'pause-breath' : ''}`}
			ref={dotContainerRef}>
			{dots.map((dot, index) => {
				return <div
					key={index}
					className="rnp-interlude-dot"
					style={dotAnimation(dot)}
				/>
			})}
		</div>
	)
}

export function Contributors(props) {
	const contributors = props.contributors;
	return (
		<div
			className="rnp-contributors"
			style={{
				transform: `
					${props.transforms.left ? `translateX(${props.transforms.left}px)` : ''}
					translateY(${props.transforms.top + (props.transforms?.extraTop ?? 0)}px)
					scale(${props.transforms.scale})
					${props.transforms.rotate ? `rotate(${props.transforms.rotate}deg)` : ''}
				`,
				transitionDelay: `${props.transforms.delay}ms, ${props.transforms.delay}ms`,
				transitionDuration: `${props.transforms?.duration ?? 500}ms`,
				filter: props.transforms?.blur ? `blur(${props.transforms?.blur}px)` : 'none',
				opacity: props.transforms?.opacity ?? 1,
				...props.transforms?.outOfRangeHidden && {visibility: 'hidden'}
			}}>	
			<div className="rnp-contributors-inner">
				{
					(contributors?.roles ?? []).map((role, index) => {
						return <Artist key={index} role={role} />
					})
				}
				<Contributor text="歌词贡献者" user={contributors?.original} />
				<Contributor text="翻译贡献者" user={contributors?.translation} />
				<Contributor text="歌词来源" user={contributors?.lyricSource} />
			</div>
		</div>
	);
}

function Artist(props) {
	if (!props.role) {
		return null;
	}
	return (
		<div className="rnp-contributor rnp-contributor-artist">
			<span>{props.role.roleName}: </span>
			{
				props.role.artistMetaList.map((artist, index) => {
					return (
						<>
							{
								artist.artistId ?
								<a className="rnp-contributor-artist" href={`#/m/artist/?id=${artist.artistId}`}>
									{artist.artistName}
								</a> :
								<span className="rnp-contributor-artist">
									{artist.artistName}
								</span>
							}
							{index < props.role.artistMetaList.length - 1 && <span>, </span>}
						</>
					);
				})
			}
		</div>
	);
}
function Contributor(props) {
	if (!props.user) {
		return null;
	}
	return (
		<div className="rnp-contributor rnp-contributor-lyrics">
			<span>{props.text}: </span>
			{
				props?.user?.userid ?	
				<a className="rnp-contributor-user" href={`#/m/personal/?uid=${props.user.userid}`}>
					{props.user.name}
				</a> :
				<span className="rnp-contributor-user">
					{props.user.name}
				</span>
			}
		</div>
	);
}
