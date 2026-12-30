const DEFAULT_AMLL_TTML_MIRRORS = [
	'https://amlldb.bikonoo.com/ncm-lyrics/{id}.ttml',
	'https://amll.mirror.dimeta.top/api/db/ncm-lyrics/{id}.ttml',
	'https://raw.githubusercontent.com/amll-dev/amll-ttml-db/main/ncm-lyrics/{id}.ttml',
];

const MAX_CACHE_ENTRIES = 200;
const REQUEST_TIMEOUT_MS = 5000;
const ttmlCache = new Map();

const XML_ENTITIES = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
};

const decodeXmlEntities = (input = '') => String(input).replace(
	/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g,
	(match, entity) => {
		if (entity[0] === '#') {
			const code = entity[1] === 'x' || entity[1] === 'X'
				? parseInt(entity.slice(2), 16)
				: parseInt(entity.slice(1), 10);
			return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
				? String.fromCodePoint(code)
				: match;
		}
		return XML_ENTITIES[entity] ?? match;
	}
);

const getAttr = (attrs, name) => {
	const match = attrs.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)')`));
	return match ? decodeXmlEntities(match[2] ?? match[3] ?? '') : '';
};

const stripTags = (xml) => decodeXmlEntities(String(xml).replace(/<[^>]+>/g, ''));

export const parseTtmlTime = (timeStr) => {
	const raw = String(timeStr ?? '').trim();
	if (!raw) return null;

	const hmsMatch = raw.match(/^(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/);
	if (hmsMatch) {
		const hours = Number(hmsMatch[1] || 0);
		const minutes = Number(hmsMatch[2]);
		const seconds = Number(hmsMatch[3]);
		if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
			return null;
		}
		return Math.round((hours * 3600 + minutes * 60 + seconds) * 1000);
	}

	const secMatch = raw.match(/^(\d+(?:\.\d+)?)s?$/);
	if (secMatch) {
		const seconds = Number(secMatch[1]);
		return Number.isFinite(seconds) ? Math.round(seconds * 1000) : null;
	}

	return null;
};

