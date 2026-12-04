import { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../AuthContext';
import { useToast } from '../Toast';
import { useDialog } from '../Dialog';
import { timeAgo } from '../util';

export default function AdminPage() {
  const { user } = useAuth();
  const toast = useToast();
  const dialog = useDialog();
  const [reports, setReports] = useState(null);
  const load = useCallback(() => {
    api.get('/reports/admin').then((d) => setReports(d.reports)).catch((err) => toast(err.message));
  }, [toast]);
  useEffect(() => { if (user.isAdmin) load(); }, [load, user.isAdmin]);
  if (!user.isAdmin) return <Navigate to="/" replace />;

  const act = async (id, action) => {
    if (action === 'suspend' && !(await dialog.confirm({ title: 'Suspend this account?', message: 'The reported content is removed and the person can no longer log in.', confirmLabel: 'Suspend', danger: true }))) return;
    try {
      await api.post(`/reports/admin/${id}`, { action });
      toast('Done');
      load();
    } catch (err) { toast(err.message); }
  };

  return (
    <>
      <div className="page-head"><h1>Reports</h1></div>
      {reports && !reports.length && <div className="empty-state"><strong>All clear</strong>There are no open reports.</div>}
      {reports?.map((r) => (
        <div className="panel report" key={r.id}>
          <div className="report-top">
            <span className="post-topic">{r.reason}</span>
            <span className="post-topic">{r.targetType}{r.where ? ` · ${r.where}` : ''}</span>
            <span className="post-time">{timeAgo(r.createdAt)}</span>
          </div>
          <blockquote>{r.content}</blockquote>
          <p className="side-note">By {r.authorName || 'unknown'}. Reported by {r.reporterName}.</p>
          <div className="profile-actions">
            <button className="btn-cancel small" onClick={() => act(r.id, 'dismiss')}>Dismiss</button>
            <button className="btn-save small" onClick={() => act(r.id, 'remove')}>Remove content</button>
            <button className="btn-cancel small danger-text" onClick={() => act(r.id, 'suspend')}>Suspend author</button>
          </div>
        </div>
      ))}
    </>
  );
}
