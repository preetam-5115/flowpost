import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../AuthContext';
import { useDialog } from '../Dialog';
import { useRealtime } from '../Realtime';
import { useToast } from '../Toast';
import { hoursLeft, timeAgo } from '../util';
import Avatar from './Avatar';
import Icon from './Icon';
import MediaCollage from './MediaCollage';
import ReportModal from './ReportModal';

export function Menu({ label, icon, text, className = '', children }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const close = () => setOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [open]);
  return (
    <div className="menu-wrap">
      <button className={`action-btn ${className}`} title={label} aria-label={label} aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>
        <Icon name={icon} /> {text}
      </button>
      {open && <div className="dropdown open menu-pop">{children}</div>}
    </div>
  );
}

function ReplyList({ replies, onReport }) {
  return replies.map((r) => (
    <div className="reply" key={r.id}>
      <div className="reply-meta">
        <Avatar className="reply-avatar" src={r.authorAvatar} name={r.authorName} />
        <Link to={`/u/${r.authorId}`} className="reply-author">{r.authorName}</Link>
        <span className="reply-time">{timeAgo(r.createdAt)}</span>
        <button className="link-btn reply-report" onClick={() => onReport({ type: 'reply', id: r.id })}>Report</button>
      </div>
      <div className="reply-body">{r.body}</div>
    </div>
  ));
}

function ReplyBox({ placeholder, onSend }) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const input = useRef();
  const send = async () => {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    if (await onSend(body)) {
      setDraft('');
      if (input.current) input.current.style.height = 'auto';
    }
    setSending(false);
  };
  return (
    <div className="reply-input-row">
      <textarea
        ref={input} className="reply-input" placeholder={placeholder} rows={1} value={draft}
        onChange={(e) => { setDraft(e.target.value); e.target.style.height = 'auto'; e.target.style.height = `${e.target.scrollHeight}px`; }}
      />
      <button className="btn-reply" onClick={send} disabled={sending}>Reply</button>
    </div>
  );
}

