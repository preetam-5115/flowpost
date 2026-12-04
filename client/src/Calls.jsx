import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { useAuth } from './AuthContext';
import { useLive, useRealtime } from './Realtime';
import { useToast } from './Toast';
import Avatar from './components/Avatar';
import Icon from './components/Icon';

const CallContext = createContext(null);
export const useCalls = () => useContext(CallContext);

const emit = (socket, event, payload) => new Promise((resolve) => {
  socket.emit(event, payload, resolve);
});

async function getMedia(type, toast) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Calls need a secure address: use localhost or https.');
  }
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: true, video: type === 'video' });
  } catch (err) {
    if (type === 'video') {
      toast('Camera not available. Joining with audio only.');
      try {
        return await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch { /* reported below */ }
    }
    throw new Error('Please allow microphone access to join the call.');
  }
}

function MediaTile({ stream, name, avatar, muted, mirrored, showVideo }) {
  const video = useRef();
  useEffect(() => {
    if (video.current && video.current.srcObject !== stream) video.current.srcObject = stream || null;
  }, [stream]);
  const hasVideo = showVideo && stream?.getVideoTracks().some((t) => t.enabled && t.readyState === 'live');
  return (
    <div className="call-tile" data-peer={name}>
      <video ref={video} autoPlay playsInline muted={muted} className={`${mirrored ? 'mirrored' : ''} ${hasVideo ? '' : 'hidden-video'}`} />
      {!hasVideo && <Avatar className="avatar-large" src={avatar} name={name} />}
      <span className="call-name">{name}</span>
    </div>
  );
}

function CallScreen({ call, peers, localStream, micOn, camOn, onMic, onCam, onHangUp, me }) {
  const tiles = Object.values(peers);
  return (
    <div className="call-screen" role="dialog" aria-label="Call">
      <div className="call-top">
        <strong>{call.title}</strong>
        <span>{tiles.length ? `${tiles.length + 1} in call · encrypted` : 'Calling…'}</span>
      </div>
      <div className={`call-grid n${Math.min(tiles.length + 1, 6)}`}>
        <MediaTile stream={localStream} name="You" avatar={me.avatar} muted mirrored showVideo={camOn && call.type === 'video'} />
        {tiles.map((p) => <MediaTile key={p.id} stream={p.stream} name={p.name} avatar={p.avatar} showVideo={call.type === 'video'} />)}
      </div>
      <div className="call-controls">
        <button className={micOn ? '' : 'off'} aria-label={micOn ? 'Mute' : 'Unmute'} onClick={onMic}><Icon name={micOn ? 'mic' : 'micOff'} size={20} /></button>
        {call.type === 'video' && <button className={camOn ? '' : 'off'} aria-label={camOn ? 'Turn camera off' : 'Turn camera on'} onClick={onCam}><Icon name={camOn ? 'video' : 'videoOff'} size={20} /></button>}
        <button className="hangup" aria-label="Hang up" onClick={onHangUp}><Icon name="phone" size={20} /></button>
      </div>
    </div>
  );
}

