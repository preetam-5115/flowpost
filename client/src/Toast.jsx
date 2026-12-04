import { createContext, useCallback, useContext, useRef, useState } from 'react';

const ToastContext = createContext(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }) {
  const [state, setState] = useState({ message: '', show: false });
  const timer = useRef();

  const toast = useCallback((message) => {
    clearTimeout(timer.current);
    setState({ message, show: true });
    timer.current = setTimeout(() => setState((s) => ({ ...s, show: false })), 3000);
  }, []);

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div className={`toast ${state.show ? 'show' : ''}`} role="status">{state.message}</div>
    </ToastContext.Provider>
  );
}