/** Global posts can go to any chat; a lobby's posts can only be tagged in that lobby's own chat. */
function SendToChat({ post, onClose }) {
  const { chats } = useRealtime();
  const toast = useToast();
  const usable = chats.filter((c) => !c.locked && (post.scope === 'global' || (c.kind === 'lobby' && c.lobbyId === post.lobbyId)));
  const send = async (chat) => {
    try {
      await api.post(`/chats/${chat.id}/share`, { postId: post.id });
      toast(`Sent to ${chat.title}`);
      onClose();
    } catch (err) { toast(err.message); }
  };
  return createPortal(
    <div className="modal-overlay open" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal narrow" role="dialog" aria-label="Send to chat">
        <div className="modal-header">
          <span className="modal-title">Send to a chat</span>
          <button className="modal-close" aria-label="Close" onClick={onClose}><Icon name="close" size={16} strokeWidth={2.5} /></button>
        </div>
        <div className="modal-body">
          {!usable.length && <p className="side-note">You have no chats yet.</p>}
          {usable.map((c) => (
            <button key={c.id} className="pick-row" onClick={() => send(c)}>
              <Avatar className="mini-avatar" src={c.avatar} name={c.title} /> {c.title}
              {c.kind === 'lobby' && <span className="post-topic">Lobby</span>}
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Poll({ post, onReplace }) {
  const toast = useToast();
  const total = post.poll.reduce((sum, o) => sum + o.votes, 0);
  const vote = async (optionId) => {
    try {
      onReplace((await api.post(`/posts/${post.id}/poll`, { optionId })).post);
    } catch (err) { toast(err.message); }
  };
  return (
    <div className="poll">
      {post.poll.map((o) => {
        const pct = total ? Math.round((o.votes / total) * 100) : 0;
        return (
          <button key={o.id} className={`poll-option ${o.mine ? 'mine' : ''}`} onClick={() => vote(o.id)}>
            <span className="poll-bar" style={{ width: `${pct}%` }} />
            <span className="poll-label">{o.label}</span>
            <span className="poll-pct">{pct}%</span>
          </button>
        );
      })}
      <div className="poll-total">{total} vote{total === 1 ? '' : 's'}</div>
    </div>
  );
}

function ScopeBadge({ post }) {
  if (post.scope === 'global') return post.topic ? <Link to={`/?topic=${encodeURIComponent(post.topic)}`} className="post-topic">{post.topic}</Link> : null;
  if (post.scope === 'lobby') return <Link to={`/lobbies/${post.lobbyId}`} className="post-topic scope-lobby"><Icon name="grid" size={10} /> {post.lobbyName}</Link>;
  return <span className="post-topic scope-friends"><Icon name="lock" size={10} /> {post.audience === 'close' ? 'Close friends' : 'Friends'}</span>;
}

const VISIBILITY = [
  ['friends', 'All friends', 'people'],
  ['close', 'Close friends', 'heart'],
  ['public', 'Public', 'all'],
];
const VISIBILITY_LABEL = { friends: 'your friends', close: 'your close friends', public: 'everyone' };

function RepostLine({ post, me }) {
  if (!post.repostedBy.length) return null;
  const mine = post.repostedBy.find((r) => r.id === me);
  const names = post.repostedBy.map((r) => (r.id === me ? 'You' : r.name));
  const others = post.reposts - names.length;
  let text = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  if (others > 0) text = `${names[0]} and ${post.reposts - 1} other${post.reposts - 1 === 1 ? '' : 's'}`;
  return (
    <div className="repost-line">
      <Icon name="repost" size={13} strokeWidth={2.5} /> {text} reposted
      {mine && post.repostedBy.length === 1 && <span>· for {VISIBILITY_LABEL[mine.visibility]}</span>}
    </div>
  );
}

export default function PostCard({ post, open = false, onReplace, onSaved, onDeleted, onHidden }) {
  const { user } = useAuth();
  const toast = useToast();
  const dialog = useDialog();
  const [showReplies, setShowReplies] = useState(open);
  const [reporting, setReporting] = useState(null);
  const [sharing, setSharing] = useState(false);

  const isGlobal = post.scope === 'global';
  const canRepost = isGlobal && (post.allowRepost || post.isOwn);
  const fail = (err) => toast(err.message);

  const vote = async (dir) => {
    try {
      onReplace((await api.post(`/posts/${post.id}/vote`, { dir })).post);
    } catch (err) { fail(err); }
  };

  const repost = async (visibility) => {
    try {
      onReplace((await api.post(`/posts/${post.id}/repost`, { visibility })).post);
      toast(`Reposted for ${VISIBILITY_LABEL[visibility]}`);
    } catch (err) { fail(err); }
  };
  const undoRepost = async () => {
    try {
      onReplace((await api.delete(`/posts/${post.id}/repost`)).post);
      toast('Repost removed');
    } catch (err) { fail(err); }
  };

  const toggleSave = async () => {
    try {
      const { saved } = await api.post(`/posts/${post.id}/save`);
      onSaved(post.id, saved);
      toast(saved ? 'Post saved' : 'Post unsaved');
    } catch (err) { fail(err); }
  };

  const copyLink = async () => {
    const url = `${window.location.origin}/post/${post.id}`;
    try {
      await navigator.clipboard.writeText(url);
      toast('Link copied!');
    } catch {
      toast(`Share: ${url}`); // clipboard needs https or localhost
    }
  };

  const remove = async () => {
    const ok = await dialog.confirm({ title: 'Delete this post?', message: 'It will be gone for everyone. This cannot be undone.', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    try {
      await api.delete(`/posts/${post.id}`);
      onDeleted(post.id);
      toast('Post deleted.');
    } catch (err) { fail(err); }
  };

  const reply = async (body) => {
    try {
      onReplace((await api.post(`/posts/${post.id}/replies`, { body })).post);
      return true;
    } catch (err) {
      fail(err);
      return false;
    }
  };

  const hideAuthor = async (action) => {
    if (action === 'block') {
      const ok = await dialog.confirm({
        title: `Block ${post.authorName}?`,
        message: "You won't see each other's posts, stories or messages, and you'll stop being friends.",
        confirmLabel: 'Block',
        danger: true,
      });
      if (!ok) return;
    }
    try {
      await api.post(`/users/${post.authorId}/${action}`);
      toast(action === 'mute' ? `${post.authorName} muted` : `${post.authorName} blocked`);
      onHidden();
    } catch (err) { fail(err); }
  };

  const friendSignal = isGlobal && post.friendLikes > 0 && `${post.friendLikes} friend${post.friendLikes === 1 ? '' : 's'} liked this`;

  return (
    <div className="post" id={`post-${post.id}`}>
      <RepostLine post={post} me={user.id} />
      <div className="post-meta">
        <Link to={`/u/${post.authorId}`}><Avatar className="post-avatar" src={post.authorAvatar} name={post.authorName} /></Link>
        <Link to={`/u/${post.authorId}`} className="post-author">{post.authorName}</Link>
        <Link to={`/post/${post.id}`} className="post-time">{timeAgo(post.createdAt)}</Link>
        <ScopeBadge post={post} />
        {post.expiresAt && <span className="post-topic scope-expiring"><Icon name="clock" size={10} /> {hoursLeft(post.expiresAt)} left</span>}
        {post.allowDownload && post.media.length > 0 && <span className="post-topic" title="The author allows downloads"><Icon name="download" size={10} /> Downloads on</span>}
      </div>
      {post.title && <div className="post-title"><Link to={`/post/${post.id}`}>{post.title}</Link></div>}
      {/* The server cleans this HTML before it is stored. */}
      {post.body && <div className="post-body" dangerouslySetInnerHTML={{ __html: post.body }} />}
      <MediaCollage media={post.media} downloadable={post.allowDownload || post.isOwn} />
      {post.poll.length > 0 && <Poll post={post} onReplace={onReplace} />}
      {friendSignal && <div className="friend-signal"><Icon name="people" size={12} /> {friendSignal}</div>}
      <div className="post-footer">
        <div className="vote-group">
          <button className={`vote-btn up ${post.myVote === 1 ? 'active' : ''}`} title="Like" onClick={() => vote('up')}>
            <Icon name="like" strokeWidth={2.5} /> <span>{post.likes}</span>
          </button>
          <div className="vote-divider" />
          <button className={`vote-btn down ${post.myVote === -1 ? 'active' : ''}`} title="Dislike" onClick={() => vote('down')}>
            <Icon name="dislike" strokeWidth={2.5} /> <span>{post.dislikes}</span>
          </button>
        </div>
        <button className="action-btn reply-toggle-btn" onClick={() => setShowReplies(!showReplies)}>
          <Icon name="General" /> <span>{post.replyCount} {post.replyCount === 1 ? 'Reply' : 'Replies'}</span>
        </button>
        {canRepost && (
          <Menu label="Repost" icon="repost" text={`${post.myRepost ? 'Reposted' : 'Repost'}${post.reposts ? ` · ${post.reposts}` : ''}`} className={`repost-btn ${post.myRepost ? 'active' : ''}`}>
            <div className="menu-note">Repost for</div>
            {VISIBILITY.map(([value, label, icon]) => (
              <button key={value} className={`dd-item ${post.myRepost === value ? 'checked' : ''}`} onClick={() => repost(value)}>
                <Icon name={icon} size={14} /> {label} {post.myRepost === value && '✓'}
              </button>
            ))}
            {post.myRepost && <button className="dd-item danger" onClick={undoRepost}><Icon name="close" size={14} /> Undo repost</button>}
          </Menu>
        )}
        {isGlobal && !canRepost && <span className="post-topic" title="The author turned off reposts"><Icon name="repost" size={10} /> Reposts off</span>}
        <button className={`action-btn saved-btn ${post.saved ? 'active' : ''}`} title={post.saved ? 'Unsave' : 'Save'} onClick={toggleSave}>
          <Icon name="bookmark" fill={post.saved ? 'var(--accent)' : 'none'} stroke={post.saved ? 'var(--accent)' : 'currentColor'} />
          {post.saved ? 'Saved' : 'Save'}
        </button>
        {isGlobal && (
          <Menu label="Share" icon="share" text="Share">
            <button className="dd-item" onClick={copyLink}><Icon name="link" size={14} /> Copy link</button>
            <button className="dd-item" onClick={() => setSharing(true)}><Icon name="send" size={14} /> Send to chat</button>
          </Menu>
        )}
        {post.scope === 'lobby' && (
          <button className="action-btn" title="Tag this post in the lobby chat" onClick={() => setSharing(true)}>
            <Icon name="hash" /> Tag in chat
          </button>
        )}
        {post.isOwn && <button className="action-btn danger-btn" title="Delete" onClick={remove}><Icon name="trash" /> Delete</button>}
        {!post.isOwn && (
          <Menu label="More" icon="more">
            <button className="dd-item" onClick={() => setReporting({ type: 'post', id: post.id })}>Report post</button>
            <button className="dd-item" onClick={() => hideAuthor('mute')}>Mute {post.authorName}</button>
            <button className="dd-item danger" onClick={() => hideAuthor('block')}>Block {post.authorName}</button>
          </Menu>
        )}
      </div>
      <div className={`replies-section ${showReplies ? 'open' : ''}`}>
        <ReplyList replies={post.replies} onReport={setReporting} />
        <ReplyBox placeholder={isGlobal ? 'Reply publicly…' : 'Write a reply…'} onSend={reply} />
      </div>
      {reporting && <ReportModal target={reporting} onClose={() => setReporting(null)} />}
      {sharing && <SendToChat post={post} onClose={() => setSharing(false)} />}
    </div>
  );
}
