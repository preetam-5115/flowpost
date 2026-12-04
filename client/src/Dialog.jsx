import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const DialogContext = createContext(null);

/**
 * In-app replacements for window.confirm and window.prompt.
 *   const dialog = useDialog();
 *   if (await dialog.confirm({ title: 'Delete post?', confirmLabel: 'Delete', danger: true })) …
 *   const url = await dialog.prompt({ title: 'Add a link', placeholder: 'https://…' });
 */
export const useDialog = () => useContext(DialogContext);

function DialogBox({ request, onDone }) {
  const [value, setValue] = useState(request.defaultValue || '');
  const input = useRef();
  const confirmButton = useRef();
  useEffect(() => {
    (request.kind === 'prompt' ? input : confirmButton).current?.focus();
    const onKey = (e) => { if (e.key === 'Escape') onDone(null); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [request, onDone]);

  const accept = () => onDone(request.kind === 'prompt' ? value : true);
  return createPortal(
    <div className="dialog-overlay" onMouseDown={(e) => e.target === e.currentTarget && onDone(null)}>
      <form className="dialog" role="alertdialog" aria-label={request.title} onSubmit={(e) => { e.preventDefault(); accept(); }}>
        <h3>{request.title}</h3>
        {request.message && <p>{request.message}</p>}
        {request.kind === 'prompt' && (
          <input ref={input} type={request.inputType || 'text'} placeholder={request.placeholder} value={value} onChange={(e) => setValue(e.target.value)} />
        )}
        <div className="dialog-actions">
          {request.kind !== 'alert' && <button type="button" className="btn-cancel" onClick={() => onDone(null)}>{request.cancelLabel || 'Cancel'}</button>}
          <button ref={confirmButton} type="submit" className={request.danger ? 'btn-danger' : 'btn-save'}>{request.confirmLabel || 'OK'}</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

export function DialogProvider({ children }) {
  const [request, setRequest] = useState(null);
  const open = useCallback((kind, options) => new Promise((resolve) => setRequest({ ...options, kind, resolve })), []);
  const done = useCallback((result) => {
    setRequest((current) => {
      current?.resolve(current.kind === 'confirm' ? Boolean(result) : result);
      return null;
    });
  }, []);
  const [api] = useState(() => ({
    confirm: (options) => open('confirm', options),
    prompt: (options) => open('prompt', options),
    alert: (options) => open('alert', options),
  }));
  return (
    <DialogContext.Provider value={api}>
      {children}
      {request && <DialogBox key={request.title} request={request} onDone={done} />}
    </DialogContext.Provider>
  );
}
