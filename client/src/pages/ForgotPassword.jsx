import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import AuthCard from './AuthCard';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/auth/forgot-password', { email });
      setSent(true);
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  };

  return (
    <AuthCard subtitle="Reset your password">
      {sent ? (
        <div className="info-box">If that email has an account, a reset link is on its way. It is valid for 1 hour.</div>
      ) : (
        <form onSubmit={submit}>
          {error && <div className="error-box">{error}</div>}
          <div className="form-group">
            <label htmlFor="fEmail">Email</label>
            <input id="fEmail" type="email" placeholder="your@email.com" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Send Reset Link'}</button>
        </form>
      )}
      <div className="footer-link"><Link to="/login">Back to log in</Link></div>
    </AuthCard>
  );
}
