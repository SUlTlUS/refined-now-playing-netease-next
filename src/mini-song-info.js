import './mini-song-info.scss';
import { isPlaceholderCoverUrl } from './utils.js';
import { useRnpLyricPageOpen } from './rnp-page-state.js';

const useState = React.useState;
const useEffect = React.useEffect;

export function MiniSongInfo(props) {
	const [title, setTitle] = useState('');
	const [artist, setArtist] = useState('');
	const [album, setAlbum] = useState('');
	const pageOpen = useRnpLyricPageOpen();

	const image = props.image;

	useEffect(() => {
		if (!pageOpen || !image) return;
		const updateAlbumIfReady = () => {
			const activeUrl = document.body?.dataset?.rnpCoverUrl;
			if (activeUrl && !isPlaceholderCoverUrl(activeUrl)) {
				setAlbum((prev) => (prev === activeUrl ? prev : activeUrl));
				return;
			}
			const src = image.currentSrc || image.src;
			if (!image.complete || isPlaceholderCoverUrl(src) || image.naturalWidth <= 1) return;
			setAlbum((prev) => (prev === src ? prev : src));
		};
		const onCoverChange = (e) => {
			const nextUrl = e.detail?.url;
			if (!nextUrl || isPlaceholderCoverUrl(nextUrl)) return;
			setAlbum((prev) => (prev === nextUrl ? prev : nextUrl));
		};
		updateAlbumIfReady();
		document.addEventListener('rnp-cover-change', onCoverChange);
		return () => {
			document.removeEventListener('rnp-cover-change', onCoverChange);
		};
	}, [image, pageOpen]);

	const infContainer = props.infContainer;
	useEffect(() => {
		if (!pageOpen || !infContainer) return;
		let rafId = 0;
		const syncInfo = () => {
			const nextTitle = infContainer.querySelector('.title .name')?.textContent?.trim() ?? '';
			const nextArtist = Array.from(infContainer.querySelectorAll('.info .playfrom > li:first-child a'))
				.map((a) => a.textContent.trim())
				.join(' / ');
			setTitle((prev) => (prev === nextTitle ? prev : nextTitle));
			setArtist((prev) => (prev === nextArtist ? prev : nextArtist));
		};
		const scheduleSync = () => {
			if (rafId) return;
			rafId = requestAnimationFrame(() => {
				rafId = 0;
				syncInfo();
			});
		};
		syncInfo();
		const observer = new MutationObserver(scheduleSync);
		observer.observe(infContainer, { childList: true, subtree: true });
		return () => {
			observer.disconnect();
			if (rafId) {
				cancelAnimationFrame(rafId);
			}
		};
	}, [infContainer, pageOpen]);

	return (
		<>
			<div className="album">
				<img src={album} alt="" />
			</div>
			<div className="info">
				<div className="title">{title}</div>
				<div className="artist">{artist}</div>
			</div>
		</>
	);
}