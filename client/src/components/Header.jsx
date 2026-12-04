import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { useRealtime } from '../Realtime';
import Avatar from './Avatar';
import Icon from './Icon';

const SEARCHABLE = /^\/(friends|lobbies\/[^/]+)?$/;

export default function Header({ onLogout }) {
  const { user } = useAuth();
  const { unread } = useRealtime();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const search = params.get('q') || '';
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(search);
  const timer = useRef();
  const latest = useRef();

  // The delayed search always uses the current page and filters.
  latest.current = (value) => {
    const here = SEARCHABLE.test(pathname);
    const next = new URLSearchParams(here ? params : undefined);
    if (value.trim()) next.set('q', value.trim()); else next.delete('q');
    const query = next.toString();
    navigate(`${here ? pathname : '/'}${query ? `?${query}` : ''}`, { replace: here });
  };

  useEffect(() => setText(search), [search]);
  useEffect(() => {
    if (!open) return undefined;
    const close = () => setOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [open]);

  const change = (value) => {
    setText(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => latest.current(value), 250);
  };

  return (
    <header>
      <nav className="nav">
        <Link to="/" className="logo" aria-label="FlowPost home"><img src="/logo.png" alt="FlowPost" draggable={false} /></Link>
        <div className="nav-search">
          <Icon name="search" size={14} />
          <input type="text" aria-label="Search post titles" placeholder="Search post titles…" value={text} onChange={(e) => change(e.target.value)} />
        </div>
        <Link to="/notifications" className="bell" aria-label="Notifications">
          <Icon name="bell" size={19} />
          {unread.notifications > 0 && <span className="count-badge">{unread.notifications > 99 ? '99+' : unread.notifications}</span>}
        </Link>
        <div className="user-menu">
          <button className="user-btn" aria-label="Account menu" onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>
            <Avatar className="avatar" src={user.avatar} name={user.fullName} />
            <span className="user-name">{user.fullName}</span>
            <Icon name="chevron" size={14} strokeWidth={2.5} />
          </button>
          <div className={`dropdown ${open ? 'open' : ''}`}>
            <div className="dd-header">
              <div className="dd-name">{user.fullName}</div>
              <div className="dd-handle">@{user.username}</div>
            </div>
            <button className="dd-item" onClick={() => navigate(`/u/${user.id}`)}><Icon name="user" size={15} /> My Profile</button>
            <button className="dd-item" onClick={() => navigate('/?view=mine')}><Icon name="file" size={15} /> My Posts</button>
            <button className="dd-item" onClick={() => navigate('/?view=saved')}><Icon name="bookmark" size={15} /> Saved Posts</button>
            <button className="dd-item" onClick={() => navigate('/settings')}><Icon name="gear" size={15} /> Settings</button>
            {user.isAdmin && <button className="dd-item" onClick={() => navigate('/admin')}><Icon name="shield" size={15} /> Admin</button>}
            <button className="dd-item danger" onClick={onLogout}><Icon name="logout" size={15} /> Sign Out</button>
          </div>
        </div>
      </nav>
    </header>
  );
}
