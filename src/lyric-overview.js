const useEffect = React.useEffect;
export function LyricOverview(props) {
	useEffect(() => {
		const container = props.overviewContainerRef.current;
		let selecting = false;
		const onUserScroll = () => {
			props.setOverviewModeScrolling(true);
			if (!selecting) props.exitOverviewModeScrollingSoon();
		};
		const onMouseDown = (e) => {
			if (e.button != 0) return;
			const line = e.target.closest('.rnp-lyrics-overview-line');
			if (!line) return;
			selecting = true;
			props.setOverviewModeScrolling(true);
			document.addEventListener('mousemove', onMouseMove);
			document.addEventListener('mouseup', onMouseUp);
		};
		const onMouseMove = (e) => {
			if (!selecting) return;
			props.setOverviewModeScrolling(true);
		};
		const onMouseUp = (e) => {
			if (!selecting) return;
			selecting = false;
			props.setOverviewModeScrolling(true);
			props.exitOverviewModeScrollingSoon();
			document.removeEventListener('mousemove', onMouseMove);
			document.removeEventListener('mouseup', onMouseUp);
		};
		container.addEventListener('wheel', onUserScroll);
		container.addEventListener('scroll', onUserScroll, { passive: true });
		container.addEventListener('mousedown', onMouseDown);
		return () => {
			container.removeEventListener('wheel', onUserScroll);
			container.removeEventListener('scroll', onUserScroll);
			container.removeEventListener('mousedown', onMouseDown);
			document.removeEventListener('mousemove', onMouseMove);
			document.removeEventListener('mouseup', onMouseUp);
		};
	}, []);

	return (
		<div className="rnp-lyrics rnp-lyrics-overview-container" ref={props.overviewContainerRef}>
			<div className="rnp-lyrics-overview">
				{
					props.isUnsynced && <div className="rnp-lyrics-overview-line unsynced-indicator">
						歌词暂不支持滚动
					</div>
				}
				{props.lyrics.map((line, index) => {
					return !(props.isUnsynced && index == 0) && <div 
						key={index}
						className={`
							rnp-lyrics-overview-line
							${index == props.currentLine ? 'current' : ''}
							${index < props.currentLine ? 'passed' : ''}
							${line.isInterlude ? 'interlude' : ''}
							${line.isDuet ? 'is-duet' : ''}
						`}
						onContextMenu={(e) => {
							e.preventDefault();
							if (props.isUnsynced) return;
							props.jumpToTime(line.time + 50);
							props.exitOverviewModeScrollingSoon(0);
						}}>
							{ !line.isInterlude && <div className="rnp-lyrics-overview-line-original">{line.originalLyric}</div> }
							{ line.romanLyric && props.showRomaji && <div className="rnp-lyrics-overview-line-romaji">{line.romanLyric}</div> }
							{ line.translatedLyric && props.showTranslation && <div className="rnp-lyrics-overview-line-translation">{line.translatedLyric}</div> }
					</div>
				})}
			</div>
		</div>
	);
}
