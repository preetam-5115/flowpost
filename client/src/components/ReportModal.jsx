import { useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api';
import { useToast } from '../Toast';
import Icon from './Icon';

const REASONS = ['Spam', 'Harassment or bullying', 'Hate or abuse', 'Sexual content', 'Violence or threats', 'A child may be at risk', 'Something else'];

export default function ReportModal({ target, onClose }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const submit = async () => {
    if (!reason) return toast('Please choose a reason');
    try {
      await api.post('/reports', { targetType: target.type, targetId: target.id, reason });
      toast('Report sent. Thank you.');
      onClose();
    } catch (err) { toast(err.message); }
    return undefined;
  };
  return createPortal(
    <div className="modal-overlay open" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal narrow" role="dialog" aria-label="Report">
        <div className="modal-header">
          <span className="modal-title">Report</span>
          <button className="modal-close" aria-label="Close" onClick={onClose}><Icon name="close" size={16} strokeWidth={2.5} /></button>
        </div>
        <div className="modal-body">
          <p className="side-note" style={{ marginBottom: 12 }}>An admin will review this. The person won't be told who reported it.</p>
          {REASONS.map((r) => (
            <label className="radio-row" key={r}>
              <input type="radio" name="reason" checked={reason === r} onChange={() => setReason(r)} /> {r}
            </label>
          ))}
        </div>
        <div className="modal-footer">
          <button className="btn-cancel" onClick={onClose}>Cancel</button>
          <button className="btn-save" onClick={submit}>Send Report</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
