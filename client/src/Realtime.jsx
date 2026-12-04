import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { api } from './api';
import { useAuth } from './AuthContext';
import { useToast } from './Toast';

const RealtimeContext = createContext(null);
export const useRealtime = () => useContext(RealtimeContext);

/** Runs a handler for a live event, always with the latest version of the handler. */
export function useLive(event, handler) {
  const { socket } = useRealtime();
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const run = (payload) => latest.current(payload);
    socket.on(event, run);
    return () => socket.off(event, run);
  }, [socket, event]);
}

export function Realtime({ children }) {
  const { setUser } = useAuth();
  const toast = useToast();
  const [socket] = useState(() => io({ autoConnect: false }));
  const [offline, setOffline] = useState(false);
  const [unread, setUnread] = useState({ notifications: 0, chats: 0 });
  const [lobbies, setLobbies] = useState([]);
  const [chats, setChats] = useState([]);
  const [friendData, setFriendData] = useState({ friends: [], incoming: [], outgoing: [] });
  const [reconnects, setReconnects] = useState(0);

  const failed = useCallback((err) => {
    if (err.status === 401) setUser(null);
    else toast(err.message);
  }, [setUser, toast]);

  const refreshUnread = useCallback(() => api.get('/notifications/unread').then(setUnread).catch(failed), [failed]);
  const refreshLobbies = useCallback(() => api.get('/lobbies').then((d) => setLobbies(d.lobbies)).catch(failed), [failed]);
  const refreshChats = useCallback(() => api.get('/chats').then((d) => setChats(d.conversations)).catch(failed), [failed]);
  const refreshFriends = useCallback(() => api.get('/friends').then(setFriendData).catch(failed), [failed]);

  const refreshAll = useCallback(() => {
    refreshUnread();
    refreshLobbies();
    refreshChats();
    refreshFriends();
  }, [refreshUnread, refreshLobbies, refreshChats, refreshFriends]);

  useEffect(() => {
    let wasDown = false;
    const down = () => { wasDown = true; setOffline(true); };
    const connected = () => {
      setOffline(false);
      if (wasDown) setReconnects((n) => n + 1);
      wasDown = false;
    };
    const presence = ({ userId, online }) => setFriendData((d) => ({
      ...d,
      friends: d.friends.map((f) => (f.id === userId ? { ...f, online } : f)),
    }));
    const friendsChanged = () => { refreshFriends(); refreshChats(); };

    socket.on('connect', connected);
    socket.on('disconnect', down);
    socket.on('connect_error', down);
    socket.on('notification', refreshUnread);
    socket.on('chat:message', () => { refreshChats(); refreshUnread(); });
    socket.on('chat:unread', () => { refreshChats(); refreshUnread(); });
    socket.on('chat:changed', refreshChats);
    socket.on('lobbies:changed', () => { refreshLobbies(); refreshChats(); });
    socket.on('friends:changed', friendsChanged);
    socket.on('presence', presence);
    socket.connect();
    refreshAll();
    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [socket, refreshAll, refreshChats, refreshFriends, refreshLobbies, refreshUnread]);

  useEffect(() => { if (reconnects) refreshAll(); }, [reconnects, refreshAll]);

  const value = useMemo(() => ({
    socket, offline, reconnects, unread, lobbies, chats, ...friendData,
    refreshUnread, refreshLobbies, refreshChats, refreshFriends, setUnread,
  }), [socket, offline, reconnects, unread, lobbies, chats, friendData, refreshUnread, refreshLobbies, refreshChats, refreshFriends]);

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}
