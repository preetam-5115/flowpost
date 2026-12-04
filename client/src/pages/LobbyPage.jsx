import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../AuthContext';
import { CallButtons } from '../Calls';
import { useLive, useRealtime } from '../Realtime';
import { useToast } from '../Toast';
import { useDialog } from '../Dialog';
import Avatar from '../components/Avatar';
import ChatThread, { ChatMenu } from '../components/ChatThread';
import { FriendPicker } from '../components/LobbyModal';
import PostFeed from '../components/PostFeed';

export default function LobbyPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const { refreshLobbies, chats } = useRealtime();
  const { openComposer } = useOutletContext();
  const navigate = useNavigate();
  const toast = useToast();
  const dialog = useDialog();
  const [params] = useSearchParams();
  const search = params.get('q') || '';
  const [lobby, setLobby] = useState(null);
  const [missing, setMissing] = useState(false);
  const [tab, setTab] = useState('chat');
  const [adding, setAdding] = useState([]);

  const load = useCallback(async () => {
    try {
      setLobby((await api.get(`/lobbies/${id}`)).lobby);
      setMissing(false);
    } catch (err) {
      if (err.status === 404) { setMissing(true); setLobby(null); } else toast(err.message);
    }
  }, [id, toast]);

  useEffect(() => { setTab(search ? 'posts' : 'chat'); load(); }, [id, load, search]);
  useLive('lobbies:changed', load);

  const query = useMemo(() => {
    const q = new URLSearchParams({ scope: 'lobby', lobbyId: id });
    if (search) q.set('q', search);
    return q.toString();
  }, [id, search]);

  if (missing) return <div className="empty-state"><strong>Lobby not found</strong>It may have been deleted, or you're not a member.</div>;
  if (!lobby) return null;

  const isOwner = lobby.ownerId === user.id;
  const lobbyChat = chats.find((c) => c.id === lobby.conversationId);
  const act = async (work, done) => {
    try {
      await work();
      await refreshLobbies();
      done?.();
    } catch (err) { toast(err.message); }
  };
  const addMembers = () => act(() => api.post(`/lobbies/${id}/members`, { memberIds: adding }), () => { setAdding([]); load(); });
  const removeMember = (userId) => act(() => api.delete(`/lobbies/${id}/members/${userId}`), load);
  const leave = async () => {
    if (await dialog.confirm({ title: `Leave ${lobby.name}?`, message: "You will no longer see its posts or chat.", confirmLabel: 'Leave', danger: true })) {
      act(() => api.delete(`/lobbies/${id}/members/${user.id}`), () => navigate('/'));
    }
  };
  const remove = async () => {
    if (await dialog.confirm({ title: `Delete ${lobby.name}?`, message: 'Its posts and chat will be gone for everyone.', confirmLabel: 'Delete lobby', danger: true })) {
      act(() => api.delete(`/lobbies/${id}`), () => navigate('/'));
    }
  };

  return (
    <div className="lobby-page">
      <div className="lobby-banner custom">
        <div><strong>{lobby.name}</strong><span>{lobby.description || `${lobby.members.length} members`} · only members can see this lobby</span></div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <CallButtons conversationId={lobby.conversationId} title={lobby.name} />
          {lobbyChat && <ChatMenu chat={lobbyChat} canChangeSettings={isOwner} />}
        </div>
      </div>
      <div className="feed-tabs" role="tablist">
        {[['chat', 'Chat'], ['posts', 'Posts'], ['members', `Members (${lobby.members.length})`]].map(([key, label]) => (
          <button key={key} role="tab" className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>
      {tab === 'chat' && <div className="lobby-chat"><ChatThread key={lobby.conversationId} conversationId={lobby.conversationId} isGroup lobbyId={id} /></div>}
      {tab === 'posts' && <button className="btn-save small new-post" onClick={() => openComposer({ scope: 'lobby', lobbyId: id })}>New post</button>}
      {tab === 'posts' && (
        <PostFeed
          query={query} accepts={(p) => p.lobbyId === id && (!search || p.title.toLowerCase().includes(search.toLowerCase()))}
          emptyTitle="No posts in this lobby yet" emptySub="Be the first to post here."
        />
      )}
      {tab === 'members' && (
        <div className="panel">
          {lobby.members.map((m) => (
            <div className="person-row" key={m.id}>
              <Link to={`/u/${m.id}`}><Avatar className="post-avatar" src={m.avatar} name={m.fullName} /></Link>
              <div className="person-text"><Link to={`/u/${m.id}`}>{m.fullName}</Link><span>@{m.username}{m.id === lobby.ownerId ? ' · Owner' : ''}</span></div>
              {isOwner && m.id !== user.id && <button className="btn-cancel small" onClick={() => removeMember(m.id)}>Remove</button>}
            </div>
          ))}
          {isOwner && (
            <div className="add-members">
              <div className="panel-title">Add friends</div>
              <FriendPicker exclude={lobby.members.map((m) => m.id)} selected={adding} onChange={setAdding} />
              {adding.length > 0 && <button className="btn-save small" onClick={addMembers}>Add {adding.length}</button>}
            </div>
          )}
          <div className="danger-row">
            {isOwner
              ? <button className="btn-cancel small danger-text" onClick={remove}>Delete lobby</button>
              : <button className="btn-cancel small danger-text" onClick={leave}>Leave lobby</button>}
          </div>
        </div>
      )}
    </div>
  );
}
