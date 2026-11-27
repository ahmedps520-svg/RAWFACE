import type { FastifyReply, FastifyRequest } from "fastify";
import { unauthorized } from "../lib/errors.js";
import type { TokenService } from "./tokens.js";

declare module "fastify" {
  interface FastifyRequest {
    userId?: string;
  }
}

/** preHandler that requires a valid `Authorization: Bearer <access token>` header. */
export function requireUser(tokens: TokenService) {
  return async function authenticate(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
    const header = request.headers.authorization;
    if (!header?.startsWith("Bearer ")) throw unauthorized();
    request.userId = await tokens.verifyAccessToken(header.slice("Bearer ".length).trim());
  };
}

export function userIdOf(request: FastifyRequest): string {
  if (!request.userId) throw unauthorized();
  return request.userId;
}
