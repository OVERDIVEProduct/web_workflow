import { useEffect, useState, type ImgHTMLAttributes } from 'react';
import { defaultAvatar, type AvatarKind } from '../../features/profile/defaultAvatar';

const decodedSources = new Set<string>();
// Markers, the thread list and replies can ask for the same offline author at once.
// Cache only the failed lookup time, never an image or a permission decision.
const pending = new Map<string, Promise<boolean>>();
const failedUntil = new Map<string, number>();

function preload(key: string, src: string, crossOrigin: ImgHTMLAttributes<HTMLImageElement>['crossOrigin'],
  referrerPolicy: ReferrerPolicy | undefined, rememberFailure: boolean) {
  const existing = pending.get(key);
  if (existing) return existing;
  const image = new Image();
  if (crossOrigin) image.crossOrigin = crossOrigin;
  if (referrerPolicy) image.referrerPolicy = referrerPolicy;
  image.src = src;
  const request = image.decode().then(() => true, () => {
    if (rememberFailure) {
      if (failedUntil.size >= 64) failedUntil.delete(failedUntil.keys().next().value!);
      failedUntil.set(key, Date.now() + 30_000);
    }
    return false;
  }).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

export default function UserAvatar({ kind, identity, src, fallbackSrc, boardViewer, className = '', ...props }:
  Omit<ImgHTMLAttributes<HTMLImageElement>, 'onError'> & { kind: AvatarKind; identity: string; fallbackSrc?: string; boardViewer?: string }) {
  const [ready, setReady] = useState<{ key?: string }>({});
  const fallback = fallbackSrc || defaultAvatar(kind, identity);
  const sourceKey = JSON.stringify([kind, identity, src, props.crossOrigin, props.referrerPolicy, boardViewer]);
  useEffect(() => {
    if (!src || decodedSources.has(sourceKey) || (failedUntil.get(sourceKey) ?? 0) > Date.now()) return;
    let active = true;
    void preload(sourceKey, src, props.crossOrigin, props.referrerPolicy, !!boardViewer).then(ok => {
      if (!active || !ok) return;
      // Bound memory and retain decoded URLs across navigation within this tab.
      if (decodedSources.size >= 64) decodedSources.delete(decodedSources.values().next().value!);
      decodedSources.add(sourceKey);
      setReady({ key: sourceKey });
    });
    return () => { active = false; };
  }, [src, sourceKey, props.crossOrigin, props.referrerPolicy, boardViewer]);
  const source = src && (ready.key === sourceKey || decodedSources.has(sourceKey)) ? src : fallback;
  return <img {...props} src={source} className={`user-avatar ${className}`} onError={() => {
    if (src && source === src) {
      decodedSources.delete(sourceKey);
      setReady({});
    }
  }} />;
}
