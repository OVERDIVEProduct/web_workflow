import { maskExpressionTokens } from './expression.js';

export function hasDiscordWebhook(value) {
  return typeof value === 'string' && /(?:discord|discordapp)\.com\/api\/(?:v\d+\/)?webhooks\/\d+\//i.test(value);
}

export const sensitiveKey = /(?:password|passwd|secret|credential|authorization|cookie|private[_-]?key|api[_-]?(?:key|token)|access[_-]?token|refresh[_-]?token|(?:^|[_-])token(?:$|[_-]))/i;
export const sensitiveHeader = /^(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|api-key|x-auth-token|x-access-token|.*(?:token|secret|api[-_]?key))$/i;

// Never serialize a template through URL.href or URLSearchParams. Both can
// escape expression syntax and rewrite unrelated, already encoded values.
export function sanitizeTransferUrl(value, fixed = false) {
  if (hasDiscordWebhook(value)) return '';
  const masked = fixed ? value : maskExpressionTokens(value);
  const fragment = masked.indexOf('#');
  const end = fragment < 0 ? masked.length : fragment;
  const question = masked.slice(0, end).indexOf('?');
  let prefix = value.slice(0, question < 0 ? end : question);
  const authority = /^(\s*(?:[a-z][a-z\d+.-]*:[/\\]*|[/\\]{2}))[^/\\?#]*@/i.exec(masked);
  if (authority) prefix = prefix.slice(0, authority[1].length) + prefix.slice(authority[0].length);

  // Also recognize credentials in noncanonical URL spellings accepted by URL.
  try {
    const url = new URL(prefix);
    if (url.username || url.password) {
      url.username = url.password = '';
      prefix = url.href;
    }
  } catch { /* An expression may supply the origin at runtime. */ }

  if (question < 0) return prefix + value.slice(end);
  const kept = [];
  let offset = question + 1;
  for (const part of masked.slice(offset, end).split('&')) {
    // Decode only the parameter name for comparison, never its value.
    const name = new URLSearchParams('key=' + part.split('=', 1)[0].replace(/[\r\n\t]/g, '')).get('key');
    if (!sensitiveKey.test(name) && !sensitiveHeader.test(name)) {
      kept.push(value.slice(offset, offset + part.length));
    }
    offset += part.length + 1;
  }
  return prefix + (kept.length ? '?' + kept.join('&') : '') + value.slice(end);
}
