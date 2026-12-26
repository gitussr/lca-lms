import { api, ApiError, apiErrorFrom, apiUrl, NetworkError } from './client.js';

/**
 * Recorded lesson video (F-701 to F-703). Shapes mirror
 * `backend/src/modules/videos/videos.schemas.ts`.
 */

/** A lesson's video as its editors see it. */
export interface LessonVideo {
  id: string;
  filename: string;
  sizeBytes: number;
  uploadedAt: string;
}

const videoPath = (chapterId: string, lessonId: string): string =>
  `/chapters/${chapterId}/lessons/${lessonId}/video`;

/**
 * Where the player gets a video. The address is no secret: the server checks
 * the session on every request. The id makes a replaced video a new address.
 */
export const editorVideoUrl = (chapterId: string, lessonId: string, videoId: string): string =>
  apiUrl(`${videoPath(chapterId, lessonId)}?v=${videoId}`);
export const studentVideoUrl = (lessonId: string, videoId: string): string =>
  apiUrl(`/me/lessons/${lessonId}/video?v=${videoId}`);

export interface UploadOptions {
  /** Called with 0 to 1 as the file is sent. */
  onProgress: (fraction: number) => void;
  signal: AbortSignal;
}

/** XMLHttpRequest because `fetch` can't report upload progress. */
function upload(
  chapterId: string,
  lessonId: string,
  file: File,
  { onProgress, signal }: UploadOptions,
): Promise<LessonVideo> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const query = new URLSearchParams({ filename: file.name });
    xhr.open('PUT', apiUrl(`${videoPath(chapterId, lessonId)}?${query}`));
    xhr.withCredentials = true;
    xhr.responseType = 'json';
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      const body: unknown = xhr.response;
      if (xhr.status === 200) resolve((body as { video: LessonVideo }).video);
      else reject(apiErrorFrom(xhr.status, body) ?? new ApiError(xhr.status, 'HTTP_ERROR', ''));
    };
    xhr.onerror = () => reject(new NetworkError());
    xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
    signal.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}

export const videosApi = {
  upload,
  remove: (chapterId: string, lessonId: string) => api.delete<void>(videoPath(chapterId, lessonId)),
};

/** "850 KB", "42 MB", "1.3 GB". */
export function formatFileSize(bytes: number): string {
  const MB = 1024 * 1024;
  if (bytes < MB) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1000 * MB) return `${Math.round(bytes / MB)} MB`;
  return `${Number((bytes / (1024 * MB)).toFixed(1))} GB`;
}
