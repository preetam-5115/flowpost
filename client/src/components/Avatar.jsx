import { initialOf } from '../util';

export default function Avatar({ className, src, name }) {
  return <div className={className}>{src ? <img src={src} alt="" /> : initialOf(name)}</div>;
}
