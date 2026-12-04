import { Server } from 'socket.io';
import { parse } from 'cookie';
import { tokenFromCookies, userFromToken } from './auth.js';
import { query } from './db.js';
import { attachCalls } from './calls.js';

let io;
const online = new Map(); // user id -> number of open tabs

export const isOnline = (id) => online.has(String(id));
export const toUser = (id, event, payload) => io?.to(`user:${id}`).emit(event, payload);
export const toUsers = (ids, event, payload) => {
  const rooms = [...new Set(ids)].map((id) => `user:${id}`);
  if (rooms.length) io?.to(rooms).emit(event, payload);
};
export const toGlobal = (event, payload) => io?.to('global').emit(event, payload);

/** Tells people who are still allowed to see a post that it changed. They refetch it through the access rules. */
export async function emitPost(event, id, scope) {
  if (scope === 'global') return toGlobal(event, { id });
  const { rows } = await query('SELECT id FROM users WHERE can_view_post($1, id)', [id]);
  return toUsers(rows.map((r) => r.id), event, { id });
}

export async function memberIds(conversationId) {
  const { rows } = await query('SELECT user_id FROM conversation_members WHERE conversation_id = $1', [conversationId]);
  return rows.map((r) => String(r.user_id));
}

async function presenceChanged(userId, isNowOnline) {
  const { rows } = await query(
    `SELECT e.friend_id FROM friend_edges e JOIN users u ON u.id = e.user_id
     WHERE e.user_id = $1 AND u.show_online`,
    [userId],
  );
  toUsers(rows.map((r) => r.friend_id), 'presence', { userId: String(userId), online: isNowOnline });
}

export function attachRealtime(httpServer) {
  io = new Server(httpServer);
  io.use(async (socket, next) => {
    try {
      const cookies = parse(socket.handshake.headers.cookie || '');
      const user = await userFromToken(tokenFromCookies(cookies));
      if (!user) return next(new Error('Please log in.'));
      socket.user = user;
      socket.userId = String(user.id);
      return next();
    } catch (err) {
      return next(err);
    }
  });

  io.on('connection', (socket) => {
    const id = socket.userId;
    socket.join(`user:${id}`);
    socket.join('global');
    online.set(id, (online.get(id) || 0) + 1);
    if (online.get(id) === 1) presenceChanged(id, true).catch(console.error);

    socket.on('typing', async ({ conversationId } = {}) => {
      try {
        const members = await memberIds(conversationId);
        if (!members.includes(id)) return;
        const { rows } = await query('SELECT show_typing FROM users WHERE id = $1', [id]);
        if (!rows[0].show_typing) return;
        toUsers(members.filter((m) => m !== id), 'chat:typing', { conversationId: String(conversationId), name: socket.user.full_name });
      } catch (err) {
        console.error(err);
      }
    });

    socket.on('disconnect', () => {
      const left = (online.get(id) || 1) - 1;
      if (left) online.set(id, left);
      else {
        online.delete(id);
        presenceChanged(id, false).catch(console.error);
      }
    });

    attachCalls(io, socket);
  });
}