export function Calls({ children }) {
  const { user } = useAuth();
  const { socket } = useRealtime();
  const toast = useToast();
  const [call, setCall] = useState(null);
  const [incoming, setIncoming] = useState(null);
  const [peers, setPeers] = useState({});
  const [localStream, setLocalStream] = useState(null);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [activeCalls, setActiveCalls] = useState({});

  const connections = useRef(new Map());
  const stream = useRef(null);
  const current = useRef(null);
  const ice = useRef(null);
  current.current = call;

  const iceConfig = useCallback(async () => {
    ice.current ||= await api.get('/meta/calls');
    return ice.current.iceServers;
  }, []);

  const cleanUp = useCallback(() => {
    connections.current.forEach(({ pc }) => pc.close());
    connections.current.clear();
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setLocalStream(null);
    setPeers({});
    setCall(null);
    setMicOn(true);
    setCamOn(true);
  }, []);

  const peerConnection = useCallback(async (person) => {
    const existing = connections.current.get(person.id);
    if (existing) return existing;
    const pc = new RTCPeerConnection({ iceServers: await iceConfig() });
    const entry = { pc, queued: [] };
    connections.current.set(person.id, entry);
    stream.current.getTracks().forEach((track) => pc.addTrack(track, stream.current));
    setPeers((p) => ({ ...p, [person.id]: { ...person, stream: null } }));
    pc.onicecandidate = ({ candidate }) => {
      if (candidate) socket.emit('call:signal', { conversationId: current.current?.conversationId, to: person.id, data: { candidate } });
    };
    pc.ontrack = ({ streams }) => setPeers((p) => ({ ...p, [person.id]: { ...person, stream: streams[0] } }));
    return entry;
  }, [iceConfig, socket]);

  const enter = useCallback(async (conversationId, title, type, join) => {
    if (current.current) { toast('You are already in a call.'); return; }
    try {
      stream.current = await getMedia(type, toast);
    } catch (err) {
      toast(err.message);
      if (join) socket.emit('call:decline', { conversationId });
      return;
    }
    setLocalStream(stream.current);
    setCall({ conversationId, title, type });
    current.current = { conversationId, title, type };
    const result = await emit(socket, join ? 'call:join' : 'call:start', { conversationId, type });
    if (result.error) {
      toast(result.error);
      cleanUp();
      return;
    }
    setCall((c) => c && { ...c, type: result.type });
    for (const person of result.peers) {
      const { pc } = await peerConnection(person);
      await pc.setLocalDescription(await pc.createOffer());
      socket.emit('call:signal', { conversationId, to: person.id, data: { description: pc.localDescription } });
    }
  }, [cleanUp, peerConnection, socket, toast]);

  const startCall = useCallback((conversationId, title, type) => enter(conversationId, title, type, false), [enter]);

  const hangUp = useCallback(() => {
    if (current.current) socket.emit('call:leave', { conversationId: current.current.conversationId });
    cleanUp();
  }, [cleanUp, socket]);

  useEffect(() => {
    const load = () => socket.emit('call:list', {}, ({ calls }) => {
      if (calls) setActiveCalls(Object.fromEntries(calls.map((c) => [c.conversationId, c])));
    });
    socket.on('connect', load);
    if (socket.connected) load();
    return () => socket.off('connect', load);
  }, [socket]);

  useLive('call:state', (state) => setActiveCalls((all) => {
    const next = { ...all };
    if (state.active) next[state.conversationId] = state; else delete next[state.conversationId];
    return next;
  }));
  useLive('call:incoming', (info) => { if (!current.current) setIncoming(info); });
  useLive('call:answered', ({ conversationId }) => setIncoming((i) => (i?.conversationId === conversationId ? null : i)));
  useLive('call:peer-joined', ({ user: person }) => { peerConnection(person); });
  useLive('call:peer-left', ({ userId }) => {
    connections.current.get(userId)?.pc.close();
    connections.current.delete(userId);
    setPeers((p) => { const { [userId]: gone, ...rest } = p; return rest; });
  });
  useLive('call:ended', ({ conversationId }) => {
    setIncoming((i) => (i?.conversationId === conversationId ? null : i));
    if (current.current?.conversationId === conversationId) {
      toast('Call ended');
      cleanUp();
    }
  });
  useLive('call:signal', async ({ from, data }) => {
    if (!stream.current) return;
    const person = { id: from, name: 'Friend', ...(peers[from] || {}) };
    const entry = await peerConnection(person);
    const { pc } = entry;
    if (data.description) {
      await pc.setRemoteDescription(data.description);
      for (const candidate of entry.queued.splice(0)) await pc.addIceCandidate(candidate);
      if (data.description.type === 'offer') {
        await pc.setLocalDescription(await pc.createAnswer());
        socket.emit('call:signal', { conversationId: current.current.conversationId, to: from, data: { description: pc.localDescription } });
      }
    } else if (data.candidate) {
      if (pc.remoteDescription) await pc.addIceCandidate(data.candidate);
      else entry.queued.push(data.candidate);
    }
  });

  const answer = () => {
    const info = incoming;
    setIncoming(null);
    enter(info.conversationId, info.title, info.type, true);
  };
  const decline = () => {
    socket.emit('call:decline', { conversationId: incoming.conversationId });
    setIncoming(null);
  };
  const joinCall = useCallback((conversationId, title, type) => enter(conversationId, title, type, true), [enter]);

  const toggle = (kind, setter) => {
    stream.current?.getTracks().filter((t) => t.kind === kind).forEach((t) => {
      t.enabled = !t.enabled;
      setter(t.enabled);
    });
  };

  const value = useMemo(() => ({ startCall, joinCall, activeCalls, inCall: Boolean(call) }), [startCall, joinCall, activeCalls, call]);

  return (
    <CallContext.Provider value={value}>
      {children}
      {incoming && (
        <div className="incoming-call" role="alertdialog" aria-label="Incoming call">
          <Avatar className="post-avatar" src={incoming.from.avatar} name={incoming.from.name} />
          <div className="incoming-text">
            <strong>{incoming.title}</strong>
            <span>{incoming.from.name} is starting a {incoming.type === 'video' ? 'video' : 'voice'} call</span>
          </div>
          <button className="call-answer" aria-label="Answer" onClick={answer}><Icon name={incoming.type === 'video' ? 'video' : 'phone'} size={16} /></button>
          <button className="call-decline" aria-label="Decline" onClick={decline}><Icon name="close" size={16} /></button>
        </div>
      )}
      {call && (
        <CallScreen
          call={call} peers={peers} localStream={localStream} micOn={micOn} camOn={camOn} me={user}
          onMic={() => toggle('audio', setMicOn)} onCam={() => toggle('video', setCamOn)} onHangUp={hangUp}
        />
      )}
    </CallContext.Provider>
  );
}

export function CallButtons({ conversationId, title, disabled }) {
  const { startCall, joinCall, activeCalls } = useCalls();
  const active = activeCalls[conversationId];
  if (active) {
    return (
      <button className="join-call" disabled={disabled} onClick={() => joinCall(conversationId, title, active.type)}>
        <Icon name={active.type === 'video' ? 'video' : 'phone'} size={14} /> Join call ({active.count})
      </button>
    );
  }
  return (
    <div className="call-buttons">
      <button aria-label="Start voice call" title="Voice call" disabled={disabled} onClick={() => startCall(conversationId, title, 'audio')}><Icon name="phone" size={17} /></button>
      <button aria-label="Start video call" title="Video call" disabled={disabled} onClick={() => startCall(conversationId, title, 'video')}><Icon name="video" size={17} /></button>
    </div>
  );
}
