/** The spiral from the FlowPost logo, spinning. Used wherever something is loading or buffering. */
export default function Spiral({ size = 32, label = 'Loading', className = '' }) {
  return (
    <img
      src="/spiral.png" alt={label} role="status" width={size} height={size} draggable={false}
      className={`spiral ${className}`}
    />
  );
}

export function SpiralBlock({ text = 'Loading…', size = 40 }) {
  return (
    <div className="spiral-block">
      <Spiral size={size} />
      {text && <span>{text}</span>}
    </div>
  );
}

export function BootScreen() {
  return (
    <div className="boot-screen">
      <img className="logo-img" src="/logo.png" alt="FlowPost" draggable={false} />
      <Spiral size={46} />
    </div>
  );
}
