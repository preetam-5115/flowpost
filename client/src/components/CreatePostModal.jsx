import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../AuthContext';
import { useToast } from '../Toast';
import { useDialog } from '../Dialog';
import Avatar from './Avatar';
import Icon from './Icon';
import Spiral from './Spiral';

const MAX_SIZE = 50 * 1024 * 1024;
const MAX_FILES = 20;
const FONTS = ['IBM Plex Sans', 'Sora', 'Georgia', 'Courier New', 'Arial'];
const SIZES = [['1', '10px'], ['2', '13px'], ['3', '16px'], ['4', '18px'], ['5', '24px'], ['6', '32px']];

function ToolButton({ title, onRun, children }) {
  // Using mouse-down keeps the selected text selected.
  return (
    <button type="button" className="rte-btn" title={title} onMouseDown={(e) => { e.preventDefault(); onRun(); }}>
      {children}
    </button>
  );
}

const audienceHint = (scope, audience, friendsAudience, lobbyName) => {
  if (scope === 'global') return 'Everyone on FlowPost can see this.';
  if (scope === 'lobby') return `Only members of ${lobbyName || 'this lobby'} can see this.`;
  if (audience === 'close') return 'Only your close friends can see this.';
  return friendsAudience === 'fof' ? 'Your friends and their friends can see this.' : 'Only your friends can see this.';
};

