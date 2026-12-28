import type { TranslationKey } from '../preferences/translations';

export class AvatarUploadError extends Error {
  readonly code: string;
  constructor(code: string) { super(code); this.code = code; }
}
const keys: Record<string, TranslationKey> = {
  AVATAR_INVALID_IMAGE: 'avatarInvalidImage', AVATAR_UNSUPPORTED_FORMAT: 'chooseSupportedAvatarImage',
  AVATAR_TOO_LARGE: 'avatarTooLarge', AVATAR_REQUEST_TOO_LARGE: 'avatarRequestTooLarge',
  AVATAR_DIMENSIONS_EXCEEDED: 'avatarDimensionsExceeded', AVATAR_ANIMATION_UNSUPPORTED: 'avatarAnimationUnsupported',
  AVATAR_PROCESSING_BUSY: 'avatarProcessingBusy', AVATAR_PROCESSING_TIMEOUT: 'avatarProcessingTimeout',
  AVATAR_PROCESSING_UNAVAILABLE: 'avatarProcessingUnavailable', AVATAR_READ_FAILED: 'imageReadFailed',
  CSRF_ORIGIN_DENIED: 'csrfOriginDenied',
};
export function avatarErrorKey(error: unknown): TranslationKey {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  return typeof code === 'string' && Object.hasOwn(keys, code) ? keys[code] : 'avatarUploadFailed';
}
