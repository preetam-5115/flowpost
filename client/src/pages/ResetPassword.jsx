import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../AuthContext';
import AuthCard from './AuthCard';

export default function ResetPassword() {
  const { token } = useParams();
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (password !== confirm) return setError('Passwords do not match.');
    setBusy(true);
    setError('');
    try {
      await api.post('/auth/reset-password', { token, password });
      setUser(null);
      navigate('/login', { replace: true, state: { notice: 'Password changed. Log in with your new password.' } });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <AuthCard subtitle="Choose a new password">
      {error && <div className="error-box">{error}</div>}
      <form onSubmit={submit}>
        <div className="form-group">
          <label htmlFor="rPass">New Password</label>
          <input id="rPass" type="password" autoComplete="new-password" placeholder="At least 6 characters" minLength={6} required value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <div className="form-group">
          <label htmlFor="rConfirm">Confirm Password</label>
          <input id="rConfirm" type="password" autoComplete="new-password" placeholder="Re-enter password" minLength={6} required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Set New Password'}</button>
      </form>
      <div className="footer-link"><Link to="/login">Back to log in</Link></div>
    </AuthCard>
  );
}
