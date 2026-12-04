-- FlowPost schema. Safe to run more than once, and upgrades older databases.

-- Upgrade: the second version called usernames "Ftags". They are usernames again.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'ftag') THEN
    ALTER TABLE users RENAME COLUMN ftag TO username;
  END IF;
END $$;
DROP INDEX IF EXISTS users_ftag_key;

CREATE TABLE IF NOT EXISTS users (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username       TEXT NOT NULL,
  full_name      TEXT NOT NULL,
  email          TEXT NOT NULL,
  dob            DATE NOT NULL,
  password_hash  TEXT NOT NULL,
  bio            TEXT NOT NULL DEFAULT '',
  avatar_url     TEXT NOT NULL DEFAULT '',
  token_version  INTEGER NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS invite_code TEXT,
  ADD COLUMN IF NOT EXISTS friends_audience TEXT NOT NULL DEFAULT 'friends',
  ADD COLUMN IF NOT EXISTS dm_privacy TEXT NOT NULL DEFAULT 'friends',
  ADD COLUMN IF NOT EXISTS show_online BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS show_read_receipts BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS show_typing BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS share_activity BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS genres_chosen BOOLEAN NOT NULL DEFAULT FALSE;

-- Upgrade: usernames are 3-50 letters, numbers, dots or underscores. Older names are adjusted to fit.
DROP INDEX IF EXISTS users_username_key;
UPDATE users SET username = regexp_replace(username, '[^A-Za-z0-9_.]', '_', 'g') WHERE username !~ '^[A-Za-z0-9_.]*$';
UPDATE users SET username = left(username, 50 - length(id::text) - 1) || '_' || id WHERE char_length(username) < 3 OR char_length(username) > 50;
UPDATE users u SET username = left(u.username, 50 - length(u.id::text) - 1) || '_' || u.id
  WHERE EXISTS (SELECT 1 FROM users o WHERE lower(o.username) = lower(u.username) AND o.id < u.id);
UPDATE users SET invite_code = md5(random()::text || id::text) WHERE invite_code IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS users_username_key ON users (lower(username));
CREATE UNIQUE INDEX IF NOT EXISTS users_email_key ON users (lower(email));
CREATE UNIQUE INDEX IF NOT EXISTS users_invite_key ON users (invite_code);

CREATE TABLE IF NOT EXISTS encryption_keys (
  scope       TEXT PRIMARY KEY,
  wrapped_key TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS topics (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       TEXT NOT NULL,
  is_builtin BOOLEAN NOT NULL DEFAULT FALSE,
  position   INTEGER NOT NULL DEFAULT 100
);
CREATE UNIQUE INDEX IF NOT EXISTS topics_name_key ON topics (lower(name));
INSERT INTO topics (name, is_builtin, position) VALUES
  ('Tech', TRUE, 1), ('Science', TRUE, 2), ('Gaming', TRUE, 3), ('Music', TRUE, 4),
  ('Art', TRUE, 5), ('Sports', TRUE, 6), ('Movies', TRUE, 7), ('Books', TRUE, 8),
  ('Food', TRUE, 9), ('Travel', TRUE, 10), ('Fitness', TRUE, 11), ('Fashion', TRUE, 12),
  ('News', TRUE, 13), ('Memes', TRUE, 14), ('General', TRUE, 15)
ON CONFLICT DO NOTHING;
UPDATE topics SET position = 15 WHERE name = 'General' AND is_builtin;

CREATE TABLE IF NOT EXISTS topic_members (
  topic_id BIGINT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  user_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (topic_id, user_id)
);

-- Relationships
CREATE TABLE IF NOT EXISTS friendships (
  user_a     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_a, user_b),
  CHECK (user_a < user_b)
);
CREATE TABLE IF NOT EXISTS friend_requests (
  from_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (from_id, to_id)
);
CREATE TABLE IF NOT EXISTS close_friends (
  owner_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  friend_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (owner_id, friend_id)
);
CREATE TABLE IF NOT EXISTS follows (
  follower_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followee_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (follower_id, followee_id)
);
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (blocker_id, blocked_id)
);
CREATE TABLE IF NOT EXISTS mutes (
  muter_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  muted_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (muter_id, muted_id)
);

