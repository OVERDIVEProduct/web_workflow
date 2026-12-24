import { t, type TranslationKey } from '../../preferences/translations.ts';

export type TransferMessage = Extract<TranslationKey, `transfer${string}` | 'duplicateResourceName'>;

export class BoardTransferError extends Error {
  readonly key: TransferMessage;
  constructor(key: TransferMessage) {
    super(t('zh-TW', key));
    this.key = key;
  }
}

// Only known messages reach the dialog. File contents and driver errors are never rendered.
export function transferFailure(cause: unknown, fallback: TransferMessage): BoardTransferError {
  return cause instanceof BoardTransferError ? cause : new BoardTransferError(fallback);
}

export function transferResponseError(status: number, action: 'import' | 'export'): BoardTransferError {
  if (status === 401) return new BoardTransferError('transferSessionExpired');
  if (status === 403) return new BoardTransferError('transferNotAllowed');
  if (status === 404) return new BoardTransferError('transferNotFound');
  if (status === 413) return new BoardTransferError(action === 'import' ? 'transferImportTooLarge' : 'transferExportTooLarge');
  if (status === 409) return new BoardTransferError('transferConflict');
  if (status === 429) return new BoardTransferError('transferRateLimited');
  if (action === 'import' && (status === 400 || status === 422)) return new BoardTransferError('transferImportRejected');
  return new BoardTransferError(action === 'import' ? 'transferImportUnconfirmed' : 'transferExportFailed');
}
