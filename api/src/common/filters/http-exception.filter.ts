import { ExceptionFilter, Catch, ArgumentsHost, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Request, Response } from 'express';
import { pathOnly } from '../utils/request-path.util';

interface Problem { status: number; message: any; errors?: unknown[] }

const SERVER_ERROR = 'Something went wrong on our side. Please try again.';

/** Problems raised outside Nest that are the caller's doing and safe to explain. Everything else stays private. */
function fromLibrary(error: any): Problem | null {
  if (error?.name === 'CastError' || error?.name === 'BSONError') return { status: HttpStatus.BAD_REQUEST, message: 'Invalid id or value.' };
  if (error?.name === 'VersionError') return { status: HttpStatus.CONFLICT, message: 'Someone else changed this at the same time. Reload it and try again.' };
  if (error?.code === 11000) return { status: HttpStatus.CONFLICT, message: 'This already exists.' };
  // Express body parsing: too large, malformed JSON, unsupported encoding.
  if (error?.expose === true && error.status >= 400 && error.status < 500) {
    return { status: error.status, message: error.status === 413 ? 'The request is too large.' : 'The request could not be read.' };
  }
  return null;
}

function fromHttp(exception: HttpException): Problem {
  const status = exception.getStatus();
  const body = exception.getResponse() as any;
  if (typeof body !== 'object' || body === null) return { status, message: exception.message };
  if (Array.isArray(body.errors)) return { status, message: body.message || 'Validation failed.', errors: body.errors };
  if (Array.isArray(body.message)) {
    return { status, message: 'Validation failed.', errors: body.message.map((msg: string) => ({ field: msg.split(' ')[0] || 'field', message: msg })) };
  }
  return { status, message: body.message || body.error || SERVER_ERROR };
}

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    // Query strings can hold sign-in codes and verification tokens, so they are neither logged nor repeated.
    const path = pathOnly(request.originalUrl || request.url);

    const known = exception instanceof HttpException ? fromHttp(exception) : fromLibrary(exception);
    const problem = known || { status: HttpStatus.INTERNAL_SERVER_ERROR, message: SERVER_ERROR, errors: undefined };
    if (problem.status === 404 && typeof problem.message === 'string' && problem.message.startsWith('Cannot ')) {
      problem.message = `Route Not Found for ${request.method} ${path}`;
    }

    // The visitor gets a general sentence; the real cause is only in the server log.
    if (known) this.logger.warn(`${problem.status} ${request.method} ${path}: ${JSON.stringify(problem.message)}`);
    else this.logger.error(`500 ${request.method} ${path}: ${(exception as Error)?.message}`, (exception as Error)?.stack);

    if (response.headersSent) return;
    response.status(problem.status).json({
      success: false,
      statusCode: problem.status,
      message: problem.message,
      ...(problem.errors ? { errors: problem.errors } : {}),
      path,
      timestamp: new Date().toISOString(),
    });
  }
}
