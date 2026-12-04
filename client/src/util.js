export function timeAgo(iso) {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export const initialOf = (name) => (name || 'U').charAt(0).toUpperCase();

export function hoursLeft(iso) {
  const hrs = Math.ceil((new Date(iso).getTime() - Date.now()) / 3600000);
  return hrs <= 1 ? 'under 1h' : `${hrs}h`;
}
