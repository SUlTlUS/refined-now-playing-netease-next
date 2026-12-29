import { getSetting, isPlaceholderCoverUrl } from './utils.js';
import { useRnpLyricPageOpen } from './rnp-page-state.js';
const useState = React.useState;
const useEffect = React.useEffect;

const getCoverType = () => {
	const type = getSetting('cover-blurry-shadow', 'true');
	if (type == 'true') {
		return 'colorful';
	} else {
		return 'black';
	}
};

export function CoverShadow(props) {
	const [type, setType] = useState(getCoverType()); // black and colorful
	const [rectangleCover, setRectangleCover] = useState(getSetting('rectangle-cover', true));
	const [url, setUrl] = useState('');
	const pageOpen = useRnpLyricPageOpen();

	const image = props.image;

	useEffect(() => {
		if (!pageOpen || !image) return;
		const updateUrlIfReady = () => {
			const src = image.currentSrc || image.src;
			if (!image.complete || isPlaceholderCoverUrl(src) || image.naturalWidth <= 1) return;
			setUrl((prev) => (prev === src ? prev : src));
		};
		const onCoverChange = (e) => {
			const nextUrl = e.detail?.url;
			if (!nextUrl || isPlaceholderCoverUrl(nextUrl)) return;
			setUrl((prev) => (prev === nextUrl ? prev : nextUrl));
		};
		updateUrlIfReady();
		document.addEventListener('rnp-cover-change', onCoverChange);
		return () => {
			document.removeEventListener('rnp-cover-change', onCoverChange);
		};
	}, [image, pageOpen]);

	useEffect(() => {
		if (!pageOpen) return;
		const syncRectangle = () => {
			setRectangleCover(document.body.classList.contains('rectangle-cover'));
		};
		const onRectangleCover = (e) => {
			setRectangleCover(Boolean(e.detail));
		};
		syncRectangle();
		document.addEventListener('rnp-rectangle-cover', onRectangleCover);
		return () => {
			document.removeEventListener('rnp-rectangle-cover', onRectangleCover);
		};
	}, [pageOpen]);

	useEffect(() => {
		const onType = (e) => {
			setType(e.detail.type ?? 'colorful');
		};
		document.addEventListener('rnp-cover-shadow-type', onType);
		return () => {
			document.removeEventListener('rnp-cover-shadow-type', onType);
		};
	}, []);
	
	if (!url) return null;

	if (type === 'black') {
		return null;
	}

	return (
		<style>
			{`
				.n-single .cdwrap::before {
					content: '';
					display: block;
					background-image: url(${url});
					background-size: cover;
					background-position: center;
					background-repeat: no-repeat;
					position: absolute;
					left: 0;
					right: 0;
					top: 0;
					bottom: 0;
					filter: saturate(1.3) brightness(1.2) blur(25px);
					opacity: .6;
					${
						rectangleCover ?
						`
							border-radius: 16px;
							transform: translateY(4%);
						`
						:
						`
							border-radius: 50%;
						`
					}
				}
				.n-single .cdwrap .cdimg{
					box-shadow: none !important;
				}
			`}
		</style>
	);
}