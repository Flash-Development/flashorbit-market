export class ReportingAuthorizationError extends Error {
  constructor() {
    super("Reporting access denied.");
  }
}

export class ReportingInputError extends Error {
  constructor(message: string) {
    super(message);
  }
}
