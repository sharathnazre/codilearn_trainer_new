import { useEffect, useState } from 'react';
import { getAuthToken } from '../lib/api';

interface AuthAvatarProps {
  photo?: string | null;
  name: string;
  size?: 'sm' | 'md' | 'lg';
  shape?: 'circle' | 'rounded';
}

export function AuthAvatar({ photo, name, size = 'sm', shape = 'circle' }: AuthAvatarProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (!photo) {
      setObjectUrl(null);
      return;
    }

    if (!photo.startsWith('/api/')) {
      setObjectUrl(photo);
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;
    const token = getAuthToken();

    fetch(photo, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then((res) => {
        if (!res.ok) throw new Error('Image fetch failed');
        return res.blob();
      })
      .then((blob) => {
        if (cancelled) return;
        createdUrl = URL.createObjectURL(blob);
        setObjectUrl(createdUrl);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [photo]);

  const initials = (name || '?')
    .trim()
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const dim =
    size === 'lg'
      ? 'w-14 h-14 text-base'
      : size === 'md'
        ? 'w-10 h-10 text-xs'
        : 'w-9 h-9 text-xs';

  const radius = shape === 'rounded' ? 'rounded-xl' : 'rounded-full';

  if (objectUrl && !failed) {
    return (
      <img
        src={objectUrl}
        alt={name}
        onError={() => setFailed(true)}
        className={`${dim} ${radius} object-cover border border-slate-200 shrink-0 bg-slate-100`}
      />
    );
  }

  return (
    <div
      className={`${dim} ${radius} bg-slate-100 border border-slate-200 text-slate-700 font-bold flex items-center justify-center shrink-0`}
    >
      {initials}
    </div>
  );
}
