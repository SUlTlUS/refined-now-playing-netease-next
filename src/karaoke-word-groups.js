const LATIN_SYLLABLE_RE = /^[A-Za-z\u00C0-\u024F']+$/;
const LATIN_START_RE = /^[A-Za-z\u00C0-\u024F']/;
const LATIN_END_RE = /[A-Za-z\u00C0-\u024F']$/;

export const groupKaraokeWords = (dynamicLyric) => {
	if (!Array.isArray(dynamicLyric) || dynamicLyric.length === 0) return [];
	const groups = [];
	let i = 0;
	while (i < dynamicLyric.length) {
		const word = dynamicLyric[i];
		const text = String(word?.word ?? '');
		const canStart = !word?.isCJK && text.length > 0 && !/\s$/.test(text) && LATIN_END_RE.test(text) && LATIN_SYLLABLE_RE.test(text.trimStart());
		if (!canStart) {
			groups.push([{ word, index: i }]);
			i += 1;
			continue;
		}
		const bucket = [{ word, index: i }];
		let j = i + 1;
		while (j < dynamicLyric.length) {
			const prevText = String(bucket[bucket.length - 1].word?.word ?? '');
			if (/\s$/.test(prevText) || bucket[bucket.length - 1].word?.endsWithSpace) break;
			const next = dynamicLyric[j];
			const nextText = String(next?.word ?? '');
			if (next?.isCJK || !nextText || /^\s/.test(nextText) || !LATIN_START_RE.test(nextText)) break;
			if (!LATIN_SYLLABLE_RE.test(nextText.trimEnd())) break;
			bucket.push({ word: next, index: j });
			j += 1;
			if (/\s$/.test(nextText) || next?.endsWithSpace) break;
		}
		groups.push(bucket);
		i = j;
	}
	return groups;
};