export default function CreatePostModal({ open, preset, lobbies, onClose }) {
  const { user } = useAuth();
  const toast = useToast();
  const dialog = useDialog();
  const [title, setTitle] = useState('');
  const [target, setTarget] = useState('global');
  const [audience, setAudience] = useState('friends');
  const [disappearing, setDisappearing] = useState(false);
  const [allowRepost, setAllowRepost] = useState(true);
  const [allowDownload, setAllowDownload] = useState(false);
  const [poll, setPoll] = useState(null);
  const [topics, setTopics] = useState([]);
  const [topic, setTopic] = useState('General');
  const [customTopic, setCustomTopic] = useState('');
  const [media, setMedia] = useState([]);
  const [busy, setBusy] = useState(false);
  const editor = useRef();
  const titleInput = useRef();
  const selection = useRef(null);
  const imageInput = useRef();
  const videoInput = useRef();

  useEffect(() => {
    if (!open) return;
    setTarget(preset?.scope === 'lobby' ? `lobby:${preset.lobbyId}` : preset?.scope || 'global');
    setDisappearing(Boolean(preset?.vanishing));
    api.get('/meta').then((m) => setTopics(m.topics)).catch(() => {});
    setTimeout(() => titleInput.current?.focus(), 100);
  }, [open, preset]);

  const scope = target.startsWith('lobby:') ? 'lobby' : target;
  const lobbyId = scope === 'lobby' ? target.slice(6) : null;
  const lobbyName = lobbies.find((l) => l.id === lobbyId)?.name;

  const rememberSelection = () => {
    const sel = window.getSelection();
    if (sel.rangeCount && editor.current.contains(sel.anchorNode)) selection.current = sel.getRangeAt(0).cloneRange();
  };

  const exec = (command, value = null) => {
    editor.current.focus();
    if (selection.current) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(selection.current);
    }
    document.execCommand('styleWithCSS', false, true);
    document.execCommand(command, false, value);
    rememberSelection();
  };

  const insertLink = async () => {
    const url = (await dialog.prompt({ title: 'Add a link', placeholder: 'https://example.com', confirmLabel: 'Add link', inputType: 'url' }))?.trim();
    if (url) exec('createLink', /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`);
  };

  const addFiles = (e, type) => {
    const room = MAX_FILES - media.length;
    const files = Array.from(e.target.files);
    if (files.length > room) toast(`A post can have up to ${MAX_FILES} files`);
    const accepted = files.slice(0, Math.max(room, 0)).filter((file) => {
      if (file.size > MAX_SIZE) toast('File too large (max 50MB)');
      return file.size <= MAX_SIZE;
    });
    setMedia((m) => [...m, ...accepted.map((file) => ({ file, type, preview: URL.createObjectURL(file) }))]);
    e.target.value = '';
  };

  const removeMedia = (index) => {
    URL.revokeObjectURL(media[index].preview);
    setMedia((m) => m.filter((_, i) => i !== index));
  };

  const reset = () => {
    media.forEach((m) => URL.revokeObjectURL(m.preview));
    setTitle('');
    setTopic('General');
    setCustomTopic('');
    setAudience('friends');
    setDisappearing(false);
    setAllowRepost(true);
    setAllowDownload(false);
    setPoll(null);
    setMedia([]);
    editor.current.innerHTML = '';
    selection.current = null;
  };

  const publish = async () => {
    const hasBody = editor.current.textContent.trim().length > 0;
    const options = scope === 'global' ? [] : (poll || []).map((o) => o.trim()).filter(Boolean);
    if (scope === 'global' && !title.trim()) return toast('Please add a title');
    if (poll && scope !== 'global' && options.length < 2) return toast('A poll needs at least two options');
    if (!hasBody && !media.length && !options.length && !(scope !== 'global' && title.trim())) {
      return toast('Please add content or attach a photo/video');
    }

    setBusy(true);
    const form = new FormData();
    form.append('title', title.trim());
    form.append('body', hasBody ? editor.current.innerHTML : '');
    form.append('scope', scope);
    if (lobbyId) form.append('lobbyId', lobbyId);
    if (scope === 'global') form.append('topic', topic === '__custom__' ? customTopic.trim() || 'General' : topic);
    if (scope === 'friends') form.append('audience', audience);
    if (disappearing) form.append('disappearing', 'true');
    if (scope === 'global') form.append('allowRepost', String(allowRepost));
    form.append('allowDownload', String(allowDownload));
    if (options.length) form.append('poll', JSON.stringify(options));
    media.forEach((m) => form.append('media', m.file));
    try {
      await api.postForm('/posts', form);
      reset();
      onClose();
      toast('Post published!');
    } catch (err) {
      toast(err.message);
    }
    setBusy(false);
    return undefined;
  };

  return (
    <div className={`modal-overlay ${open ? 'open' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label="Create a Post">
        <div className="modal-header">
          <span className="modal-title">Create a Post</span>
          <button className="modal-close" aria-label="Close" onClick={onClose}><Icon name="close" size={16} strokeWidth={2.5} /></button>
        </div>
        <div className="modal-body">
          <div className="create-header">
            <Avatar className="avatar-sm" src={user.avatar} name={user.fullName} />
            <div>
              <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--navy)' }}>{user.fullName}</div>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>@{user.username}</div>
            </div>
          </div>
          <div className="post-target">
            <label htmlFor="postTo">Post to</label>
            <select id="postTo" className="topic-select" value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="global">Global</option>
              <option value="friends">Friends</option>
              {lobbies.map((l) => <option key={l.id} value={`lobby:${l.id}`}>{l.name}</option>)}
            </select>
            {scope === 'friends' && (
              <select className="topic-select" aria-label="Audience" value={audience} onChange={(e) => setAudience(e.target.value)}>
                <option value="friends">All friends</option>
                <option value="close">Close friends</option>
              </select>
            )}
          </div>
          <div className="option-row">
            <label className="check-inline" title={scope === 'global' ? 'Shows in the 24h section of Global, then disappears' : 'Deleted after 24 hours'}>
              <input type="checkbox" checked={disappearing} onChange={(e) => setDisappearing(e.target.checked)} />
              {scope === 'global' ? 'Post to the 24h section (disappears after 24h)' : 'Disappear after 24h'}
            </label>
            {scope === 'global' && (
              <label className="check-inline"><input type="checkbox" checked={allowRepost} onChange={(e) => setAllowRepost(e.target.checked)} /> Allow reposts</label>
            )}
            <label className="check-inline"><input type="checkbox" checked={allowDownload} onChange={(e) => setAllowDownload(e.target.checked)} /> Allow photo and video downloads</label>
          </div>
          <p className={`audience-hint ${scope}`}>
            <Icon name={scope === 'global' ? 'all' : 'lock'} size={12} /> {audienceHint(scope, audience, user.settings.friendsAudience, lobbyName)}
          </p>
          <input ref={titleInput} type="text" className="post-title-input" placeholder={scope === 'global' ? 'Post title…' : 'Title (optional)'} maxLength={300} value={title} onChange={(e) => setTitle(e.target.value)} />
          <div className="rte-toolbar">
            <select className="rte-select" title="Font" onChange={(e) => exec('fontName', e.target.value)}>
              {FONTS.map((f) => <option key={f}>{f}</option>)}
            </select>
            <select className="rte-select" title="Size" defaultValue="3" onChange={(e) => exec('fontSize', e.target.value)}>
              {SIZES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <div className="rte-sep" />
            <ToolButton title="Bold" onRun={() => exec('bold')}><b>B</b></ToolButton>
            <ToolButton title="Italic" onRun={() => exec('italic')}><i>I</i></ToolButton>
            <ToolButton title="Underline" onRun={() => exec('underline')}><u>U</u></ToolButton>
            <ToolButton title="Strikethrough" onRun={() => exec('strikeThrough')}><s>S</s></ToolButton>
            <div className="rte-sep" />
            <ToolButton title="Left" onRun={() => exec('justifyLeft')}><Icon name="alignLeft" /></ToolButton>
            <ToolButton title="Center" onRun={() => exec('justifyCenter')}><Icon name="alignCenter" /></ToolButton>
            <ToolButton title="Right" onRun={() => exec('justifyRight')}><Icon name="alignRight" /></ToolButton>
            <div className="rte-sep" />
            <ToolButton title="Bullets" onRun={() => exec('insertUnorderedList')}><Icon name="bullets" /></ToolButton>
            <ToolButton title="Numbered" onRun={() => exec('insertOrderedList')}><Icon name="numbers" /></ToolButton>
            <div className="rte-sep" />
            <input type="color" className="rte-color" defaultValue="#1A202C" title="Text Color" onChange={(e) => exec('foreColor', e.target.value)} />
            <input type="color" className="rte-color" defaultValue="#ffffff" title="Highlight" onChange={(e) => exec('hiliteColor', e.target.value)} />
            <div className="rte-sep" />
            <ToolButton title="Link" onRun={insertLink}><Icon name="link" /></ToolButton>
            <ToolButton title="Clear" onRun={() => exec('removeFormat')}><Icon name="eraser" /></ToolButton>
          </div>
          <div
            ref={editor} className="rte-editor" contentEditable suppressContentEditableWarning spellCheck
            role="textbox" aria-label="Post text"
            data-placeholder="Share your thoughts… (optional if media is attached)"
            onKeyUp={rememberSelection} onMouseUp={rememberSelection} onBlur={rememberSelection}
            onInput={(e) => { if (!e.currentTarget.textContent && !e.currentTarget.querySelector('li')) e.currentTarget.innerHTML = ''; }}
          />
          {poll && scope !== 'global' && (
            <div className="poll-editor">
              {poll.map((option, i) => (
                <input
                  key={i} className="post-title-input" maxLength={100} placeholder={`Option ${i + 1}`} value={option}
                  onChange={(e) => setPoll(poll.map((o, x) => (x === i ? e.target.value : o)))}
                />
              ))}
              <div className="poll-editor-actions">
                {poll.length < 6 && <button type="button" className="link-btn" onClick={() => setPoll([...poll, ''])}>Add option</button>}
                <button type="button" className="link-btn" onClick={() => setPoll(null)}>Remove poll</button>
              </div>
            </div>
          )}
          <div className="media-preview">
            {media.map((m, i) => (
              <div className="preview-item" key={m.preview}>
                {m.type === 'image' ? <img src={m.preview} alt="" /> : <video src={m.preview} />}
                <button type="button" className="preview-remove" aria-label="Remove file" onClick={() => removeMedia(i)}>✕</button>
              </div>
            ))}
          </div>
        </div>
        <div className="modal-footer">
          <div className="media-btns">
            <button type="button" className="media-btn" onClick={() => imageInput.current.click()}><Icon name="photo" size={14} /> Photo</button>
            <button type="button" className="media-btn" onClick={() => videoInput.current.click()}><Icon name="video" size={14} /> Video</button>
            {scope !== 'global' && !poll && <button type="button" className="media-btn" onClick={() => setPoll(['', ''])}><Icon name="poll" size={14} /> Poll</button>}
            <input ref={imageInput} type="file" accept="image/jpeg,image/png,image/gif,image/webp,image/avif" multiple hidden onChange={(e) => addFiles(e, 'image')} />
            <input ref={videoInput} type="file" accept="video/mp4,video/webm,video/ogg,video/quicktime" multiple hidden onChange={(e) => addFiles(e, 'video')} />
          </div>
          <div className="topic-row">
            {scope === 'global' && <select className="topic-select" aria-label="Topic" value={topic} onChange={(e) => setTopic(e.target.value)}>
              {[...topics].sort((a, b) => (a.name === 'General' ? -1 : b.name === 'General' ? 1 : 0)).map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
              <option value="__custom__">+ Custom…</option>
            </select>}
            {scope === 'global' && topic === '__custom__' && (
              <input type="text" className="custom-topic-input show" placeholder="Topic name…" maxLength={24} autoFocus value={customTopic} onChange={(e) => setCustomTopic(e.target.value)} />
            )}
            <button className="btn-post" onClick={publish} disabled={busy}>{busy ? <Spiral size={18} label="Posting" /> : 'Post'}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
