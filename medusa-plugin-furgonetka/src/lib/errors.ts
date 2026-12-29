import { MedusaError } from "@medusajs/framework/utils"

export type Issue = { path: string; message: string; code?: string }

export type FurgonetkaErrorCode =
  | "disabled"
  | "not_connected"
  | "unauthorized"
  | "rejected"
  /** The carrier doesn't take such a parcel, so there is no sense in asking again. */
  | "unavailable"
  | "terms_required"
  | "not_found"
  | "rate_limited"
  /** The request may have been carried out: the answer was lost or could not be read. */
  | "unknown_outcome"

export class FurgonetkaError extends Error {
  constructor(
    readonly code: FurgonetkaErrorCode,
    message: string,
    readonly issues: Issue[] = []
  ) {
    super(message)
    this.name = "FurgonetkaError"
  }
}

const TYPES: Record<FurgonetkaErrorCode, string> = {
  disabled: MedusaError.Types.NOT_ALLOWED,
  not_connected: MedusaError.Types.NOT_ALLOWED,
  unauthorized: MedusaError.Types.NOT_ALLOWED,
  rejected: MedusaError.Types.INVALID_DATA,
  unavailable: MedusaError.Types.INVALID_DATA,
  terms_required: MedusaError.Types.NOT_ALLOWED,
  not_found: MedusaError.Types.NOT_FOUND,
  rate_limited: MedusaError.Types.UNEXPECTED_STATE,
  unknown_outcome: MedusaError.Types.UNEXPECTED_STATE,
}

export function describe(error: unknown): string {
  if (error instanceof FurgonetkaError && error.issues.length) {
    return `${error.message}: ${error.issues.map((issue) => issue.message).join("; ")}`
  }
  return error instanceof Error ? error.message : String(error)
}

/** Medusa answers with the message only for its own errors; anything else becomes a bare 500. */
export function toMedusaError(error: unknown): Error {
  return error instanceof FurgonetkaError ? new MedusaError(TYPES[error.code], describe(error)) : (error as Error)
}
