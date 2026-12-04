import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import QRCode from 'qrcode';
import { api } from '../api';
import { useAuth } from '../AuthContext';
import { useRealtime } from '../Realtime';
import { useToast } from '../Toast';
import Avatar from '../components/Avatar';

export function FriendButton({ person, onChange }) {
  const { refreshFriends } = useRealtime();
  const toast = useToast();
  const run = async (work) => {
    try {
      await work();
      await refreshFriends();
      onChange?.();
    } catch (err) { toast(err.message); }
  };
  if (person.friend) return <span className="post-topic">Friends</span>;
  if (person.requestReceived) return <button className="btn-save small" onClick={() => run(() => api.post(`/friends/requests/${person.id}/accept`))}>Accept</button>;
  if (person.requestSent) return <button className="btn-cancel small" onClick={() => run(() => api.delete(`/friends/requests/${person.id}`))}>Cancel request</button>;
  return <button className="btn-save small" onClick={() => run(() => api.post(`/friends/requests/${person.id}`))}>Add friend</button>;
}

function PersonRow({ person, children }) {
  return (
    <div className="person-row">
      <Link to={`/u/${person.id}`}><Avatar className="post-avatar" src={person.avatar} name={person.fullName} /></Link>
      <div className="person-text">
        <Link to={`/u/${person.id}`}>{person.fullName}{person.online && <span className="online-dot" />}</Link>
        <span>@{person.username}</span>
      </div>
      {children}
    </div>
  );
}

function InviteCard() {
  const { user } = useAuth();
  const toast = useToast();
  const [qr, setQr] = useState('');
  const [show, setShow] = useState(false);
  const link = `${window.location.origin}/add/${user.inviteCode}`;
  useEffect(() => { QRCode.toDataURL(link, { width: 220, margin: 1 }).then(setQr); }, [link]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast('Friend link copied!');
    } catch { toast(link); }
  };
  return (
    <div className="panel">
      <div className="panel-title">Your friend link</div>
      <p className="side-note">Your username is <strong>@{user.username}</strong>. Share it, or send this link.</p>
      <div className="invite-actions">
        <button className="btn-cancel small" onClick={copy}>Copy link</button>
        <button className="btn-cancel small" onClick={() => setShow(!show)}>{show ? 'Hide QR code' : 'Show QR code'}</button>
      </div>
      {show && qr && <img className="qr" src={qr} alt="QR code for your friend link" />}
    </div>
  );
}

export default function PeoplePage() {
  const { friends, incoming, outgoing, refreshFriends } = useRealtime();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [results, setResults] = useState(null);
  const timer = useRef();
  const latestSearch = useRef('');

  const search = async (value) => {
    latestSearch.current = value;
    if (!value.trim()) return setResults(null);
    try {
      const { users } = await api.get(`/users/search?q=${encodeURIComponent(value.trim())}`);
      if (latestSearch.current === value) setResults(users);
    } catch (err) { toast(err.message); }
    return undefined;
  };
  const onChange = (value) => {
    setQ(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => search(value), 250);
  };
  const act = async (work) => {
    try {
      await work();
      await refreshFriends();
    } catch (err) { toast(err.message); }
  };

  return (
    <>
      <div className="page-head"><h1>People</h1></div>
      <div className="panel">
        <div className="panel-title">Find friends</div>
        <input className="post-title-input" aria-label="Find people" placeholder="Search by name or username" value={q} onChange={(e) => onChange(e.target.value)} />
        {results && !results.length && <p className="side-note">Nobody found.</p>}
        {results?.map((p) => <PersonRow person={p} key={p.id}><FriendButton person={p} onChange={() => search(q)} /></PersonRow>)}
      </div>
      {incoming.length > 0 && (
        <div className="panel">
          <div className="panel-title">Friend requests</div>
          {incoming.map((p) => (
            <PersonRow person={p} key={p.id}>
              <button className="btn-save small" onClick={() => act(() => api.post(`/friends/requests/${p.id}/accept`))}>Accept</button>
              <button className="btn-cancel small" onClick={() => act(() => api.post(`/friends/requests/${p.id}/decline`))}>Decline</button>
            </PersonRow>
          ))}
        </div>
      )}
      {outgoing.length > 0 && (
        <div className="panel">
          <div className="panel-title">Requests you sent</div>
          {outgoing.map((p) => (
            <PersonRow person={p} key={p.id}>
              <button className="btn-cancel small" onClick={() => act(() => api.delete(`/friends/requests/${p.id}`))}>Cancel request</button>
            </PersonRow>
          ))}
        </div>
      )}
      <InviteCard />
      <div className="panel">
        <div className="panel-title">Your friends ({friends.length})</div>
        {!friends.length && <p className="side-note">Search above to add your first friend.</p>}
        {friends.map((p) => (
          <PersonRow person={p} key={p.id}>
            <button
              className={`btn-cancel small ${p.closeFriend ? 'on' : ''}`}
              onClick={() => act(() => api.post(`/friends/close/${p.id}`))}
            >{p.closeFriend ? '★ Close friend' : '☆ Close friend'}</button>
          </PersonRow>
        ))}
      </div>
    </>
  );
}
