import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
  Environment,
  SignedDataVerifier,
  type JWSTransactionDecodedPayload,
  type ResponseBodyV2DecodedPayload,
} from "@apple/app-store-server-library";

export class TransactionVerificationError extends Error {}

export interface VerifiedTransaction {
  originalTransactionId: string;
  transactionId: string;
  productId: string;
  bundleId: string;
  environment: string;
  expiresAt: Date | null;
  revokedAt: Date | null;
  appAccountToken: string | null;
}

export interface VerifiedNotification {
  notificationType: string;
  subtype: string | null;
  transaction: VerifiedTransaction | null;
}

/** Verifies StoreKit 2 signed data (JWS) against Apple's root certificates. */
export interface TransactionVerifier {
  readonly configured: boolean;
  verifyTransaction(jws: string): Promise<VerifiedTransaction>;
  verifyNotification(signedPayload: string): Promise<VerifiedNotification>;
}

const ENVIRONMENTS: Record<string, Environment> = {
  Production: Environment.PRODUCTION,
  Sandbox: Environment.SANDBOX,
  Xcode: Environment.XCODE,
  LocalTesting: Environment.LOCAL_TESTING,
};

/** Reads the `environment` claim without verifying, only to choose which verifier to use. */
function peekEnvironment(jws: string, field: "environment" | "data.environment"): string | null {
  try {
    const payload = JSON.parse(Buffer.from(jws.split(".")[1] ?? "", "base64url").toString("utf8")) as {
      environment?: string;
      data?: { environment?: string };
    };
    return (field === "environment" ? payload.environment : payload.data?.environment) ?? null;
  } catch {
    return null;
  }
}

function toVerifiedTransaction(decoded: JWSTransactionDecodedPayload): VerifiedTransaction {
  if (!decoded.originalTransactionId || !decoded.transactionId || !decoded.productId || !decoded.bundleId) {
    throw new TransactionVerificationError("Transaction is missing required fields.");
  }
  return {
    originalTransactionId: decoded.originalTransactionId,
    transactionId: decoded.transactionId,
    productId: decoded.productId,
    bundleId: decoded.bundleId,
    environment: String(decoded.environment ?? "Production"),
    expiresAt: decoded.expiresDate ? new Date(decoded.expiresDate) : null,
    revokedAt: decoded.revocationDate ? new Date(decoded.revocationDate) : null,
    appAccountToken: decoded.appAccountToken ? decoded.appAccountToken.toLowerCase() : null,
  };
}

const APPLE_ROOT_CERTIFICATE_URLS = [
  "https://www.apple.com/certificateauthority/AppleRootCA-G3.cer",
  "https://www.apple.com/certificateauthority/AppleRootCA-G2.cer",
  "https://www.apple.com/certificateauthority/AppleIncRootCertificate.cer",
];

/**
 * Loads Apple's root certificates from `directory`. When none are there and `download` is set
 * (hosts without a writable image, such as ForgeBase functions), fetches them from apple.com.
 */
export async function loadAppleRootCertificates(directory: string, download = false): Promise<Buffer[]> {
  try {
    const files = (await readdir(directory)).filter((file) => /\.(cer|der)$/i.test(file));
    if (files.length > 0) return Promise.all(files.map((file) => readFile(path.join(directory, file))));
  } catch {
    /* no certificate directory */
  }
  if (!download) return [];
  const certificates: (Buffer | null)[] = await Promise.all(
    APPLE_ROOT_CERTIFICATE_URLS.map(async (url): Promise<Buffer | null> => {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
        return response.ok ? Buffer.from(await response.arrayBuffer()) : null;
      } catch {
        return null;
      }
    }),
  );
  return certificates.filter((certificate): certificate is Buffer => certificate !== null);
}

export function createTransactionVerifier(options: {
  rootCertificates: Buffer[];
  bundleId: string;
  appAppleId: number | undefined;
  allowedEnvironments: string[];
  enableOnlineChecks?: boolean;
}): TransactionVerifier {
  const verifiers = new Map<string, SignedDataVerifier>();
  const environments = options.bundleId ? options.allowedEnvironments : [];
  for (const name of environments) {
    const environment = ENVIRONMENTS[name];
    if (!environment) continue;
    const signed = environment === Environment.PRODUCTION || environment === Environment.SANDBOX;
    if (signed && options.rootCertificates.length === 0) continue;
    if (environment === Environment.PRODUCTION && !options.appAppleId) continue;
    verifiers.set(
      name,
      new SignedDataVerifier(
        options.rootCertificates,
        options.enableOnlineChecks ?? true,
        environment,
        options.bundleId,
        environment === Environment.PRODUCTION ? options.appAppleId : undefined,
      ),
    );
  }

  function verifierFor(environment: string | null): SignedDataVerifier {
    const verifier = environment ? verifiers.get(environment) : undefined;
    if (!verifier) {
      throw new TransactionVerificationError(
        `Transactions from the "${environment ?? "unknown"}" App Store environment are not accepted by this server.`,
      );
    }
    return verifier;
  }

  return {
    configured: verifiers.size > 0,
    async verifyTransaction(jws) {
      const verifier = verifierFor(peekEnvironment(jws, "environment"));
      try {
        return toVerifiedTransaction(await verifier.verifyAndDecodeTransaction(jws));
      } catch (error) {
        if (error instanceof TransactionVerificationError) throw error;
        throw new TransactionVerificationError(`Transaction signature could not be verified.`);
      }
    },
    async verifyNotification(signedPayload) {
      const verifier = verifierFor(peekEnvironment(signedPayload, "data.environment"));
      let decoded: ResponseBodyV2DecodedPayload;
      try {
        decoded = await verifier.verifyAndDecodeNotification(signedPayload);
      } catch {
        throw new TransactionVerificationError("Notification signature could not be verified.");
      }
      const signedTransaction = decoded.data?.signedTransactionInfo;
      return {
        notificationType: String(decoded.notificationType ?? "UNKNOWN"),
        subtype: decoded.subtype ? String(decoded.subtype) : null,
        transaction: signedTransaction
          ? toVerifiedTransaction(await verifier.verifyAndDecodeTransaction(signedTransaction))
          : null,
      };
    },
  };
}
