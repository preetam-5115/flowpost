import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../AuthContext';
import AuthCard from './AuthCard';
import Spiral from '../components/Spiral';

const FIELDS = [
  { name: 'fullName', label: 'Full Name', type: 'text', placeholder: 'Your full name', autoComplete: 'name' },
  { name: 'username', label: 'Username', type: 'text', placeholder: 'Letters, numbers, . and _ (3 to 50)', autoComplete: 'username', minLength: 3, maxLength: 50, pattern: '[A-Za-z0-9_.]{3,50}', title: 'Use 3 to 50 letters, numbers, dots or underscores.' },
  { name: 'email', label: 'Email', type: 'email', placeholder: 'your@email.com', autoComplete: 'email' },
  { name: 'dob', label: 'Date of Birth', type: 'date', autoComplete: 'bday' },
  { name: 'password', label: 'Password', type: 'password', placeholder: 'At least 6 characters', minLength: 6, autoComplete: 'new-password' },
  { name: 'confirm', label: 'Confirm Password', type: 'password', placeholder: 'Re-enter password', minLength: 6, autoComplete: 'new-password' },
];

export default function Signup() {
  const { setUser } = useAuth();
  const location = useLocation();
  const [form, setForm] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (form.password !== form.confirm) return setError('Passwords do not match.');
    setBusy(true);
    setError('');
    try {
      const { user } = await api.post('/auth/signup', form);
      setUser(user);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <AuthCard subtitle="Create your account">
      {error && <div className="error-box">{error}</div>}
      <form onSubmit={submit}>
        {FIELDS.map(({ name, label, ...input }) => (
          <div className="form-group" key={name}>
            <label htmlFor={`s-${name}`}>{label}</label>
            <input id={`s-${name}`} required {...input} value={form[name] || ''} onChange={(e) => setForm({ ...form, [name]: e.target.value })} />
          </div>
        ))}
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? <Spiral size={20} /> : 'Create Account'}</button>
      </form>
      <div className="footer-link">Already have an account? <Link to="/login" state={location.state}>Log in</Link></div>
    </AuthCard>
  );
}
