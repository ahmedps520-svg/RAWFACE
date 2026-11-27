import type { z } from "zod";
import { badRequest } from "./errors.js";

/** Parses a request body with a zod schema, turning failures into a 400 with field details. */
export function parseBody<S extends z.ZodType>(schema: S, body: unknown): z.infer<S> {
  const result = schema.safeParse(body ?? {});
  if (!result.success) {
    throw badRequest("invalid_request", "The request was not valid.", {
      fields: result.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    });
  }
  return result.data;
}
