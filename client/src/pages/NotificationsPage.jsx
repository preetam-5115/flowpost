import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useLive, useRealtime } from '../Realtime';
import { timeAgo } from '../util';
import Avatar from '../components/Avatar';
import { SpiralBlock } from '../components/Spiral';

const describe = (n) => ({
  friend_request: ['sent you a friend request', '/people'],
  friend_accept: ['accepted your friend request', `/u/${n.actorId}`],
  like: ['liked your post', `/post/${n.postId}`],
  reply: ['replied to your post', `/post/${n.postId}`],
  thread_reply: ['replied in a friends thread', `/post/${n.postId}`],
  repost: ['reposted your post', `/post/${n.postId}`],
  story_like: ['liked your story', '/friends'],
  mention: ['mentioned you', `/post/${n.postId}`],
  follow: ['started following you', `/u/${n.actorId}`],
  lobby_invite: [`added you to ${n.lobbyName}`, `/lobbies/${n.lobbyId}`],
  lobby_post: [`posted in ${n.lobbyName}`, `/post/${n.postId}`],
  message_request: ['sent you a message request', `/chats/${n.conversationId}`],
  missed_call: ['tried to call you', `/chats/${n.conversationId}`],
}[n.type] || ['did something', '/']);

export default function NotificationsPage() {
  const { refreshUnread } = useRealtime();
  const [items, setItems] = useState(null);
  const load = useCallback(async () => {
    const { notifications } = await api.get('/notifications');
    setItems(notifications);
    await api.post('/notifications/read');
    refreshUnread();
  }, [refreshUnread]);
  useEffect(() => { load().catch(() => {}); }, [load]);
  useLive('notification', () => { load().catch(() => {}); });

  return (
    <>
      <div className="page-head"><h1>Notifications</h1></div>
      {!items && <SpiralBlock />}
      {items && !items.length && <div className="empty-state"><strong>Nothing yet</strong>Likes, replies and friend requests will show up here.</div>}
      <div className="panel notif-list">
        {items?.map((n) => {
          const [text, to] = describe(n);
          return (
            <Link to={to} key={n.id} className={`notif ${n.read ? '' : 'unread'}`}>
              <Avatar className="post-avatar" src={n.actorAvatar} name={n.actorName} />
              <div><strong>{n.actorName}</strong> {text}<span>{timeAgo(n.createdAt)}</span></div>
            </Link>
          );
        })}
      </div>
    </>
  );
}
