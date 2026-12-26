/** Stable error codes allow applications to handle errors without parsing text. */
export class XArmError extends Error {
  constructor(code, message = code, options) {
    super(message, options);
    this.name = "XArmError";
    this.code = code;
  }
}

export function require(condition, code, message) {
  if (!condition) throw new XArmError(code, message);
}
