import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useMatch, useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { useRealtime } from '../Realtime';
import { useToast } from '../Toast';
import Aside from './Aside';
import Avatar from './Avatar';
import CreatePostModal from './CreatePostModal';
import Header from './Header';
import Icon from './Icon';
import LobbyModal from './LobbyModal';

function Badge({ count }) {
  return count > 0 ? <span className="count-badge">{count > 99 ? '99+' : count}</span> : null;
}

function Item({ to, icon, label, count, end }) {
  return (
    <NavLink to={to} end={end} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
      <Icon name={icon} size={15} /> <span className="nav-label">{label}</span> <Badge count={count} />
    </NavLink>
  );
}

function LeftNav({ onNewLobby, showDms }) {
  const { lobbies, chats, incoming, unread } = useRealtime();
  const dms = chats.filter((c) => c.kind === 'dm').slice(0, 6);
  const unreadFor = (id) => chats.find((c) => c.id === id)?.unread || 0;
  return (
    <aside className="sidebar">
      <div className="panel nav-panel">
        <div className="panel-title">Lobbies</div>
        <Item to="/" end icon="all" label="Global" />
        <Item to="/friends" icon="people" label="Friends" />
        {lobbies.map((l) => <Item key={l.id} to={`/lobbies/${l.id}`} icon="grid" label={l.name} count={unreadFor(l.conversationId)} />)}
        <button className="nav-item nav-add" onClick={onNewLobby}><Icon name="plus" size={15} /> New lobby</button>
      </div>
      {showDms && <div className="panel nav-panel">
        <div className="panel-title panel-title-link">
          <span>Direct Messages</span>
          <Link to="/chats">All <Badge count={unread.chats} /></Link>
        </div>
        {!dms.length && <p className="side-note">Message a friend to start a chat.</p>}
        {dms.map((c) => (
          <NavLink key={c.id} to={`/chats/${c.id}`} className={({ isActive }) => `nav-item dm-item ${isActive ? 'active' : ''}`}>
            <Avatar className="mini-avatar" src={c.avatar} name={c.title} />
            <span className="nav-label">{c.title}</span> <Badge count={c.unread} />
          </NavLink>
        ))}
      </div>}
      <div className="panel nav-panel">
        <Item to="/people" icon="user" label="People" count={incoming.length} />
      </div>
    </aside>
  );
}

function BottomTabs() {
  const { unread, incoming } = useRealtime();
  const Tab = ({ to, icon, label, count, end }) => (
    <NavLink to={to} end={end} className={({ isActive }) => `bottom-tab ${isActive ? 'active' : ''}`}>
      <Icon name={icon} size={20} /> <span>{label}</span> <Badge count={count} />
    </NavLink>
  );
  return (
    <nav className="bottom-tabs" aria-label="Main">
      <Tab to="/" end icon="all" label="Global" />
      <Tab to="/friends" icon="people" label="Friends" />
      <Tab to="/lobbies" icon="grid" label="Lobbies" />
      <Tab to="/chats" icon="General" label="Chats" count={unread.chats} />
      <Tab to="/people" icon="user" label="People" count={incoming.length} />
    </nav>
  );
}

export default function Shell() {
  const { logout } = useAuth();
  const { offline, lobbies, refreshLobbies } = useRealtime();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const toast = useToast();
  const [composer, setComposer] = useState(null);
  const [newLobby, setNewLobby] = useState(false);
  const lobbyMatch = useMatch('/lobbies/:id');

  const openComposer = (preset) => {
    const lobbyId = lobbyMatch?.params.id;
    setComposer(preset || (pathname === '/friends' ? { scope: 'friends' } : lobbyId ? { scope: 'lobby', lobbyId } : { scope: 'global' }));
  };

  const inChats = pathname.startsWith('/chats');
  const showAside = pathname === '/' || pathname === '/friends' || pathname.startsWith('/post/');
  // Lobby pages have their own New post button, so this never sits on top of the chat box.
  const canCompose = !inChats && !lobbyMatch && !['/settings', '/people', '/notifications', '/admin', '/lobbies'].includes(pathname);

  const signOut = async () => {
    try {
      await logout();
      navigate('/login', { replace: true });
    } catch (err) { toast(err.message); }
  };

  return (
    <>
      {offline && <div className="offline-bar show">Connection lost. Reconnecting…</div>}
      <Header onLogout={signOut} />
      <div className={`layout ${showAside ? '' : 'no-aside'} ${inChats ? 'full-height' : ''}`}>
        <LeftNav onNewLobby={() => setNewLobby(true)} showDms={!inChats} />
        <main id="feed"><Outlet context={{ openComposer, openNewLobby: () => setNewLobby(true) }} /></main>
        {showAside && <Aside friendsMode={pathname === '/friends'} />}
      </div>
      {canCompose && (
        <button className="fab" title="Create post" onClick={() => openComposer()}>
          <Icon name="plus" size={24} strokeWidth={2.5} stroke="white" />
        </button>
      )}
      <BottomTabs />
      <CreatePostModal
        open={Boolean(composer)} preset={composer} lobbies={lobbies}
        onClose={() => setComposer(null)}
      />
      {newLobby && (
        <LobbyModal
          onClose={() => setNewLobby(false)}
          onCreated={async (lobby) => {
            await refreshLobbies();
            setNewLobby(false);
            navigate(`/lobbies/${lobby.id}`);
          }}
        />
      )}
    </>
  );
}

