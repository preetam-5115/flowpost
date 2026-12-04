import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './AuthContext';
import Login from './pages/Login';
import Signup from './pages/Signup';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import { Realtime } from './Realtime';
import { Calls } from './Calls';
import Shell from './components/Shell';
import GlobalPage from './pages/GlobalPage';
import FriendsPage from './pages/FriendsPage';
import LobbiesPage from './pages/LobbiesPage';
import LobbyPage from './pages/LobbyPage';
import ChatsPage from './pages/ChatsPage';
import PeoplePage from './pages/PeoplePage';
import NotificationsPage from './pages/NotificationsPage';
import SettingsPage from './pages/SettingsPage';
import ProfilePage from './pages/ProfilePage';
import PostPage from './pages/PostPage';
import InvitePage from './pages/InvitePage';
import AdminPage from './pages/AdminPage';
import { BootScreen } from './components/Spiral';
import GenrePicker from './components/GenrePicker';
import ScreenGuard from './ScreenGuard';

function Protected({ children }) {
  const { user } = useAuth();
  const location = useLocation();
  if (user === undefined) return <BootScreen />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return (
    <>
      {children}
      {!user.genresChosen && <GenrePicker first />}
      <ScreenGuard />
    </>
  );
}

function GuestOnly({ children }) {
  const { user } = useAuth();
  const location = useLocation();
  if (user === undefined) return <BootScreen />;
  if (user) return <Navigate to={location.state?.from || '/'} replace />;
  return children;
}

export default function App() {
  return (
    <Routes>
      <Route element={<Protected><Realtime><Calls><Shell /></Calls></Realtime></Protected>}>
        <Route index element={<GlobalPage />} />
        <Route path="friends" element={<FriendsPage />} />
        <Route path="lobbies" element={<LobbiesPage />} />
        <Route path="lobbies/:id" element={<LobbyPage />} />
        <Route path="chats" element={<ChatsPage />} />
        <Route path="chats/:id" element={<ChatsPage />} />
        <Route path="people" element={<PeoplePage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="u/:id" element={<ProfilePage />} />
        <Route path="post/:id" element={<PostPage />} />
        <Route path="add/:code" element={<InvitePage />} />
        <Route path="admin" element={<AdminPage />} />
      </Route>
      <Route path="/login" element={<GuestOnly><Login /></GuestOnly>} />
      <Route path="/signup" element={<GuestOnly><Signup /></GuestOnly>} />
      <Route path="/forgot-password" element={<GuestOnly><ForgotPassword /></GuestOnly>} />
      <Route path="/reset-password/:token" element={<ResetPassword />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
