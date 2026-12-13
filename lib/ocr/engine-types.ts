export type OcrProgress = (message: string) => void;

export type RecognizeInput = {
  /** Short-lived signed URL of the user's private file. It is fetched by this device only. */
  url: string;
  mimeType: string;
  onProgress?: OcrProgress;
};

export type OcrPlatformSupport = { supported: true } | { supported: false; reason: string };

/** Thrown for problems the user can act on; the message is safe to show. */
export class OcrUserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OcrUserError';
  }
}
