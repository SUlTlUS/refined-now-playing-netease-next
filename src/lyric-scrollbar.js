const useEffect = React.useEffect;
const useRef = React.useRef;
export function Scrollbar(props) {
	const scrollbarRef = useRef(null);
	const thumbRef = useRef(null);

	const currentLine = props.scrollingMode ? props.scrollingFocusLine : props.currentLine;
	const totalSteps = props.nonInterludeToAll.length;
	const SCROLLBAR_TOP_INSET = 32;
	const effectiveContainerHeight = props.containerHeight || (scrollbarRef.current?.clientHeight ? scrollbarRef.current.clientHeight + SCROLLBAR_TOP_INSET : 0);
	const trackHeight = Math.max(effectiveContainerHeight - SCROLLBAR_TOP_INSET, 30);
	const thumbHeight = Math.max(trackHeight / totalSteps, 30);
	const heightOfTrack = Math.max(trackHeight - thumbHeight, 0);
	const perStep = totalSteps > 1 ? heightOfTrack / (totalSteps - 1) : 0;
	const current = props.allToNonInterlude[currentLine];

	useEffect(() => {
		const thumb = thumbRef.current;
		const heightOfTrack = Math.max(trackHeight - thumbHeight, 0);
		const perStep = totalSteps > 1 ? heightOfTrack / (totalSteps - 1) : 0;
		let dragging = false;
		let activePointerId = null;
		let startX, startY, offsetX, offsetY, trackTopY;
		const onPointerDown = (e) => {
			if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
			dragging = true;
			activePointerId = e.pointerId;
			thumb.classList.add('dragging');
			thumb.style.transitionDuration = '0.2s';
			thumb.style.transltionTimingFunction = 'ease-out';
			startX = e.clientX;
			startY = e.clientY;
			offsetX = e.offsetX;
			offsetY = e.offsetY;
			trackTopY = scrollbarRef.current.getBoundingClientRect().top;
			thumb.setPointerCapture?.(e.pointerId);
			thumb.addEventListener('pointermove', onPointerMove);
			thumb.addEventListener('pointerup', onPointerUp);
			thumb.addEventListener('pointercancel', onPointerUp);
		}
		let lastFocusLine = props.current;
		const onPointerMove = (e) => {
			if (!dragging || e.pointerId !== activePointerId) return;
			if (!(perStep > 0)) return;
			const diffX = e.clientX - startX;
			let y = e.clientY - trackTopY - offsetY;
			if (Math.abs(diffX) > 300) {
				y = startY - trackTopY - offsetY;
			}
			const cloest = Math.max(Math.min(Math.round(y / perStep), totalSteps - 1), 0);
			//console.log(cloest);
			const yOfCloest = cloest * perStep;
			//const distance = y - cloest * perStep;
			thumb.style.top = `${yOfCloest}px`;
			//thumb.style.transform = `translateY(${distance * 0.3}px)`;
			if (lastFocusLine == cloest) return;
			lastFocusLine = cloest;
			//console.log(props.nonInterludeToAll[cloest]);
			props.scrollingFocusOnLine(props.nonInterludeToAll[cloest]);
		}
		const onPointerUp = (e) => {
			if (e.pointerId !== activePointerId) return;
			dragging = false;
			activePointerId = null;
			thumb.classList.remove('dragging');
			thumb.style.transitionDuration = '';
			//thumb.style.transform = `none`;
			thumb.style.transltionTimingFunction = '';
			thumb.removeEventListener('pointermove', onPointerMove);
			thumb.removeEventListener('pointerup', onPointerUp);
			thumb.removeEventListener('pointercancel', onPointerUp);
			props.exitScrollingModeSoon();
		}
		thumb.addEventListener('pointerdown', onPointerDown);
		return () => {
			dragging = false;
			activePointerId = null;
			thumb.classList.remove('dragging');
			thumb.style.transitionDuration = '';
			thumb.style.transltionTimingFunction = '';
			thumb.removeEventListener('pointerdown', onPointerDown);
			thumb.removeEventListener('pointermove', onPointerMove);
			thumb.removeEventListener('pointerup', onPointerUp);
			thumb.removeEventListener('pointercancel', onPointerUp);
			props.exitScrollingModeSoon();
		}
	}, [props.nonInterludeToAll, props.allToNonInterlude, props.containerHeight]);

	return (
		<div 
			className={`rnp-lyrics-scrollbar ${props.overviewMode ? 'overview-mode-hide' : ''}`}
			ref={scrollbarRef}>
			<div 
				className={`rnp-lyrics-scrollbar-thumb ${totalSteps > 1 ? '' : 'no-scroll'}`}
				ref={thumbRef}
				style={{
					height: thumbHeight,
					top: `${current * perStep}px`
				}}/>
			{/*<div>{ props.allToNonInterlude[currentLine] }</div>*/}
		</div>
	)
}

