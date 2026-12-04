import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../AuthContext';
import Avatar from '../components/Avatar';
import { FriendButton } from './PeoplePage';

export default function InvitePage() {
  const { code } = useParams();
  const { user } = useAuth();
  const [person, setPerson] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    api.get(`/friends/invite/${code}`).then((d) => setPerson(d.user)).catch((err) => setError(err.message));
  }, [code]);
  useEffect(load, [load]);

  if (error) return <div className="empty-state"><strong>{error}</strong></div>;
  if (!person) return null;
  return (
    <div className="panel invite-card">
      <Avatar className="avatar-large" src={person.avatar} name={person.fullName} />
      <h2>{person.fullName}</h2>
      <p className="side-note">@{person.username}</p>
      {person.id === user.id ? <p className="side-note">This is your own friend link.</p> : <FriendButton person={person} onChange={load} />}
    </div>
  );
}
