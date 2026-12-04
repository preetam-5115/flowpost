import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../AuthContext';
import { useRealtime } from '../Realtime';
import { useToast } from '../Toast';
import { useDialog } from '../Dialog';
import Avatar from '../components/Avatar';
import PostFeed from '../components/PostFeed';
import ReportModal from '../components/ReportModal';
import { FriendButton } from './PeoplePage';

export default function ProfilePage() {
  const { id } = useParams();
  const { user } = useAuth();
  const { refreshFriends, refreshChats } = useRealtime();
  const navigate = useNavigate();
  const toast = useToast();
  const dialog = useDialog();
  const [person, setPerson] = useState(null);
  const [missing, setMissing] = useState(false);
  const [reporting, setReporting] = useState(false);

  const load = useCallback(async () => {
    try {
      setPerson((await api.get(`/users/${id}`)).user);
    } catch (err) {
      if (err.status === 404) setMissing(true); else toast(err.message);
    }
  }, [id, toast]);
  useEffect(() => { setMissing(false); setPerson(null); load(); }, [load]);

  const query = useMemo(() => `authorId=${id}`, [id]);
  if (missing) return <div className="empty-state"><strong>User not found</strong></div>;
  if (!person) return null;

  const isMe = person.id === user.id;
  const toggle = async (action, message) => {
    try {
      await api.post(`/users/${id}/${action}`);
      toast(message);
      await refreshFriends();
      load();
    } catch (err) { toast(err.message); }
  };
  const unfriend = async () => {
    const ok = await dialog.confirm({
      title: `Unfriend ${person.fullName}?`,
      message: 'They lose access to your friends-only posts and stories straight away.',
      confirmLabel: 'Unfriend',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/friends/${id}`);
      await refreshFriends();
      refreshChats();
      load();
    } catch (err) { toast(err.message); }
  };
  const message = async () => {
    try {
      const { conversationId } = await api.post(`/chats/dm/${id}`);
      await refreshChats();
      navigate(`/chats/${conversationId}`);
    } catch (err) { toast(err.message); }
  };

  return (
    <>
      <div className="panel profile-head">
        <Avatar className="avatar-large" src={person.avatar} name={person.fullName} />
        <div className="profile-text">
          <h1>{person.fullName}</h1>
          <div className="ftag">@{person.username}</div>
          {person.bio && <p>{person.bio}</p>}
          <div className="profile-stats">{person.friendCount} friend{person.friendCount === 1 ? '' : 's'} · {person.followers} follower{person.followers === 1 ? '' : 's'}</div>
          <div className="profile-actions">
            {isMe && <button className="btn-cancel small" onClick={() => navigate('/settings')}>Edit profile</button>}
            {!isMe && !person.blocked && (
              <>
                <FriendButton person={person} onChange={load} />
                {(person.friend || person.acceptsRequests) && <button className="btn-save small" onClick={message}>Message</button>}
                <button className="btn-cancel small" onClick={() => toggle('follow', person.following ? 'Unfollowed' : 'Following')}>{person.following ? 'Following' : 'Follow'}</button>
                {person.friend && <button className="btn-cancel small" onClick={unfriend}>Unfriend</button>}
                <button className="btn-cancel small" onClick={() => toggle('mute', person.muted ? 'Unmuted' : 'Muted')}>{person.muted ? 'Unmute' : 'Mute'}</button>
              </>
            )}
            {!isMe && <button className="btn-cancel small danger-text" onClick={() => toggle('block', person.blocked ? 'Unblocked' : 'Blocked')}>{person.blocked ? 'Unblock' : 'Block'}</button>}
            {!isMe && <button className="btn-cancel small" onClick={() => setReporting(true)}>Report</button>}
          </div>
        </div>
      </div>
      {!person.blocked && <PostFeed query={query} accepts={() => false} emptyTitle="No posts to show" emptySub="Only posts shared with you appear here." />}
      {reporting && <ReportModal target={{ type: 'user', id: person.id }} onClose={() => setReporting(false)} />}
    </>
  );
}
