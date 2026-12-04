import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useLive, useRealtime } from '../Realtime';
import { useToast } from '../Toast';
import Icon from './Icon';
import PostCard from './PostCard';
import { SpiralBlock } from './Spiral';

/** A live list of posts. Pass `query` for a feed, or `postId` for one post. */
export default function PostFeed({ query, postId, accepts, emptyTitle = 'No posts yet', emptySub = 'Tap + to start a conversation!', removeWhenUnsaved }) {
  const toast = useToast();
  const navigate = useNavigate();
  const { reconnects } = useRealtime();
  const [posts, setPosts] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const loadId = useRef(0);
  const pending = useRef(new Map());

  const load = useCallback(async () => {
    const id = ++loadId.current;
    setNotFound(false);
    try {
      if (postId) {
        const { post } = await api.get(`/posts/${postId}`);
        if (id === loadId.current) { setPosts([post]); setHasMore(false); }
      } else {
        const data = await api.get(`/posts?${query}`);
        if (id === loadId.current) { setPosts(data.posts); setHasMore(data.hasMore); }
      }
    } catch (err) {
      if (id !== loadId.current) return;
      if (err.status === 404) { setPosts([]); setNotFound(true); } else toast(err.message);
    }
    if (id === loadId.current) setLoading(false);
  }, [postId, query, toast]);

  useEffect(() => { setLoading(true); setPosts([]); load(); }, [load]);
  useEffect(() => { if (reconnects) load(); }, [reconnects, load]);

  const replace = useCallback((post) => setPosts((list) => list.map((p) => (p.id === post.id ? post : p))), []);
  const remove = useCallback((id) => {
    setPosts((list) => list.filter((p) => p.id !== id));
    if (id === postId) { setNotFound(true); }
  }, [postId]);

  // Live events only say which post changed; the server decides what this person may see of it.
  const refetch = (id) => {
    clearTimeout(pending.current.get(id));
    pending.current.set(id, setTimeout(async () => {
      pending.current.delete(id);
      try {
        const { post } = await api.get(`/posts/${id}`);
        replace(post);
      } catch (err) {
        if (err.status === 404) remove(id);
      }
    }, 100));
  };

  useLive('post:created', async ({ id }) => {
    if (postId) return refetch(id);
    try {
      const { post } = await api.get(`/posts/${id}`);
      if (accepts?.(post)) {
        setPosts((list) => (list.some((p) => p.id === post.id) ? list.map((p) => (p.id === post.id ? post : p)) : [post, ...list]));
      } else replace(post);
    } catch { /* not visible to this person */ }
    return undefined;
  });
  useLive('post:changed', ({ id }) => { if (posts.some((p) => p.id === id)) refetch(id); });
  useLive('post:deleted', ({ id }) => remove(id));
  useLive('friends:changed', load);

  const loadMore = async () => {
    try {
      const data = await api.get(`/posts?${query}&offset=${posts.length}`);
      setPosts((list) => [...list, ...data.posts.filter((m) => !list.some((p) => p.id === m.id))]);
      setHasMore(data.hasMore);
    } catch (err) { toast(err.message); }
  };

  return (
    <>
      {loading && <SpiralBlock text="Loading posts…" />}
      {!loading && !posts.length && (
        <div className="empty-state">
          <div className="big"><Icon name="pen" size={48} strokeWidth={1.5} stroke="var(--border)" /></div>
          {notFound ? <><strong>Post not found</strong>It may have been deleted, or it isn't shared with you.</> : <><strong>{emptyTitle}</strong>{emptySub}</>}
        </div>
      )}
      {posts.map((p) => (
        <PostCard
          key={p.id} post={p} open={Boolean(postId)}
          onReplace={replace}
          onSaved={(id, saved) => {
            if (removeWhenUnsaved && !saved) remove(id);
            else setPosts((list) => list.map((x) => (x.id === id ? { ...x, saved } : x)));
          }}
          onDeleted={(id) => { remove(id); if (postId) navigate('/', { replace: true }); }}
          onHidden={load}
        />
      ))}
      {hasMore && <button className="load-more" onClick={loadMore}>Load more</button>}
    </>
  );
}
