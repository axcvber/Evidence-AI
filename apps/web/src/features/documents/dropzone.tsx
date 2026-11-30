'use client';

import { MAX_UPLOAD_BYTES, UPLOAD_ACCEPT, uploadFileType, uploadMimeType } from '@evidence/shared';
import { FileUp } from 'lucide-react';
import { useRef, useState, type DragEvent } from 'react';

/** Checked before anything is sent, with the same rules the API applies. Null when fine. */
export function precheckFile(file: File): { state: 'invalid'; message: string } | null {
  if (!uploadFileType(file.name, uploadMimeType(file.name, file.type))) {
    return { state: 'invalid', message: `Not supported (${UPLOAD_ACCEPT.replaceAll(',', ', ')})` };
  }
  if (file.size === 0) return { state: 'invalid', message: 'The file is empty' };
  if (file.size > MAX_UPLOAD_BYTES) {
    return { state: 'invalid', message: `Larger than ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB` };
  }
  return null;
}

/** Drag and drop or click to choose; `multiple` picks several files, otherwise one. */
export function Dropzone({
  multiple = false,
  disabled = false,
  onFiles,
}: {
  multiple?: boolean;
  disabled?: boolean;
  onFiles: (files: File[]) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  function take(files: FileList | null) {
    if (!files || disabled) return;
    const list = Array.from(files);
    onFiles(multiple ? list : list.slice(0, 1));
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    take(event.dataTransfer.files);
  }

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={multiple ? 'Choose files to upload' : 'Choose a file to upload'}
      onClick={() => input.current?.click()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') input.current?.click();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      className={`flex cursor-pointer flex-col items-center gap-1 rounded-md border-2 border-dashed p-6 text-center text-sm ${
        dragging ? 'border-primary bg-muted' : 'border-muted-foreground/25'
      }`}
    >
      <FileUp className="size-6 text-muted-foreground" />
      <p className="font-medium">
        {multiple ? 'Drop files here or click to choose' : 'Drop a file here or click to choose'}
      </p>
      <p className="text-muted-foreground">
        PDF, Word (.docx), Markdown or text, up to 50 MB{multiple ? ' each' : ''}
      </p>
      <input
        ref={input}
        type="file"
        multiple={multiple}
        hidden
        aria-label={multiple ? 'Files' : 'File'}
        accept={UPLOAD_ACCEPT}
        disabled={disabled}
        onChange={(e) => {
          take(e.target.files);
          e.target.value = '';
        }}
      />
    </div>
  );
}
