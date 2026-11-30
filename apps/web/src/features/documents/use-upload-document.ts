'use client';

import type { DocumentSharing, DocumentSummary, UploadTicket } from '@evidence/shared';
import {
  documentEndpoints,
  MAX_UPLOAD_BYTES,
  UPLOAD_ACCEPT,
  uploadFileType,
  uploadMimeType,
} from '@evidence/shared';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { browserApi } from '@/lib/api/browser-api';

export type UploadStep = 'hashing' | 'uploading' | 'creating';

/** A new document, or a new version of an existing one (same sharing, title and collection). */
export type UploadDocumentInput =
  | { file: File; collectionId: string; title?: string; sharing: DocumentSharing }
  | { file: File; newVersionOf: string };

async function sha256Hex(file: File): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** PUTs the file to the presigned URL; XMLHttpRequest because fetch has no upload progress. */
function putToStorage(
  ticket: UploadTicket,
  file: File,
  onProgress: (fraction: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', ticket.url);
    for (const [name, value] of Object.entries(ticket.headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`The file could not be stored (status ${xhr.status}). Try again.`));
    };
    xhr.onerror = () => {
      reject(new Error('The file could not be uploaded. Check your connection and try again.'));
    };
    xhr.send(file);
  });
}

/**
 * Uploads a file straight to storage and creates the document (or its new version): hash it,
 * get a presigned URL for exactly this file, PUT it, then create the document or version,
 * which the worker then indexes.
 */
export function useUploadDocument() {
  const [step, setStep] = useState<UploadStep | null>(null);
  const [progress, setProgress] = useState(0);

  const mutation = useMutation({
    mutationFn: async (input: UploadDocumentInput): Promise<DocumentSummary> => {
      const { file } = input;
      const mimeType = uploadMimeType(file.name, file.type);
      if (!uploadFileType(file.name, mimeType)) {
        throw new Error(`Upload one of these file types: ${UPLOAD_ACCEPT.replaceAll(',', ', ')}`);
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        throw new Error(`Files can be at most ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB`);
      }
      try {
        setStep('hashing');
        setProgress(0);
        const contentHash = await sha256Hex(file);
        const versionOf = 'newVersionOf' in input ? input.newVersionOf : undefined;
        const ticket = await browserApi(documentEndpoints.initiateUpload, {
          body: {
            fileName: file.name,
            mimeType,
            sizeBytes: file.size,
            contentHash,
            documentId: versionOf,
          },
        });

        setStep('uploading');
        await putToStorage(ticket, file, setProgress);

        setStep('creating');
        if ('newVersionOf' in input) {
          return await browserApi(documentEndpoints.createVersion, {
            params: { documentId: input.newVersionOf },
            body: { uploadId: ticket.uploadId, fileName: file.name },
          });
        }
        return await browserApi(documentEndpoints.create, {
          body: {
            uploadId: ticket.uploadId,
            collectionId: input.collectionId,
            fileName: file.name,
            // An empty title means: use the file name.
            title: input.title?.trim() ? input.title.trim() : undefined,
            sharing: input.sharing,
          },
        });
      } finally {
        setStep(null);
      }
    },
  });

  return { ...mutation, step, progress };
}
