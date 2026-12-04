import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useToast } from '../Toast';
import Icon from './Icon';
import Spiral from './Spiral';

const MAX_SHOWN = 5;

/** A video that shows the FlowPost spiral while it buffers. */
export function Video({ downloadable, ...props }) {
  const [buffering, setBuffering] = useState(false);
  return (
    <>
      <video
        {...props}
        controlsList={downloadable ? undefined : 'nodownload noremoteplayback'}
        disablePictureInPicture={!downloadable}
        onWaiting={() => setBuffering(true)}
        onLoadStart={() => setBuffering(Boolean(props.autoPlay))}
        onPlaying={() => setBuffering(false)}
        onCanPlay={() => setBuffering(false)}
        onPause={() => setBuffering(false)}
      />
      {buffering && <div className="media-buffer"><Spiral size={40} label="Buffering" /></div>}
    </>
  );
}

/** Saves a file only when its owner allows downloads. The server checks this as well. */
export function DownloadButton({ url }) {
  const toast = useToast();
  const save = async (e) => {
    e.stopPropagation();
    try {
      const res = await fetch(`${url}?download=1`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Download failed.');
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || 'flowpost-file';
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (err) { toast(err.message); }
  };
  return <button className="media-download" onClick={save} aria-label="Download"><Icon name="download" size={12} /> Save</button>;
}

function Lightbox({ media, start, downloadable, onClose }) {
  const [index, setIndex] = useState(start);
  const count = media.length;
  const step = (by) => setIndex((i) => (i + by + count) % count);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight' && count > 1) step(1);
      if (e.key === 'ArrowLeft' && count > 1) step(-1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const item = media[index];
  return createPortal(
    <div className={`lightbox ${downloadable ? '' : 'protected-media'}`} onClick={(e) => e.target === e.currentTarget && onClose()}>
      {item.type === 'image'
        ? <img src={item.url} alt="" draggable={false} />
        : <div className="lightbox-video"><Video key={item.url} src={item.url} controls autoPlay downloadable={downloadable} /></div>}
      <button className="lightbox-btn lightbox-close" aria-label="Close" onClick={onClose}>✕</button>
      {downloadable && <DownloadButton url={item.url} />}
      {count > 1 && <button className="lightbox-btn lightbox-prev" aria-label="Previous" onClick={() => step(-1)}>‹</button>}
      {count > 1 && <button className="lightbox-btn lightbox-next" aria-label="Next" onClick={() => step(1)}>›</button>}
      {count > 1 && <div className="lightbox-count">{index + 1} / {count}</div>}
    </div>,
    document.body,
  );
}

export default function MediaCollage({ media, downloadable = false }) {
  const [open, setOpen] = useState(null);
  const n = media.length;
  if (!n) return null;

  const countClass = n <= 4 ? `count-${n}` : 'count-many';
  const shown = media.slice(0, MAX_SHOWN);

  return (
    <div className={`media-collage ${countClass} ${downloadable ? '' : 'protected-media'}`}>
      <div className="collage-grid">
        {shown.map((m, i) => {
          const hidden = i === shown.length - 1 && n > MAX_SHOWN ? n - MAX_SHOWN + 1 : 0;
          return (
            <div className="collage-item" key={m.url}>
              {m.type === 'video' && !hidden
                ? <Video src={m.url} controls preload="metadata" downloadable={downloadable} />
                : (
                  <button className="collage-open" aria-label={hidden ? `Show ${hidden} more` : 'Open image'} onClick={() => setOpen(i)}>
                    {m.type === 'image' ? <img src={m.url} alt="" loading="lazy" draggable={false} /> : <video src={m.url} preload="metadata" />}
                  </button>
                )}
              {hidden > 0 && <div className="collage-overflow">+{hidden}</div>}
              {downloadable && !hidden && <DownloadButton url={m.url} />}
            </div>
          );
        })}
      </div>
      {open !== null && <Lightbox media={media} start={open} downloadable={downloadable} onClose={() => setOpen(null)} />}
    </div>
  );
}
