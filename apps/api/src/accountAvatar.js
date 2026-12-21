const imageTypes = new Set(["image/png", "image/jpeg", "image/webp"]);

export function sendAccountAvatar(res, avatar) {
  if (!avatar?.avatar_data || !imageTypes.has(avatar.avatar_mime_type)) return false;
  res.writeHead(200, {
    "Content-Type": avatar.avatar_mime_type,
    "Content-Length": avatar.avatar_data.length,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(avatar.avatar_data);
  return true;
}