const formatLrcTimestamp = (ms) => {
	const totalMs = Math.max(0, Math.round(ms));
	const minutes = Math.floor(totalMs / 60000);
	const seconds = Math.floor((totalMs % 60000) / 1000);
	const millis = totalMs % 1000;
	return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}]`;
};

const parseParagraphSpans = (innerXml) => {
	const words = [];
	const translations = [];
	const romans = [];
	const tagRegex = /<\/?span\b([^>]*)>/gi;
	let cursor = 0;
	let pendingSpace = false;
	let match;

	while ((match = tagRegex.exec(innerXml)) !== null) {
		const fullTag = match[0];
		const isClose = fullTag.startsWith('</');
		if (isClose) {
			cursor = tagRegex.lastIndex;
			continue;
		}

		// Remember inter-span whitespace and only attach it when another word span follows.
		if (match.index > cursor && words.length > 0) {
			const betweenText = innerXml.slice(cursor, match.index);
			if (/\s/.test(decodeXmlEntities(betweenText))) {
				pendingSpace = true;
			}
		}

		const attrs = match[1] || '';
		const isSelfClosing = /\/\s*$/.test(attrs);
		if (isSelfClosing) {
			cursor = tagRegex.lastIndex;
			continue;
		}

		const contentStart = tagRegex.lastIndex;
		let depth = 1;
		let contentEnd = innerXml.length;
		let closeEnd = innerXml.length;
		let nested;

		while (depth > 0 && (nested = tagRegex.exec(innerXml)) !== null) {
			const nestedTag = nested[0];
			const nestedClose = nestedTag.startsWith('</');
			const nestedSelfClosing = !nestedClose && /\/\s*$/.test(nested[1] || '');
			if (nestedClose) {
				depth -= 1;
				if (depth === 0) {
					contentEnd = nested.index;
					closeEnd = tagRegex.lastIndex;
				}
			} else if (!nestedSelfClosing) {
				depth += 1;
			}
		}

		const rawContent = innerXml.slice(contentStart, contentEnd);
		const role = getAttr(attrs, 'ttm:role');

		if (role === 'x-bg') {
			cursor = closeEnd;
			continue;
		}
		if (role === 'x-translation') {
			const text = stripTags(rawContent).trim();
			if (text) translations.push(text);
			cursor = closeEnd;
			continue;
		}
		if (role === 'x-roman') {
			const text = stripTags(rawContent).trim();
			if (text) romans.push(text);
			cursor = closeEnd;
			continue;
		}

		const begin = parseTtmlTime(getAttr(attrs, 'begin'));
		const end = parseTtmlTime(getAttr(attrs, 'end'));
		const text = stripTags(rawContent);
		if (begin !== null && end !== null && text.length > 0) {
			if (pendingSpace && words.length > 0 && !/\s$/.test(words[words.length - 1].word)) {
				words[words.length - 1].word += ' ';
			}
			pendingSpace = false;
			words.push({
				time: begin,
				duration: Math.max(0, end - begin),
				word: text,
			});
		}
		cursor = closeEnd;
	}

	return { words, translations, romans };
};

const parseHeadAgents = (xml) => {
	const groupAgents = new Set(['v1000']);
	const headMatch = xml.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i);
	if (!headMatch) {
		return groupAgents;
	}
	const agentRegex = /<ttm:agent\b([^>]*)\/?\s*>/gi;
	let match;
	while ((match = agentRegex.exec(headMatch[1])) !== null) {
		const attrs = match[1] || '';
		const id = getAttr(attrs, 'xml:id') || getAttr(attrs, 'id');
		const type = getAttr(attrs, 'type').toLowerCase();
		if (id && (type === 'group' || type === 'other')) {
			groupAgents.add(id);
		}
	}
	return groupAgents;
};

const CREDIT_LABEL_PATTERN = /^(作词|作曲|编曲|词|曲|制作人?|混音|录音|监制|母带|出品|发行|统筹|策划|文案|和声|吉他|贝斯|鼓|钢琴|键盘|弦乐|演唱|原唱|翻唱|人声|声乐|OP|SP|Lyrics|Music|Arranged|Vocal|Mix|Master)$/i;
const CHORUS_LABEL_PATTERN = /^(合|合唱|众|齐|All|Together|Chorus)$/i;
const COLON_SPEAKER_PATTERN = /^([^：:\s()（）【】\[\]]{1,12})\s*[：:]\s*\S/;
const BRACKET_SPEAKER_PATTERN = /^[(\uff08\u3010\[]\s*(男|女|合|合唱)\s*[)\uff09\u3011\]]\s*\S/;

const extractSpeakerLabel = (text) => {
	const trimmed = String(text ?? '').trim();
	if (!trimmed) {
		return '';
	}
	const bracketMatch = trimmed.match(BRACKET_SPEAKER_PATTERN);
	if (bracketMatch) {
		return bracketMatch[1].trim();
	}
	const colonMatch = trimmed.match(COLON_SPEAKER_PATTERN);
	if (colonMatch) {
		const label = colonMatch[1].trim();
		if (!CREDIT_LABEL_PATTERN.test(label)) {
			return label;
		}
	}
	return '';
};

export const applyDuetMetadata = (lines, rawLyrics = null) => {
	if (!Array.isArray(lines) || lines.length === 0) {
		return lines;
	}

	const duetTimes = Array.isArray(rawLyrics?.duetTimes) ? rawLyrics.duetTimes : null;
	if (duetTimes && duetTimes.length > 0) {
		for (const line of lines) {
			if (!line || line.isInterlude || line.originalLyric === '') {
				continue;
			}
			const t = Number(line.time);
			if (!Number.isFinite(t)) {
				continue;
			}
			if (duetTimes.some((dt) => Math.abs(dt - t) <= 20)) {
				line.isDuet = true;
			}
		}
		return lines;
	}

	const soloCounts = new Map();
	const lineSpeakers = lines.map((line) => {
		if (!line || line.isInterlude || line.originalLyric === '') {
			return '';
		}
		const label = extractSpeakerLabel(line.originalLyric);
		if (label && !CHORUS_LABEL_PATTERN.test(label)) {
			soloCounts.set(label, (soloCounts.get(label) || 0) + 1);
		}
		return label;
	});

	if (soloCounts.size < 2) {
		return lines;
	}
	const hasMaleFemale = soloCounts.has('男') && soloCounts.has('女');
	const frequentSpeakers = Array.from(soloCounts.values()).filter((c) => c >= 2).length;
	if (!hasMaleFemale && frequentSpeakers < 2) {
		return lines;
	}

	let primarySpeaker = '';
	let activeIsDuet = false;
	for (let i = 0; i < lines.length; i += 1) {
		const line = lines[i];
		if (!line || line.isInterlude || line.originalLyric === '') {
			activeIsDuet = false;
			continue;
		}
		const speaker = lineSpeakers[i];
		if (speaker) {
			if (CHORUS_LABEL_PATTERN.test(speaker)) {
				activeIsDuet = false;
			} else {
				if (!primarySpeaker) {
					primarySpeaker = speaker;
				}
				activeIsDuet = speaker !== primarySpeaker;
			}
		}
		if (activeIsDuet) {
			line.isDuet = true;
		}
	}

	return lines;
};

export const parseTtmlToYrcPayload = (ttmlXml) => {
	const xml = String(ttmlXml ?? '');
	if (!xml) return null;

	const groupAgents = parseHeadAgents(xml);
	const bodyMatch = xml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
	const bodyContent = bodyMatch ? bodyMatch[1] : xml;

	const yrcLines = [];
	const lrcLines = [];
	const tlyricLines = [];
	const romalrcLines = [];
	const duetTimes = [];
	let primaryAgent = '';

	const pRegex = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
	let pMatch;
	while ((pMatch = pRegex.exec(bodyContent)) !== null) {
		const attrs = pMatch[1] || '';
		const inner = pMatch[2] || '';
		const { words, translations, romans } = parseParagraphSpans(inner);
		if (!words.length) {
			continue;
		}

		const pBegin = parseTtmlTime(getAttr(attrs, 'begin'));
		const pEnd = parseTtmlTime(getAttr(attrs, 'end'));
		const lineBegin = pBegin ?? words[0].time;
		const lastWord = words[words.length - 1];
		const lineEnd = pEnd ?? (lastWord.time + lastWord.duration);
		const lineDuration = Math.max(0, lineEnd - lineBegin);

		const agent = getAttr(attrs, 'ttm:agent');
		if (agent && !groupAgents.has(agent)) {
			if (!primaryAgent) {
				primaryAgent = agent;
			} else if (agent !== primaryAgent) {
				duetTimes.push(lineBegin);
			}
		}

		const yrcWords = words
			.map((w) => `(${w.time},${w.duration},0)${w.word.replace(/\(/g, '（')}`)
			.join('');
		yrcLines.push(`[${lineBegin},${lineDuration}]${yrcWords}`);

		const timestamp = formatLrcTimestamp(lineBegin);
		lrcLines.push(`${timestamp}${words.map((w) => w.word).join('').trim()}`);
		if (translations.length) {
			tlyricLines.push(`${timestamp}${translations.join(' / ')}`);
		}
		if (romans.length) {
			romalrcLines.push(`${timestamp}${romans.join(' ')}`);
		}
	}

	if (!yrcLines.length) {
		return null;
	}

	return {
		yrc: { lyric: yrcLines.join('\n') },
		lrc: { lyric: lrcLines.join('\n') },
		...(tlyricLines.length ? { tlyric: { lyric: tlyricLines.join('\n') } } : {}),
		...(romalrcLines.length ? { romalrc: { lyric: romalrcLines.join('\n') } } : {}),
		...(duetTimes.length ? { duetTimes } : {}),
		source: { name: 'AMLL TTML DB' },
	};
};

const setCache = (songId, value) => {
	if (ttmlCache.size >= MAX_CACHE_ENTRIES && !ttmlCache.has(songId)) {
		const oldestKey = ttmlCache.keys().next().value;
		ttmlCache.delete(oldestKey);
	}
	ttmlCache.set(songId, value);
};

export const clearAmllTtmlCache = () => {
	ttmlCache.clear();
};

const createTimedSignal = (outerSignal, timeoutMs = REQUEST_TIMEOUT_MS) => {
	if (typeof AbortController === 'undefined') {
		return { signal: outerSignal, cleanup: () => {} };
	}
	const controller = new AbortController();
	const onOuterAbort = () => controller.abort();
	if (outerSignal) {
		if (outerSignal.aborted) {
			controller.abort();
		} else {
			outerSignal.addEventListener('abort', onOuterAbort, { once: true });
		}
	}
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	return {
		signal: controller.signal,
		cleanup: () => {
			clearTimeout(timer);
			outerSignal?.removeEventListener?.('abort', onOuterAbort);
		},
	};
};

export const fetchAmllTtmlLyrics = async (
	songId,
	{
		signal,
		fetchImpl = typeof fetch === 'function' ? fetch : null,
		mirrors = DEFAULT_AMLL_TTML_MIRRORS,
	} = {}
) => {
	const id = String(songId ?? '').trim();
	if (!/^[1-9]\d*$/.test(id) || !fetchImpl) {
		return null;
	}
	if (ttmlCache.has(id)) {
		return ttmlCache.get(id);
	}

	for (const template of mirrors) {
		if (signal?.aborted) {
			return null;
		}
		const url = template.replace('{id}', encodeURIComponent(id));
		const timed = createTimedSignal(signal, REQUEST_TIMEOUT_MS);
		try {
			const res = await fetchImpl(url, { signal: timed.signal });
			if (res.status === 404) {
				setCache(id, null);
				return null;
			}
			if (!res.ok) {
				continue;
			}
			const xml = await res.text();
			const payload = parseTtmlToYrcPayload(xml);
			setCache(id, payload);
			return payload;
		} catch (error) {
			if (signal?.aborted) {
				return null;
			}
		} finally {
			timed.cleanup();
		}
	}

	return null;
};
