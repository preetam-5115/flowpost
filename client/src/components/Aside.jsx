import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useLive, useRealtime } from '../Realtime';
import Avatar from './Avatar';
import Icon from './Icon';
import { SpiralBlock } from './Spiral';

const note = { fontSize: 12, color: 'var(--muted)' };

function OnlineFriends() {
  const { friends } = useRealtime();
  const online = friends.filter((f) => f.online);
  return (
    <div className="panel">
      <div className="panel-title">Online Friends</div>
      {!online.length && <p style={note}>No friends online right now.</p>}
      {online.map((f) => (
        <Link to={`/u/${f.id}`} className="person-mini" key={f.id}>
          <Avatar className="mini-avatar" src={f.avatar} name={f.fullName} />
          <span>{f.fullName}</span><span className="online-dot" />
        </Link>
      ))}
    </div>
  );
}

export default function Aside({ friendsMode }) {
  const navigate = useNavigate();
  const [meta, setMeta] = useState(null);
  const load = useCallback(() => { api.get('/meta').then(setMeta).catch(() => {}); }, []);

  useEffect(load, [load]);
  useLive('post:created', load);
  useLive('post:changed', load);
  useLive('post:deleted', load);

  if (friendsMode) return <aside className="aside"><OnlineFriends /></aside>;

  const onTopic = (name) => navigate(`/?topic=${encodeURIComponent(name)}`);
  return (
    <aside className="aside">
      <div className="panel">
        <div className="panel-title">Trending Topics</div>
        {!meta && <SpiralBlock text="" size={26} />}
        {meta && !meta.trending.length && <p style={note}>No posts yet.</p>}
        {meta?.trending.map((t) => (
          <div className="trend-item" key={t.name} role="button" tabIndex={0} onClick={() => onTopic(t.name)} onKeyDown={(e) => e.key === 'Enter' && onTopic(t.name)}>
            <div className="trend-tag">#{t.name}</div>
            <div className="trend-count">{t.count} post{t.count > 1 ? 's' : ''}</div>
          </div>
        ))}
      </div>
      <div className="panel">
        <div className="panel-title">Popular Posts</div>
        {!meta && <SpiralBlock text="" size={26} />}
        {meta && !meta.popular.length && <p style={note}>Nothing popular this week yet.</p>}
        {meta?.popular.map((p) => (
          <div className="popular-item" key={p.id} role="button" tabIndex={0} onClick={() => navigate(`/post/${p.id}`)} onKeyDown={(e) => e.key === 'Enter' && navigate(`/post/${p.id}`)}>
            <div className="popular-title">{p.title}</div>
            <div className="popular-meta">
              <Icon name="like" size={11} strokeWidth={2.5} /> {p.likes}
              {' '}<Icon name="General" size={11} /> {p.replies}
              {p.reposts > 0 && <> <Icon name="repost" size={11} /> {p.reposts}</>}
              {p.topic && ` · ${p.topic}`}
            </div>
          </div>
        ))}
      </div>
    </aside>
  );
}
