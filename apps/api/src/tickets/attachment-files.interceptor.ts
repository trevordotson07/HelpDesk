import {
  BadRequestException,
  Injectable,
  PayloadTooLargeException,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from "@nestjs/common";
import { FilesInterceptor } from "@nestjs/platform-express";
import { catchError, throwError, type Observable } from "rxjs";
import { attachmentTemporaryDirectory, maxAttachmentBytes, maxAttachmentsPerUpload } from "./attachment.config.js";

const MulterFilesInterceptor = FilesInterceptor("files", maxAttachmentsPerUpload, {
  dest: attachmentTemporaryDirectory,
  limits: {
    fileSize: maxAttachmentBytes,
    files: maxAttachmentsPerUpload,
    fields: 2,
    fieldSize: 200,
    parts: maxAttachmentsPerUpload + 2,
  },
});

@Injectable()
export class TicketAttachmentFilesInterceptor implements NestInterceptor {
  private readonly delegate = new MulterFilesInterceptor();

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const stream = await this.delegate.intercept(context, next);
    return stream.pipe(catchError((error: unknown) => {
      const code = error && typeof error === "object" && "code" in error
        ? String((error as { code?: unknown }).code ?? "")
        : "";
      if (code === "LIMIT_FILE_SIZE") return throwError(() => new PayloadTooLargeException("Each attachment must be " + maxAttachmentBytes + " bytes or smaller."));
      if (code.startsWith("LIMIT_")) return throwError(() => new BadRequestException("The attachment upload exceeds the file or form limits."));
      return throwError(() => error);
    }));
  }
}
