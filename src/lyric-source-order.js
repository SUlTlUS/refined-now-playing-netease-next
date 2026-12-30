export const DEFAULT_LYRIC_SOURCE_ORDER = ['official', 'amll', 'aligner'];

export const LYRIC_SOURCE_ITEMS = [
	{ id: 'official', label: '网易云歌词', desc: '官方逐字 / 逐行歌词' },
	{ id: 'amll', label: 'AMLL 开源逐字库', desc: 'TTML 逐字 / 对唱 / 多译文' },
	{ id: 'aligner', label: 'LyricAligner', desc: '本地逐字对齐插件' },
];

const VALID_IDS = new Set(DEFAULT_LYRIC_SOURCE_ORDER);
const LEGACY_ALIASES = { ncm: 'official' };

export const parseLyricSourceOrder = (raw) => {
	let list = [];
	if (Array.isArray(raw)) {
		list = raw;
	} else if (typeof raw === 'string') {
		const trimmed = raw.trim();
		if (trimmed.startsWith('[')) {
			try {
				const parsed = JSON.parse(trimmed);
				if (Array.isArray(parsed)) {
					list = parsed;
				}
			} catch {
				list = [];
			}
		} else if (trimmed) {
			list = trimmed.split(',');
		}
	}

	const result = [];
	for (const item of list) {
		const rawId = String(item ?? '').trim();
		const id = LEGACY_ALIASES[rawId] ?? rawId;
		if (VALID_IDS.has(id) && !result.includes(id)) {
			result.push(id);
		}
	}
	for (const id of DEFAULT_LYRIC_SOURCE_ORDER) {
		if (!result.includes(id)) {
			result.push(id);
		}
	}
	return result;
};

export const serializeLyricSourceOrder = (order) => JSON.stringify(parseLyricSourceOrder(order));

export const getVisibleLyricSourceOrder = (order, hasAligner = false) => {
	const normalized = parseLyricSourceOrder(order);
	return hasAligner ? normalized : normalized.filter((id) => id !== 'aligner');
};
