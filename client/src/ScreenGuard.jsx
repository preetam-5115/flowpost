import { useEffect, useState } from 'react';
import Spiral from './components/Spiral';

/**
 * Discourages screenshots and screen recording. A web page cannot fully block the
 * operating system's screenshot keys, so this does what a browser allows:
 * the page blurs whenever it loses focus (as most snipping tools take focus),
 * the Print Screen key covers the page and clears the clipboard, printing is
 * switched off, and protected media can't be dragged or saved by right-click.
 */
export default function ScreenGuard() {
  const [shield, setShield] = useState(false);

  useEffect(() => {
    const hide = () => document.body.classList.add('screen-hidden');
    const show = () => document.body.classList.remove('screen-hidden');
    const onVisibility = () => (document.hidden ? hide() : show());
    let shieldTimer;
    const flash = () => {
      setShield(true);
      clearTimeout(shieldTimer);
      shieldTimer = setTimeout(() => setShield(false), 1500);
      navigator.clipboard?.writeText('').catch(() => {});
    };
    const onKey = (e) => {
      const key = e.key?.toLowerCase();
      const macCapture = e.metaKey && e.shiftKey && ['3', '4', '5', 's'].includes(key);
      const winSnip = e.metaKey && e.shiftKey && key === 's';
      if (key === 'printscreen' || macCapture || winSnip) {
        e.preventDefault();
        flash();
      }
      if ((e.ctrlKey || e.metaKey) && key === 'p') {
        e.preventDefault();
        flash();
      }
    };
    const onContext = (e) => {
      if (e.target.closest?.('img, video, .protected-media')) e.preventDefault();
    };
    const onDrag = (e) => { if (e.target.closest?.('img, video')) e.preventDefault(); };

    window.addEventListener('blur', hide);
    window.addEventListener('focus', show);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('keydown', onKey, true);
    const onKeyUp = (e) => { if (e.key === 'PrintScreen') flash(); };
    document.addEventListener('keyup', onKeyUp, true);
    document.addEventListener('contextmenu', onContext);
    document.addEventListener('dragstart', onDrag);
    return () => {
      window.removeEventListener('blur', hide);
      window.removeEventListener('focus', show);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('keyup', onKeyUp, true);
      document.removeEventListener('contextmenu', onContext);
      document.removeEventListener('dragstart', onDrag);
      show();
    };
  }, []);

  if (!shield) return null;
  return (
    <div className="screen-shield" role="alert">
      <Spiral size={44} />
      <strong>Screenshots aren't allowed on FlowPost</strong>
      <span>Please respect what people share with you.</span>
    </div>
  );
}
