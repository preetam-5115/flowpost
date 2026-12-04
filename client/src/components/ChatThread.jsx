import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../AuthContext';
import { useDialog } from '../Dialog';
import { useLive, useRealtime } from '../Realtime';
import { useToast } from '../Toast';
import { timeAgo } from '../util';
import Avatar from './Avatar';
import Icon from './Icon';
import MediaCollage from './MediaCollage';
import ReportModal from './ReportModal';
import { SpiralBlock } from './Spiral';

const LOCKED_TEXT = {
  unfriended: 'You are no longer friends, so this chat is locked. You can still read it.',
  blocked: 'This chat is locked because of a block.',
  declined: 'This message request was declined.',
};

function Picker({ title, onClose, children }) {
  return createPortal(
    <div className="modal-overlay open" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal narrow" role="dialog" aria-label={title}>
        <div className="modal-header">
          <span className="modal-title">{title}</span>
          <button className="modal-close" aria-label="Close" onClick={onClose}><Icon name="close" size={16} strokeWidth={2.5} /></button>
        </div>
        <div className="modal-body tag-post-list">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/** Repost (forward) a message into another chat. */
function ForwardPicker({ conversationId, message, onClose }) {
  const { chats, refreshChats } = useRealtime();
  const toast = useToast();
  const targets = chats.filter((c) => c.id !== conversationId && !c.locked);
  const send = async (chat) => {
    try {
      await api.post(`/chats/${conversationId}/messages/${message.id}/forward`, { toConversationId: chat.id });
      toast(`Reposted to ${chat.title}`);
      refreshChats();
      onClose();
    } catch (err) { toast(err.message); }
  };
  return (
    <Picker title="Repost to a chat" onClose={onClose}>
      {!targets.length && <p className="side-note">You have no other chats.</p>}
      {targets.map((c) => (
        <button key={c.id} className="pick-row" onClick={() => send(c)}>
          <Avatar className="mini-avatar" src={c.avatar} name={c.title} /> {c.title}
          {c.kind === 'lobby' && <span className="post-topic">Lobby</span>}
        </button>
      ))}
    </Picker>
  );
}

/** Tag one of the lobby's posts in its chat. */
function TagPostPicker({ conversationId, lobbyId, onClose, onSent }) {
  const toast = useToast();
  const [posts, setPosts] = useState(null);
  useEffect(() => {
    api.get(`/posts?scope=lobby&lobbyId=${lobbyId}`).then((d) => setPosts(d.posts)).catch((err) => toast(err.message));
  }, [lobbyId, toast]);
  const tag = async (post) => {
    try {
      const { message } = await api.post(`/chats/${conversationId}/share`, { postId: post.id });
      onSent(message);
      onClose();
    } catch (err) { toast(err.message); }
  };
  const plain = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return (
    <Picker title="Tag a lobby post" onClose={onClose}>
      {!posts && <SpiralBlock text="" size={28} />}
      {posts && !posts.length && <p className="side-note">No posts in this lobby yet.</p>}
      {posts?.map((p) => (
        <button key={p.id} className="pick-row" onClick={() => tag(p)}>
          <Avatar className="mini-avatar" src={p.authorAvatar} name={p.authorName} />
          <span style={{ textAlign: 'left' }}>
            <strong>{p.title || plain(p.body).slice(0, 60) || 'Photo post'}</strong>
            <small style={{ display: 'block', color: 'var(--muted)' }}>{p.authorName} · {timeAgo(p.createdAt)}</small>
          </span>
        </button>
      ))}
    </Picker>
  );
}

function StoryPart({ message, mine }) {
  const story = message.story;
  return (
    <div className="story-msg">
      <div className="story-thumb" style={{ background: story?.background || 'var(--brand)' }}>
        {story?.mediaType === 'image' && <img src={story.mediaUrl} alt="" draggable={false} onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
        {story?.mediaType === 'video' && <video src={story.mediaUrl} muted preload="metadata" />}
        {!story?.mediaType && <span>{story ? message.storyPreview.slice(0, 40) : 'Story ended'}</span>}
      </div>
      <div>
        <div className="story-msg-text">
          {mine ? 'You ' : ''}{message.reaction ? 'reacted to' : 'replied to'} {mine ? 'their' : 'your'} story
          {message.storyPreview && story?.mediaType ? `: "${message.storyPreview.slice(0, 50)}"` : ''}
        </div>
        {message.reaction ? <div className="story-reaction">{message.reaction}</div> : <div className="bubble-text">{message.body}</div>}
      </div>
    </div>
  );
}

function Message({ message, mine, showSender, seen, canForward, downloadable, onReport, onForward, onDelete }) {
  if (message.kind === 'call') return <div className="chat-event"><Icon name="phone" size={12} /> {message.body}</div>;
  if (message.kind === 'event') return <div className="chat-event setting"><Icon name="gear" size={12} /> {message.body}</div>;
  const forwardable = canForward && ['text', 'post'].includes(message.kind);
  return (
    <div className={`bubble-row ${mine ? 'mine' : ''}`}>
      {!mine && <Avatar className="mini-avatar" src={message.senderAvatar} name={message.senderName} />}
      <div className="bubble-col">
        {showSender && !mine && <div className="bubble-sender">{message.senderName}</div>}
        <div className="bubble">
          {message.forwarded && <div className="forwarded-tag"><Icon name="repost" size={10} /> Reposted</div>}
          {message.media.length > 0 && <MediaCollage media={message.media} downloadable={downloadable || mine} />}
          {message.kind === 'post' && (
            <Link to={`/post/${message.sharedPostId}`} className="shared-post-card">
              <small><Icon name={message.sharedPostLobbyId ? 'hash' : 'file'} size={10} /> {message.sharedPostLobbyId ? 'Tagged lobby post' : 'Shared post'}</small>
              {message.body}
            </Link>
          )}
          {message.kind === 'story' && <StoryPart message={message} mine={mine} />}
          {message.kind === 'text' && message.body && <div className="bubble-text">{message.body}</div>}
        </div>
        <div className="bubble-meta">
          {timeAgo(message.createdAt)}
          {seen && <span className="seen"> · Seen</span>}
          <span className="msg-actions">
            {forwardable && <button onClick={() => onForward(message)} title="Repost to another chat"><Icon name="forward" size={11} /> Repost</button>}
            {mine && <button onClick={() => onDelete(message)} title="Delete for everyone">Delete</button>}
            {!mine && <button onClick={() => onReport({ type: 'message', id: message.id })}>Report</button>}
          </span>
        </div>
      </div>
    </div>
  );
}

/** Chat options: reposting and download permissions, and for DMs, delete and block. */
export function ChatMenu({ chat, canChangeSettings }) {
  const { user } = useAuth();
  const { refreshChats } = useRealtime();
  const toast = useToast();
  const dialog = useDialog();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState(null);

  useEffect(() => {
    if (!open) return undefined;
    if (chat.otherId) api.get(`/users/${chat.otherId}`).then((d) => setPerson(d.user)).catch(() => setPerson(null));
    const close = () => setOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [open, chat.otherId]);

  const change = async (setting, value) => {
    try {
      await api.patch(`/chats/${chat.id}/settings`, { [setting]: value });
      refreshChats();
    } catch (err) { toast(err.message); }
  };
  const remove = async () => {
    const ok = await dialog.confirm({
      title: 'Delete this chat?',
      message: `It's removed from your chats. ${chat.title} keeps their copy. New messages will bring it back.`,
      confirmLabel: 'Delete chat',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/chats/${chat.id}`);
      await refreshChats();
      toast('Chat deleted');
      navigate('/chats');
    } catch (err) { toast(err.message); }
  };
  const block = async () => {
    const blocking = !person?.blocked;
    if (blocking) {
      const ok = await dialog.confirm({
        title: `Block ${chat.title}?`,
        message: "They can't message you, and you won't see each other's posts or stories. You also stop being friends.",
        confirmLabel: 'Block',
        danger: true,
      });
      if (!ok) return;
    }
    try {
      await api.post(`/users/${chat.otherId}/block`);
      await refreshChats();
      toast(blocking ? `${chat.title} blocked` : `${chat.title} unblocked`);
    } catch (err) { toast(err.message); }
  };

  const allowed = canChangeSettings ?? chat.kind === 'dm';
  return (
    <div className="menu-wrap chat-head-menu">
      <button className="icon-btn" aria-label="Chat options" aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>
        <Icon name="more" size={18} />
      </button>
      {open && (
        <div className="dropdown open menu-pop" onClick={(e) => e.stopPropagation()}>
          <div className="menu-note">This chat</div>
          <label className="toggle-line" title={allowed ? '' : 'Only the lobby owner can change this'}>
            <span>Allow reposting messages</span>
            <input type="checkbox" disabled={!allowed} checked={chat.allowForward} onChange={(e) => change('allowForward', e.target.checked)} />
          </label>
          <label className="toggle-line" title={allowed ? '' : 'Only the lobby owner can change this'}>
            <span>Allow saving photos and videos</span>
            <input type="checkbox" disabled={!allowed} checked={chat.allowDownload} onChange={(e) => change('allowDownload', e.target.checked)} />
          </label>
          {chat.kind === 'dm' && (
            <>
              <button className="dd-item danger" onClick={remove}><Icon name="trash" size={14} /> Delete chat</button>
              {chat.otherId && person && person.id !== user.id && (
                <button className="dd-item danger" onClick={block}><Icon name="ban" size={14} /> {person.blocked ? 'Unblock' : 'Block'} {chat.title}</button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default function ChatThread({ conversationId, isGroup, lobbyId }) {
  const { user } = useAuth();
  const { socket, refreshChats, reconnects } = useRealtime();
  const toast = useToast();
  const dialog = useDialog();
  const [state, setState] = useState(null);
  const [messages, setMessages] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [reads, setReads] = useState({});
  const [draft, setDraft] = useState('');
  const [files, setFiles] = useState([]);
  const [typing, setTyping] = useState('');
  const [sending, setSending] = useState(false);
  const [reporting, setReporting] = useState(null);
  const [forwarding, setForwarding] = useState(null);
  const [tagging, setTagging] = useState(false);
  const list = useRef();
  const fileInput = useRef();
  const typingTimer = useRef();
  const lastTyping = useRef(0);

  const scrollDown = () => setTimeout(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; }, 0);
  const markRead = useCallback(() => api.post(`/chats/${conversationId}/read`).catch(() => {}), [conversationId]);

  const load = useCallback(async () => {
    try {
      const data = await api.get(`/chats/${conversationId}`);
      setMessages(data.messages);
      setHasMore(data.hasMore);
      setState({
        locked: data.locked, status: data.status, requestedBy: data.requestedBy,
        allowForward: data.allowForward, allowDownload: data.allowDownload,
      });
      setReads(Object.fromEntries(data.reads.map((r) => [r.userId, r.lastReadId])));
      scrollDown();
      markRead();
    } catch (err) { toast(err.message); }
  }, [conversationId, markRead, toast]);

  useEffect(() => { setState(null); setMessages([]); setDraft(''); setFiles([]); setTyping(''); load(); }, [load]);
  useEffect(() => { if (reconnects) load(); }, [reconnects, load]);

  const addMessage = (message) => {
    setMessages((all) => (all.some((m) => m.id === message.id) ? all : [...all, message]));
    scrollDown();
  };

  useLive('chat:message', async ({ conversationId: id, messageId }) => {
    if (id !== conversationId) return;
    try {
      const { message } = await api.get(`/chats/${id}/messages/${messageId}`);
      addMessage(message);
      setTyping('');
      if (message.senderId !== user.id) markRead();
    } catch { /* it may have been removed */ }
  });
  useLive('chat:deleted', ({ conversationId: id, messageId }) => {
    if (id === conversationId) setMessages((all) => all.filter((m) => m.id !== messageId));
  });
  useLive('chat:read', ({ conversationId: id, userId, lastReadId }) => {
    if (id === conversationId) setReads((r) => ({ ...r, [userId]: lastReadId }));
  });
  useLive('chat:typing', ({ conversationId: id, name }) => {
    if (id !== conversationId) return;
    setTyping(name);
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => setTyping(''), 3000);
  });
  useLive('chat:changed', ({ conversationId: id }) => { if (id === conversationId) load(); });
  useLive('friends:changed', load);

  const older = async () => {
    try {
      const data = await api.get(`/chats/${conversationId}?before=${messages[0].id}`);
      setMessages((all) => [...data.messages, ...all]);
      setHasMore(data.hasMore);
    } catch (err) { toast(err.message); }
  };

  const onType = (value) => {
    setDraft(value);
    if (value && Date.now() - lastTyping.current > 2000) {
      lastTyping.current = Date.now();
      socket.emit('typing', { conversationId });
    }
  };

  const send = async () => {
    if ((!draft.trim() && !files.length) || sending) return;
    setSending(true);
    const form = new FormData();
    form.append('body', draft.trim());
    files.forEach((f) => form.append('media', f));
    try {
      const { message } = await api.postForm(`/chats/${conversationId}/messages`, form);
      addMessage(message);
      setDraft('');
      setFiles([]);
      refreshChats();
      load();
    } catch (err) { toast(err.message); }
    setSending(false);
  };

  const deleteMessage = async (message) => {
    const ok = await dialog.confirm({ title: 'Delete this message?', message: 'It will be removed for everyone in this chat.', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    try {
      await api.delete(`/chats/${conversationId}/messages/${message.id}`);
      setMessages((all) => all.filter((m) => m.id !== message.id));
      refreshChats();
    } catch (err) { toast(err.message); }
  };

  const answerRequest = async (action) => {
    try {
      await api.post(`/chats/${conversationId}/${action}`);
      refreshChats();
      load();
    } catch (err) { toast(err.message); }
  };

  if (!state) return <div className="chat-thread"><SpiralBlock text="" /></div>;

  const iRequested = state.requestedBy === user.id;
  const isIncomingRequest = state.status === 'pending' && !iRequested;
  const waiting = state.status === 'pending' && iRequested && messages.length > 0;
  const blockedText = LOCKED_TEXT[state.locked];
  const lastMine = [...messages].reverse().find((m) => m.senderId === user.id && !['call', 'event'].includes(m.kind));
  const seen = lastMine && Object.values(reads).some((id) => Number(id) >= Number(lastMine.id));

  return (
    <div className="chat-thread">
      <div className={`chat-messages ${state.allowDownload ? '' : 'protected-media'}`} ref={list}>
        {hasMore && <button className="load-more" onClick={older}>Load earlier messages</button>}
        {!messages.length && <div className="chat-empty">Say hello. Messages here are encrypted.</div>}
        {messages.map((m) => (
          <Message
            key={m.id} message={m} mine={m.senderId === user.id} showSender={isGroup} seen={seen && m.id === lastMine.id}
            canForward={state.allowForward} downloadable={state.allowDownload}
            onReport={setReporting} onForward={setForwarding} onDelete={deleteMessage}
          />
        ))}
        {typing && <div className="typing">{typing} is typing…</div>}
      </div>
      {isIncomingRequest && (
        <div className="chat-banner">
          <span>This person wants to message you. They can't send more until you accept.</span>
          <button className="btn-save small" onClick={() => answerRequest('accept')}>Accept</button>
          <button className="btn-cancel small" onClick={() => answerRequest('decline')}>Decline</button>
        </div>
      )}
      {waiting && <div className="chat-banner"><span>Waiting for them to accept your message request.</span></div>}
      {blockedText && <div className="chat-banner"><Icon name="lock" size={13} /> <span>{blockedText}</span></div>}
      {!isIncomingRequest && !waiting && !blockedText && (
        <div className="chat-compose">
          {files.length > 0 && (
            <div className="chat-files">
              {files.map((f, i) => (
                <span className="post-topic" key={f.name + i}>{f.name}
                  <button className="link-btn" aria-label="Remove file" onClick={() => setFiles(files.filter((_, x) => x !== i))}>✕</button>
                </span>
              ))}
            </div>
          )}
          <div className="chat-input-row">
            <button className="icon-btn" aria-label="Attach photo or video" onClick={() => fileInput.current.click()}><Icon name="photo" size={18} /></button>
            {lobbyId && <button className="icon-btn" aria-label="Tag a lobby post" title="Tag a lobby post" onClick={() => setTagging(true)}><Icon name="hash" size={18} /></button>}
            <input
              ref={fileInput} type="file" multiple hidden accept="image/jpeg,image/png,image/gif,image/webp,image/avif,video/mp4,video/webm,video/ogg,video/quicktime"
              onChange={(e) => { setFiles([...files, ...Array.from(e.target.files)].slice(0, 10)); e.target.value = ''; }}
            />
            <textarea
              className="reply-input" rows={1} placeholder="Message…" aria-label="Message" value={draft}
              onChange={(e) => onType(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
            />
            <button className="btn-reply" aria-label="Send" onClick={send} disabled={sending}><Icon name="send" size={15} /></button>
          </div>
        </div>
      )}
      {reporting && <ReportModal target={reporting} onClose={() => setReporting(null)} />}
      {forwarding && <ForwardPicker conversationId={conversationId} message={forwarding} onClose={() => setForwarding(null)} />}
      {tagging && <TagPostPicker conversationId={conversationId} lobbyId={lobbyId} onClose={() => setTagging(false)} onSent={(m) => { addMessage(m); refreshChats(); }} />}
    </div>
  );
}
