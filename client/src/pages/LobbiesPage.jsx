import { Link, useOutletContext } from 'react-router-dom';
import { useRealtime } from '../Realtime';
import Icon from '../components/Icon';

export default function LobbiesPage() {
  const { lobbies } = useRealtime();
  const { openNewLobby } = useOutletContext();
  return (
    <>
      <div className="page-head"><h1>Lobbies</h1><button className="btn-save small" onClick={openNewLobby}>New lobby</button></div>
      <Link to="/" className="lobby-card"><Icon name="all" size={18} /><div><strong>Global</strong><span>Everyone on FlowPost</span></div></Link>
      <Link to="/friends" className="lobby-card"><Icon name="people" size={18} /><div><strong>Friends</strong><span>Your friends and stories</span></div></Link>
      {lobbies.map((l) => (
        <Link to={`/lobbies/${l.id}`} className="lobby-card" key={l.id}>
          <Icon name="grid" size={18} />
          <div><strong>{l.name}</strong><span>{l.members} member{l.members === 1 ? '' : 's'}{l.description ? ` · ${l.description}` : ''}</span></div>
        </Link>
      ))}
      {!lobbies.length && <p className="side-note pad">Create a lobby for a group of friends, like Gaming or Family.</p>}
    </>
  );
}
