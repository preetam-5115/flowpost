import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api';
import { useAuth } from '../AuthContext';
import { useToast } from '../Toast';
import Icon from './Icon';
import { SpiralBlock } from './Spiral';

/** Genre chips. Used after signing up or logging in for the first time, and in Settings. */
export function GenreChooser({ onSaved, saveLabel = 'Save genres', compact = false }) {
  const { setUser } = useAuth();
  const toast = useToast();
  const [topics, setTopics] = useState(null);
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get('/meta').then((m) => {
      setTopics(m.topics.filter((t) => t.builtin || t.joined));
      setPicked(m.topics.filter((t) => t.joined).map((t) => t.name));
    }).catch((err) => toast(err.message));
  }, [toast]);

  const toggle = (name) => setPicked((p) => (p.includes(name) ? p.filter((x) => x !== name) : [...p, name]));
  const save = async () => {
    if (!picked.length) return toast('Pick at least one genre');
    setBusy(true);
    try {
      const { user } = await api.put('/users/me/genres', { genres: picked });
      setUser(user);
      toast('Genres saved');
      onSaved?.();
    } catch (err) { toast(err.message); }
    setBusy(false);
    return undefined;
  };

  if (!topics) return <SpiralBlock text="" size={32} />;
  return (
    <>
      <div className="genre-grid" role="group" aria-label="Genres">
        {topics.map((t) => (
          <button type="button" key={t.name} className={`genre-chip ${picked.includes(t.name) ? 'on' : ''}`} aria-pressed={picked.includes(t.name)} onClick={() => toggle(t.name)}>
            <Icon name={t.name} size={13} /> {t.name}
          </button>
        ))}
      </div>
      <div className={compact ? '' : 'dialog-actions'}>
        <button className="btn-save" onClick={save} disabled={busy}>{busy ? 'Saving…' : saveLabel}</button>
      </div>
    </>
  );
}

const SKIP_KEY = 'fp_genres_later';
const skipped = () => { try { return sessionStorage.getItem(SKIP_KEY) === '1'; } catch { return false; } };

export default function GenrePicker() {
  const [hidden, setHidden] = useState(skipped);
  const later = () => {
    try { sessionStorage.setItem(SKIP_KEY, '1'); } catch { /* private mode */ }
    setHidden(true);
  };
  if (hidden) return null;
  return createPortal(
    <div className="dialog-overlay">
      <div className="dialog genre-modal" role="dialog" aria-label="Choose your genres">
        <div className="spiral-head">
          <img src="/spiral.png" alt="" draggable={false} />
          <h3>What are you into?</h3>
        </div>
        <p>Pick the genres you like. Your "For you" tab on Global shows posts from them, and you can change them any time in Settings.</p>
        <GenreChooser saveLabel="Continue" onSaved={() => setHidden(true)} />
        <button className="link-btn" style={{ marginTop: 10 }} onClick={later}>Not now</button>
      </div>
    </div>,
    document.body,
  );
}
