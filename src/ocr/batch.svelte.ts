import { api, type OcrDocumentResultV1, type OcrProgressV1 } from "../lib/api";
import type { FileItem } from "../app/types";
export function createOcrBatch(options: {
  initialResults?: Record<string, OcrDocumentResultV1>;
  onResult?(path: string, result: OcrDocumentResultV1): void;
  onTask?(task: {
    jobId: string;
    completion: Promise<void>;
    cancel?: () => Promise<void>;
  }): void;
}) {
  let results = $state.raw<Record<string, OcrDocumentResultV1>>(
    options.initialResults ?? {},
  );
  let errors = $state.raw<Record<string, string>>({});
  let progress = $state.raw<OcrProgressV1 | null>(null);
  let running = $state(false),
    cancelling = $state(false);
  let activePath = $state("");
  let current = "",
    firstNewResultPath = "",
    stopped = false,
    completion: Promise<void> = Promise.resolve();
  async function cancel() {
    stopped = true;
    if (!running) return;
    cancelling = true;
    try {
      if (current) await api.cancelOcr(current);
      await completion;
    } finally {
      cancelling = false;
    }
  }
  async function run(files: FileItem[]) {
    if (running) return;
    running = true;
    stopped = false;
    errors = {};
    progress = null;
    activePath = "";
    firstNewResultPath = "";
    const execute = async () => {
      let unlisten: (() => void) | undefined;
      try {
        unlisten = await api.onOcrProgress((value) => {
          if (value.jobId === current) progress = value;
        });
        for (const file of files) {
          if (stopped) break;
          if (results[file.path]) continue;
          current = crypto.randomUUID();
          activePath = file.path;
          progress = null;
          // Register the entire batch so session changes cannot start another OCR job mid-cancellation.
          options.onTask?.({ jobId: current, completion, cancel });
          try {
            const result = await api.recognizeImage(file.path, current);
            if (!stopped) {
              firstNewResultPath ||= file.path;
              results = { ...results, [file.path]: result };
              options.onResult?.(file.path, result);
            }
          } catch (error) {
            if (!stopped)
              errors = {
                ...errors,
                [file.path]: String(error).replace(/^[A-Z_]+:/, ""),
              };
          }
        }
      } catch (error) {
        for (const file of files)
          if (!results[file.path])
            errors = { ...errors, [file.path]: String(error) };
      } finally {
        current = "";
        running = false;
        unlisten?.();
      }
    };
    // Delay execution until completion has been assigned.
    completion = Promise.resolve().then(execute);
    return completion;
  }
  return {
    run,
    cancel,
    get results() {
      return results;
    },
    get errors() {
      return errors;
    },
    get progress() {
      return progress;
    },
    get activePath() {
      return activePath;
    },
    get firstNewResultPath() {
      return firstNewResultPath;
    },
    get running() {
      return running;
    },
    get cancelling() {
      return cancelling;
    },
  };
}
