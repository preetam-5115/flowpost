import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useOutletContext, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../AuthContext';
import { useLive } from '../Realtime';
import { useToast } from '../Toast';
import Icon from '../components/Icon';
import PostFeed from '../components/PostFeed';

const TABS = [['latest', 'Latest'], ['foryou', 'For you'], ['trending', 'Trending'], ['following', 'Following'], ['24h', '24h']];

export default function GlobalPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const toast = useToast();
  const topic = params.get('topic') || '';
  const view = params.get('view') || '';
  const search = params.get('q') || '';
  const tab = params.get('tab') || 'latest';
  const [topics, setTopics] = useState([]);
  const { openComposer } = useOutletContext();

  const loadTopics = useCallback(() => { api.get('/meta').then((m) => setTopics(m.topics)).catch(() => {}); }, []);
  useEffect(loadTopics, [loadTopics, topic]);
  useLive('post:created', loadTopics);
  useLive('post:deleted', loadTopics);

  const query = useMemo(() => {
    const q = new URLSearchParams();
    if (view) q.set('view', view); else q.set('scope', 'global');
    if (topic) q.set('topic', topic);
    if (search) q.set('q', search);
    if (tab === 'trending') q.set('sort', 'trending');
    if (tab === 'following') q.set('feed', 'following');
    if (tab === 'foryou') q.set('feed', 'communities');
    if (tab === '24h') q.set('section', '24h');
    return q.toString();
  }, [view, topic, search, tab]);

  const accepts = (post) => {
    if (view === 'saved' || !['latest', '24h'].includes(tab)) return false;
    if (view === 'mine') return post.author === user.username;
    return post.scope === 'global' && Boolean(post.expiresAt) === (tab === '24h')
      && (!topic || topic.toLowerCase() === post.topic?.toLowerCase())
      && (!search || post.title.toLowerCase().includes(search.toLowerCase()));
  };

  const go = (changes) => {
    const next = new URLSearchParams(params);
    Object.entries(changes).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
    const text = next.toString();
    navigate(text ? `/?${text}` : '/');
  };

  const current = topics.find((t) => t.name.toLowerCase() === topic.toLowerCase());
  const join = async () => {
    try {
      const { joined } = await api.post('/meta/topics/join', { name: current.name });
      setTopics((list) => list.map((t) => (t.name === current.name ? { ...t, joined, members: t.members + (joined ? 1 : -1) } : t)));
      toast(joined ? `Joined ${current.name}` : `Left ${current.name}`);
    } catch (err) { toast(err.message); }
  };

  if (view) {
    return (
      <>
        <div className="view-title">{view === 'mine' ? 'My Posts' : 'Saved Posts'}</div>
        <PostFeed
          query={query} accepts={accepts} removeWhenUnsaved={view === 'saved'}
          emptyTitle={view === 'saved' ? 'No saved posts yet' : "You haven't posted yet"}
          emptySub={view === 'saved' ? 'Bookmark posts using the Save button.' : 'Tap + to start a conversation!'}
        />
      </>
    );
  }

  return (
    <>
      <div className="lobby-banner global">
        <div><strong>Global</strong><span>Everyone on FlowPost can see this lobby.</span></div>
      </div>
      <div className="feed-tabs" role="tablist">
        {TABS.map(([key, label]) => (
          <button key={key} role="tab" className={tab === key ? 'active' : ''} onClick={() => go({ tab: key === 'latest' ? '' : key })}>{label}</button>
        ))}
      </div>
      {tab === '24h' && (
        <div className="vanish-banner">
          <Icon name="clock" size={14} />
          <span>Posts here disappear 24 hours after they are shared.</span>
          <button className="btn-save small" style={{ marginLeft: 'auto' }} onClick={() => openComposer({ scope: 'global', vanishing: true })}>Post for 24h</button>
        </div>
      )}
      {tab === 'foryou' && !user.genresChosen && (
        <div className="vanish-banner"><Icon name="sparkle" size={14} /> <span>Pick your genres in <Link to="/settings">Settings</Link> to fill this tab.</span></div>
      )}
      <div className="topic-chips">
        <button className={!topic ? 'active' : ''} onClick={() => go({ topic: '' })}>All</button>
        {topics.map((t) => (
          <button key={t.name} className={current?.name === t.name ? 'active' : ''} onClick={() => go({ topic: t.name })}>{t.name}</button>
        ))}
      </div>
      {current && (
        <div className="community-head">
          <div><strong>{current.name}</strong><span>{current.members} member{current.members === 1 ? '' : 's'} · {current.count} post{current.count === 1 ? '' : 's'}</span></div>
          <button className={current.joined ? 'btn-cancel small' : 'btn-save small'} onClick={join}>{current.joined ? 'Leave' : 'Join'}</button>
        </div>
      )}
      <PostFeed
        query={query} accepts={accepts}
        emptyTitle={search ? 'No matching posts' : tab === 'following' ? 'Nothing here yet' : tab === 'foryou' ? 'Nothing in your genres yet' : tab === '24h' ? 'Nothing in the last 24 hours' : 'No posts yet'}
        emptySub={search ? 'Try a different search.' : tab === 'following' ? 'Follow people from their profile to see them here.' : tab === 'foryou' ? 'Add more genres in Settings, or join a topic above.' : tab === '24h' ? 'Share something that only lasts a day.' : 'Tap + to start a conversation!'}
      />
    </>
  );
}
