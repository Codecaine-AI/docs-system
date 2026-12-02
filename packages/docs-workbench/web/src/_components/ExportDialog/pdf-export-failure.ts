import { Data, Effect } from "effect";

/** A PDF export step failed. `message` is what the dialog shows. */
export class PdfExportFailure extends Data.TaggedError("PdfExportFailure")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

/** A rejection or throw as a PdfExportFailure, keeping its message. */
export const pdfExportFailure = (cause: unknown): PdfExportFailure =>
  cause instanceof PdfExportFailure
    ? cause
    : new PdfExportFailure({ message: cause instanceof Error ? cause.message : String(cause), cause });

/** A Promise step of an export. Its signal aborts when the run is interrupted. */
export const attempt = <A,>(run: (signal: AbortSignal) => PromiseLike<A>): Effect.Effect<A, PdfExportFailure> =>
  Effect.tryPromise({ try: run, catch: pdfExportFailure });
