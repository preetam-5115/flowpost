// Call signalling only. Audio and video travel directly between browsers over WebRTC, which encrypts them.
import { query } from './db.js';
import { loadConversation, chatScope } from './chatAccess.js';
import { encrypt } from './crypto.js';
import { notify } from './notify.js';
import { memberIds, toUser, toUsers } from './realtime.js';

export const MAX_PARTICIPANTS = 6;
const RING_MS = 45000;
const calls = new Map(); // conversation id -> call

const cid = (value) => String(value);

async function logCall(call, text) {
  const conv = await query('SELECT * FROM conversations WHERE id = $1', [call.conversationId]);
  const { rows } = await query(
    `INSERT INTO messages (conversation_id, sender_id, kind, body) VALUES ($1, $2, 'call', $3)
     RETURNING id::text`,
    [call.conversationId, call.startedBy, await encrypt(chatScope(conv.rows[0]), text)],
  );
  toUsers(await memberIds(call.conversationId), 'chat:message', { conversationId: call.conversationId, messageId: rows[0].id });
}

async function endCall(call) {
  if (!calls.has(call.conversationId)) return;
  calls.delete(call.conversationId);
  clearTimeout(call.timer);
  const members = await memberIds(call.conversationId);
  toUsers(members, 'call:ended', { conversationId: call.conversationId });
  toUsers(members, 'call:state', { conversationId: call.conversationId, active: false });
  const label = call.type === 'video' ? 'Video call' : 'Voice call';
  if (call.answeredAt) {
    const mins = Math.max(1, Math.round((Date.now() - call.answeredAt) / 60000));
    await logCall(call, `${label} · ${mins} min`);
  } else {
    await logCall(call, `Missed ${label.toLowerCase()}`);
    for (const m of members) {
      await notify({ userId: m, type: 'missed_call', actorId: call.startedBy, conversationId: call.conversationId });
    }
  }
}

async function announce(call) {
  toUsers(await memberIds(call.conversationId), 'call:state', {
    conversationId: call.conversationId,
    active: calls.has(call.conversationId),
    type: call.type,
    count: call.participants.size,
  });
}

async function leave(io, socket, conversationId) {
  const call = calls.get(conversationId);
  if (!call || call.participants.get(socket.userId)?.socketId !== socket.id) return;
  call.participants.delete(socket.userId);
  socket.leave(`call:${conversationId}`);
  io.to(`call:${conversationId}`).emit('call:peer-left', { conversationId, userId: socket.userId });
  const answeredAlone = call.answeredAt && call.participants.size < 2;
  if (call.participants.size === 0 || answeredAlone) await endCall(call);
  else await announce(call);
}

const person = (socket) => ({
  id: socket.userId,
  name: socket.user.full_name,
  avatar: socket.user.avatar_url,
});

export function attachCalls(io, socket) {
  const guard = (handler) => async (payload = {}, ack = () => {}) => {
    try {
      await handler(payload, ack);
    } catch (err) {
      ack({ error: err.status ? err.message : 'The call could not be connected.' });
      if (!err.status) console.error(err);
    }
  };

  async function usable(conversationId) {
    const conv = await loadConversation(conversationId, socket.userId);
    if (conv.locked) throw Object.assign(new Error('Calls are not available in this chat.'), { status: 403 });
    return conv;
  }

  function addSelf(call) {
    if (call.participants.size >= MAX_PARTICIPANTS) {
      throw Object.assign(new Error(`Calls can have up to ${MAX_PARTICIPANTS} people.`), { status: 403 });
    }
    const peers = [...call.participants.values()].map((p) => p.user);
    call.participants.set(socket.userId, { socketId: socket.id, user: person(socket) });
    socket.join(`call:${call.conversationId}`);
    return peers;
  }

  socket.on('call:start', guard(async ({ conversationId, type }, ack) => {
    const id = cid(conversationId);
    const conv = await usable(id);
    const existing = calls.get(id);
    if (existing) {
      const peers = addSelf(existing);
      existing.answeredAt ||= Date.now();
      socket.to(`call:${id}`).emit('call:peer-joined', { conversationId: id, user: person(socket) });
      await announce(existing);
      return ack({ peers, type: existing.type });
    }
    const call = {
      conversationId: id,
      type: type === 'video' ? 'video' : 'audio',
      startedBy: socket.userId,
      participants: new Map(),
      answeredAt: null,
    };
    calls.set(id, call);
    addSelf(call);
    call.timer = setTimeout(() => { if (!call.answeredAt) endCall(call).catch(console.error); }, RING_MS);
    const members = await memberIds(id);
    const title = conv.kind === 'lobby'
      ? (await query('SELECT name FROM lobbies WHERE id = $1', [conv.lobby_id])).rows[0].name
      : socket.user.full_name;
    toUsers(members.filter((m) => m !== socket.userId), 'call:incoming', {
      conversationId: id, type: call.type, title, from: person(socket),
    });
    await announce(call);
    return ack({ peers: [], type: call.type });
  }));

  socket.on('call:join', guard(async ({ conversationId }, ack) => {
    const id = cid(conversationId);
    await usable(id);
    const call = calls.get(id);
    if (!call) return ack({ error: 'This call has ended.' });
    const peers = addSelf(call);
    call.answeredAt ||= Date.now();
    clearTimeout(call.timer);
    socket.to(`call:${id}`).emit('call:peer-joined', { conversationId: id, user: person(socket) });
    toUser(socket.userId, 'call:answered', { conversationId: id });
    await announce(call);
    return ack({ peers, type: call.type });
  }));

  socket.on('call:decline', guard(async ({ conversationId }) => {
    const id = cid(conversationId);
    const conv = await usable(id);
    const call = calls.get(id);
    if (!call) return;
    toUser(socket.userId, 'call:answered', { conversationId: id });
    if (conv.kind === 'dm') await endCall(call);
  }));

  socket.on('call:signal', ({ conversationId, to, data } = {}) => {
    const call = calls.get(cid(conversationId));
    const target = call?.participants.get(cid(to));
    if (!target || call.participants.get(socket.userId)?.socketId !== socket.id) return;
    io.to(target.socketId).emit('call:signal', { conversationId: cid(conversationId), from: socket.userId, data });
  });

  socket.on('call:leave', guard(async ({ conversationId }) => leave(io, socket, cid(conversationId))));

  socket.on('call:list', guard(async (payload, ack) => {
    const { rows } = await query('SELECT conversation_id FROM conversation_members WHERE user_id = $1', [socket.userId]);
    const mine = new Set(rows.map((r) => String(r.conversation_id)));
    ack({
      calls: [...calls.values()]
        .filter((c) => mine.has(c.conversationId))
        .map((c) => ({ conversationId: c.conversationId, active: true, type: c.type, count: c.participants.size })),
    });
  }));

  socket.on('disconnect', () => {
    for (const id of calls.keys()) leave(io, socket, id).catch(console.error);
  });
}
