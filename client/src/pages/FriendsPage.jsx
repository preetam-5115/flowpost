import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import PostFeed from '../components/PostFeed';
import StoriesBar from '../components/Stories';

export default function FriendsPage() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const search = params.get('q') || '';
  const query = useMemo(() => {
    const q = new URLSearchParams({ scope: 'friends' });
    if (search) q.set('q', search);
    return q.toString();
  }, [search]);
  const accepts = (post) => (post.scope === 'friends' || post.repostedBy.length > 0)
    && (!search || post.title.toLowerCase().includes(search.toLowerCase()));

  return (
    <>
      <div className="lobby-banner friends">
        <div>
          <strong>Friends</strong>
          <span>
            You share with {user.settings.friendsAudience === 'fof' ? 'friends of friends' : 'your friends only'}.
            {' '}<Link to="/settings">Change</Link>
          </span>
        </div>
      </div>
      <StoriesBar />
      <PostFeed query={query} accepts={accepts} emptyTitle="Nothing from friends yet" emptySub="Add friends, or share something with them using +." />
    </>
  );
}
