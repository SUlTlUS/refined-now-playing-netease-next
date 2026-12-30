const MAX_OVERLAP_LOOKBACK = 16;
const SIMULTANEOUS_START_TOLERANCE_MS = 20;
const SIMULTANEOUS_END_TOLERANCE_MS = 50;
const MIN_MEANINGFUL_OVERLAP_MS = 300;

export const getActiveLyricLineIndexes = (lyrics, currentLine, currentTimeMs) => {
	if (!Array.isArray(lyrics) || lyrics.length === 0 || currentLine < 0 || currentLine >= lyrics.length) {
		return [];
	}

	const active = [currentLine];
	const curLine = lyrics[currentLine];
	if (!curLine || !Number.isFinite(currentTimeMs)) {
		return active;
	}

	const curTime = Number(curLine.time);
	const curDuration = Number(curLine.duration);
	const curEnd = Number.isFinite(curTime) && Number.isFinite(curDuration) && curDuration > 0
		? curTime + curDuration
		: NaN;
	const lowerBound = Math.max(0, currentLine - MAX_OVERLAP_LOOKBACK);
	for (let i = currentLine - 1; i >= lowerBound; i -= 1) {
		const line = lyrics[i];
		if (!line || line.isInterlude || line.originalLyric === '') {
			continue;
		}
		const lineTime = Number(line.time);
		const lineDuration = Number(line.duration);
		if (!Number.isFinite(lineTime) || !Number.isFinite(lineDuration) || lineDuration <= 0) {
			continue;
		}
		const lineEnd = lineTime + lineDuration;
		const isSimultaneousStart = Number.isFinite(curTime) && Math.abs(lineTime - curTime) <= SIMULTANEOUS_START_TOLERANCE_MS;
		const isSimultaneousEnd = Number.isFinite(curEnd) && Math.abs(lineEnd - curEnd) <= SIMULTANEOUS_END_TOLERANCE_MS;
		if (lineTime > currentTimeMs || (currentTimeMs >= lineEnd && !(isSimultaneousStart && isSimultaneousEnd))) {
			continue;
		}
		const isMeaningfulOverlap = Number.isFinite(curTime) && (lineEnd - curTime) >= MIN_MEANINGFUL_OVERLAP_MS;
		if (isSimultaneousStart || isMeaningfulOverlap) {
			active.push(i);
		}
	}

	active.sort((a, b) => a - b);
	return active;
};

export const getContiguousActiveSpan = (activeLineSet, current, scrollingMode = false) => {
	const lastActive = current;
	let firstActive = current;
	if (!scrollingMode && activeLineSet && typeof activeLineSet.has === 'function') {
		while (firstActive > 0 && activeLineSet.has(firstActive - 1)) {
			firstActive -= 1;
		}
	}
	return { firstActive, lastActive };
};
