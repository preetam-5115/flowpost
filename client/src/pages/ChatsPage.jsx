import { useEffect } from 'react';
import { Link, NavLink, useParams } from 'react-router-dom';
import { CallButtons } from '../Calls';
import { useRealtime } from '../Realtime';
import { timeAgo } from '../util';
import Avatar from '../components/Avatar';
import ChatThread, { ChatMenu } from '../components/ChatThread';
import Icon from '../components/Icon';

function Row({ chat }) {
  return (
    <NavLink to={chat.kind === 'lobby' ? `/lobbies/${chat.lobbyId}` : `/chats/${chat.id}`} className={({ isActive }) => `chat-row ${isActive ? 'active' : ''}`}>
      <Avatar className="post-avatar" src={chat.avatar} name={chat.title} />
      <div className="chat-row-text">
        <div className="chat-row-top"><strong>{chat.title}</strong><span>{timeAgo(chat.lastAt)}</span></div>
        <div className="chat-row-last">{chat.lastMessage || (chat.kind === 'lobby' ? 'Lobby chat' : 'No messages yet')}</div>
      </div>
      {chat.unread > 0 && <span className="count-badge">{chat.unread}</span>}
    </NavLink>
  );
}

export default function ChatsPage() {
  const { id } = useParams();
  const { chats, refreshChats } = useRealtime();
  useEffect(() => { refreshChats(); }, [refreshChats, id]);

  const requests = chats.filter((c) => c.isRequest);
  const others = chats.filter((c) => !c.isRequest);
  const chat = chats.find((c) => c.id === id);

  return (
    <div className={`chats-page ${id ? 'has-open' : ''}`}>
      <div className="chats-list">
        <div className="chats-list-title">Chats</div>
        {requests.length > 0 && <div className="chats-section">Message requests</div>}
        {requests.map((c) => <Row chat={c} key={c.id} />)}
        {requests.length > 0 && <div className="chats-section">All chats</div>}
        {others.map((c) => <Row chat={c} key={c.id} />)}
        {!chats.length && <p className="side-note pad">Open a friend's profile and press Message to start.</p>}
      </div>
      <div className="chats-open">
        {id ? (
          <>
            <div className="chat-head">
              <Link to="/chats" className="icon-btn chat-back" aria-label="Back to chats"><Icon name="back" size={16} /></Link>
              <Avatar className="post-avatar" src={chat?.avatar} name={chat?.title} />
              <div className="chat-head-text">
                {chat?.otherId ? <Link to={`/u/${chat.otherId}`}>{chat.title}</Link> : <strong>{chat?.title}</strong>}
                {chat?.otherUsername && <span>@{chat.otherUsername}</span>}
              </div>
              {chat && <CallButtons conversationId={id} title={chat.title} disabled={Boolean(chat.locked)} />}
              {chat && <ChatMenu chat={chat} />}
            </div>
            <ChatThread key={id} conversationId={id} isGroup={chat?.kind === 'lobby'} />
          </>
        ) : <div className="chat-empty big-empty">Choose a chat.</div>}
      </div>
    </div>
  );
}
