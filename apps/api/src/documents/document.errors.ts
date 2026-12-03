import { MAX_UPLOAD_BYTES, UPLOAD_ACCEPT } from '@evidence/shared';
import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../common/domain-error.js';

export class UnsupportedFileTypeError extends DomainError {
  override readonly name = 'UnsupportedFileTypeError';
  readonly status = HttpStatus.BAD_REQUEST;
  readonly code = 'UNSUPPORTED_FILE_TYPE';

  constructor() {
    super(`Upload one of these file types: ${UPLOAD_ACCEPT.replaceAll(',', ', ')}`);
  }
}

export class FileTooLargeError extends DomainError {
  override readonly name = 'FileTooLargeError';
  readonly status = HttpStatus.BAD_REQUEST;
  readonly code = 'FILE_TOO_LARGE';

  constructor() {
    super(`Files can be at most ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB`);
  }
}

/** Never uploaded, expired, or started by someone else (the key includes the user). */
export class UploadNotFoundError extends DomainError {
  override readonly name = 'UploadNotFoundError';
  readonly status = HttpStatus.BAD_REQUEST;
  readonly code = 'UPLOAD_NOT_FOUND';

  constructor() {
    super('The file was not uploaded. Upload it again.');
  }
}

export class UploadAlreadyUsedError extends DomainError {
  override readonly name = 'UploadAlreadyUsedError';
  readonly status = HttpStatus.CONFLICT;
  readonly code = 'UPLOAD_ALREADY_USED';

  constructor() {
    super('This upload already belongs to a document');
  }
}

/** Also returned for collections in other workspaces: RLS hides them. */
export class CollectionNotFoundError extends DomainError {
  override readonly name = 'CollectionNotFoundError';
  readonly status = HttpStatus.NOT_FOUND;
  readonly code = 'COLLECTION_NOT_FOUND';

  constructor() {
    super('Collection not found');
  }
}

export class CollectionNameTakenError extends DomainError {
  override readonly name = 'CollectionNameTakenError';
  readonly status = HttpStatus.CONFLICT;
  readonly code = 'COLLECTION_NAME_TAKEN';

  constructor() {
    super('A collection with this name already exists in the workspace');
  }
}

/** A group to share with doesn't exist in this workspace. */
export class InvalidGroupError extends DomainError {
  override readonly name = 'InvalidGroupError';
  readonly status = HttpStatus.BAD_REQUEST;
  readonly code = 'INVALID_GROUP';

  constructor() {
    super('Share with groups of this workspace only');
  }
}

/** A person to share with isn't a member of this workspace. */
export class InvalidShareUserError extends DomainError {
  override readonly name = 'InvalidShareUserError';
  readonly status = HttpStatus.BAD_REQUEST;
  readonly code = 'INVALID_USER';

  constructor() {
    super('Share with members of this workspace only');
  }
}

/**
 * The sharing would leave out whoever sets it. Admins don't bypass sharing, so nobody could
 * undo the change from the app; include yourself or one of your groups instead.
 */
export class SharingExcludesYouError extends DomainError {
  override readonly name = 'SharingExcludesYouError';
  readonly status = HttpStatus.BAD_REQUEST;
  readonly code = 'SHARING_EXCLUDES_YOU';

  constructor() {
    super('You would lose access to this document. Include yourself or one of your groups.');
  }
}

/**
 * The same file is already a document the caller can read. Only readable documents count, so
 * this never reveals that a restricted document with the same content exists.
 */
export class DuplicateDocumentError extends DomainError {
  override readonly name = 'DuplicateDocumentError';
  readonly status = HttpStatus.CONFLICT;
  readonly code = 'DUPLICATE_DOCUMENT';

  constructor(override readonly details: { documentId: string; title: string }) {
    super(`This file is already in the workspace as "${details.title}".`);
  }
}

/** Also returned for documents the caller can't read: RLS or sharing hides them. */
export class DocumentNotFoundError extends DomainError {
  override readonly name = 'DocumentNotFoundError';
  readonly status = HttpStatus.NOT_FOUND;
  readonly code = 'DOCUMENT_NOT_FOUND';

  constructor() {
    super('Document not found');
  }
}

export class NotRetryableError extends DomainError {
  override readonly name = 'NotRetryableError';
  readonly status = HttpStatus.CONFLICT;
  readonly code = 'NOT_RETRYABLE';

  constructor() {
    super('Only a document that failed to index can be retried');
  }
}

export class CollectionNotEmptyError extends DomainError {
  override readonly name = 'CollectionNotEmptyError';
  readonly status = HttpStatus.CONFLICT;
  readonly code = 'COLLECTION_NOT_EMPTY';

  constructor() {
    super('This collection still has documents. Move or delete them first.');
  }
}

/** A new version waits until the latest one finishes, so no obsolete version is embedded. */
export class VersionInProgressError extends DomainError {
  override readonly name = 'VersionInProgressError';
  readonly status = HttpStatus.CONFLICT;
  readonly code = 'VERSION_IN_PROGRESS';

  constructor() {
    super('Wait until the current version finishes indexing, then upload the new one.');
  }
}

export class VersionUnchangedError extends DomainError {
  override readonly name = 'VersionUnchangedError';
  readonly status = HttpStatus.CONFLICT;
  readonly code = 'VERSION_UNCHANGED';

  constructor(version: number) {
    super(`This file is the same as version ${String(version)}.`);
  }
}

export class VersionNotFoundError extends DomainError {
  override readonly name = 'VersionNotFoundError';
  readonly status = HttpStatus.NOT_FOUND;
  readonly code = 'VERSION_NOT_FOUND';

  constructor() {
    super('Version not found');
  }
}
