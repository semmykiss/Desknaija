/** Error with an HTTP status, thrown by services and mapped by API routes. */
export class ServiceError extends Error {
  status: number;
  /** Optional machine-readable code (used by the public REST API error body). */
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "ServiceError";
    this.status = status;
    this.code = code;
  }
}
