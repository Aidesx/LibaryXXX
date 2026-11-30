export class HttpError extends Error {
  constructor(status, message, data) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    if (data && typeof data === 'object') Object.assign(this, data);
  }
}