-- Custom lobbies
CREATE TABLE IF NOT EXISTS lobbies (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS lobby_members (
  lobby_id BIGINT NOT NULL REFERENCES lobbies(id) ON DELETE CASCADE,
  user_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (lobby_id, user_id)
);
CREATE INDEX IF NOT EXISTS lobby_members_user_idx ON lobby_members (user_id);

-- Posts
CREATE TABLE IF NOT EXISTS posts (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  author_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic_id   BIGINT REFERENCES topics(id),
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE posts ALTER COLUMN topic_id DROP NOT NULL;
ALTER TABLE posts
  ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'global' CHECK (scope IN ('global', 'friends', 'lobby')),
  ADD COLUMN IF NOT EXISTS lobby_id BIGINT REFERENCES lobbies(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS audience TEXT NOT NULL DEFAULT 'friends' CHECK (audience IN ('friends', 'close')),
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS allow_repost BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS allow_download BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS posts_topic_idx ON posts (topic_id, id DESC);
CREATE INDEX IF NOT EXISTS posts_author_idx ON posts (author_id, id DESC);
CREATE INDEX IF NOT EXISTS posts_scope_idx ON posts (scope, id DESC);

CREATE TABLE IF NOT EXISTS post_media (
  id       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  post_id  BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  type     TEXT NOT NULL CHECK (type IN ('image', 'video')),
  url      TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS post_media_post_idx ON post_media (post_id, position);

CREATE TABLE IF NOT EXISTS post_votes (
  post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  value   SMALLINT NOT NULL CHECK (value IN (1, -1)),
  PRIMARY KEY (post_id, user_id)
);

-- Friends threads from the second version. No longer used; kept so old data stays readable.
CREATE TABLE IF NOT EXISTS post_threads (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  post_id    BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  starter_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (post_id, starter_id)
);

-- Reposts of Global posts, to all friends, close friends or everyone.
CREATE TABLE IF NOT EXISTS reposts (
  post_id    BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  visibility TEXT NOT NULL CHECK (visibility IN ('friends', 'close', 'public')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);
CREATE INDEX IF NOT EXISTS reposts_user_idx ON reposts (user_id, created_at DESC);
-- Upgrade, once: each "Pull into Friends" thread becomes a repost to friends.
CREATE TABLE IF NOT EXISTS applied_upgrades (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now());
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM applied_upgrades WHERE name = 'threads_to_reposts') THEN
    INSERT INTO reposts (post_id, user_id, visibility, created_at)
      SELECT post_id, starter_id, 'friends', created_at FROM post_threads ON CONFLICT DO NOTHING;
    INSERT INTO applied_upgrades (name) VALUES ('threads_to_reposts');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS replies (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  post_id    BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  author_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE replies ADD COLUMN IF NOT EXISTS thread_id BIGINT REFERENCES post_threads(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS replies_post_idx ON replies (post_id, id);

CREATE TABLE IF NOT EXISTS saved_posts (
  user_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id  BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, post_id)
);

CREATE TABLE IF NOT EXISTS poll_options (
  id       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  post_id  BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  label    TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS poll_votes (
  post_id   BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id   BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  option_id BIGINT NOT NULL REFERENCES poll_options(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, user_id)
);

-- Stories
CREATE TABLE IF NOT EXISTS stories (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  author_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  audience   TEXT NOT NULL DEFAULT 'friends' CHECK (audience IN ('friends', 'close')),
  text       TEXT NOT NULL DEFAULT '',
  background TEXT NOT NULL DEFAULT '#12355B',
  media_type TEXT,
  media_url  TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '24 hours'
);
CREATE TABLE IF NOT EXISTS story_likes (
  story_id BIGINT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  user_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  liked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (story_id, user_id)
);
CREATE TABLE IF NOT EXISTS story_views (
  story_id  BIGINT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  viewer_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  viewed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (story_id, viewer_id)
);

-- Chats: a DM, or the chat inside a custom lobby
CREATE TABLE IF NOT EXISTS conversations (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('dm', 'lobby')),
  lobby_id     BIGINT UNIQUE REFERENCES lobbies(id) ON DELETE CASCADE,
  dm_key       TEXT UNIQUE,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending', 'accepted', 'declined')),
  requested_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS allow_forward BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS allow_download BOOLEAN NOT NULL DEFAULT FALSE;
CREATE TABLE IF NOT EXISTS conversation_members (
  conversation_id BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_id    BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (conversation_id, user_id)
);
-- Deleting a chat hides everything up to cleared_id, for that person only.
ALTER TABLE conversation_members ADD COLUMN IF NOT EXISTS cleared_id BIGINT NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS conversation_members_user_idx ON conversation_members (user_id);
CREATE TABLE IF NOT EXISTS messages (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id       BIGINT REFERENCES users(id) ON DELETE SET NULL,
  kind            TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'post', 'call')),
  body            TEXT NOT NULL DEFAULT '',
  shared_post_id  BIGINT REFERENCES posts(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS story_id BIGINT REFERENCES stories(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS story_preview TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS reaction TEXT,
  ADD COLUMN IF NOT EXISTS forwarded BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_kind_check;
ALTER TABLE messages ADD CONSTRAINT messages_kind_check CHECK (kind IN ('text', 'post', 'call', 'story', 'event'));
CREATE INDEX IF NOT EXISTS messages_conversation_idx ON messages (conversation_id, id DESC);
CREATE TABLE IF NOT EXISTS message_media (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  message_id BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  type       TEXT NOT NULL CHECK (type IN ('image', 'video')),
  url        TEXT NOT NULL
);

-- Encrypted uploads. The owning row decides who may download the file.
CREATE TABLE IF NOT EXISTS media_files (
  id         UUID PRIMARY KEY,
  scope      TEXT NOT NULL,
  mime       TEXT NOT NULL,
  size       BIGINT NOT NULL,
  iv         TEXT NOT NULL,
  post_id    BIGINT REFERENCES posts(id) ON DELETE CASCADE,
  story_id   BIGINT REFERENCES stories(id) ON DELETE CASCADE,
  message_id BIGINT REFERENCES messages(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS notifications (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type            TEXT NOT NULL,
  actor_id        BIGINT REFERENCES users(id) ON DELETE CASCADE,
  post_id         BIGINT REFERENCES posts(id) ON DELETE CASCADE,
  lobby_id        BIGINT REFERENCES lobbies(id) ON DELETE CASCADE,
  conversation_id BIGINT REFERENCES conversations(id) ON DELETE CASCADE,
  read_at         TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications (user_id, id DESC);

CREATE TABLE IF NOT EXISTS reports (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reporter_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('post', 'reply', 'message', 'story', 'user')),
  target_id   BIGINT NOT NULL,
  reason      TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ
);

-- Access rules. Every read goes through these, so a lobby's rules live in one place.
CREATE OR REPLACE VIEW friend_edges AS
  SELECT user_a AS user_id, user_b AS friend_id FROM friendships
  UNION ALL
  SELECT user_b, user_a FROM friendships;

CREATE OR REPLACE FUNCTION are_friends(a BIGINT, b BIGINT) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM friendships WHERE user_a = LEAST(a, b) AND user_b = GREATEST(a, b));
$$;

CREATE OR REPLACE FUNCTION is_blocked(a BIGINT, b BIGINT) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM blocks WHERE (blocker_id = a AND blocked_id = b) OR (blocker_id = b AND blocked_id = a));
$$;

-- Does viewer count as a friend of owner, under owner's own "Friends" setting?
CREATE OR REPLACE FUNCTION in_friend_circle(owner BIGINT, viewer BIGINT) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT owner = viewer OR (
    NOT is_blocked(owner, viewer) AND (
      are_friends(owner, viewer) OR (
        (SELECT friends_audience FROM users WHERE id = owner) = 'fof'
        AND EXISTS (SELECT 1 FROM friend_edges e WHERE e.user_id = owner AND are_friends(e.friend_id, viewer))
      )
    )
  );
$$;

CREATE OR REPLACE FUNCTION can_see_audience(owner BIGINT, audience TEXT, viewer BIGINT) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT owner = viewer OR CASE audience
    WHEN 'close' THEN are_friends(owner, viewer) AND NOT is_blocked(owner, viewer)
      AND EXISTS (SELECT 1 FROM close_friends c WHERE c.owner_id = owner AND c.friend_id = viewer)
    ELSE in_friend_circle(owner, viewer)
  END;
$$;

CREATE OR REPLACE FUNCTION can_view_post(post BIGINT, viewer BIGINT) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM posts p
    WHERE p.id = post
      AND (p.expires_at IS NULL OR p.expires_at > now())
      AND CASE p.scope
        WHEN 'global' THEN NOT is_blocked(p.author_id, viewer)
        WHEN 'friends' THEN can_see_audience(p.author_id, p.audience, viewer)
        WHEN 'lobby' THEN EXISTS (SELECT 1 FROM lobby_members m WHERE m.lobby_id = p.lobby_id AND m.user_id = viewer)
      END
  );
$$;

-- Can viewer see that reposter reposted something with this visibility?
CREATE OR REPLACE FUNCTION can_see_repost(reposter BIGINT, visibility TEXT, viewer BIGINT) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT reposter = viewer OR CASE visibility
    WHEN 'public' THEN NOT is_blocked(reposter, viewer)
    WHEN 'close' THEN can_see_audience(reposter, 'close', viewer)
    ELSE in_friend_circle(reposter, viewer)
  END;
$$;

CREATE OR REPLACE FUNCTION can_view_story(story BIGINT, viewer BIGINT) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM stories s
    WHERE s.id = story AND s.expires_at > now() AND can_see_audience(s.author_id, s.audience, viewer)
  );
$$;
