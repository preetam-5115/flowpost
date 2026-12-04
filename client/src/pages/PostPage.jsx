import { useNavigate, useParams } from 'react-router-dom';
import Icon from '../components/Icon';
import PostFeed from '../components/PostFeed';

export default function PostPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  return (
    <>
      <button className="back-link" onClick={() => navigate(-1)}><Icon name="back" size={14} /> Back</button>
      <PostFeed key={id} postId={id} />
    </>
  );
}
