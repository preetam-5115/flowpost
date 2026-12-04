import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../AuthContext';
import AuthCard from './AuthCard';
import Spiral from '../components/Spiral';

export default function Login() {
  const { setUser } = useAuth();
  const location = useLocation();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { user } = await api.post('/auth/login', { identifier, password });
      setUser(user); // GuestOnly then sends the person to the page they wanted
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <AuthCard subtitle="Post, discuss and chat with your people">
      {location.state?.notice && <div className="info-box">{location.state.notice}</div>}
      {error && <div className="error-box">{error}</div>}
      <form onSubmit={submit}>
        <div className="form-group">
          <label htmlFor="loginId">Email or username</label>
          <input id="loginId" type="text" autoComplete="username" placeholder="Enter your email or username" required value={identifier} onChange={(e) => setIdentifier(e.target.value)} />
        </div>
        <div className="form-group">
          <label htmlFor="loginPass">Password</label>
          <input id="loginPass" type="password" autoComplete="current-password" placeholder="Enter your password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          <div className="forgot"><Link to="/forgot-password">Forgot password?</Link></div>
        </div>
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? <Spiral size={20} /> : 'Log In'}</button>
      </form>
      <div className="footer-link">Don't have an account? <Link to="/signup" state={location.state}>Sign up</Link></div>
    </AuthCard>
  );
}
