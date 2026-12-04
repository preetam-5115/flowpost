export default function AuthCard({ subtitle, children }) {
  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-logo"><img src="/logo.png" alt="FlowPost" draggable={false} /></div>
        <p className="auth-sub">{subtitle}</p>
        {children}
      </div>
    </div>
  );
}
