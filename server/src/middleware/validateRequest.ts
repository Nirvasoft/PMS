import { Request, Response, NextFunction } from 'express';
import { AnyZodObject, ZodError } from 'zod';
import { AppError } from '../common/errors';

export function validateRequest(schema: AnyZodObject) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const parsed = await schema.parseAsync({
        body: req.body,
        query: req.query,
        params: req.params,
      });
      // Write back sanitized/coerced Zod body (strips unknown keys on strict/default object schemas).
      // Note: req.query is a read-only getter in Express 5, so only reassign req.body.
      if (parsed && typeof parsed === 'object' && 'body' in parsed && parsed.body !== undefined) {
        req.body = parsed.body;
      }
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        const message = error.errors
          .map((e) => {
            const [root, ...rest] = e.path;
            const path = ['body', 'query', 'params'].includes(root as string) ? rest : e.path;
            return path.length ? `${path.join('.')}: ${e.message}` : e.message;
          })
          .join(', ');
        next(new AppError(400, 'VALIDATION_ERROR', message));
      } else {
        next(error);
      }
    }
  };
}
