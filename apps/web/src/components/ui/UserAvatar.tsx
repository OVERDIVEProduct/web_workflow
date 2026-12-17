import { useState, type ImgHTMLAttributes } from 'react';
import { defaultAvatar, type AvatarKind } from '../../features/profile/defaultAvatar';

export default function UserAvatar({ kind, identity, src, fallbackSrc, className = '', ...props }:
  Omit<ImgHTMLAttributes<HTMLImageElement>, 'onError'> & { kind: AvatarKind; identity: string; fallbackSrc?: string }) {
  const [failed, setFailed] = useState<string>();
  const fallback = fallbackSrc || defaultAvatar(kind, identity);
  const source = src && src !== failed ? src : fallback;
  return <img {...props} src={source} className={`user-avatar ${className}`} onError={() => {
    if (src && source === src) setFailed(src);
  }} />;
}
