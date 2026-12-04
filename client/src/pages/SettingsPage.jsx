import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../AuthContext';
import { useToast } from '../Toast';
import Avatar from '../components/Avatar';
import { GenreChooser } from '../components/GenrePicker';

const MAX_AVATAR = 5 * 1024 * 1024;

function ProfileSection() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [form, setForm] = useState({ fullName: user.fullName, username: user.username, email: user.email, bio: user.bio, newPassword: '', currentPassword: '' });
  const [avatarFile, setAvatarFile] = useState(null);
  const [preview, setPreview] = useState(user.avatar);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef();
  const field = (name) => ({ value: form[name], onChange: (e) => setForm({ ...form, [name]: e.target.value }) });

  const pickAvatar = (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_AVATAR) { toast('Image too large (max 5MB)'); return; }
    setAvatarFile(file);
    setPreview(URL.createObjectURL(file));
  };

  const save = async () => {
    if (!form.fullName.trim()) return toast('Full name cannot be empty');
    setBusy(true);
    const data = new FormData();
    Object.entries(form).forEach(([key, value]) => data.append(key, value));
    if (avatarFile) data.append('avatar', avatarFile);
    try {
      const { user: updated } = await api.patchForm('/users/me', data);
      setUser(updated);
      setForm((f) => ({ ...f, newPassword: '', currentPassword: '' }));
      toast('Profile saved');
    } catch (err) { toast(err.message); }
    setBusy(false);
    return undefined;
  };

  return (
    <div className="panel">
      <div className="panel-title">Profile</div>
      <div className="avatar-editor">
        <Avatar className="avatar-large" src={preview} name={user.fullName} />
        <div>
          <button className="avatar-upload-btn" onClick={() => fileInput.current.click()}>Change Photo</button>
          <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/gif,image/webp,image/avif" hidden onChange={pickAvatar} />
          <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6 }}>JPG, PNG up to 5MB</p>
        </div>
      </div>
      <div className="form-field"><label htmlFor="pName">Full Name</label><input id="pName" type="text" {...field('fullName')} /></div>
      <div className="form-field"><label htmlFor="pTag">Username</label><input id="pTag" type="text" maxLength={50} {...field('username')} /><small>3 to 50 letters, numbers, dots or underscores. Must be unique.</small></div>
      <div className="form-field"><label htmlFor="pEmail">Email</label><input id="pEmail" type="email" {...field('email')} /></div>
      <div className="form-field"><label htmlFor="pBio">Bio</label><textarea id="pBio" placeholder="Tell the world about yourself…" {...field('bio')} /></div>
      <div className="form-field">
        <label htmlFor="pNew">New Password <span style={{ color: 'var(--muted)', fontWeight: 400 }}>(leave blank to keep current)</span></label>
        <input id="pNew" type="password" autoComplete="new-password" {...field('newPassword')} />
      </div>
      {form.newPassword && (
        <div className="form-field">
          <label htmlFor="pCurrent">Current Password</label>
          <input id="pCurrent" type="password" autoComplete="current-password" {...field('currentPassword')} />
        </div>
      )}
      <button className="btn-save" onClick={save} disabled={busy}>Save Changes</button>
    </div>
  );
}

function PrivacySection() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const s = user.settings;
  const update = async (change) => {
    try {
      setUser((await api.patch('/users/me/settings', change)).user);
      toast('Setting saved');
    } catch (err) { toast(err.message); }
  };
  const Toggle = ({ name, label, hint }) => (
    <label className="toggle-row">
      <span><strong>{label}</strong><small>{hint}</small></span>
      <input type="checkbox" checked={s[name]} onChange={(e) => update({ [name]: e.target.checked })} />
    </label>
  );
  return (
    <div className="panel">
      <div className="panel-title">Privacy</div>
      <div className="setting-block">
        <strong>What "Friends" means for what you share</strong>
        <small>Applies to your Friends posts, stories and reposts to friends, including older ones.</small>
        <label className="radio-row"><input type="radio" name="aud" checked={s.friendsAudience === 'friends'} onChange={() => update({ friendsAudience: 'friends' })} /> Friends only</label>
        <label className="radio-row"><input type="radio" name="aud" checked={s.friendsAudience === 'fof'} onChange={() => update({ friendsAudience: 'fof' })} /> Friends of Friends</label>
      </div>
      <div className="setting-block">
        <strong>Who can message you</strong>
        {user.isMinor && <small>Accounts under 18 can only get messages from friends.</small>}
        <label className="radio-row"><input type="radio" name="dm" checked={s.dmPrivacy === 'friends'} onChange={() => update({ dmPrivacy: 'friends' })} /> Friends only</label>
        <label className="radio-row"><input type="radio" name="dm" disabled={user.isMinor} checked={s.dmPrivacy === 'requests'} onChange={() => update({ dmPrivacy: 'requests' })} /> Others can send a message request</label>
      </div>
      <Toggle name="showOnline" label="Show when I'm online" hint="Friends see a green dot." />
      <Toggle name="showReadReceipts" label="Read receipts" hint="If this is off, you won't see others' receipts either." />
      <Toggle name="showTyping" label="Show when I'm typing" hint="Shown in chats." />
      <Toggle name="shareActivity" label="Show my likes to friends" hint={'Counts towards "3 friends liked this" on Global posts.'} />
    </div>
  );
}

function BlockedSection() {
  const toast = useToast();
  const [data, setData] = useState({ blocked: [], muted: [] });
  const load = () => api.get('/users/me/blocks').then(setData).catch(() => {});
  useEffect(() => { load(); }, []);
  const undo = async (id, action) => {
    try {
      await api.post(`/users/${id}/${action}`);
      load();
    } catch (err) { toast(err.message); }
  };
  const Row = ({ person, action, label }) => (
    <div className="person-row">
      <Link to={`/u/${person.id}`}><Avatar className="post-avatar" src={person.avatar} name={person.fullName} /></Link>
      <div className="person-text"><Link to={`/u/${person.id}`}>{person.fullName}</Link><span>@{person.username}</span></div>
      <button className="btn-cancel small" onClick={() => undo(person.id, action)}>{label}</button>
    </div>
  );
  return (
    <div className="panel">
      <div className="panel-title">Blocked and muted</div>
      {!data.blocked.length && !data.muted.length && <p className="side-note">Nobody yet.</p>}
      {data.blocked.map((p) => <Row key={p.id} person={p} action="block" label="Unblock" />)}
      {data.muted.map((p) => <Row key={p.id} person={p} action="mute" label="Unmute" />)}
    </div>
  );
}

export default function SettingsPage() {
  return (
    <>
      <div className="page-head"><h1>Settings</h1></div>
      <PrivacySection />
      <div className="panel">
        <div className="panel-title">Genres</div>
        <p className="side-note">Posts from these genres fill your "For you" tab on Global.</p>
        <GenreChooser compact />
      </div>
      <ProfileSection />
      <BlockedSection />
    </>
  );
}
