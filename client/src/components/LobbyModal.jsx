import { useState } from 'react';
import { api } from '../api';
import { useRealtime } from '../Realtime';
import { useToast } from '../Toast';
import Avatar from './Avatar';
import Icon from './Icon';

export function FriendPicker({ exclude = [], selected, onChange }) {
  const { friends } = useRealtime();
  const options = friends.filter((f) => !exclude.includes(f.id));
  if (!options.length) return <p className="side-note">No friends to add yet.</p>;
  return options.map((f) => (
    <label className="pick-row" key={f.id}>
      <input type="checkbox" checked={selected.includes(f.id)} onChange={(e) => onChange(e.target.checked ? [...selected, f.id] : selected.filter((x) => x !== f.id))} />
      <Avatar className="mini-avatar" src={f.avatar} name={f.fullName} /> {f.fullName}
    </label>
  ));
}

export default function LobbyModal({ onClose, onCreated }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [memberIds, setMemberIds] = useState([]);

  const create = async () => {
    if (!name.trim()) return toast('Please name your lobby');
    try {
      const { lobby } = await api.post('/lobbies', { name, description, memberIds });
      onCreated(lobby);
    } catch (err) { toast(err.message); }
    return undefined;
  };

  return (
    <div className="modal-overlay open" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal narrow" role="dialog" aria-label="New lobby">
        <div className="modal-header">
          <span className="modal-title">New Lobby</span>
          <button className="modal-close" aria-label="Close" onClick={onClose}><Icon name="close" size={16} strokeWidth={2.5} /></button>
        </div>
        <div className="modal-body">
          <div className="form-field"><label htmlFor="lName">Name</label><input id="lName" maxLength={40} placeholder="e.g. Gaming" value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div className="form-field"><label htmlFor="lDesc">What is it for?</label><input id="lDesc" maxLength={200} placeholder="Optional" value={description} onChange={(e) => setDescription(e.target.value)} /></div>
          <div className="form-field"><label>Add friends</label><FriendPicker selected={memberIds} onChange={setMemberIds} /></div>
        </div>
        <div className="modal-footer">
          <button className="btn-cancel" onClick={onClose}>Cancel</button>
          <button className="btn-save" onClick={create}>Create Lobby</button>
        </div>
      </div>
    </div>
  );
}
