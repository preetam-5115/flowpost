import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api';
import { useAuth } from '../AuthContext';
import { useLive } from '../Realtime';
import { useToast } from '../Toast';
import { useDialog } from '../Dialog';
import { useNavigate } from 'react-router-dom';
import { Video } from './MediaCollage';
import { timeAgo } from '../util';
import Avatar from './Avatar';
import Icon from './Icon';
import ReportModal from './ReportModal';

const COLORS = ['#1E3A8A', '#2563EB', '#0EA5E9', '#7C3AED', '#0F172A'];
const STORY_MS = 6000;

function NewStory({ onClose, onCreated }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [background, setBackground] = useState(COLORS[0]);
  const [audience, setAudience] = useState('friends');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const input = useRef();

  const share = async () => {
    if (!text.trim() && !file) return toast('Add a photo, a video or some text');
    setBusy(true);
    const form = new FormData();
    form.append('text', text);
    form.append('background', background);
    form.append('audience', audience);
    if (file) form.append('media', file);
    try {
      await api.postForm('/stories', form);
      toast('Story shared for 24 hours');
      onCreated();
    } catch (err) {
      toast(err.message);
      setBusy(false);
    }
    return undefined;
  };

  return createPortal(
    <div className="modal-overlay open" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal narrow" role="dialog" aria-label="New story">
        <div className="modal-header">
          <span className="modal-title">New Story</span>
          <button className="modal-close" aria-label="Close" onClick={onClose}><Icon name="close" size={16} strokeWidth={2.5} /></button>
        </div>
        <div className="modal-body">
          <textarea className="story-text-input" aria-label="Story text" style={{ background }} maxLength={500} placeholder="Say something…" value={text} onChange={(e) => setText(e.target.value)} />
          <div className="story-colors">
            {COLORS.map((c) => <button key={c} aria-label={`Background ${c}`} className={background === c ? 'active' : ''} style={{ background: c }} onClick={() => setBackground(c)} />)}
          </div>
          <button className="media-btn" onClick={() => input.current.click()}><Icon name="photo" size={14} /> {file ? file.name : 'Add photo or video'}</button>
          <input ref={input} type="file" hidden accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm" onChange={(e) => setFile(e.target.files[0] || null)} />
          <div className="post-target" style={{ marginTop: 14 }}>
            <label htmlFor="storyAudience">Share with</label>
            <select id="storyAudience" className="topic-select" value={audience} onChange={(e) => setAudience(e.target.value)}>
              <option value="friends">Friends</option>
              <option value="close">Close friends</option>
            </select>
          </div>
        </div>
        <div className="modal-footer">
          <button className="btn-cancel" onClick={onClose}>Cancel</button>
          <button className="btn-save" onClick={share} disabled={busy}>Share Story</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const REACTIONS = ['❤️', '😂', '😮', '😢', '🔥', '👏'];

/** Like, react to and reply to someone's story. Reactions and replies arrive in their DMs. */
function StoryActions({ story, group, onPause, onLiked }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [lastChat, setLastChat] = useState(null);
  const send = async (payload) => {
    setBusy(true);
    try {
      const { conversationId } = await api.post(`/stories/${story.id}/reply`, payload);
      setText('');
      toast(payload.reaction ? `Sent ${payload.reaction} to ${group.authorName}'s DMs` : `Reply sent to ${group.authorName}'s DMs`);
      setLastChat(conversationId);
    } catch (err) { toast(err.message); }
    setBusy(false);
  };
  const like = async () => {
    try {
      const { liked } = await api.post(`/stories/${story.id}/like`);
      onLiked(liked);
    } catch (err) { toast(err.message); }
  };
  return (
    <div className="story-actions" onClick={(e) => e.stopPropagation()}>
      {lastChat && <button className="story-open-chat" onClick={() => navigate(`/chats/${lastChat}`)}>Open chat with {group.authorName}</button>}
      <div className="story-reactions">
        {REACTIONS.map((r) => <button key={r} aria-label={`React ${r}`} onClick={() => send({ reaction: r })} disabled={busy}>{r}</button>)}
      </div>
      <form className="story-reply-row" onSubmit={(e) => { e.preventDefault(); if (text.trim()) send({ text: text.trim() }); }}>
        <input
          value={text} maxLength={1000} placeholder={`Reply to ${group.authorName}…`} aria-label="Reply to story"
          onFocus={() => onPause(true)} onBlur={() => onPause(Boolean(text))} onChange={(e) => setText(e.target.value)}
        />
        <button type="button" className={`story-like ${story.liked ? 'on' : ''}`} aria-label={story.liked ? 'Unlike story' : 'Like story'} onClick={like}>
          <Icon name="heart" size={24} stroke="white" />
        </button>
        <button type="submit" className="story-like" aria-label="Send reply" disabled={busy}><Icon name="send" size={20} stroke="white" /></button>
      </form>
    </div>
  );
}

function StoryViewer({ groups, start, onClose, onChanged }) {
  const { user } = useAuth();
  const toast = useToast();
  const dialog = useDialog();
  const [paused, setPaused] = useState(false);
  const [likedNow, setLikedNow] = useState({});
  const [groupIndex, setGroupIndex] = useState(start);
  const [storyIndex, setStoryIndex] = useState(0);
  const [viewers, setViewers] = useState(null);
  const [reporting, setReporting] = useState(false);
  const group = groups[groupIndex];
  const story = group?.stories[storyIndex];
  const isMine = group?.authorId === user.id;

  const next = useCallback(() => {
    setViewers(null);
    if (storyIndex + 1 < group.stories.length) setStoryIndex(storyIndex + 1);
    else if (groupIndex + 1 < groups.length) { setGroupIndex(groupIndex + 1); setStoryIndex(0); } else onClose();
  }, [group, groupIndex, groups.length, onClose, storyIndex]);

  const prev = () => {
    setViewers(null);
    if (storyIndex > 0) setStoryIndex(storyIndex - 1);
    else if (groupIndex > 0) { setGroupIndex(groupIndex - 1); setStoryIndex(0); }
  };

  useEffect(() => {
    if (!story) return undefined;
    api.post(`/stories/${story.id}/view`).catch(() => {});
    if (viewers || reporting || paused) return undefined;
    const timer = setTimeout(next, story.mediaType === 'video' ? 15000 : STORY_MS);
    return () => clearTimeout(timer);
  }, [story, next, viewers, reporting, paused]);

  if (!story) return null;

  const showViewers = async () => {
    try {
      setViewers((await api.get(`/stories/${story.id}/viewers`)).viewers);
    } catch (err) { toast(err.message); }
  };
  const remove = async () => {
    setPaused(true);
    const ok = await dialog.confirm({ title: 'Delete this story?', message: 'It disappears for everyone straight away.', confirmLabel: 'Delete', danger: true });
    if (!ok) { setPaused(false); return; }
    try {
      await api.delete(`/stories/${story.id}`);
      toast('Story deleted');
      onChanged();
      onClose();
    } catch (err) { toast(err.message); }
  };

  return createPortal(
    <div className="story-viewer" role="dialog" aria-label="Story">
      <div className="story-frame" style={{ background: story.background }}>
        <div className="story-progress">
          {group.stories.map((s, i) => <span key={s.id} className={i <= storyIndex ? 'done' : ''} />)}
        </div>
        <div className="story-head">
          <Avatar className="mini-avatar" src={group.authorAvatar} name={group.authorName} />
          <strong>{isMine ? 'Your story' : group.authorName}</strong>
          <span>{timeAgo(story.createdAt)}{story.audience === 'close' ? ' · Close friends' : ''}</span>
          <button className="story-x" aria-label="Close" onClick={onClose}>✕</button>
        </div>
        {story.mediaType === 'image' && <img src={story.mediaUrl} alt="" draggable={false} />}
        {story.mediaType === 'video' && <Video key={story.id} src={story.mediaUrl} autoPlay playsInline controls />}
        {story.text && <div className={`story-text ${story.mediaUrl ? 'over-media' : ''}`}>{story.text}</div>}
        <button className="story-tap left" aria-label="Previous story" onClick={prev} />
        <button className="story-tap right" aria-label="Next story" onClick={next} />
        {isMine ? (
          <div className="story-foot">
            <button onClick={showViewers}>Viewers{story.likes ? ` · ${story.likes} ♥` : ''}</button>
            <button onClick={remove}>Delete</button>
          </div>
        ) : (
          <>
            <button className="story-report" onClick={() => setReporting(true)}>Report</button>
            <StoryActions
              story={{ ...story, liked: likedNow[story.id] ?? story.liked }} group={group} onPause={setPaused}
              onLiked={(liked) => setLikedNow((l) => ({ ...l, [story.id]: liked }))}
            />
          </>
        )}
        {viewers && (
          <div className="story-viewers">
            <strong>Seen by {viewers.length}</strong>
            {viewers.map((v) => <div key={v.id}>{v.fullName}{v.liked && <span className="liked-heart">♥</span>}</div>)}
            <button onClick={() => setViewers(null)}>Close</button>
          </div>
        )}
      </div>
      {reporting && <ReportModal target={{ type: 'story', id: story.id }} onClose={() => setReporting(false)} />}
    </div>,
    document.body,
  );
}

export default function StoriesBar() {
  const { user } = useAuth();
  const toast = useToast();
  const [groups, setGroups] = useState([]);
  const [creating, setCreating] = useState(false);
  const [viewing, setViewing] = useState(null);

  const load = useCallback(() => {
    api.get('/stories').then((d) => setGroups(d.groups)).catch((err) => toast(err.message));
  }, [toast]);
  useEffect(load, [load]);
  useLive('stories:changed', load);
  useLive('friends:changed', load);

  const mine = groups.find((g) => g.authorId === user.id);
  return (
    <div className="stories-bar">
      <button className="story-chip" onClick={() => setCreating(true)}>
        <span className="story-ring add"><Avatar className="story-avatar" src={user.avatar} name={user.fullName} /><i>+</i></span>
        <span>Add story</span>
      </button>
      {groups.map((g, i) => (
        <button className="story-chip" key={g.authorId} onClick={() => setViewing(i)}>
          <span className={`story-ring ${g.allSeen && g !== mine ? 'seen' : ''}`}><Avatar className="story-avatar" src={g.authorAvatar} name={g.authorName} /></span>
          <span>{g === mine ? 'Your story' : g.authorName}</span>
        </button>
      ))}
      {creating && <NewStory onClose={() => setCreating(false)} onCreated={() => { setCreating(false); load(); }} />}
      {viewing !== null && <StoryViewer groups={groups} start={viewing} onClose={() => { setViewing(null); load(); }} onChanged={load} />}
    </div>
  );
}
