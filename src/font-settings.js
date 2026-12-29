import * as React from 'react';
import { getSetting, setSetting } from './utils';
import './font-settings.scss';

const useEffect = React.useEffect;
const useMemo = React.useMemo;
const useRef = React.useRef;
const useState = React.useState;

const safeParseFontList = () => {
	try {
		const parsed = JSON.parse(getSetting('font-family', '[]'));
		return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string' && item.trim()) : [];
	} catch {
		return [];
	}
};

const applyCustomFontStyle = (fontFamily) => {
	let style = document.querySelector('#rnp-font-family-controller');
	if (!style) {
		style = document.createElement('style');
		style.id = 'rnp-font-family-controller';
		document.head.appendChild(style);
	}
	const list = Array.isArray(fontFamily) ? fontFamily : [];
	style.innerHTML = `
		body.rnp-custom-font .g-single-track .lyric *,
		body.rnp-custom-font .n-single .head * {
			font-family: ${list.length ? list.map((font) => `'${font}'`).join(', ') : 'inherit'} !important;
		}
	`;
};

export const applySavedCustomFontStyle = () => {
	applyCustomFontStyle(safeParseFontList());
};

export function FontSettings() {
	const [fontList, setFontList] = useState([]);
	const [fontFamily, setFontFamily] = useState(safeParseFontList);
	const [query, setQuery] = useState('');
	const [open, setOpen] = useState(false);
	const [activeIndex, setActiveIndex] = useState(0);
	const rootRef = useRef(null);
	const inputRef = useRef(null);

	useEffect(() => {
		let cancelled = false;
		async function getFontList() {
			try {
				const res = await legacyNativeCmder.call('os.querySystemFonts');
				if (!cancelled) {
					setFontList(Array.isArray(res?.[1]) ? res[1] : []);
				}
			} catch (error) {
				console.debug('Failed to query system fonts', error);
			}
		}
		getFontList();
		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		applyCustomFontStyle(fontFamily);
		setSetting('font-family', JSON.stringify(fontFamily));
	}, [fontFamily]);

	useEffect(() => {
		if (!open) return;
		const onDocumentMouseDown = (event) => {
			if (!rootRef.current?.contains(event.target)) {
				setOpen(false);
			}
		};
		document.addEventListener('mousedown', onDocumentMouseDown);
		return () => {
			document.removeEventListener('mousedown', onDocumentMouseDown);
		};
	}, [open]);

	const filteredOptions = useMemo(() => {
		const keyword = query.trim().toLowerCase();
		const selected = new Set(fontFamily);
		const matches = [];
		for (const font of fontList) {
			if (selected.has(font)) continue;
			if (!keyword || font.toLowerCase().includes(keyword)) {
				matches.push(font);
				if (matches.length >= 60) break;
			}
		}
		return matches;
	}, [fontList, fontFamily, query]);

	useEffect(() => {
		setActiveIndex(0);
	}, [query, filteredOptions.length]);

	const addFont = (name) => {
		const trimmed = String(name ?? '').trim();
		if (!trimmed) return;
		setFontFamily((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
		setQuery('');
		setActiveIndex(0);
		inputRef.current?.focus();
	};

	const removeFont = (name) => {
		setFontFamily((prev) => prev.filter((item) => item !== name));
	};

	const onKeyDown = (event) => {
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			setOpen(true);
			if (filteredOptions.length > 0) {
				setActiveIndex((prev) => (prev + 1) % filteredOptions.length);
			}
			return;
		}
		if (event.key === 'ArrowUp') {
			event.preventDefault();
			setOpen(true);
			if (filteredOptions.length > 0) {
				setActiveIndex((prev) => (prev - 1 + filteredOptions.length) % filteredOptions.length);
			}
			return;
		}
		if (event.key === 'Enter') {
			event.preventDefault();
			if (open && filteredOptions[activeIndex] && query.trim() === '') {
				addFont(filteredOptions[activeIndex]);
			} else if (open && filteredOptions[activeIndex] && query.trim().toLowerCase() === filteredOptions[activeIndex].toLowerCase()) {
				addFont(filteredOptions[activeIndex]);
			} else if (query.trim()) {
				addFont(query);
			} else if (open && filteredOptions[activeIndex]) {
				addFont(filteredOptions[activeIndex]);
			}
			return;
		}
		if (event.key === 'Escape') {
			setOpen(false);
			return;
		}
		if (event.key === 'Backspace' && !query && fontFamily.length > 0) {
			removeFont(fontFamily[fontFamily.length - 1]);
		}
	};

	return (
		<>
			<div className="rnp-font-picker" ref={rootRef}>
				<div
					className={`rnp-font-picker-box${open ? ' focused' : ''}`}
					onClick={() => {
						inputRef.current?.focus();
						setOpen(true);
					}}
				>
					{fontFamily.map((font) => (
						<span className="rnp-font-chip" key={font}>
							<span className="rnp-font-chip-label">{font}</span>
							<button
								type="button"
								className="rnp-font-chip-remove"
								aria-label={`移除字体 ${font}`}
								onClick={(event) => {
									event.stopPropagation();
									removeFont(font);
								}}
							>
								×
							</button>
						</span>
					))}
					<input
						ref={inputRef}
						type="text"
						className="rnp-font-picker-input"
						value={query}
						placeholder={fontFamily.length === 0 ? '选择或输入字体' : ''}
						onFocus={() => setOpen(true)}
						onChange={(event) => {
							setQuery(event.target.value);
							setOpen(true);
						}}
						onKeyDown={onKeyDown}
					/>
				</div>
				{open && filteredOptions.length > 0 && (
					<ul className="rnp-font-picker-dropdown" role="listbox">
						{filteredOptions.map((option, index) => (
							<li
								key={option}
								role="option"
								aria-selected={index === activeIndex}
								className={`rnp-font-picker-option${index === activeIndex ? ' active' : ''}`}
								onMouseEnter={() => setActiveIndex(index)}
								onMouseDown={(event) => {
									event.preventDefault();
									addFont(option);
								}}
							>
								{option}
							</li>
						))}
					</ul>
				)}
			</div>
			<span className="rnp-checkbox-note">某些字体可能不在列表中，需要手动输入</span>
			<span className="rnp-checkbox-note">如果顺序在前的字体缺少某些字符，则会使用顺序在后的字体，依次顺延</span>
			<label className="rnp-checkbox-label">字体预设</label>
			<FontPreset fonts={['MiSans Medium', 'MiSans']} name="MISans" url="https://cdn.cnbj1.fds.api.mi-img.com/vipmlmodel/font/MiSans/MiSans.zip" setFontFamily={setFontFamily} fontList={fontList} />
			<FontPreset fonts={['Source Han Sans SC VF', 'Source Han Sans CN', 'Noto Sans', '思源黑体', 'Source Han Sans VF', 'Source Han Sans']} name="思源黑体" url="https://github.com/adobe-fonts/source-han-sans/raw/release/Variable/OTF/SourceHanSansSC-VF.otf" setFontFamily={setFontFamily} fontList={fontList} />
			<FontPreset fonts={['Source Han Serif SC VF', 'Source Han Serif CN', 'Noto Serif', '思源宋体', 'Source Han Serif VF', 'Source Han Serif']} name="思源宋体" url="https://github.com/adobe-fonts/source-han-serif/raw/release/Variable/OTF/SourceHanSerifSC-VF.otf" setFontFamily={setFontFamily} fontList={fontList} />
			<FontPreset fonts={['PingFang SC', '苹方 常规']} name="苹方" url="https://github.com/ShmilyHTT/PingFang/archive/refs/heads/master.zip" setFontFamily={setFontFamily} fontList={fontList} />
			<FontPreset fonts={['Microsoft YaHei UI', 'Microsoft YaHei']} name="微软雅黑" url="" setFontFamily={setFontFamily} fontList={fontList} />
			<FontPreset fonts={['Microsoft JhengHei UI', 'Microsoft JhengHei']} name="微软正黑" url="" setFontFamily={setFontFamily} fontList={fontList} />
		</>
	);
}

function FontPreset(props) {
	const hasFont = props.fonts.some((font) => props.fontList.includes(font));

	return (
		<div className="rnp-font-preset">
			<label className="rnp-font-preset-label">{props.name}</label>
			{hasFont && (
				<button className="rnp-font-preset-button" onClick={() => props.setFontFamily(props.fonts)}>应用</button>
			)}
			{!hasFont && (
				<button
					className="rnp-download-font-button"
					onClick={async () => {
						await betterncm.app.exec(props.url);
					}}
				>
					<svg xmlns="http://www.w3.org/2000/svg" height="20" viewBox="0 96 960 960" width="20"><path d="M259.717 895q-40.442 0-69.08-28.787Q162 837.425 162 797v-74h98v74h440v-74h98v74q0 40.425-28.799 69.213Q740.401 895 699.96 895H259.717ZM481 727 249 495l70-68 113 113V203h98v337l113-113 70 68-232 232Z" /></svg>
				</button>
			)}
		</div>
	);
}
