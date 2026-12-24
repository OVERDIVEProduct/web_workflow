import { useEffect, useState, type ImgHTMLAttributes } from 'react';
import { defaultAvatar, type AvatarKind } from '../../features/profile/defaultAvatar';

const decodedSources = new Set<string>();

export default function UserAvatar({ kind, identity, src, fallbackSrc, className = '', ...props }:
  Omit<ImgHTMLAttributes<HTMLImageElement>, 'onError'> & { kind: AvatarKind; identity: string; fallbackSrc?: string }) {
  const [ready, setReady] = useState<{ key?: string }>({});
  const fallback = fallbackSrc || defaultAvatar(kind, identity);
  const sourceKey = JSON.stringify([kind, identity, src, props.crossOrigin, props.referrerPolicy]);
  useEffect(() => {
    if (!src || decodedSources.has(sourceKey)) return;
    let active = true;
    const image = new Image();
    if (props.crossOrigin) image.crossOrigin = props.crossOrigin;
    if (props.referrerPolicy) image.referrerPolicy = props.referrerPolicy;
    image.onload = async () => {
      try { await image.decode(); } catch { return; }
      if (!active) return;
      // Bound memory and retain decoded URLs across navigation within this tab.
      if (decodedSources.size >= 64) decodedSources.delete(decodedSources.values().next().value!);
      decodedSources.add(sourceKey);
      setReady({ key: sourceKey });
    };
    image.src = src;
    return () => { active = false; image.onload = null; };
  }, [src, sourceKey, props.crossOrigin, props.referrerPolicy]);
  const source = src && (ready.key === sourceKey || decodedSources.has(sourceKey)) ? src : fallback;
  return <img {...props} src={source} className={`user-avatar ${className}`} onError={() => {
    if (src && source === src) {
      decodedSources.delete(sourceKey);
      setReady({});
    }
  }} />;
}
